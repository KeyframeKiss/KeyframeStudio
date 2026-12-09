using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using ExtensibleSaveFormat;
using HarmonyLib;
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
    /// Edits on top of a motion: an edit turns or moves some joints by an offset over a stretch of time, easing in and
    /// out, and leaves the keys under it as they are. The tracks always hold the finished result, so a scene plays the
    /// same without this plugin; the keys underneath are kept beside them (saved with the scene) and the result is made
    /// again from those whenever an edit changes. Keys changed by hand meanwhile are taken over into the keys underneath.
    /// </summary>
    internal static partial class TimelineImpl
    {
        private const float EditStep = 1f / 30f;

        private sealed class Edit
        {
            public string Id, Name = "";
            public int Oci;
            public ObjectCtrlInfo Owner; // a deleted object's number can go to another one
            public float Start, End, In, Out, Strength = 1f;
            public bool On = true;
            /// <summary>Track (see EditKey) → offset: a turn (x, y, z, w) or a move / size change (x, y, z).</summary>
            public Dictionary<string, float[]> Parts = new Dictionary<string, float[]>();

            public Edit Copy() { var e = (Edit)MemberwiseClone(); e.Parts = new Dictionary<string, float[]>(Parts); return e; }

            public float Weight(float t)
            {
                if (!On || t < Start - 1e-4f || t > End + 1e-4f) return 0f;
                float a = In < 1e-4f ? 1f : Mathf.Clamp01((t - Start) / In), b = Out < 1e-4f ? 1f : Mathf.Clamp01((End - t) / Out);
                float w = Mathf.Min(a, b);
                return w * w * (3f - 2f * w) * Strength;
            }
        }

        private sealed class BaseKey
        {
            public float T;
            public object V; // Quaternion or Vector3
            public AnimationCurve Curve;
        }

        /// <summary>A track with edits on it: the keys underneath, and the result last written to the track.</summary>
        private sealed class Held
        {
            public List<BaseKey> Base;
            public SortedList<float, object> Written;
            /// <summary>The easings written that aren't straight (null: not known, an older scene).</summary>
            public Dictionary<float, AnimationCurve> Eased;
        }

        // both replaced as a whole on every change, so undo keeps the old ones
        private static List<Edit> _edits = new List<Edit>();
        private static Dictionary<string, Held> _held = new Dictionary<string, Held>();
        public static bool EditsOnTop;

        private static void RegisterEdits(CommandRouter r)
        {
            r.Add("timeline.edits", a => EditsList());
            // {on?}: keying (K on changes, auto-key) goes on top instead of into the keys
            r.Add("timeline.editMode", a => { if (a.Has("on")) EditsOnTop = a.GetBool("on"); return new Dictionary<string, object> { { "on", EditsOnTop } }; });
            r.Add("timeline.editSet", EditSet);
            r.Add("timeline.editDelete", a => { var ids = EditIds(a); return ChangeEdits("Delete edit", list => list.RemoveAll(e => ids.Contains(e.Id))); });
            r.Add("timeline.editMerge", EditsMerge);
            r.Add("timeline.clipMap", ClipMap);
            r.Add("timeline.clipCut", ClipCut);
            r.Add("timeline.clipRepeat", ClipRepeat);
            r.Add("timeline.activity", Activity);
            try { RegisterEditSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Edits on top won't be saved with scenes (KKAPI): " + e.Message); }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterEditSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<EditSceneData>(StudioBridgePlugin.GUID + ".edits");

        private static HashSet<string> EditIds(Dictionary<string, object> a) => new HashSet<string>(a.GetList("ids").OfType<string>());

        // ---- which track

        private static bool Editable(Interpolable ip) =>
            ip.owner == "Timeline" && ip.oci?.guideObject != null && (ip.id == "guideObjectRot" || ip.id == "guideObjectPos" || ip.id == "guideObjectScale")
            && ip.parameter is GuideObject g && g != null && g.transformTarget != null;

        /// <summary>A track named so it's found again after loading: what it drives, by its place under the object.</summary>
        private static string EditKey(Interpolable ip)
        {
            var root = ip.oci.guideObject.transformTarget;
            var t = ((GuideObject)ip.parameter).transformTarget;
            string path = "";
            for (var x = t; x != null && x != root; x = x.parent) path = "/" + x.name + path;
            return ip.oci.objectInfo.dicKey + "|" + ip.id + "|" + path;
        }

        private static Dictionary<string, Interpolable> EditTracks()
        {
            var d = new Dictionary<string, Interpolable>();
            foreach (var ip in Interpolables.Values.Where(Editable)) d[EditKey(ip)] = ip;
            return d;
        }

        // ---- values

        private static float[] Offset(object from, object to) =>
            to is Quaternion q ? Flat(Quaternion.Inverse((Quaternion)from) * q) : Flat((Vector3)to - (Vector3)from);

        private static float[] Flat(object v) => v is Quaternion q ? new[] { q.x, q.y, q.z, q.w } : new[] { ((Vector3)v).x, ((Vector3)v).y, ((Vector3)v).z };
        private static object Unflat(float[] f) => f.Length == 4 ? (object)new Quaternion(f[0], f[1], f[2], f[3]) : new Vector3(f[0], f[1], f[2]);

        private static object AddOffset(object v, float[] off, float w)
        {
            if (v is Quaternion q) return q * Quaternion.SlerpUnclamped(Quaternion.identity, (Quaternion)Unflat(off), w);
            return (Vector3)v + (Vector3)Unflat(off) * w;
        }

        private static object OnTop(object v, string key, float t, IEnumerable<Edit> edits)
        {
            foreach (var e in edits)
                if (e.Parts.TryGetValue(key, out var off)) { float w = e.Weight(t); if (w != 0f) v = AddOffset(v, off, w); }
            return v;
        }

        private static object Under(object v, string key, float t, List<Edit> edits)
        {
            for (int i = edits.Count - 1; i >= 0; i--)
                if (edits[i].Parts.TryGetValue(key, out var off))
                {
                    float w = edits[i].Weight(t);
                    if (w == 0f) continue;
                    if (v is Quaternion q) v = q * Quaternion.Inverse(Quaternion.SlerpUnclamped(Quaternion.identity, (Quaternion)Unflat(off), w));
                    else v = (Vector3)v - (Vector3)Unflat(off) * w;
                }
            return v;
        }

        private static bool Same(object a, object b) =>
            a is Quaternion q && b is Quaternion p ? Mathf.Abs(Quaternion.Dot(q, p)) > 0.9999995f : a is Vector3 v && b is Vector3 u && (v - u).sqrMagnitude < 1e-10f;

        private static bool Straight(AnimationCurve c) => CurveToList(c) == null;

        private static object EvalBase(List<BaseKey> keys, float t)
        {
            if (t <= keys[0].T) return keys[0].V;
            int i = keys.Count - 1;
            if (t >= keys[i].T) return keys[i].V;
            while (keys[i].T > t) i--;
            BaseKey a = keys[i], b = keys[i + 1];
            float f = a.Curve.Evaluate((t - a.T) / (b.T - a.T));
            return a.V is Quaternion q ? (object)Quaternion.SlerpUnclamped(q, (Quaternion)b.V, f) : Vector3.LerpUnclamped((Vector3)a.V, (Vector3)b.V, f);
        }

        private static List<BaseKey> LiveBase(Interpolable ip) =>
            ip.keyframes.Select(k => new BaseKey { T = k.Key, V = k.Value.value, Curve = new AnimationCurve(k.Value.curve.keys) }).ToList();

        // ---- the keys underneath, and the result

        /// <summary>The keys underneath as they are now: keys moved, added, changed or deleted by hand since the last write included.</summary>
        private static List<BaseKey> BaseNow(string key, Interpolable ip, List<Edit> edits)
        {
            if (!_held.TryGetValue(key, out var h)) return LiveBase(ip);
            var under = h.Base.ToDictionary(k => k.T);
            var now = new List<BaseKey>();
            foreach (var k in ip.keyframes)
            {
                bool ours = h.Written.TryGetValue(k.Key, out var v) && Same(v, k.Value.value);
                if (ours && under.TryGetValue(k.Key, out var b)) now.Add(SameEase(h, k.Key, k.Value.curve) ? b : new BaseKey { T = b.T, V = b.V, Curve = new AnimationCurve(k.Value.curve.keys) });
                else if (!ours) now.Add(new BaseKey { T = k.Key, V = Under(k.Value.value, key, k.Key, edits), Curve = new AnimationCurve(k.Value.curve.keys) });
            }
            return now.Count > 0 ? now : LiveBase(ip);
        }

        /// <summary>The key's easing is still the one written (not changed by hand since).</summary>
        private static bool SameEase(Held h, float t, AnimationCurve now)
        {
            if (h.Eased == null) return true;
            if (!h.Eased.TryGetValue(t, out var was)) return Straight(now);
            Keyframe[] a = was.keys, b = now.keys;
            return a.Length == b.Length && !a.Where((k, i) => Mathf.Abs(k.time - b[i].time) + Mathf.Abs(k.value - b[i].value) + Mathf.Abs(k.inTangent - b[i].inTangent) + Mathf.Abs(k.outTangent - b[i].outTangent) > 1e-3f).Any();
        }

        private static void WriteBase(Interpolable ip, List<BaseKey> keys)
        {
            ip.keyframes.Clear();
            foreach (var k in keys) ip.keyframes[k.T] = new TLKeyframe(k.V, ip, new AnimationCurve(k.Curve.keys));
        }

        /// <summary>Writes the keys underneath with the edits on top. → null when no edit touches the track.</summary>
        private static Held WriteEdited(string key, Interpolable ip, List<BaseKey> under, List<Edit> edits)
        {
            var mine = edits.Where(e => e.Parts.ContainsKey(key)).ToList();
            if (mine.Count == 0) { WriteBase(ip, under); return null; }
            var times = new SortedList<float, bool>(); // → a key that's there underneath
            foreach (var k in under) times[k.T] = true;
            Action<float> sample = t =>
            {
                t = Mathf.Clamp(t, 0f, TL.duration);
                int lo = 0, hi = times.Count;
                while (lo < hi) { int m = (lo + hi) / 2; if (times.Keys[m] < t) lo = m + 1; else hi = m; }
                if (lo < times.Count && times.Keys[lo] - t < 2e-3f || lo > 0 && t - times.Keys[lo - 1] < 2e-3f) return;
                times[t] = false;
            };
            Action<float, float> stretch = (a, b) =>
            {
                int n = Mathf.Max(1, Mathf.CeilToInt((b - a) / EditStep));
                for (int i = 0; i <= n; i++) sample(Mathf.Lerp(a, b, (float)i / n));
            };
            var eased = new HashSet<float>();
            foreach (var e in mine.Where(e => e.On))
            {
                stretch(e.Start, e.Start + e.In);
                stretch(e.End - e.Out, e.End);
                // full strength keeps a straight stretch straight; an eased one is followed closely
                for (int i = 0; i + 1 < under.Count; i++)
                    if (under[i + 1].T > e.Start && under[i].T < e.End && !Straight(under[i].Curve)) { eased.Add(under[i].T); stretch(under[i].T, under[i + 1].T); }
                // without an ease the offset starts and stops at once
                if (e.In < 1e-4f && e.Start > 2e-3f) sample(e.Start - 4e-3f);
                if (e.Out < 1e-4f && e.End < TL.duration - 2e-3f) sample(e.End + 4e-3f);
            }
            var curves = under.ToDictionary(k => k.T, k => k.Curve);
            var written = new SortedList<float, object>();
            var bent = new Dictionary<float, AnimationCurve>();
            ip.keyframes.Clear();
            for (int i = 0; i < times.Count; i++)
            {
                float t = times.Keys[i];
                bool whole = times.Values[i] && !eased.Contains(t) && (i + 1 >= times.Count || times.Values[i + 1]);
                var v = OnTop(EvalBase(under, t), key, t, mine);
                ip.keyframes[t] = new TLKeyframe(v, ip, whole ? new AnimationCurve(curves[t].keys) : AnimationCurve.Linear(0f, 0f, 1f, 1f));
                written[t] = v;
                if (whole && !Straight(curves[t])) bent[t] = curves[t];
            }
            return new Held { Base = under, Written = written, Eased = bent };
        }

        private sealed class EditsUndo : IUndoEntry
        {
            private readonly List<Edit> _was;
            private readonly Dictionary<string, Held> _wasHeld;
            public EditsUndo() { _was = _edits; _wasHeld = _held; }
            public string Label => "Edit on top";
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var inverse = new EditsUndo();
                _edits = _was;
                _held = _wasHeld;
                EditsChanged();
                return inverse;
            }
        }

        private static void EditsChanged() => StudioBridgePlugin.Instance?.Broadcast("edits.changed", null);

        /// <summary>
        /// One undo step: the edits become <paramref name="next"/>, the keys underneath go through <paramref name="map"/>
        /// (null: as they are), and every track involved is written again.
        /// </summary>
        private static void Rewrite(string label, List<Edit> next, Func<string, List<BaseKey>, List<BaseKey>> map = null, bool reapply = true, IEnumerable<Interpolable> also = null, Action more = null, IUndoEntry made = null)
        {
            var tracks = EditTracks();
            var keys = new HashSet<string>(_held.Keys.Concat(next.SelectMany(e => e.Parts.Keys)).Where(tracks.ContainsKey));
            var bases = keys.Where(k => tracks[k].keyframes.Count > 0).ToDictionary(k => k, k => BaseNow(k, tracks[k], _edits));
            next = next.Where(e => e.Parts.Count > 0).ToList();
            UndoStack.BeginGroup();
            try
            {
                UndoStack.Push(made); // tracks made for this: undone last, after their keys
                UndoStack.Push(new EditsUndo());
                History.Record(bases.Keys.Select(k => tracks[k]).Concat(also ?? new Interpolable[0]));
                more?.Invoke();
                _edits = next;
                // tracks that aren't there right now keep what they had
                var held = _held.Where(h => !tracks.ContainsKey(h.Key)).ToDictionary(h => h.Key, h => h.Value);
                foreach (var b in bases)
                {
                    var h = WriteEdited(b.Key, tracks[b.Key], map == null ? b.Value : map(b.Key, b.Value), next);
                    if (h != null) held[b.Key] = h;
                }
                _held = held;
            }
            catch { UndoStack.AbortGroup(); throw; }
            finally { UndoStack.EndGroup(label); }
            AfterEdit(reapply);
            EditsChanged();
        }

        private static object ChangeEdits(string label, Action<List<Edit>> change)
        {
            DropDead();
            var next = _edits.Select(e => e.Copy()).ToList();
            change(next);
            Rewrite(label, next);
            return EditsList();
        }

        /// <summary>The edits of objects deleted since go.</summary>
        private static void DropDead()
        {
            var dead = new HashSet<int>(_edits.Where(e => SceneApi.FindOci(e.Oci) != e.Owner).Select(e => e.Oci));
            if (dead.Count == 0) return;
            _edits = _edits.Where(e => !dead.Contains(e.Oci)).ToList();
            _held = _held.Where(h => !dead.Contains(int.Parse(h.Key.Substring(0, h.Key.IndexOf('|'))))).ToDictionary(h => h.Key, h => h.Value);
        }

        private static object EditsList()
        {
            DropDead();
            var tracks = EditTracks();
            return _edits.Where(e => e.Parts.Keys.Any(tracks.ContainsKey)).Select(e => (object)new Dictionary<string, object>
            {
                { "id", e.Id }, { "oci", e.Oci }, { "name", e.Name }, { "on", e.On }, { "strength", (double)e.Strength },
                { "start", (double)e.Start }, { "end", (double)e.End }, { "in", (double)e.In }, { "out", (double)e.Out },
                { "tracks", e.Parts.Keys.Where(tracks.ContainsKey).Select(k => (object)tracks[k].GetHashCode()).ToList() },
                { "bones", e.Parts.Keys.Select(k => (object)k.Substring(k.LastIndexOf('/') + 1)).Distinct().ToList() },
            }).ToList();
        }

        /// <summary>args: {id, start?, end?, in?, out?, strength?, on?, name?}</summary>
        private static object EditSet(Dictionary<string, object> a)
        {
            string id = a.GetString("id");
            if (_edits.All(e => e.Id != id)) throw new BridgeException("That edit is gone");
            return ChangeEdits("Change edit", list =>
            {
                var e = list.First(x => x.Id == id);
                if (a.Has("start")) e.Start = a.GetFloat("start");
                if (a.Has("end")) e.End = a.GetFloat("end");
                e.Start = Mathf.Clamp(e.Start, 0f, Mathf.Max(0f, TL.duration - 0.02f));
                e.End = Mathf.Clamp(e.End, e.Start + 0.02f, Mathf.Max(e.Start + 0.02f, TL.duration));
                if (a.Has("in")) e.In = a.GetFloat("in");
                if (a.Has("out")) e.Out = a.GetFloat("out");
                float len = e.End - e.Start;
                e.In = Mathf.Clamp(e.In, 0f, len);
                e.Out = Mathf.Clamp(e.Out, 0f, len - e.In);
                if (a.Has("strength")) e.Strength = Mathf.Clamp(a.GetFloat("strength"), 0f, 2f);
                if (a.Has("on")) e.On = a.GetBool("on", true);
                if (a.Has("name")) e.Name = a.GetString("name") ?? "";
            });
        }

        /// <summary>args: {ids} — the result becomes the keys underneath; the edits go.</summary>
        private static object EditsMerge(Dictionary<string, object> a)
        {
            var ids = EditIds(a);
            var gone = _edits.Where(e => ids.Contains(e.Id)).ToList();
            var tracks = EditTracks();
            Rewrite("Merge edit into the keys", _edits.Where(e => !ids.Contains(e.Id)).ToList(), (key, under) =>
            {
                if (!gone.Any(e => e.Parts.ContainsKey(key))) return under;
                var written = WriteEdited(key, tracks[key], under, gone);
                var merged = LiveBase(tracks[key]);
                return written == null ? under : merged;
            });
            return EditsList();
        }

        // ---- keying on top

        /// <summary>What was changed in Studio, as an edit on top at t (one per object): the one already there when t is in its full part, else a new one.</summary>
        public static object KeyOnTop(float t, bool includeNew, bool settledOnly)
        {
            EndScan();
            DropDead();
            t = Mathf.Clamp(t, 0f, TL.duration);
            var changes = Changes(includeNew, settledOnly);
            if (changes.Count == 0) return 0;
            var next = _edits.Select(e => e.Copy()).ToList();
            var plain = new List<Interpolable>();
            var created = new List<TrackSnapshot>();
            var wanted = new List<KeyValuePair<Interpolable, object>>();
            foreach (var c in changes)
            {
                var ip = c.Track;
                if (ip == null)
                {
                    // not animated yet: a track that holds it where it was, and the edit on that
                    var model = Models.FirstOrDefault(m => m.owner == "Timeline" && m.id == c.ModelId);
                    if (model == null || c.Oci == null || !GoBase.TryGetValue(c.Guide, out var st)) continue;
                    ip = new Interpolable(c.Oci, c.Guide, model);
                    if (Interpolables.ContainsKey(ip.GetHashCode())) ip = Interpolables[ip.GetHashCode()];
                    else
                    {
                        created.Add(new TrackSnapshot { Track = ip, Present = false, Keys = new List<KeyValuePair<float, TLKeyframe>>() });
                        Interpolables[ip.GetHashCode()] = ip;
                        AccessTools.Method(Tree.GetType(), "AddLeaf").Invoke(Tree, new object[] { ip, null });
                        object rest = c.ModelId == "guideObjectPos" ? (object)st.Pos : c.ModelId == "guideObjectRot" ? Quaternion.Euler(st.Rot) : (object)st.Scale;
                        ip.keyframes.Add(0f, new TLKeyframe(rest, ip, AnimationCurve.Linear(0f, 0f, 1f, 1f)));
                    }
                }
                if (Editable(ip) && ip.keyframes.Count > 0) wanted.Add(new KeyValuePair<Interpolable, object>(ip, ip.GetValue()));
                else plain.Add(ip);
            }
            foreach (var g in wanted.GroupBy(w => w.Key.oci.objectInfo.dicKey))
            {
                var e = next.LastOrDefault(x => x.Oci == g.Key && x.On && x.Strength > 0.05f && t >= x.Start + x.In - 1e-3f && t <= x.End - x.Out + 1e-3f);
                if (e == null)
                {
                    e = new Edit { Id = Guid.NewGuid().ToString("N").Substring(0, 8), Oci = g.Key, Owner = g.First().Key.oci, Start = Mathf.Max(0f, t - 0.5f), End = Mathf.Min(TL.duration, t + 0.5f) };
                    e.In = Mathf.Min(0.25f, (t - e.Start) / 2f);
                    e.Out = Mathf.Min(0.25f, (e.End - t) / 2f);
                    next.Add(e);
                }
                int at = next.IndexOf(e);
                foreach (var w in g)
                {
                    string key = EditKey(w.Key);
                    var under = OnTop(EvalBase(BaseNow(key, w.Key, _edits), t), key, t, next.Take(at));
                    var off = Offset(under, Under(w.Value, key, t, next.Skip(at + 1).ToList()));
                    // at this strength the pose comes out as it was set
                    if (Mathf.Abs(e.Strength - 1f) > 1e-3f) off = off.Length == 4 ? Flat(Quaternion.SlerpUnclamped(Quaternion.identity, (Quaternion)Unflat(off), 1f / e.Strength)) : Flat((Vector3)Unflat(off) / e.Strength);
                    e.Parts[key] = off;
                }
            }
            Rewrite("Edit on top", next, null, false, plain, () =>
            {
                foreach (var ip in plain) AddOrUpdateKey(ip, t);
            }, created.Count > 0 ? new TimelineUndo(created, "Edit on top") : null);
            if (settledOnly) RebaseKeyed(changes);
            else Rebase();
            if (PoseStale && Changes(includeNew, settledOnly).Count == 0) { Reapply(); Rebase(); }
            return changes.Count;
        }

        // ---- the Motion builder writes its keys under the edits

        /// <summary>Before a build: the edited tracks of a character back to the keys underneath. → what undoes it (null: no edits).</summary>
        private static List<IUndoEntry> LiftEdits(OCIChar c)
        {
            DropDead();
            var tracks = EditTracks().Where(k => k.Value.oci == c && _held.ContainsKey(k.Key) && k.Value.keyframes.Count > 0).ToList();
            if (tracks.Count == 0) return null;
            var undo = new List<IUndoEntry> { new EditsUndo(), new TimelineUndo(History.Capture(tracks.Select(k => k.Value)), "Motion") };
            var bases = tracks.ToDictionary(k => k.Key, k => BaseNow(k.Key, k.Value, _edits));
            foreach (var k in tracks) WriteBase(k.Value, bases[k.Key]);
            _held = _held.Where(h => !bases.ContainsKey(h.Key)).ToDictionary(h => h.Key, h => h.Value);
            return undo;
        }

        private static void MoveEdits(int id, float from, float start, float scale)
        {
            _edits = _edits.Select(x =>
            {
                if (x.Oci != id) return x;
                var e = x.Copy();
                e.Start = Mathf.Max(0f, start + (e.Start - from) * scale);
                e.End = Mathf.Max(e.Start + 0.02f, start + (e.End - from) * scale);
                e.In *= scale;
                e.Out *= scale;
                return e;
            }).ToList();
            EditsChanged();
        }

        /// <summary>After it, inside its undo group: the edits on top of the new keys.</summary>
        private static void PutEditsBack(OCIChar c)
        {
            var tracks = EditTracks().Where(k => k.Value.oci == c && k.Value.keyframes.Count > 0 && _edits.Any(e => e.Parts.ContainsKey(k.Key))).ToList();
            if (tracks.Count == 0) return;
            UndoStack.Push(new EditsUndo());
            History.Record(tracks.Select(k => k.Value));
            var held = new Dictionary<string, Held>(_held);
            foreach (var k in tracks) held[k.Key] = WriteEdited(k.Key, k.Value, LiveBase(k.Value), _edits);
            _held = held;
        }

        /// <summary>The motion and its tracks are cleared (inside its undo group): what's on top goes with them.</summary>
        private static void ClearEdits(List<Interpolable> tracks)
        {
            var keys = new HashSet<string>(tracks.Where(Editable).Select(EditKey));
            if (!_edits.Any(e => e.Parts.Keys.Any(keys.Contains))) return;
            UndoStack.Push(new EditsUndo());
            _edits = _edits.Select(e => { var x = e.Copy(); foreach (var k in keys) x.Parts.Remove(k); return x; }).Where(e => e.Parts.Count > 0).ToList();
            _held = _held.Where(h => !keys.Contains(h.Key)).ToDictionary(h => h.Key, h => h.Value);
            EditsChanged();
        }

        // ---- clips: all keys of some tracks as one piece

        /// <summary>The timeline made longer when needed (inside the undo step of what needs it).</summary>
        private static void MakeRoom(float end)
        {
            if (end <= TL.duration + 1e-4f) return;
            UndoStack.Push(new DurationUndo(TL.duration));
            F_duration.SetValue(Ready, end);
        }

        /// <summary>The same change to every key of the tracks, edited ones underneath their edits; those edits go along.</summary>
        private static void MapClip(List<Interpolable> tracks, string label, Func<string, List<BaseKey>, List<BaseKey>> edited, Action<Interpolable> plain, Action<Edit> along, float end = 0f)
        {
            DropDead();
            var mine = new HashSet<string>(tracks.Where(Editable).Select(EditKey));
            var direct = tracks.Where(ip => !Editable(ip) || !_held.ContainsKey(EditKey(ip))).ToList();
            var next = _edits.Select(e => e.Copy()).ToList();
            if (along != null) foreach (var e in next.Where(e => e.Parts.Keys.All(mine.Contains))) along(e);
            Rewrite(label, next, (key, under) => mine.Contains(key) ? edited(key, under) : under, true, direct, () => { MakeRoom(end); foreach (var ip in direct) plain(ip); });
        }

        private static List<Interpolable> ClipTracks(Dictionary<string, object> a)
        {
            var l = TracksFromIds(a.GetList("tracks")).Where(ip => ip.keyframes.Count > 0).ToList();
            if (l.Count == 0) throw new BridgeException("Nothing keyed there");
            return l;
        }

        /// <summary>args: {tracks, pivot?, scale?, dt?} — every key moved and stretched; the timeline grows when needed.</summary>
        private static object ClipMap(Dictionary<string, object> a)
        {
            var tracks = ClipTracks(a);
            float scale = a.GetFloat("scale", 1f), pivot = a.GetFloat("pivot"), dt = a.GetFloat("dt");
            if (scale < 0.05f || scale > 20f) throw new BridgeException("Too much of a stretch");
            float lo = tracks.Min(ip => ip.keyframes.Keys[0]);
            float first = pivot + (lo - pivot) * scale + dt;
            if (first < 0f) dt -= first; // it stops at the start
            Func<float, float> map = t => Mathf.Max(0f, pivot + (t - pivot) * scale + dt);
            float end = map(tracks.Max(ip => ip.keyframes.Keys[ip.keyframes.Count - 1]));
            MapClip(tracks, Mathf.Approximately(scale, 1f) ? "Move clip" : "Stretch clip",
                (key, under) => under.Select(k => new BaseKey { T = map(k.T), V = k.V, Curve = k.Curve }).ToList(),
                ip =>
                {
                    var all = ip.keyframes.ToList();
                    ip.keyframes.Clear();
                    foreach (var k in all) ip.keyframes[map(k.Key)] = k.Value;
                },
                e => { e.Start = map(e.Start); e.End = map(e.End); e.In *= scale; e.Out *= scale; }, end);
            return (double)dt;
        }

        /// <summary>args: {tracks, from?, to?} — only that stretch stays, starting and ending on the pose it has there.</summary>
        private static object ClipCut(Dictionary<string, object> a)
        {
            var tracks = ClipTracks(a);
            float from = a.GetFloat("from", 0f), to = a.GetFloat("to", float.MaxValue);
            Func<List<BaseKey>, List<BaseKey>> cut = keys =>
            {
                float first = keys[0].T, last = keys[keys.Count - 1].T;
                var l = keys.Where(k => k.T >= from - 1e-4f && k.T <= to + 1e-4f).ToList();
                if (first < from - 1e-4f && (l.Count == 0 || l[0].T > from + 1e-3f)) l.Insert(0, new BaseKey { T = from, V = EvalBase(keys, from), Curve = AnimationCurve.Linear(0f, 0f, 1f, 1f) });
                if (last > to + 1e-4f && (l.Count == 0 || l[l.Count - 1].T < to - 1e-3f)) l.Add(new BaseKey { T = to, V = EvalBase(keys, to), Curve = AnimationCurve.Linear(0f, 0f, 1f, 1f) });
                return l.Count > 0 ? l : keys;
            };
            MapClip(tracks, "Trim clip", (key, under) => cut(under), ip =>
            {
                if (Editable(ip)) { WriteBase(ip, cut(LiveBase(ip))); return; }
                // other kinds of value: the last key before the cut holds from there
                var before = ip.keyframes.LastOrDefault(k => k.Key < from - 1e-4f);
                foreach (var t in ip.keyframes.Keys.Where(t => t < from - 1e-4f || t > to + 1e-4f).ToList()) if (ip.keyframes.Count > 1) ip.keyframes.Remove(t);
                if (before.Value != null && !FindKey(ip, from, out _)) ip.keyframes[from] = before.Value;
            }, e =>
            {
                // an edit only over what's cut off goes; one reaching into it ends there
                if (e.End <= from + 0.02f || e.Start >= to - 0.02f) { e.Parts.Clear(); return; }
                if (e.Start < from) { e.In = Mathf.Max(0f, e.In - (from - e.Start)); e.Start = from; }
                if (e.End > to) { e.Out = Mathf.Max(0f, e.Out - (e.End - to)); e.End = to; }
            });
            return true;
        }

        /// <summary>args: {tracks, times} — the clip again after itself, `times` more times.</summary>
        private static object ClipRepeat(Dictionary<string, object> a)
        {
            var tracks = ClipTracks(a);
            int times = Mathf.Clamp(a.GetInt("times", 1), 1, 50);
            float lo = tracks.Min(ip => ip.keyframes.Keys[0]), hi = tracks.Max(ip => ip.keyframes.Keys[ip.keyframes.Count - 1]), len = hi - lo;
            if (len < 0.02f) throw new BridgeException("There's nothing to repeat");
            MapClip(tracks, "Repeat clip", (key, under) =>
            {
                var l = under.ToList();
                for (int i = 1; i <= times; i++)
                    foreach (var k in under)
                    {
                        float t = k.T + len * i;
                        l.RemoveAll(x => Mathf.Abs(x.T - t) < 1e-3f);
                        l.Add(new BaseKey { T = t, V = k.V, Curve = k.Curve });
                    }
                return l.OrderBy(k => k.T).ToList();
            }, ip =>
            {
                var all = ip.keyframes.ToList();
                for (int i = 1; i <= times; i++)
                    foreach (var k in all)
                    {
                        float t = k.Key + len * i;
                        if (FindKey(ip, t, out var same)) ip.keyframes.Remove(same);
                        ip.keyframes[t] = new TLKeyframe(k.Value.value, ip, new AnimationCurve(k.Value.curve.keys));
                    }
            }, null, hi + len * times);
            return true;
        }

        // ---- how much each key moves (the timeline's bars)

        /// <summary>args: {tracks} → {track: one character 0-9 a-z per key}: how fast the value changes up to the next key.</summary>
        private static object Activity(Dictionary<string, object> a)
        {
            const string scale = "0123456789abcdefghijklmnopqrstuvwxyz";
            var all = new Dictionary<string, object>();
            foreach (var ip in TracksFromIds(a.GetList("tracks")))
            {
                int n = ip.keyframes.Count;
                var keys = ip.keyframes.Keys;
                var values = ip.keyframes.Values;
                var rate = new float[n];
                float top = 0f;
                bool turn = n > 0 && values[0].value is Quaternion;
                for (int i = 0; i + 1 < n; i++)
                {
                    object v = values[i].value, w = values[i + 1].value;
                    float d = turn ? Quaternion.Angle((Quaternion)v, (Quaternion)w) : v is Vector3 p ? ((Vector3)w - p).magnitude : v is float f ? Mathf.Abs((float)w - f) : Equals(v, w) ? 0f : 1f;
                    rate[i] = d / Mathf.Max(1e-3f, keys[i + 1] - keys[i]);
                    top = Mathf.Max(top, rate[i]);
                }
                if (turn) top = 360f;
                var s = new char[n];
                for (int i = 0; i < n; i++) s[i] = scale[Mathf.RoundToInt(35f * Mathf.Sqrt(Mathf.Clamp01(top < 1e-6f ? 0f : rate[i] / top)))];
                all[ip.GetHashCode().ToString()] = new string(s);
            }
            return all;
        }

        // ---- saved with the scene

        private static Dictionary<string, object> SaveEdits() => new Dictionary<string, object>
        {
            { "edits", _edits.Select(e => (object)new Dictionary<string, object>
                {
                    { "id", e.Id }, { "name", e.Name }, { "oci", e.Oci }, { "start", (double)e.Start }, { "end", (double)e.End }, { "in", (double)e.In }, { "out", (double)e.Out },
                    { "strength", (double)e.Strength }, { "on", e.On }, { "parts", e.Parts.ToDictionary(p => p.Key, p => (object)p.Value.Select(f => (object)(double)f).ToList()) },
                }).ToList() },
            { "held", _held.ToDictionary(h => h.Key, h => (object)new Dictionary<string, object>
                {
                    { "base", h.Value.Base.Select(k => (object)new List<object> { (double)k.T, Flat(k.V).Select(f => (object)(double)f).ToList(), CurveToList(k.Curve) }).ToList() },
                    { "written", h.Value.Written.Select(k => (object)new List<object> { (double)k.Key, Flat(k.Value).Select(f => (object)(double)f).ToList() }).ToList() },
                    { "eased", h.Value.Eased?.Select(k => (object)new List<object> { (double)k.Key, CurveToList(k.Value) }).ToList() },
                }) },
        };

        private static float[] Floats(object l)
        {
            var f = ((List<object>)l).Select(Convert.ToSingle).ToArray();
            if (f.Length != 3 && f.Length != 4 || f.Any(x => !Finite(x))) throw new FormatException("not an offset");
            return f;
        }

        private static bool Finite(float f) => !float.IsNaN(f) && !float.IsInfinity(f);
        private static float Within(float f, float max) => Finite(f) ? Mathf.Clamp(f, 0f, max) : 0f;

        private static void LoadEdits(Dictionary<string, object> d, Func<int, int?> idNow)
        {
            Func<string, string> rekey = key =>
            {
                int bar = key.IndexOf('|');
                var now = idNow(int.Parse(key.Substring(0, bar)));
                return now == null ? null : now + key.Substring(bar);
            };
            var edits = _edits.ToList();
            foreach (var x in d.GetList("edits").OfType<Dictionary<string, object>>())
            {
                var oci = idNow(x.GetInt("oci"));
                if (oci == null) continue;
                var e = new Edit
                {
                    Id = edits.Any(o => o.Id == x.GetString("id")) ? Guid.NewGuid().ToString("N").Substring(0, 8) : x.GetString("id"), Name = x.GetString("name") ?? "", Oci = oci.Value, Owner = SceneApi.FindOci(oci.Value), Start = x.GetFloat("start"), End = x.GetFloat("end"),
                    In = x.GetFloat("in"), Out = x.GetFloat("out"), Strength = x.GetFloat("strength", 1f), On = x.GetBool("on", true),
                };
                // a scene can be someone else's: the same limits as EditSet (no timeline is longer than a few hours)
                e.Start = Within(e.Start, 36000f);
                e.End = Mathf.Max(e.Start + 0.02f, Within(e.End, 36001f));
                e.In = Within(e.In, e.End - e.Start);
                e.Out = Within(e.Out, e.End - e.Start - e.In);
                e.Strength = Within(e.Strength, 2f);
                foreach (var p in x.GetObject("parts")) { var k = rekey(p.Key); if (k != null) e.Parts[k] = Floats(p.Value); }
                edits.Add(e);
            }
            var held = new Dictionary<string, Held>(_held);
            foreach (var h in d.GetObject("held"))
            {
                var key = rekey(h.Key);
                if (key == null || !(h.Value is Dictionary<string, object> v)) continue;
                var written = new SortedList<float, object>();
                foreach (List<object> k in v.GetList("written")) written[Convert.ToSingle(k[0])] = Unflat(Floats(k[1]));
                held[key] = new Held
                {
                    Base = v.GetList("base").Cast<List<object>>().GroupBy(k => Convert.ToSingle(k[0])).Select(g => g.First()).Select(k => new BaseKey
                    {
                        T = Convert.ToSingle(k[0]), V = Unflat(Floats(k[1])), Curve = k[2] is List<object> c ? ListToCurve(c) : AnimationCurve.Linear(0f, 0f, 1f, 1f),
                    }).ToList(),
                    Written = written,
                    Eased = v.TryGetValue("eased", out var el) && el is List<object> bent ? bent.OfType<List<object>>().GroupBy(k => Convert.ToSingle(k[0])).ToDictionary(g => g.Key, g => ListToCurve((List<object>)g.First()[1])) : null,
                };
            }
            _edits = edits;
            _held = held;
        }

        private sealed class EditSceneData : SceneCustomFunctionController
        {
            protected override void OnSceneSave()
            {
                DropDead();
                SetExtendedData(_edits.Count == 0 ? null : new PluginData { version = 1, data = new Dictionary<string, object> { { "json", Json.Serialize(SaveEdits()) } } });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                if (operation != SceneOperationKind.Import) { _edits = new List<Edit>(); _held = new Dictionary<string, Held>(); }
                try
                {
                    var d = GetExtendedData();
                    if (d?.data != null && d.data.TryGetValue("json", out var j) && j is string json && Json.Parse(json) is Dictionary<string, object> all)
                        LoadEdits(all, old => loadedItems.TryGetValue(old, out var oci) ? oci.objectInfo.dicKey : (int?)null);
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Edits on top not loaded: " + e); }
                EditsChanged();
            }
        }
    }
}
