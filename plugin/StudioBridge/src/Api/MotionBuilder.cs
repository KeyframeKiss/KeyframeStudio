using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using ExtensibleSaveFormat;
using KKAPI.Studio.SaveLoad;
using KKAPI.Utilities;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;
using TL = Timeline.Timeline;
using Interpolable = Timeline.Interpolable;
using TLKeyframe = Timeline.Keyframe;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The Motion builder: a character's motion as a sequence of blocks — Studio animation clips and poses from the pose
    /// library — placed on a lane, trimmed, sped up or down, and blended into one another. The sequence is the source
    /// (saved with the scene); every change rebuilds its result: ordinary Timeline keys in one "Motion" folder
    /// (FK rotations for the body, head and fingers; the hips' bob and travel on the character's position track; the
    /// Studio clip held still underneath on its Animation tracks, so nothing else moves the body).
    ///
    /// Clips are read straight from the animator (no timeline stepping); a pose is put on the character for a frame
    /// once and remembered. Every build replaces the whole result and is one undo step together with the sequence.
    /// Builds run one at a time; "motion.build" events report {id, progress} and {id, done, result | error}.
    /// </summary>
    internal static partial class TimelineImpl
    {
        /// <summary>
        /// How builds are made: raise it whenever a change to the builder changes the keys it makes, so a rebuild doesn't
        /// take the difference from the old build's keys for the user's own key edits.
        /// </summary>
        private const int BuilderVersion = 4;

        /// <summary>Each character's clip lengths (block id → seconds) from its last build.</summary>
        private static readonly Dictionary<int, Dictionary<string, object>> LastLengths = new Dictionary<int, Dictionary<string, object>>();
        private static readonly Dictionary<int, Dictionary<string, object>> AllSeqs = new Dictionary<int, Dictionary<string, object>>();
        private static readonly Dictionary<int, ObjectCtrlInfo> SeqOwner = new Dictionary<int, ObjectCtrlInfo>();

        /// <summary>Each character's sequence, by its number. A deleted character's number can go to another one: its sequence goes first.</summary>
        private static Dictionary<int, Dictionary<string, object>> Seqs
        {
            get
            {
                foreach (int id in SeqOwner.Keys.Where(k => !AllSeqs.ContainsKey(k)).ToList()) SeqOwner.Remove(id);
                foreach (int id in AllSeqs.Keys.ToList())
                {
                    var o = SceneApi.FindOci(id);
                    if (!SeqOwner.TryGetValue(id, out var owner)) SeqOwner[id] = o;
                    else if (owner != o) { AllSeqs.Remove(id); SeqOwner.Remove(id); }
                }
                return AllSeqs;
            }
        }
        private static readonly Dictionary<int, Job> BuildQueue = new Dictionary<int, Job>();
        private static bool _building;
        /// <summary>Bumped by Clear: a build that started before it stops before writing anything.</summary>
        private static readonly Dictionary<int, int> ClearCount = new Dictionary<int, int>();

        private sealed class Job
        {
            public Dictionary<string, object> Seq;
            public string Label;
            public Dictionary<string, object> Along; // {from, start, scale}: the whole motion moved or stretched, its edits on top go with it
            public IUndoEntry Joins; // the change this build comes from (a path's): undone with it
            public object Token; // the app's number for this edit, echoed in its events
        }

        private sealed class BuildCancelled : Exception { }
        private static readonly Dictionary<string, PoseFrame> PoseCache = new Dictionary<string, PoseFrame>();

        private sealed class PoseFrame
        {
            public Quaternion[] Want; // each bone's rotation in the character's own space
            public Vector3 Hips;      // the hips, in the character's own space
        }

        private static void RegisterMotionBuilder(CommandRouter r)
        {
            r.Add("motion.seq.list", a => Seqs.Where(kv => SceneApi.FindOci(kv.Key) is OCIChar)
                .Select(kv => (object)new Dictionary<string, object> { { "id", kv.Key }, { "blocks", (kv.Value.GetList("blocks")).Count } }).ToList());
            // with the clips' own lengths from the last build (the app's "Fit to the clip"), not saved with the scene
            r.Add("motion.seq.get", a =>
            {
                int id = a.GetInt("id");
                if (!Seqs.TryGetValue(id, out var s)) return null;
                var d = new Dictionary<string, object>(s);
                if (LastLengths.TryGetValue(id, out var l)) d["lengths"] = l;
                return d;
            });
            r.Add("motion.seq.set", SeqSet);
            r.Add("motion.seq.clear", SeqClear);
            // args: {id, on}. The Motion builder's result switched back on (after a Studio clip was picked) or off; one undo step
            r.Add("motion.on", a =>
            {
                var c = CharaApi.Chara(a.GetInt("id"));
                bool on = a.GetBool("on", true);
                int n;
                UndoStack.BeginGroup();
                try { n = SetMotionOnIn(c, on); }
                finally { UndoStack.EndGroup(on ? "Motion builder on" : "Motion builder off"); }
                if (n > 0) AfterEdit(); // the timeline puts its clip and pose back (see AfterEdit)
                return n;
            });
            try { RegisterMotionSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Motion sequences won't be saved with scenes (KKAPI): " + e.Message); }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterMotionSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<MotionSceneData>(StudioBridgePlugin.GUID + ".motion");

        /// <summary>args: {id, seq, label?} → {queued}. The build's result comes as the "motion.build" event.</summary>
        private static object SeqSet(Dictionary<string, object> a)
        {
            var _ = Ready;
            var c = CharaApi.Chara(a.GetInt("id"));
            if (c.charInfo == null || c.charAnimeCtrl?.animator == null) throw new BridgeException("That character isn't loaded");
            var seq = a.GetObject("seq") ?? throw new BridgeException("No sequence");
            ResolvePoses(seq);
            Validate(seq);
            int id = c.objectInfo.dicKey;
            BuildQueue[id] = new Job { Seq = seq, Label = a.GetString("label") ?? "Edit motion", Along = a.GetObject("along"), Token = a.TryGetValue("token", out var tk) ? tk : null };
            if (!_building) StudioBridgePlugin.Instance.StartCoroutine(BuildLoop());
            return new Dictionary<string, object> { { "queued", true } };
        }

        /// <summary>
        /// Pose blocks keep the pose file's full path, which differs on another PC: each also keeps it relative to
        /// the game folder ("UserData/studio/pose/…"). A path that doesn't exist here is found again from that,
        /// from the "UserData/" part of the old path, or by the file's name in the pose folder.
        /// </summary>
        private static void ResolvePoses(Dictionary<string, object> seq)
        {
            foreach (var b in seq.GetList("blocks").OfType<Dictionary<string, object>>())
            {
                var pose = b.GetString("kind") == "pose" ? b.GetObject("pose") : null;
                if (pose == null) continue;
                string path = pose.GetString("path");
                string found = FindPose(path, pose.GetString("rel"));
                // never a path that isn't on this PC's drives: it's looked at later (a \\server share gets the user's login)
                path = found ?? (Net.SafePaths.IsLocal(path) ? path : "");
                pose["path"] = path;
                string rel = ScenePackage.Rel(path);
                if (rel != null) pose["rel"] = rel;
            }
        }

        private static string FindPose(string path, string rel)
        {
            // the path comes from a scene that may be someone else's: only local drives (never a \\server share)
            if (Net.SafePaths.IsLocal(path) && File.Exists(path)) return path;
            string game = Path.GetFullPath(Path.Combine(UserData.Path, ".."));
            var tries = new List<string>();
            if (!string.IsNullOrEmpty(rel))
            {
                string inGame = Path.Combine(game, rel.Replace('/', Path.DirectorySeparatorChar));
                if (Net.SafePaths.IsInside(inGame, game)) tries.Add(inGame);
            }
            if (!string.IsNullOrEmpty(path))
            {
                string norm = path.Replace('\\', '/');
                int at = norm.IndexOf("/UserData/", StringComparison.OrdinalIgnoreCase);
                string there = at >= 0 ? Path.Combine(game, norm.Substring(at + 1).Replace('/', Path.DirectorySeparatorChar)) : null;
                if (Net.SafePaths.IsInside(there, game)) tries.Add(there);
            }
            foreach (var t in tries) if (File.Exists(t)) return t;
            string name = string.IsNullOrEmpty(path) ? null : Path.GetFileName(path.Replace('\\', '/'));
            string dir = Path.Combine(UserData.Path, "studio/pose");
            if (!string.IsNullOrEmpty(name) && Directory.Exists(dir))
                try { return Directory.GetFiles(dir, name, SearchOption.AllDirectories).FirstOrDefault(); }
                catch { }
            return null;
        }

        /// <summary>For a scene package: the pose and motion clip files the scene's sequences use (path → what).</summary>
        internal static List<KeyValuePair<string, string>> MotionUsedFiles()
        {
            var list = new List<KeyValuePair<string, string>>();
            foreach (var seq in Seqs.Values)
                foreach (var b in seq.GetList("blocks").OfType<Dictionary<string, object>>())
                {
                    string kind = b.GetString("kind");
                    if (kind == "pose")
                    {
                        string p = b.GetObject("pose")?.GetString("path");
                        if (!string.IsNullOrEmpty(p)) list.Add(new KeyValuePair<string, string>(p, "pose"));
                    }
                    else if (kind == "mclip")
                    {
                        string file = b.GetObject("mclip")?.GetString("file");
                        if (string.IsNullOrEmpty(file)) continue;
                        string xml = ClipPath(file);
                        list.Add(new KeyValuePair<string, string>(xml, "motion clip"));
                        string jpg = Path.ChangeExtension(xml, ".jpg");
                        if (File.Exists(jpg)) list.Add(new KeyValuePair<string, string>(jpg, "motion clip picture"));
                    }
                }
            return list;
        }

        private static void Validate(Dictionary<string, object> seq)
        {
            var blocks = seq.GetList("blocks");
            if (blocks.Count > 200) throw new BridgeException("That's a lot of blocks — split it up");
            foreach (var o in blocks)
            {
                if (!(o is Dictionary<string, object> b)) throw new BridgeException("A block isn't readable");
                string kind = b.GetString("kind");
                if (kind != "clip" && kind != "pose" && kind != "mclip") throw new BridgeException("Unknown block kind " + kind);
                if (kind == "mclip")
                {
                    string file = b.GetObject("mclip")?.GetString("file");
                    if (string.IsNullOrEmpty(file) || !File.Exists(ClipPath(file)))
                        throw new BridgeException("A motion clip block's clip is missing: " + (b.GetObject("mclip")?.GetString("name") ?? file));
                }
                if (b.GetFloat("len") <= 0f) throw new BridgeException("A block needs a length");
                if (kind == "pose")
                {
                    string path = b.GetObject("pose")?.GetString("path");
                    if (string.IsNullOrEmpty(path) || !File.Exists(path) || !(Path.GetExtension(path).Equals(".dat", StringComparison.OrdinalIgnoreCase) || Path.GetExtension(path).Equals(".png", StringComparison.OrdinalIgnoreCase)))
                        throw new BridgeException("A pose block's file is missing: " + (b.GetObject("pose")?.GetString("name") ?? path));
                }
            }
        }

        /// <summary>args: {id} — the sequence and its keys go (one undo step).</summary>
        private static object SeqClear(Dictionary<string, object> a)
        {
            var _ = Ready;
            var c = CharaApi.Chara(a.GetInt("id"));
            int id = c.objectInfo.dicKey;
            // an edit still waiting or building doesn't bring the motion back afterwards
            bool queued = BuildQueue.TryGetValue(id, out var waiting) && BuildQueue.Remove(id);
            if (queued) BuildDone(id, waiting.Token, new Dictionary<string, object> { { "cancelled", true } }, null);
            ClearCount[id] = (ClearCount.TryGetValue(id, out var n) ? n : 0) + 1;
            if (!Seqs.ContainsKey(id)) return queued;
            UndoStack.BeginGroup();
            try
            {
                UndoStack.Push(new SeqUndo(id, Seqs[id]));
                Seqs.Remove(id);
                var tracks = MotionTracks(c);
                ClearEdits(tracks);
                History.Record(tracks);
                foreach (var ip in tracks) M_removeInterpolable.Invoke(Ready, new object[] { ip });
            }
            finally { UndoStack.EndGroup("Clear motion"); }
            AfterEdit();
            SeqChanged(id);
            return true;
        }

        private static void SeqChanged(int id) =>
            StudioBridgePlugin.Instance?.Broadcast("motion.seq", new Dictionary<string, object> { { "id", id } });

        private sealed class SeqUndo : IUndoEntry
        {
            private readonly int _id;
            private readonly Dictionary<string, object> _seq;
            private readonly ObjectCtrlInfo _owner;
            public SeqUndo(int id, Dictionary<string, object> seq) { _id = id; _seq = seq; _owner = SceneApi.FindOci(id); }
            public string Label => "Motion";
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                if (_owner == null || SceneApi.FindOci(_id) != _owner) return null; // deleted since
                var inverse = new SeqUndo(_id, Seqs.TryGetValue(_id, out var s) ? s : null);
                if (_seq == null) Seqs.Remove(_id); else Seqs[_id] = _seq;
                SeqChanged(_id);
                return inverse;
            }
        }

        // ------------------------------------------------------------------ building

        private static IEnumerator BuildLoop()
        {
            _building = true;
            try
            {
                yield return null; // never inside the edit that asked for it (its undo step is still open)
                while (BuildQueue.Count > 0)
                {
                    var next = BuildQueue.First();
                    BuildQueue.Remove(next.Key);
                    var job = next.Value;
                    int cleared = ClearCount.TryGetValue(next.Key, out var cc) ? cc : 0;
                    // other tools stepping the scene: wait for them
                    while (LockRunning || MotionSampler.Running || ViewportTools.Busy) yield return null;
                    var it = Build(next.Key, job, cleared);
                    while (true)
                    {
                        object cur;
                        try { if (!it.MoveNext()) break; cur = it.Current; }
                        catch (BuildCancelled)
                        {
                            BuildDone(next.Key, job.Token, new Dictionary<string, object> { { "cancelled", true } }, null);
                            break;
                        }
                        catch (Exception e)
                        {
                            StudioBridgePlugin.Logger.LogWarning("Motion build: " + e);
                            BuildDone(next.Key, job.Token, null, e is BridgeException ? e.Message : "Building the motion failed: " + e.Message);
                            break;
                        }
                        yield return cur;
                    }
                }
            }
            finally { _building = false; ViewportTools.Busy = false; }
        }

        private static void BuildDone(int id, object token, Dictionary<string, object> result, string error)
        {
            var msg = error != null ? new Dictionary<string, object> { { "error", error } } : result ?? new Dictionary<string, object>();
            msg["id"] = id;
            if (token != null) msg["token"] = token;
            msg["done"] = true;
            StudioBridgePlugin.Instance?.Broadcast("motion.build", msg);
        }

        /// <summary>The bones the builder drives: FK bones of the body, neck and hands.</summary>
        private static List<OCIChar.BoneInfo> MotionBones(OCIChar c)
        {
            var parts = new HashSet<int>(BakeParts.Values.SelectMany(x => x).Select(g => ViewportGizmos.FkPart(g)).Where(i => i >= 0));
            return c.listBones.Where(b => b?.guideObject?.transformTarget != null && parts.Contains(ViewportGizmos.FkPart(b.boneGroup))).ToList();
        }

        private static string MotionFolderName(OCIChar c) => "Motion: " + SceneApi.DisplayName(c);

        /// <summary>The character's Motion builder result is playing: its Motion folder has keyed tracks switched on.</summary>
        internal static bool MotionOn(OCIChar c) => MotionTracks(c).Any(ip => ip.enabled && ip.keyframes.Count > 0);

        /// <summary>The character's Motion builder result has keyed tracks (on or off).</summary>
        internal static bool HasMotion(OCIChar c) => MotionTracks(c).Any(ip => ip.keyframes.Count > 0);

        /// <summary>
        /// Switch the character's Motion builder result off (a Studio clip can play) or back on; the sequence and its keys
        /// stay. Inside an undo group the caller has open. The number of tracks changed.
        /// </summary>
        internal static int SetMotionOnIn(OCIChar c, bool on) => MuteTracksIn(MotionTracks(c).Where(ip => ip.keyframes.Count > 0).ToList(), on);

        /// <summary>After SetMotionOnIn from outside: Timeline's view and the app's track list catch up (the pose is left as it is).</summary>
        internal static void TracksSwitched() => AfterEdit(false);

        /// <summary>The tracks a build writes (for clearing): the Motion folder's tracks of this character.</summary>
        private static List<Interpolable> MotionTracks(OCIChar c)
        {
            string name = MotionFolderName(c);
            return Interpolables.Values.Where(ip => ip.oci == c && FolderNameOf(ip) == name).ToList();
        }

        private static string FolderNameOf(Interpolable ip)
        {
            var folder = (LeafNode(ip) as Timeline.INode)?.parent;
            return folder != null ? GroupType.GetField("name")?.GetValue(GroupObj(folder)) as string : null;
        }

        private struct Pick
        {
            public int A, B;   // blocks (B = the one being blended from, or -1)
            public float TA, TB; // timeline time each is read at
            public float W;    // weight of A (1 = A only)
        }

        private static float BStart(Dictionary<string, object> b) => b.GetFloat("start");
        private static float BEnd(Dictionary<string, object> b) => b.GetFloat("start") + b.GetFloat("len");

        private static IEnumerator Build(int id, Job job, int cleared)
        {
            var seq = job.Seq;
            string label = job.Label;
            var s = Ready;
            if (!(SceneApi.FindOci(id) is OCIChar c) || c.charInfo == null) throw new BridgeException("That character is gone");
            var blocks = seq.GetList("blocks").OfType<Dictionary<string, object>>().OrderBy(BStart).ToList();
            int fps = Mathf.Clamp((int)F_fps.GetValue(s), 1, 240);
            float rate = Mathf.Min(fps, 60);
            var animator = c.charAnimeCtrl.animator;
            var bones = MotionBones(c);
            if (bones.Count == 0) throw new BridgeException("This character has no FK bones");
            var hipsT = c.listBones.FirstOrDefault(b => b?.guideObject?.transformTarget?.name == "cf_j_hips")?.guideObject.transformTarget;
            var root = c.guideObject;
            var rt = root.transformTarget;
            Quaternion rootInv = Quaternion.Inverse(rt.rotation);
            Func<Vector3> hipsNow = () => hipsT != null ? rt.InverseTransformPoint(hipsT.position) : Vector3.zero;
            Func<Quaternion[]> wantNow = () => bones.Select(b => rootInv * b.guideObject.transformTarget.rotation).ToArray();

            // what's undone with the build: the clip and speed, FK / IK, the sequence
            var animeUndo = CharaApi.CharaUndo.Capture(new[] { c }, "anime", label);
            var kinRestore = ViewportGizmos.KinematicsRestorer(c);
            var before = Seqs.TryGetValue(id, out var prevSeq) ? prevSeq : null;

            // the previous build's sequence (its result is worked out again to see what was edited by hand)
            var prevBlocks = before?.GetList("blocks").OfType<Dictionary<string, object>>().OrderBy(BStart).ToList();
            bool hasKeys = prevBlocks != null && MotionTracks(c).Count > 0;

            // Kept hand edits belong to the bridge: the page's copy can be a build behind (an edit sent before the
            // last build's edits reached it), so a block keeps what the last build gave it unless the page asks to
            // clear them. A block the last build didn't have (a duplicate) keeps what it came with.
            var prevById = new Dictionary<string, Dictionary<string, object>>();
            foreach (var pb in prevBlocks ?? new List<Dictionary<string, object>>())
                if (pb.GetString("id") is string pid) prevById[pid] = pb;
            foreach (var b in blocks)
            {
                bool clear = b.GetBool("clearTweaks");
                b.Remove("clearTweaks");
                if (clear) b.Remove("tweaks");
                else if (b.GetString("id") is string bid && prevById.TryGetValue(bid, out var pb))
                {
                    if (pb.TryGetValue("tweaks", out var pt)) b["tweaks"] = pt; else b.Remove("tweaks");
                }
            }
            var ai0 = c.oiCharInfo.animeInfo;
            var own = new[] { ai0.group, ai0.category, ai0.no };

            // 1. poses (put on for a frame each, once; remembered by file and date) and Motion clips. Each block
            // records the version of its file it was built from ("src"): the last build is worked out again from
            // those versions, so a pose or clip saved again since isn't mistaken for an edit to the keys.
            var poseKeys = new Dictionary<Dictionary<string, object>, string>();
            var mclips = new Dictionary<Dictionary<string, object>, MClip>();
            var missing = new List<KeyValuePair<string, string>>();
            bool prevReadable = hasKeys;
            foreach (var b in blocks)
            {
                string kind = b.GetString("kind");
                if (kind == "pose")
                {
                    string path = b.GetObject("pose").GetString("path");
                    string key = PoseKey(path, bones.Count);
                    poseKeys[b] = key;
                    b["src"] = key;
                    if (!PoseCache.ContainsKey(key) && !missing.Any(m => m.Key == key)) missing.Add(new KeyValuePair<string, string>(key, path));
                }
                else if (kind == "mclip")
                {
                    string path = ClipPath(b.GetObject("mclip").GetString("file"));
                    mclips[b] = LoadMClip(path);
                    b["src"] = MClipKey(path);
                }
                else b.Remove("src");
            }
            if (hasKeys)
                foreach (var b in prevBlocks)
                {
                    string kind = b.GetString("kind"), was = b.GetString("src");
                    if (kind == "pose")
                    {
                        string path = b.GetObject("pose").GetString("path");
                        string now = File.Exists(path) ? PoseKey(path, bones.Count) : null;
                        if (was != null && was != now)
                        {
                            // saved again (or gone) since: the version it was built from, if it's still remembered
                            if (PoseCache.ContainsKey(was)) poseKeys[b] = was; else prevReadable = false;
                        }
                        else if (now != null)
                        {
                            poseKeys[b] = now;
                            if (!PoseCache.ContainsKey(now) && !missing.Any(m => m.Key == now)) missing.Add(new KeyValuePair<string, string>(now, path));
                        }
                        else prevReadable = false;
                    }
                    else if (kind == "mclip")
                    {
                        string path = ClipPath(b.GetObject("mclip").GetString("file"));
                        string now = File.Exists(path) ? MClipKey(path) : null;
                        if (was != null && was != now)
                        {
                            if (MClipCache.TryGetValue(was, out var old)) mclips[b] = old; else prevReadable = false;
                        }
                        else if (now != null)
                        {
                            try { mclips[b] = LoadMClip(path); }
                            catch { prevReadable = false; }
                        }
                        else prevReadable = false;
                    }
                }
            if (missing.Count > 0)
            {
                if (TL.isPlaying) TL.Pause();
                var original = new PauseCtrl.FileInfo(c);
                try
                {
                    int done = 0;
                    foreach (var m in missing)
                    {
                        ViewportTools.HoldBusy();
                        if (!PauseCtrl.Load(c, m.Value)) throw new BridgeException("Couldn't load the pose " + Path.GetFileNameWithoutExtension(m.Value));
                        yield return null; // FK, IK and the pose's clip settle
                        yield return new WaitForEndOfFrame();
                        if (c.charInfo == null) throw new BridgeException("The character was removed");
                        PoseCache[m.Key] = new PoseFrame { Want = wantNow(), Hips = hipsNow() };
                        done++;
                        var prog = new Dictionary<string, object> { { "id", id }, { "progress", Math.Round((double)done / (missing.Count + 1), 3) } };
                        if (job.Token != null) prog["token"] = job.Token;
                        StudioBridgePlugin.Instance?.Broadcast("motion.build", prog);
                    }
                }
                finally
                {
                    try { original.Apply(c); } catch { }
                    ViewportTools.Busy = false;
                }
            }

            // cleared while the poses were read: stop here, nothing written
            if ((ClearCount.TryGetValue(id, out var cn) ? cn : 0) != cleared) throw new BuildCancelled();

            var ctx = new BuildCtx { C = c, Bones = bones, Rate = rate, WantNow = wantNow, HipsNow = hipsNow, RootInv = rootInv, Rt = rt, PoseKeys = poseKeys, MClips = mclips, OwnClip = own };
            List<IUndoEntry> lifted = null;
            bool written = false;
            try
            {
                lifted = LiftEdits(c); // edits on top aren't hand edits to the keys
                // hand edits to the last build's keys: kept with their blocks, so they survive this rebuild
                int tweaked = 0;
                // only when the last build was made the way this one is: after an update to the builder its keys differ
                // from what it would make now, and that difference isn't the user's
                bool sameBuilder = before != null && before.GetInt("builder", 0) == BuilderVersion;
                if (sameBuilder && prevReadable && prevBlocks.All(b => b.GetString("kind") != "pose" || poseKeys.ContainsKey(b)))
                {
                    try { tweaked = CaptureTweaks(ctx, Compute(ctx, prevBlocks), blocks); }
                    catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Motion: reading hand edits failed: " + e.Message); }
                }
                var o = Compute(ctx, blocks);
                var times = o.Times;
                float end = o.End;

                // where the character stands: kept from the first build (moving it = "Place here" on the page)
                var anchorList = seq.GetList("anchor");
                Vector3 anchor = anchorList.Count == 3 ? new Vector3(Convert.ToSingle(anchorList[0]), Convert.ToSingle(anchorList[1]), Convert.ToSingle(anchorList[2]))
                    : before?.GetList("anchor") is List<object> pa && pa.Count == 3 ? new Vector3(Convert.ToSingle(pa[0]), Convert.ToSingle(pa[1]), Convert.ToSingle(pa[2]))
                    : root.changeAmount.pos;
                seq["anchor"] = new List<object> { (double)anchor.x, (double)anchor.y, (double)anchor.z };
                var parentL2W = rt.parent != null ? rt.parent.localToWorldMatrix : Matrix4x4.identity;
                var rootM = parentL2W * Matrix4x4.TRS(anchor, rt.localRotation, rt.localScale);
                var parentW2L = parentL2W.inverse;
                var pos = new Vector3[times.Count];
                for (int k = 0; k < times.Count; k++) pos[k] = parentW2L.MultiplyPoint3x4(rootM.MultiplyPoint3x4(o.Hips[k] - o.HipsBase));
                // walking a path: the travel goes along it, and the character turns with it
                Quaternion[] rootRot = null;
                var walk = WalkOf(id);
                if (walk != null)
                {
                    var travel = new Vector3[times.Count];
                    for (int k = 0; k < times.Count; k++) travel[k] = o.Hips[k] - o.HipsBase;
                    WalkAlong(walk.Value.Key, walk.Value.Value, travel, times, Mathf.Max(1e-4f, Mathf.Abs(rt.lossyScale.x)), rt.parent, out pos, out rootRot);
                }

                // 7. write it all: one undo step with the sequence
                Dictionary<string, object> result;
                UndoStack.BeginGroup();
                try
                {
                    foreach (var u in lifted ?? new List<IUndoEntry>()) UndoStack.Push(u);
                    written = true;
                    if (lifted != null && job.Along != null) MoveEdits(id, job.Along.GetFloat("from"), job.Along.GetFloat("start"), job.Along.GetFloat("scale", 1f));
                    UndoStack.Push(new SeqUndo(id, before));
                    seq["builder"] = BuilderVersion;
                    Seqs[id] = seq;
                    UndoStack.Push(animeUndo);
                    UndoStack.Push(new KinematicsUndo(c, kinRestore));
                    // every block's start and end, and where each blend ends (frames at those exact moments)
                    var edges = new List<int> { 0, times.Count - 1 };
                    Func<float, int> nearest = t => Mathf.Clamp(Mathf.RoundToInt(t * rate), 0, times.Count - 1);
                    foreach (var b in blocks)
                    {
                        edges.Add(nearest(BStart(b)));
                        edges.Add(nearest(BEnd(b)));
                        if (b.GetFloat("blend") > 0f) edges.Add(nearest(BStart(b) + b.GetFloat("blend")));
                    }
                    MakeRoom(end);
                    result = WriteMotion(c, times, bones, o.Local, pos, end, edges.Distinct().ToList(), rootRot);
                    PutEditsBack(c);
                }
                catch
                {
                    // nothing half-written stays: the sequence, the keys and the character go back
                    UndoStack.AbortGroup();
                    throw;
                }
                finally { UndoStack.EndGroup(label, job.Joins); }
                RefreshView();
                AfterEdit();
                EventPump.RequestRebase();
                result["lengths"] = o.Lengths;
                LastLengths[id] = new Dictionary<string, object>(o.Lengths);
                result["end"] = Math.Round(end, 4);
                result["tweaked"] = tweaked;
                BuildDone(id, job.Token, result, null);
                SeqChanged(id);
            }
            catch
            {
                // put the character back the way it was (a failed write already did it with its undo group)
                if (lifted != null && !written) for (int i = lifted.Count - 1; i >= 0; i--) { try { lifted[i].Restore(); } catch { } }
                try { animeUndo.Restore(); } catch { }
                try { kinRestore(); } catch { }
                throw;
            }
        }

        private sealed class BuildCtx
        {
            public OCIChar C;
            public List<OCIChar.BoneInfo> Bones;
            public float Rate;
            public Func<Quaternion[]> WantNow;
            public Func<Vector3> HipsNow;
            public Quaternion RootInv;
            public Transform Rt;
            public Dictionary<Dictionary<string, object>, string> PoseKeys;
            public Dictionary<Dictionary<string, object>, MClip> MClips; // each Motion clip block's clip, as it was built
            public int[] OwnClip; // the character's own clip when the build started (held when there's no clip block)
        }

        private sealed class Output
        {
            public List<float> Times;
            public Pick[] Picks;
            public List<Dictionary<string, object>> Blocks;
            public Quaternion[][] Local; // bone → frame
            public Vector3[] Hips;
            public Vector3 HipsBase;
            public float End;
            public Dictionary<string, object> Lengths = new Dictionary<string, object>();
        }

        /// <summary>
        /// A sequence's result (no writing): every frame's FK rotations under the held clip, and the hips. Hand edits kept
        /// with the blocks ("tweaks") are put on top.
        /// </summary>
        private static Output Compute(BuildCtx x, List<Dictionary<string, object>> blocks)
        {
            var c = x.C;
            var bones = x.Bones;
            var animator = c.charAnimeCtrl.animator;
            var rt = x.Rt;
            var wantNow = x.WantNow;
            var hipsNow = x.HipsNow;
            float rate = x.Rate;
            var o = new Output { Blocks = blocks };

            // 2. the clip held underneath: the first clip block's clip (else the character's own), on its first frame
            var baseClip = blocks.FirstOrDefault(b => b.GetString("kind") == "clip")?.GetObject("clip");
            int bg = baseClip?.GetInt("group") ?? x.OwnClip[0], bc = baseClip?.GetInt("category") ?? x.OwnClip[1], bn = baseClip?.GetInt("no") ?? x.OwnClip[2];

            // 3. what's read where: each output frame takes one block (or two, blending)
            float end = blocks.Count > 0 ? blocks.Max(BEnd) : 0f;
            int n = Mathf.Max(1, Mathf.CeilToInt(end * rate));
            if (n > 7200) throw new BridgeException("The motion is too long to build (2 minutes at most)");
            var times = new List<float>();
            for (int k = 0; k <= n; k++) times.Add(Mathf.Min(end, k / rate));
            var picks = new Pick[times.Count];
            for (int k = 0; k < times.Count; k++) picks[k] = PickAt(blocks, times[k]);
            o.Times = times;
            o.Picks = picks;
            o.End = end;
            var lengths = o.Lengths;

            // 4. clips: straight from the animator, block by block
            var clipFrames = new Dictionary<int, Dictionary<int, PoseFrame>>(); // block → (quantized clip time → frame)
            var clipTime = new Dictionary<int, Func<float, float>>();
            for (int bi = 0; bi < blocks.Count; bi++)
            {
                var b = blocks[bi];
                if (b.GetString("kind") != "clip") continue;
                var cl = b.GetObject("clip");
                c.LoadAnime(cl.GetInt("group"), cl.GetInt("category"), cl.GetInt("no"));
                var st = animator.GetCurrentAnimatorStateInfo(0);
                int hash = st.shortNameHash;
                float len = ClipLength(animator, st);
                lengths[b.GetString("id") ?? bi.ToString()] = Math.Round(len, 4);
                float speed = b.Has("speed") ? Mathf.Clamp(b.GetFloat("speed"), 0.05f, 10f) : 1f;
                float offset = Mathf.Max(0f, b.Has("offset") ? b.GetFloat("offset") : 0f);
                float start = BStart(b);
                // a walk or run blending in from another (feet planted, no start set by hand): it starts where its legs
                // match the one it comes from, so their steps line up through the blend
                if (offset < 1e-4f && b.GetBool("feet") && b.GetFloat("blend") > 0f && !b.GetBool("mirror"))
                {
                    float synced = InStep(x, blocks, bi, clipTime, len, hash);
                    if (synced >= 0f) offset = synced;
                }
                Func<float, float> u = t => offset + (t - start) * speed; // seconds into the clip
                clipTime[bi] = u;
                var frames = new Dictionary<int, PoseFrame>();
                clipFrames[bi] = frames;
                var need = new HashSet<int>();
                for (int k = 0; k < picks.Length; k++)
                {
                    if (picks[k].A == bi) need.Add(Q(u(picks[k].TA)));
                    if (picks[k].B == bi) need.Add(Q(u(picks[k].TB)));
                }
                foreach (int q in need)
                {
                    animator.Play(hash, 0, (q / 10000f) / len);
                    animator.Update(0f);
                    frames[q] = new PoseFrame { Want = wantNow(), Hips = hipsNow() };
                }
            }

            // the held clip: read its pose and its bones' parents (the chain the keys sit under)
            c.LoadAnime(bg, bc, bn);
            int baseHash = animator.GetCurrentAnimatorStateInfo(0).shortNameHash;
            animator.Play(baseHash, 0, 0f);
            animator.Update(0f);
            var baseWant = wantNow();
            var baseParent = bones.Select(b => x.RootInv * (b.guideObject.transformTarget.parent != null ? b.guideObject.transformTarget.parent.rotation : rt.rotation)).ToArray();
            var hipsBase = hipsNow();

            // the chain the keys sit under: each bone's nearest driven ancestor, and how it hangs off it when held
            int nb = bones.Count;
            var tr = bones.Select(b => b.guideObject.transformTarget).ToList();
            var anc = new int[nb];
            var link = new Quaternion[nb];
            for (int i = 0; i < nb; i++)
            {
                anc[i] = -1;
                for (var par = tr[i].parent; par != null && anc[i] < 0; par = par.parent) anc[i] = tr.IndexOf(par);
                link[i] = anc[i] >= 0 ? Quaternion.Inverse(baseWant[anc[i]]) * baseParent[i] : Quaternion.identity;
            }
            Func<int, int> depth = i => { int d = 0; for (int a = anc[i]; a >= 0; a = anc[a]) d++; return d; };
            var topDown = Enumerable.Range(0, nb).OrderBy(depth).ToList();
            // where each bone sits on its driven ancestor (for the feet: where they are at each frame)
            var basePos = tr.Select(t => rt.InverseTransformPoint(t.position)).ToArray();
            var rel = new Vector3[nb];
            for (int i = 0; i < nb; i++) rel[i] = anc[i] >= 0 ? Quaternion.Inverse(baseWant[anc[i]]) * (basePos[i] - basePos[anc[i]]) : Vector3.zero;

            // 4b. Motion clips: their FK keys (bone by bone, at each moment) put together under the held chain;
            // their position keys move the hips
            for (int bi = 0; bi < blocks.Count; bi++)
            {
                var b = blocks[bi];
                if (b.GetString("kind") != "mclip") continue;
                var data = x.MClips.TryGetValue(b, out var md) ? md : LoadMClip(ClipPath(b.GetObject("mclip").GetString("file")));
                lengths[b.GetString("id") ?? bi.ToString()] = Math.Round(data.Length, 4);
                float speed = b.Has("speed") ? Mathf.Clamp(b.GetFloat("speed"), 0.05f, 10f) : 1f;
                float offset = Mathf.Max(0f, b.Has("offset") ? b.GetFloat("offset") : 0f);
                float start = BStart(b), clen = data.Length;
                Func<float, float> u = t => Mathf.Clamp(offset + (t - start) * speed, 0f, clen);
                clipTime[bi] = u;
                var frames = new Dictionary<int, PoseFrame>();
                clipFrames[bi] = frames;
                var keysOf = tr.Select(x => data.Rot.TryGetValue(x.name, out var ks) ? ks : null).ToArray();
                Vector3? p0 = data.Pos != null ? PosOf(Eval(data.Pos, 0f)) : null;
                float sc = Mathf.Max(1e-4f, Mathf.Abs(rt.localScale.x));
                var need = new HashSet<int>();
                for (int k = 0; k < picks.Length; k++)
                {
                    if (picks[k].A == bi) need.Add(Q(u(picks[k].TA)));
                    if (picks[k].B == bi) need.Add(Q(u(picks[k].TB)));
                }
                foreach (int q in need)
                {
                    float at = q / 10000f;
                    var w = new Quaternion[nb];
                    foreach (int i in topDown)
                    {
                        var kd = keysOf[i] != null ? Eval(keysOf[i], at) : null;
                        var loc = kd != null && IsQuat(kd.A) ? Q(kd.A) : Quaternion.Inverse(baseParent[i]) * baseWant[i];
                        w[i] = (anc[i] >= 0 ? w[anc[i]] * link[i] : baseParent[i]) * loc;
                    }
                    var hp = hipsBase;
                    if (p0 != null && PosOf(Eval(data.Pos, at)) is Vector3 pu) hp += Quaternion.Inverse(rt.localRotation) * (pu - p0.Value) / sc;
                    frames[q] = new PoseFrame { Want = w, Hips = hp };
                }
            }

            // 5. mix: each frame's wanted rotations and hips (a mirrored block: left and right swapped and flipped)
            var partner = tr.Select(x => { var o = MirrorName(x.name); int j = o != null ? tr.FindIndex(y => y.name == o) : -1; return j; }).ToArray();
            Func<int, float, PoseFrame> frameOf = (bi, t) =>
            {
                var b = blocks[bi];
                var f = b.GetString("kind") == "pose" ? PoseCache[x.PoseKeys[b]] : clipFrames[bi][Q(clipTime[bi](t))];
                return b.GetBool("mirror") ? Mirrored(f, partner) : f;
            };
            var want = new Quaternion[times.Count][];
            var hips = new Vector3[times.Count];
            for (int k = 0; k < times.Count; k++)
            {
                var p = picks[k];
                if (p.A < 0) { want[k] = baseWant; hips[k] = hipsBase; continue; }
                var fa = frameOf(p.A, p.TA);
                if (p.B < 0 || p.W >= 1f) { want[k] = fa.Want; hips[k] = fa.Hips; continue; }
                var fb = frameOf(p.B, p.TB);
                var w = new Quaternion[nb];
                for (int i = 0; i < nb; i++) w[i] = Quaternion.Slerp(fb.Want[i], fa.Want[i], p.W);
                want[k] = w;
                hips[k] = Vector3.Lerp(fb.Hips, fa.Hips, p.W);
            }

            // 5b. feet planted (blocks that ask for it): a foot on the ground stays on its spot, the leg bends to reach it
            if (blocks.Any(b => b.GetBool("feet")))
                PlantFeet(blocks, picks, want, hips, tr, anc, rel, rate);

            // 6. into keys: each bone's rotation under the held chain; the root where the held hips land right
            var local = new Quaternion[nb][];
            for (int i = 0; i < nb; i++)
            {
                local[i] = new Quaternion[times.Count];
                for (int k = 0; k < times.Count; k++)
                {
                    var parent = anc[i] >= 0 ? want[k][anc[i]] * link[i] : baseParent[i];
                    local[i][k] = Quaternion.Inverse(parent) * want[k][i];
                }
            }
            // hand edits kept with the blocks, on top
            for (int bi = 0; bi < blocks.Count; bi++)
            {
                var tw = TweaksOf(blocks[bi]);
                if (tw.Count == 0) continue;
                var ti = tr.Select(t => tw.TryGetValue(t.name, out var l) ? l : null).ToArray();
                for (int k = 0; k < times.Count; k++)
                {
                    var p = picks[k];
                    bool asA = p.A == bi, asB = p.B == bi && p.W < 1f;
                    if (!asA && !asB) continue;
                    float u = (asA ? p.TA : p.TB) - BStart(blocks[bi]);
                    float wgt = asA ? (p.B >= 0 ? p.W : 1f) : 1f - p.W;
                    for (int i = 0; i < nb; i++)
                        if (ti[i] != null) local[i][k] = local[i][k] * Quaternion.Slerp(Quaternion.identity, TweakAt(ti[i], u), wgt);
                }
            }
            o.Local = local;
            o.Hips = hips;
            o.HipsBase = hipsBase;
            return o;
        }

        /// <summary>
        /// Feet planted: in the frames that come from blocks with "feet" on, each foot that's on the ground (low, and
        /// hardly moving, with the motion's travel counted) is held on one spot for as long as it's down; the leg bends
        /// to reach it (thigh and knee, in the plane the knee already bends in) and the foot keeps its own angle. The hold
        /// eases in and out over a few frames, and follows the blend into and out of such blocks.
        /// </summary>
        private static void PlantFeet(List<Dictionary<string, object>> blocks, Pick[] picks, Quaternion[][] want, Vector3[] hips,
            List<Transform> tr, int[] anc, Vector3[] rel, float rate)
        {
            int n = want.Length;
            int ih = tr.FindIndex(t => t.name == "cf_j_hips");
            if (ih < 0) return;
            // how much each frame asks for planted feet (blends count partly)
            var f = new float[n];
            for (int k = 0; k < n; k++)
            {
                var p = picks[k];
                if (p.A >= 0 && blocks[p.A].GetBool("feet")) f[k] += p.B >= 0 ? p.W : 1f;
                if (p.B >= 0 && p.W < 1f && blocks[p.B].GetBool("feet")) f[k] += 1f - p.W;
            }
            Func<int, int, Vector3> pos = null;
            pos = (k, i) => i == ih ? hips[k] : anc[i] < 0 ? Vector3.zero : pos(k, anc[i]) + want[k][anc[i]] * rel[i];
            int ramp = Mathf.Max(1, Mathf.RoundToInt(0.08f * rate));
            // frames share their rotations with the pose / clip caches and with each other: copy before changing one
            var own = new bool[n];
            Action<int> mine = k => { if (!own[k]) { want[k] = (Quaternion[])want[k].Clone(); own[k] = true; } };
            // the legs: thigh, knee, ankle on each side
            var legs = new List<int[]>();
            foreach (var side in new[] { "L", "R" })
            {
                int th = tr.FindIndex(t => t.name == "cf_j_thigh00_" + side), kn = tr.FindIndex(t => t.name == "cf_j_leg01_" + side), an = tr.FindIndex(t => t.name == "cf_j_leg03_" + side);
                if (th >= 0 && kn >= 0 && an >= 0 && anc[kn] == th && anc[an] == kn && rel[kn].magnitude + rel[an].magnitude > 1e-4f) legs.Add(new[] { th, kn, an });
            }
            if (legs.Count == 0) return;
            // each ankle as the clip moves it (before the body travels): a foot that's down slides back under the body
            // on an on-the-spot walk; one in the air swings forward
            var clipAt = legs.Select(l => Enumerable.Range(0, n).Select(k => pos(k, l[2])).ToArray()).ToList();

            // 1. travel: a walk on the spot (Studio's clips are) moves its feet back along the floor while they're down.
            // The body goes forward instead, so the foot that's down stays where it is: the lower foot, while it's near
            // the floor, carries the body (only across the floor; nothing changes where the feet already hold still)
            {
                var at = clipAt;
                // the ground, as each foot finds it around each moment (a run's feet go lower than a walk's: one height
                // for the whole sequence would miss the walk's steps)
                int around = Mathf.Max(1, Mathf.RoundToInt(0.9f * rate));
                var lowest = at.Select(a => LocalLow(a, f, around)).ToList();
                float legLen = rel[legs[0][1]].magnitude + rel[legs[0][2]].magnitude;
                // each frame's travel: the down foot's slide undone; through the air, the last frame's kept (a run)
                var steps = new Vector3[n];
                var step = Vector3.zero;
                for (int k = 1; k < n; k++)
                {
                    if (f[k] <= 0f) { step = Vector3.zero; continue; }
                    int best = -1;
                    float bestUp = float.MaxValue;
                    for (int j = 0; j < at.Count; j++)
                    {
                        float up = at[j][k].y - lowest[j][k];
                        if (up < 0.08f * legLen && up < bestUp) { bestUp = up; best = j; }
                    }
                    if (best >= 0)
                    {
                        var v = at[best][k] - at[best][k - 1];
                        step = -new Vector3(v.x, 0f, v.z) * Mathf.Clamp01(f[k]);
                    }
                    steps[k] = step;
                }
                // smoothed over a third of a second, so the body doesn't lurch as one foot hands over to the other (the
                // feet are held exactly where they land below, whatever small difference this makes)
                int half = Mathf.Max(1, Mathf.RoundToInt(0.16f * rate));
                var moved = Vector3.zero;
                for (int k = 1; k < n; k++)
                {
                    if (f[k] > 0f)
                    {
                        // a bell-shaped average (no kinks in the body's speed: near a straight leg the knee feels every one)
                        var sum = Vector3.zero;
                        float wsum = 0f, sig = Mathf.Max(1f, half * 0.6f);
                        for (int j = Mathf.Max(1, k - 2 * half); j <= Mathf.Min(n - 1, k + 2 * half); j++)
                        {
                            if (f[j] <= 0f) continue;
                            float w = Mathf.Exp(-0.5f * (j - k) * (j - k) / (sig * sig));
                            sum += steps[j] * w;
                            wsum += w;
                        }
                        moved += wsum > 0f ? sum / wsum : Vector3.zero;
                    }
                    hips[k] += moved;
                }
            }

            foreach (var l in legs)
            {
                int th = l[0], kn = l[1], an = l[2];
                float la = rel[kn].magnitude, lb = rel[an].magnitude, leg = la + lb;
                var ankle = new Vector3[n];
                for (int k = 0; k < n; k++) ankle[k] = pos(k, an);
                // on the ground: near the lowest the foot gets, and slow across the floor
                var low = LocalLow(ankle, f, Mathf.Max(1, Mathf.RoundToInt(0.9f * rate)));
                var down = new bool[n];
                for (int k = 0; k < n; k++)
                {
                    if (f[k] <= 0f) continue;
                    var a = ankle[Mathf.Max(0, k - 1)];
                    var b = ankle[Mathf.Min(n - 1, k + 1)];
                    float span = (Mathf.Min(n - 1, k + 1) - Mathf.Max(0, k - 1)) / rate;
                    float speed = span > 0 ? new Vector2(b.x - a.x, b.z - a.z).magnitude / span : 0f;
                    // in the clip itself: not swinging forward (a run's foot that's down may still slide a little here,
                    // where the body's travel is smoothed)
                    var ca = clipAt[legs.IndexOf(l)];
                    float forward = span > 0 ? (ca[Mathf.Min(n - 1, k + 1)].z - ca[Mathf.Max(0, k - 1)].z) / span : 0f;
                    down[k] = ankle[k].y < low[k] + 0.06f * leg && (speed < 0.8f * leg || forward < 0.15f * leg);
                }
                // a flicker of a frame or two inside a step is still the same step
                int gap = Mathf.Max(1, Mathf.RoundToInt(0.04f * rate));
                for (int k = 1; k < n; k++)
                {
                    if (down[k] || !down[k - 1]) continue;
                    int j = k;
                    while (j < n && !down[j] && j - k < gap) j++;
                    if (j < n && down[j]) for (int q = k; q < j; q++) down[q] = f[q] > 0f;
                }
                // a step still on the ground when the motion ends is held to the end (the last frames can't judge speed)
                for (int k = n - 1; k > 0 && k >= n - 1 - gap; k--)
                {
                    if (!down[k - 1]) continue;
                    for (int q = k; q < n; q++) down[q] = f[q] > 0f && ankle[q].y < low[q] + 0.06f * leg;
                    break;
                }
                // each stretch on the ground: held where it lands. The correction that takes (where it's held minus where
                // the motion puts it) is carried smoothly through the step in the air to the next landing, where it's
                // nothing again — so a foot never snaps back as it lifts.
                var corr = new Vector3[n]; // across the floor only
                var stances = new List<int[]>();
                for (int s0 = 0; s0 < n; s0++)
                {
                    if (!down[s0]) continue;
                    int e0 = s0;
                    while (e0 + 1 < n && down[e0 + 1]) e0++;
                    if (e0 - s0 + 1 >= 3) stances.Add(new[] { s0, e0 });
                    s0 = e0;
                }
                foreach (var st in stances)
                {
                    var spot = ankle[st[0]];
                    for (int k = st[0]; k <= st[1]; k++) corr[k] = new Vector3(spot.x - ankle[k].x, 0f, spot.z - ankle[k].z);
                }
                // through the air: from what it was as the foot lifted to nothing as it lands, leaving and arriving at
                // the speed the correction had on the ground (a smooth curve, no kink where the step changes)
                for (int i = 0; i < stances.Count; i++)
                {
                    int a = stances[i][1];
                    bool next = i + 1 < stances.Count;
                    int b = next ? stances[i + 1][0] : Mathf.Min(n - 1, a + Mathf.Max(ramp * 4, Mathf.RoundToInt(0.35f * rate)));
                    if (b - a < 2) continue;
                    var p0 = corr[a];
                    var p1 = next ? corr[b] : Vector3.zero;
                    float N = b - a;
                    // per-frame speeds at each end, kept modest so a long step doesn't swing wide
                    var v0 = a > 0 && down[a - 1] ? corr[a] - corr[a - 1] : Vector3.zero;
                    var v1 = next && b + 1 < n && down[b + 1] ? corr[b + 1] - corr[b] : Vector3.zero;
                    float cap = (p1 - p0).magnitude / N * 3f + 1e-4f;
                    v0 = Vector3.ClampMagnitude(v0, cap);
                    v1 = Vector3.ClampMagnitude(v1, cap);
                    for (int k = a + 1; k < b; k++)
                    {
                        float t = (k - a) / N, t2 = t * t, t3 = t2 * t;
                        corr[k] = (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * N * v0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * N * v1;
                    }
                    if (!next) for (int k = Mathf.Max(b, a + 1); k < n; k++) corr[k] = Vector3.zero;
                }
                // and, in the air, lightly smoothed, so nothing in it changes from one frame to the next by a jolt
                {
                    int r = Mathf.Max(1, Mathf.RoundToInt(0.03f * rate));
                    var sm = new Vector3[n];
                    for (int k = 0; k < n; k++)
                    {
                        var sum = Vector3.zero;
                        float wsum = 0f;
                        for (int j = Mathf.Max(0, k - 2 * r); j <= Mathf.Min(n - 1, k + 2 * r); j++)
                        {
                            float w = Mathf.Exp(-0.5f * (j - k) * (j - k) / (float)(r * r));
                            sum += corr[j] * w;
                            wsum += w;
                        }
                        sm[k] = sum / wsum;
                    }
                    // a foot that's down stays exactly where it's held
                    for (int k = 0; k < n; k++) if (!down[k]) corr[k] = sm[k];
                }
                var target = new Vector3?[n];
                var weight = new float[n];
                for (int k = 0; k < n; k++)
                {
                    float w = Mathf.Clamp01(f[k]);
                    if (w <= 0f || corr[k].sqrMagnitude < 1e-10f) continue;
                    weight[k] = w;
                    target[k] = ankle[k] + corr[k]; // up and down as the motion has it
                }
                // which way this knee bends, in the character's own space: the way the clip bends it most of the time
                var kneeFront = Vector3.forward;
                {
                    float sum = 0f;
                    for (int k = 0; k < n; k++)
                    {
                        var h = pos(k, th);
                        var ax = (ankle[k] - h).normalized;
                        sum += Vector3.Dot(Vector3.ProjectOnPlane(pos(k, kn) - h, ax), Vector3.forward);
                    }
                    if (sum < 0f) kneeFront = -Vector3.forward;
                }
                // the leg reaches for it: thigh and knee turned, the foot's own angle kept
                for (int k = 0; k < n; k++)
                {
                    if (target[k] == null || weight[k] <= 0f) continue;
                    var hip = pos(k, th);
                    var knee = pos(k, kn);
                    var want0 = ankle[k];
                    var goal = Vector3.Lerp(want0, target[k].Value, weight[k]);
                    if ((goal - want0).sqrMagnitude < 1e-10f) continue;
                    var to = goal - hip;
                    // never pulled straighter than the clip has it: past that, near full stretch the leg eases off (the
                    // foot gives a few millimetres) rather than locking, where the knee has no way left to bend and can
                    // flip. Where the clip itself straightens the leg (a heel landing), it's as straight as the clip.
                    float reach = to.magnitude, soft = 0.95f * leg, hard = 0.99f * leg;
                    float clipReach = (want0 - hip).magnitude;
                    float eased = reach > soft ? soft + (hard - soft) * (1f - Mathf.Exp(-(reach - soft) / (hard - soft))) : reach;
                    float d = Mathf.Clamp(Mathf.Max(eased, Mathf.Min(reach, clipReach)), Mathf.Abs(la - lb) + 1e-4f, leg - 1e-4f);
                    var u = to.normalized;
                    // the knee bends to the front: as the clip bends it while it clearly does, the body's front as the
                    // leg straightens (so it can't swing round backwards)
                    var front = Vector3.ProjectOnPlane(kneeFront, u);
                    var side0 = Vector3.ProjectOnPlane(knee - hip, u);
                    float bent = Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(0.03f, 0.12f, side0.magnitude / la));
                    if (Vector3.Dot(side0, front) < 0f) bent = 0f;
                    var perp = front.sqrMagnitude > 1e-8f ? Vector3.Slerp(front.normalized, side0.sqrMagnitude > 1e-10f ? side0.normalized : front.normalized, bent) : side0.normalized;
                    if (perp.sqrMagnitude < 1e-8f) perp = Vector3.ProjectOnPlane(want[k][th] * Vector3.forward, u).normalized;
                    float ca = Mathf.Clamp((la * la + d * d - lb * lb) / (2f * la * d), -1f, 1f);
                    var newKnee = hip + u * (la * ca) + perp * (la * Mathf.Sqrt(Mathf.Max(0f, 1f - ca * ca)));
                    var newAnkle = hip + u * d;
                    mine(k);
                    var footRot = want[k][an];
                    var t1 = Quaternion.FromToRotation(knee - hip, newKnee - hip);
                    want[k][th] = t1 * want[k][th];
                    want[k][kn] = t1 * want[k][kn];
                    var kneeToAnkle = t1 * (want0 - knee);
                    var t2 = Quaternion.FromToRotation(kneeToAnkle, newAnkle - newKnee);
                    want[k][kn] = t2 * want[k][kn];
                    want[k][an] = footRot;
                }
            }
        }

        /// <summary>
        /// Where in a clip to start so its legs match the block it blends in from (the one playing as it starts, a clip
        /// with feet planted): the clip's moment whose thighs and knees are closest to that block's at the blend's start.
        /// -1 when there's nothing to match. Leaves the animator on this block's clip.
        /// </summary>
        private static float InStep(BuildCtx x, List<Dictionary<string, object>> blocks, int bi, Dictionary<int, Func<float, float>> clipTime, float len, int hash)
        {
            var b = blocks[bi];
            float start = BStart(b);
            int pi = -1;
            for (int i = 0; i < blocks.Count; i++)
            {
                if (i == bi || blocks[i].GetString("kind") != "clip" || !blocks[i].GetBool("feet") || blocks[i].GetBool("mirror") || !clipTime.ContainsKey(i)) continue;
                // the one playing as it starts (a blend reaches back over the block before's end)
                if (BStart(blocks[i]) < start - 1e-4f && BEnd(blocks[i]) >= start - 1e-3f && (pi < 0 || BStart(blocks[i]) > BStart(blocks[pi]))) pi = i;
            }
            if (pi < 0 || len < 0.2f) return -1f;
            var c = x.C;
            var animator = c.charAnimeCtrl.animator;
            var legs = new[] { "cf_j_thigh00_L", "cf_j_thigh00_R", "cf_j_leg01_L", "cf_j_leg01_R" }
                .Select(n => x.Bones.FindIndex(bn => bn.guideObject.transformTarget.name == n)).Where(i => i >= 0).ToArray();
            if (legs.Length < 4) return -1f;
            // the block it comes from, as the blend starts
            var pc = blocks[pi].GetObject("clip");
            c.LoadAnime(pc.GetInt("group"), pc.GetInt("category"), pc.GetInt("no"));
            var pst = animator.GetCurrentAnimatorStateInfo(0);
            float plen = ClipLength(animator, pst);
            animator.Play(pst.shortNameHash, 0, plen > 1e-4f ? clipTime[pi](start) / plen : 0f);
            animator.Update(0f);
            var from = x.WantNow();
            // this clip: the closest of 48 moments through it
            var cl = b.GetObject("clip");
            c.LoadAnime(cl.GetInt("group"), cl.GetInt("category"), cl.GetInt("no"));
            float best = -1f, bestErr = float.MaxValue;
            const int N = 48;
            for (int j = 0; j < N; j++)
            {
                animator.Play(hash, 0, j / (float)N);
                animator.Update(0f);
                var w = x.WantNow();
                float err = 0f;
                foreach (int i in legs) err += Quaternion.Angle(w[i], from[i]);
                if (err < bestErr) { bestErr = err; best = j / (float)N * len; }
            }
            return best;
        }

        /// <summary>A foot's lowest height within `around` frames of each frame (among frames that plant feet).</summary>
        private static float[] LocalLow(Vector3[] a, float[] f, int around)
        {
            int n = a.Length;
            var low = new float[n];
            for (int k = 0; k < n; k++)
            {
                float m = float.MaxValue;
                for (int j = Mathf.Max(0, k - around); j <= Mathf.Min(n - 1, k + around); j++) if (f[j] > 0f && a[j].y < m) m = a[j].y;
                low[k] = m == float.MaxValue ? a[k].y : m;
            }
            return low;
        }

        /// <summary>
        /// What was changed by hand in the last build's keys (key edits on its bone tracks), as offsets kept with each
        /// block in the block's own time, added to what the block already had. Returns how many bones carry edits.
        /// </summary>
        private static int CaptureTweaks(BuildCtx x, Output prev, List<Dictionary<string, object>> next)
        {
            var c = x.C;
            var rotModel = Models.FirstOrDefault(m => m.owner == "Timeline" && m.id == "guideObjectRot");
            if (rotModel == null) return 0;
            string folder = MotionFolderName(c);
            var bones = x.Bones;
            var times = prev.Times;
            // per block id → bone → (block time, offset)
            var found = new Dictionary<string, Dictionary<string, List<KeyValuePair<float, Quaternion>>>>();
            for (int i = 0; i < bones.Count; i++)
            {
                var g = bones[i].guideObject;
                if (!Interpolables.TryGetValue(new Interpolable(c, g, rotModel).GetHashCode(), out var ip) || !ip.enabled || FolderNameOf(ip) != folder || ip.keyframes.Count == 0) continue;
                string bone = g.transformTarget.name;
                var diffs = new Quaternion[times.Count];
                bool any = false;
                for (int k = 0; k < times.Count; k++)
                {
                    var cur = TrackQuat(ip, times[k]);
                    diffs[k] = Quaternion.Inverse(prev.Local[i][k]) * cur;
                    if (Quaternion.Angle(Quaternion.identity, diffs[k]) > 0.6f) any = true;
                }
                if (!any) continue;
                for (int k = 0; k < times.Count; k++)
                {
                    var p = prev.Picks[k];
                    if (p.A < 0 || (p.B >= 0 && p.W < 1f)) continue; // blends follow from the blocks on either side
                    var b = prev.Blocks[p.A];
                    string bid = b.GetString("id");
                    if (bid == null) continue;
                    if (!found.TryGetValue(bid, out var byBone)) found[bid] = byBone = new Dictionary<string, List<KeyValuePair<float, Quaternion>>>();
                    if (!byBone.TryGetValue(bone, out var list)) byBone[bone] = list = new List<KeyValuePair<float, Quaternion>>();
                    list.Add(new KeyValuePair<float, Quaternion>(p.TA - BStart(b), diffs[k]));
                }
            }
            var touched = new HashSet<string>();
            foreach (var b in next)
            {
                string bid = b.GetString("id");
                if (bid == null || !found.TryGetValue(bid, out var byBone)) continue;
                var have = TweaksOf(b);
                var all = new Dictionary<string, object>();
                foreach (var kv in have) all[kv.Key] = null;
                foreach (var kv in byBone) all[kv.Key] = null;
                var outT = new Dictionary<string, object>();
                foreach (var bone in all.Keys)
                {
                    have.TryGetValue(bone, out var old);
                    byBone.TryGetValue(bone, out var add);
                    // samples: where the edit was read (or the old ones), the old offset then the new edit on top
                    var us = (add ?? old).Select(v => v.Key).ToList();
                    var qs = us.Select(u =>
                    {
                        var q0 = old != null ? TweakAt(old, u) : Quaternion.identity;
                        var q1 = add != null ? TweakAt(add, u) : Quaternion.identity;
                        return q0 * q1;
                    }).ToList();
                    if (qs.All(q => Quaternion.Angle(Quaternion.identity, q) < 0.3f)) continue;
                    var keep = Simplify(new List<int> { 0, us.Count - 1 }, 0, us.Count - 1, (k, a, bb, f) => Quaternion.Angle(Quaternion.SlerpUnclamped(qs[a], qs[bb], f), qs[k]), 0.3f, us);
                    outT[bone] = keep.Select(k => (object)new List<object> { Math.Round(us[k], 4), (double)qs[k].x, (double)qs[k].y, (double)qs[k].z, (double)qs[k].w }).ToList();
                    touched.Add(bone);
                }
                if (outT.Count > 0) b["tweaks"] = outT; else b.Remove("tweaks");
            }
            return touched.Count;
        }

        /// <summary>A block's kept hand edits: bone → (block time, offset), in time order.</summary>
        private static Dictionary<string, List<KeyValuePair<float, Quaternion>>> TweaksOf(Dictionary<string, object> b)
        {
            var r = new Dictionary<string, List<KeyValuePair<float, Quaternion>>>();
            if (!(b.GetObject("tweaks") is Dictionary<string, object> t)) return r;
            foreach (var kv in t)
            {
                if (!(kv.Value is List<object> keys)) continue;
                var list = new List<KeyValuePair<float, Quaternion>>();
                foreach (var k in keys.OfType<List<object>>())
                    if (k.Count == 5)
                        list.Add(new KeyValuePair<float, Quaternion>(Convert.ToSingle(k[0]), new Quaternion(Convert.ToSingle(k[1]), Convert.ToSingle(k[2]), Convert.ToSingle(k[3]), Convert.ToSingle(k[4]))));
                if (list.Count > 0) r[kv.Key] = list.OrderBy(x => x.Key).ToList();
            }
            return r;
        }

        private static Quaternion TweakAt(List<KeyValuePair<float, Quaternion>> l, float u)
        {
            if (u <= l[0].Key) return l[0].Value;
            if (u >= l[l.Count - 1].Key) return l[l.Count - 1].Value;
            int i = 0;
            while (i < l.Count - 2 && l[i + 1].Key <= u) i++;
            float span = l[i + 1].Key - l[i].Key;
            return Quaternion.Slerp(l[i].Value, l[i + 1].Value, span > 1e-6f ? (u - l[i].Key) / span : 0f);
        }

        /// <summary>A rotation track's value at t, the way Timeline interpolates it.</summary>
        private static Quaternion TrackQuat(Interpolable ip, float t)
        {
            KeyValuePair<float, TLKeyframe>? l = null, r = null;
            foreach (var kv in ip.keyframes) { if (kv.Key <= t + 1e-5f) l = kv; else { r = kv; break; } }
            if (l == null) return r != null && r.Value.Value.value is Quaternion q0 ? q0 : Quaternion.identity;
            var lq = l.Value.Value.value is Quaternion a ? a : Quaternion.identity;
            if (r == null || !(r.Value.Value.value is Quaternion rq)) return lq;
            float f = l.Value.Value.curve.Evaluate((t - l.Value.Key) / (r.Value.Key - l.Value.Key));
            return Quaternion.SlerpUnclamped(lq, rq, f);
        }

        private static int Q(float clipSeconds) => Mathf.RoundToInt(clipSeconds * 10000f);

        /// <summary>The bone on the other side (…_L ↔ …_R), or null for a middle bone.</summary>
        private static string MirrorName(string name)
        {
            if (name.EndsWith("_L")) return name.Substring(0, name.Length - 2) + "_R";
            if (name.EndsWith("_R")) return name.Substring(0, name.Length - 2) + "_L";
            if (name.Contains("_L_")) return name.Replace("_L_", "_R_");
            if (name.Contains("_R_")) return name.Replace("_R_", "_L_");
            return null;
        }

        /// <summary>
        /// A frame seen in a mirror across the character's middle: each bone takes its partner's rotation, reflected
        /// (x, −y, −z — the same flip the pose mirror uses), and the hips go to the other side.
        /// </summary>
        private static PoseFrame Mirrored(PoseFrame f, int[] partner)
        {
            var w = new Quaternion[f.Want.Length];
            for (int i = 0; i < w.Length; i++)
            {
                var q = f.Want[partner[i] >= 0 ? partner[i] : i];
                w[i] = new Quaternion(q.x, -q.y, -q.z, q.w);
            }
            return new PoseFrame { Want = w, Hips = new Vector3(-f.Hips.x, f.Hips.y, f.Hips.z) };
        }

        /// <summary>A saved Motion clip, as the builder reads it: FK rotation keys by bone name, the object's position keys.</summary>
        private sealed class MClip
        {
            public readonly Dictionary<string, List<KD>> Rot = new Dictionary<string, List<KD>>();
            public List<KD> Pos;
            public float Length;
        }
        private static readonly Dictionary<string, MClip> MClipCache = new Dictionary<string, MClip>();

        private static string MClipKey(string path) => Path.GetFullPath(path).ToLowerInvariant() + "|" + File.GetLastWriteTimeUtc(path).Ticks;
        private static string PoseKey(string path, int bones) => Path.GetFullPath(path).ToLowerInvariant() + "|" + File.GetLastWriteTimeUtc(path).Ticks + "|" + bones;

        private static MClip LoadMClip(string path)
        {
            string key = MClipKey(path);
            if (MClipCache.TryGetValue(key, out var hit)) return hit;
            var doc = Net.SafeXml.Load(path);
            var root = doc.DocumentElement;
            var d = new MClip { Length = Mathf.Max(1f / 60f, System.Xml.XmlConvert.ToSingle(root.GetAttribute("length"))) };
            foreach (var t in root.SelectNodes("track").OfType<System.Xml.XmlElement>())
            {
                var keys = t.SelectNodes("k").OfType<System.Xml.XmlElement>().Select(ReadKeyNode).OrderBy(k => k.T).ToList();
                if (keys.Count == 0) continue;
                string id = t.GetAttribute("id"), gp = t.GetAttribute("guideObjectPath");
                if (id == "guideObjectRot" && !string.IsNullOrEmpty(gp)) d.Rot[gp.Split('/').Last()] = keys;
                else if (id == "guideObjectPos" && string.IsNullOrEmpty(gp)) d.Pos = keys;
            }
            if (d.Rot.Count == 0) throw new BridgeException("The motion clip “" + root.GetAttribute("name") + "” has no FK bone keys to use (IK or face only?)");
            MClipCache[key] = d;
            return d;
        }

        private static Vector3? PosOf(KD k)
        {
            if (k == null) return null;
            if (!k.A.TryGetValue("valueX", out var x) || !k.A.TryGetValue("valueY", out var y) || !k.A.TryGetValue("valueZ", out var z)) return null;
            if (!Num(x, out var fx) || !Num(y, out var fy) || !Num(z, out var fz)) return null;
            return new Vector3(fx, fy, fz);
        }

        private static float Ease(float u, string ease)
        {
            u = Mathf.Clamp01(u);
            return ease == "linear" ? u : u * u * (3f - 2f * u);
        }

        /// <summary>Which block(s) the motion takes at t: the last one started (held on its end in a gap), blended from
        /// the one before over its blend time.</summary>
        private static Pick PickAt(List<Dictionary<string, object>> blocks, float t)
        {
            if (blocks.Count == 0) return new Pick { A = -1, B = -1, W = 1f };
            int a = 0;
            for (int i = 0; i < blocks.Count; i++) if (BStart(blocks[i]) <= t + 1e-5f) a = i;
            var A = blocks[a];
            float ta = Mathf.Clamp(t, BStart(A), BEnd(A));
            float blend = a > 0 ? Mathf.Max(0f, A.GetFloat("blend")) : 0f;
            if (blend > 1e-4f && t < BStart(A) + blend && t >= BStart(A))
            {
                var B = blocks[a - 1];
                // blended from: it plays on through the blend if it ran into this one; held on its end after a gap
                float tb = BStart(A) > BEnd(B) + 1e-3f ? BEnd(B) : t;
                float w = Ease((t - BStart(A)) / blend, A.GetString("ease"));
                return new Pick { A = a, B = a - 1, TA = ta, TB = tb, W = w };
            }
            return new Pick { A = a, B = -1, TA = ta, W = 1f };
        }

        /// <summary>The build's keys: the held clip, every bone's rotation, the root's position; all in the Motion folder.</summary>
        private static Dictionary<string, object> WriteMotion(OCIChar c, List<float> times, List<OCIChar.BoneInfo> bones, Quaternion[][] local, Vector3[] pos, float end, List<int> edges, Quaternion[] rootRot = null)
        {
            var rotModel = Models.FirstOrDefault(m => m.owner == "Timeline" && m.id == "guideObjectRot") ?? throw new BridgeException("Timeline's rotation track type wasn't found");
            var posModel = Models.FirstOrDefault(m => m.owner == "Timeline" && m.id == "guideObjectPos") ?? throw new BridgeException("Timeline's position track type wasn't found");
            int n = times.Count;
            var existing = new HashSet<Interpolable>(Interpolables.Values);
            var written = new List<Interpolable>();

            // the clip held underneath, stopped (the character is already showing it)
            var clip = EnsureCharTrack(c, "charAnimation");
            var time = EnsureCharTrack(c, "charAnimationTime");
            foreach (var ip in new[] { clip, time }) { ip.keyframes.Clear(); ip.enabled = true; }
            AddOrUpdateKey(clip, 0f);
            time.keyframes[0f] = new TLKeyframe(0f, time, AnimationCurve.Linear(0f, 0f, 1f, 1f));
            c.animeSpeed = 0f;
            written.Add(clip);
            written.Add(time);

            // FK on for the body, head and hands; IK off
            var info = c.oiCharInfo;
            if (info.enableIK) c.ActiveKinematicMode(OICharInfo.KinematicMode.IK, false, false);
            var parts = new HashSet<int>(bones.Select(b => ViewportGizmos.FkPart(b.boneGroup)));
            for (int i = 0; i < info.activeFK.Length; i++) info.activeFK[i] = parts.Contains(i);
            if (!info.enableFK) c.ActiveKinematicMode(OICharInfo.KinematicMode.FK, true, false);
            for (int i = 0; i < FKCtrl.parts.Length && i < info.activeFK.Length; i++) c.ActiveFK(FKCtrl.parts[i], info.activeFK[i], true);

            int keys = 0;
            Action<GuideObject, Timeline.InterpolableModel, List<int>, Action<int>> write = (g, model, ks, set) =>
            {
                keys += WriteGuideKeys(c, g, model, ks, times, 0, n - 1, false, set);
                if (Interpolables.TryGetValue(new Interpolable(c, g, model).GetHashCode(), out var ip))
                {
                    foreach (var t in ip.keyframes.Keys.Where(t => t > end + 1e-4f).ToList()) ip.keyframes.Remove(t); // the old build's tail
                    ip.enabled = true;
                    written.Add(ip);
                }
            };
            for (int i = 0; i < bones.Count; i++)
            {
                var g = bones[i].guideObject;
                var q = local[i];
                // the chain down to the feet closer (a long lever: 0.4° at the hips moves a foot half a centimetre)
                string bn = g.transformTarget.name;
                float tol = bn == "cf_j_hips" || bn.StartsWith("cf_j_waist0") || bn.StartsWith("cf_j_thigh00") || bn.StartsWith("cf_j_leg01") ? 0.1f : 0.4f;
                var ks = Simplify(edges, 0, n - 1, (k, x, y, f) => Quaternion.Angle(Quaternion.SlerpUnclamped(q[x], q[y], f), q[k]), tol, times);
                var keep = g.changeAmount.rot;
                write(g, rotModel, ks, k => g.changeAmount.rot = q[k].eulerAngles);
                g.changeAmount.rot = keep;
            }
            {
                var g = c.guideObject;
                float scale = Mathf.Max(1e-3f, Mathf.Abs(g.transformTarget.lossyScale.x));
                var ks = Simplify(edges, 0, n - 1, (k, x, y, f) => Vector3.Distance(Vector3.LerpUnclamped(pos[x], pos[y], f), pos[k]) * scale, 0.001f, times);
                var keep = g.changeAmount.pos;
                write(g, posModel, ks, k => g.changeAmount.pos = pos[k]);
                g.changeAmount.pos = keep;
                // its heading (walking a path); otherwise whatever it had stays
                if (rootRot != null)
                {
                    var rks = Simplify(edges, 0, n - 1, (k, x, y, f) => Quaternion.Angle(Quaternion.SlerpUnclamped(rootRot[x], rootRot[y], f), rootRot[k]), 0.4f, times);
                    var keepR = g.changeAmount.rot;
                    write(g, rotModel, rks, k => g.changeAmount.rot = rootRot[k].eulerAngles);
                    g.changeAmount.rot = keepR;
                }
                else if (Interpolables.TryGetValue(new Interpolable(c, g, rotModel).GetHashCode(), out var oldRot) && FolderNameOf(oldRot) == MotionFolderName(c))
                {
                    // no longer walking a path: the heading keys it made go
                    History.Record(new[] { oldRot });
                    M_removeInterpolable.Invoke(Ready, new object[] { oldRot });
                }
            }

            // all of it in the character's Motion folder
            string folderName = MotionFolderName(c);
            var outside = written.Distinct().Where(ip => FolderNameOf(ip) != folderName).ToList();
            if (outside.Count > 0)
            {
                var hashes = outside.Select(ip => ip.GetHashCode()).ToList();
                FileInMotionFolder(c, hashes, true);
                UndoStack.Push(new MotionFolderEntry(c, hashes, false));
            }
            return new Dictionary<string, object>
            {
                { "keys", keys }, { "bones", bones.Count }, { "samples", n }, { "tracks", written.Distinct().Count() },
                { "made", Interpolables.Values.Count(ip => !existing.Contains(ip)) }, { "folder", folderName },
            };
        }

        /// <summary>Put these tracks of the character into its Motion folder (made if needed), or back out of it.</summary>
        private static void FileInMotionFolder(OCIChar c, List<int> hashes, bool inside)
        {
            string folderName = MotionFolderName(c);
            var tracks = hashes.Select(h => Interpolables.TryGetValue(h, out var ip) ? ip : null).Where(ip => ip != null).ToList();
            if (tracks.Count == 0) return;
            if (inside)
            {
                var move = tracks.Where(ip => FolderNameOf(ip) != folderName).ToList();
                if (move.Count == 0) return;
                var inFolder = Interpolables.Values.FirstOrDefault(ip => ip.oci == c && FolderNameOf(ip) == folderName);
                if (inFolder != null) ParentTo(move.Select(LeafNode).Where(x => x != null).ToList(), (LeafNode(inFolder) as Timeline.INode)?.parent);
                else GroupCreate(new Dictionary<string, object> { { "name", folderName }, { "tracks", move.Select(ip => (object)ip.GetHashCode()).ToList() } });
            }
            else ParentTo(tracks.Where(ip => FolderNameOf(ip) == folderName).Select(LeafNode).Where(x => x != null).ToList(), null);
            RefreshView();
        }

        /// <summary>Undo / redo of filing a build's new tracks into the Motion folder.</summary>
        private sealed class MotionFolderEntry : IUndoEntry
        {
            private readonly OCIChar _c;
            private readonly List<int> _hashes;
            private readonly bool _inside; // what Restore puts them back to
            public MotionFolderEntry(OCIChar c, List<int> hashes, bool inside) { _c = c; _hashes = hashes; _inside = inside; }
            public string Label => "Motion folder";
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                if (_c?.charInfo == null) return null;
                FileInMotionFolder(_c, _hashes, _inside);
                return new MotionFolderEntry(_c, _hashes, !_inside);
            }
        }

        // ------------------------------------------------------------------ saved with the scene

        private sealed class MotionSceneData : SceneCustomFunctionController
        {
            protected override void OnSceneSave()
            {
                var live = Seqs.Where(kv => SceneApi.FindOci(kv.Key) is OCIChar).ToDictionary(kv => kv.Key.ToString(), kv => (object)ForSaving(kv.Value));
                SetExtendedData(live.Count == 0 ? null : new PluginData { version = 1, data = new Dictionary<string, object> { { "json", Json.Serialize(live) } } });
            }

            /// <summary>A pose in the game folder is found again from its "rel": the full path (it can carry the Windows user's name) stays out of the scene.</summary>
            private static Dictionary<string, object> ForSaving(Dictionary<string, object> seq)
            {
                var copy = (Dictionary<string, object>)Json.Parse(Json.Serialize(seq));
                foreach (var b in copy.GetList("blocks").OfType<Dictionary<string, object>>())
                {
                    var pose = b.GetObject("pose");
                    if (!string.IsNullOrEmpty(pose?.GetString("rel"))) pose.Remove("path");
                }
                return copy;
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                if (operation != SceneOperationKind.Import) Seqs.Clear();
                var d = GetExtendedData();
                if (d?.data == null || !d.data.TryGetValue("json", out var j) || !(j is string json)) { SeqChanged(-1); return; }
                try
                {
                    if (Json.Parse(json) is Dictionary<string, object> all)
                        foreach (var kv in all)
                            if (int.TryParse(kv.Key, out int old) && kv.Value is Dictionary<string, object> seq && loadedItems.TryGetValue(old, out var oci) && oci is OCIChar)
                            {
                                ResolvePoses(seq); // made on another PC, or the game folder moved
                                Seqs[oci.objectInfo.dicKey] = seq;
                            }
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Motion sequences not loaded: " + e.Message); }
                SeqChanged(-1);
            }
        }
    }
}
