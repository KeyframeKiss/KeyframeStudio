using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using HarmonyLib;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Library › Maps and › Backgrounds: every map Studio has (its own and mods'), with a picture of each, loaded into the
    /// scene with its options (sun, extras, where it sits); and the 2D backgrounds (UserData/bg) and frames
    /// (UserData/frame) behind and over the picture. Map pictures are taken from a standing view near the map's middle,
    /// without the characters, when a map is first loaded from here — or all at once on request (each map is loaded in
    /// turn, and the scene's own map comes back after). Every change is one undo step.
    /// </summary>
    internal sealed class MapLibrary : MonoBehaviour
    {
        private static MapLibrary _i;
        private static Studio.Studio S => Singleton<Studio.Studio>.Instance;
        private static Map M => Singleton<Map>.Instance;

        public static readonly string[] SunNames = { "Day", "Evening", "Night" };

        private static string PicFolder
        {
            get
            {
                var dir = Path.GetFullPath(Path.Combine(UserData.Path, "StudioEX/map-thumbs"));
                Directory.CreateDirectory(dir);
                return dir;
            }
        }
        private static string PicPath(int no) => Path.Combine(PicFolder, no.ToString(CultureInfo.InvariantCulture) + ".jpg");

        private void Awake() => _i = this;

        public static void Register(CommandRouter r)
        {
            r.Add("maps.catalog", a => Catalog());
            r.Add("maps.current", a => Current());
            r.Add("maps.set", a =>
            {
                int no = a.GetInt("no", -1);
                if (no >= 0 && !Info.Instance.dicMapLoadInfo.ContainsKey(no)) throw new BridgeException("Studio has no map " + no);
                if (M.isLoading) throw new BridgeException("A map is still loading");
                if (_batch != null) throw new BridgeException("Map pictures are being made: stop that first");
                var before = State.Now();
                if (no == M.no) return true; // already there: nothing to undo
                UndoStack.Push(new MapUndo(before, no < 0 ? "No map" : "Map: " + NameOf(no)));
                _i.StartCoroutine(_i.LoadThen(no, null, true));
                return true;
            });
            r.Add("maps.options", a =>
            {
                var before = State.Now();
                var next = before.Copy();
                if (a.Has("sun")) next.Sun = Mathf.Clamp(a.GetInt("sun"), 0, SunNames.Length - 1);
                if (a.Has("option")) next.Option = a.GetBool("option");
                var p = a.GetList("pos");
                if (p.Count >= 3) next.Pos = new Vector3(F(p[0]), F(p[1]), F(p[2]));
                var rt = a.GetList("rot");
                if (rt.Count >= 3) next.Rot = new Vector3(F(rt[0]), F(rt[1]), F(rt[2]));
                Apply(next);
                string key = "map|" + string.Join(",", a.Keys.OrderBy(k => k, StringComparer.Ordinal).ToArray());
                UndoStack.Push(new MapUndo(before, "Map settings", key));
                return Current();
            });
            // a new picture of the map loaded now: from the standing view, or from Studio's view as it is
            r.Add("maps.picture", a =>
            {
                int no = M.no;
                if (no < 0) throw new BridgeException("No map is loaded");
                if (!Picture(no, a.GetBool("fromView"))) throw new BridgeException("Couldn't take the picture");
                Broadcast(no, true);
                return true;
            });
            r.Add("maps.picturesAll", a =>
            {
                if (_batch != null) return BatchStatus();
                // {nos?: [...], all?}: those maps (or every one), else every map still without a picture
                var only = a.GetList("nos").Select(o => Convert.ToInt32(o, CultureInfo.InvariantCulture)).ToList();
                var todo = Info.Instance.dicMapLoadInfo.Keys.Where(n => only.Count > 0 ? only.Contains(n) : a.GetBool("all") || !File.Exists(PicPath(n))).OrderBy(n => n).ToList();
                if (todo.Count == 0) return BatchStatus();
                _cancel = false;
                _keepScene = false;
                _batch = _i.StartCoroutine(_i.Batch(todo));
                return BatchStatus();
            });
            r.Add("maps.picturesCancel", a => { _cancel = true; return BatchStatus(); });
            r.Add("maps.picturesStatus", a => BatchStatus());

            r.Add("bg.list", a => BgList(Kind(a)));
            r.Add("bg.set", a =>
            {
                string kind = Kind(a);
                string file = a.GetString("file") ?? "";
                if (file.Length > 0) file = SafeName(kind, file) ?? throw new BridgeException("That picture isn't in UserData/" + kind);
                string before = CurrentBg(kind);
                SetBg(kind, file);
                UndoStack.Push(new BgUndo(kind, before, kind == "bg" ? "Background" : "Frame"));
                return BgList(kind);
            });
            r.Add("bg.visible", a =>
            {
                var c = BgCtrl();
                if (c == null) throw new BridgeException("Studio is still starting");
                c.isVisible = a.GetBool("on", !c.isVisible);
                return BgList("bg");
            });
            // a picture from anywhere, copied into UserData/bg or /frame (never over another file)
            r.Add("bg.add", a =>
            {
                string kind = Kind(a);
                string path = a.GetString("path") ?? "";
                if (!Path.IsPathRooted(path) || path.StartsWith(@"\\", StringComparison.Ordinal) || path.StartsWith("//", StringComparison.Ordinal)) throw new BridgeException("Pick a picture on this PC");
                string ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext != ".png" && ext != ".jpg" && ext != ".jpeg") throw new BridgeException("Use a PNG or JPG picture");
                var fi = new FileInfo(path);
                if (!fi.Exists) throw new BridgeException("That file isn't there any more");
                if (fi.Length > 64L * 1024 * 1024) throw new BridgeException("That picture is over 64 MB");
                var dir = Dir(kind);
                string stem = Path.GetFileNameWithoutExtension(path), dest = Path.Combine(dir, stem + ext);
                for (int n = 2; File.Exists(dest); n++) dest = Path.Combine(dir, stem + " (" + n + ")" + ext);
                File.Copy(path, dest, false);
                var r2 = BgList(kind);
                r2["added"] = Path.GetFileName(dest);
                return r2;
            });
        }

        private static float F(object o) { try { return Convert.ToSingle(o, CultureInfo.InvariantCulture); } catch { return 0f; } }

        private static string NameOf(int no) => Info.Instance.dicMapLoadInfo.TryGetValue(no, out var i) ? i.name : "#" + no;

        private static void Broadcast(int no, bool ok) =>
            StudioBridgePlugin.Instance?.Broadcast("maps.picture", new Dictionary<string, object> { { "no", no }, { "ok", ok }, { "queued", _queued } });

        private static object Catalog()
        {
            var have = new HashSet<string>(Directory.GetFiles(PicFolder, "*.jpg").Select(Path.GetFileNameWithoutExtension));
            var items = Info.Instance.dicMapLoadInfo.OrderBy(kv => kv.Key).Select(kv =>
            {
                var d = new Dictionary<string, object> { { "no", kv.Key }, { "name", kv.Value.name }, { "thumb", have.Contains(kv.Key.ToString(CultureInfo.InvariantCulture)) ? 1 : 0 } };
                string en = Translation.Get(kv.Value.name, false, "Map");
                if (en != null && en != kv.Value.name) d["nameEn"] = en;
                return (object)d;
            }).ToList();
            return new Dictionary<string, object> { { "folder", PicFolder }, { "items", items }, { "current", Current() }, { "batch", BatchStatus() } };
        }

        // ------------------------------------------------------------------ the map now, and setting it

        private sealed class State
        {
            public int No, Sun;
            public bool Option;
            public Vector3 Pos, Rot;
            public State Copy() => (State)MemberwiseClone();
            public static State Now()
            {
                var si = S.sceneInfo;
                return new State { No = M.no, Sun = si.sunLightType, Option = si.mapOption, Pos = si.caMap.pos, Rot = si.caMap.rot };
            }
        }

        private static Dictionary<string, object> Current()
        {
            var si = S?.sceneInfo;
            if (si == null) return new Dictionary<string, object> { { "no", -1 } };
            int no = M.no;
            return new Dictionary<string, object>
            {
                { "no", no }, { "name", no >= 0 ? NameOf(no) : "" }, { "loading", M.isLoading },
                { "hasSun", no >= 0 && M.isSunLightInfo }, { "sun", si.sunLightType }, { "suns", SunNames.Cast<object>().ToList() },
                { "hasOption", no >= 0 && M.isOption }, { "option", si.mapOption },
                { "pos", V(si.caMap.pos) }, { "rot", V(si.caMap.rot) },
            };
        }

        private static List<object> V(Vector3 v) => new List<object> { Math.Round(v.x, 4), Math.Round(v.y, 4), Math.Round(v.z, 4) };

        /// <summary>The map's options as given (the map itself is already the right one).</summary>
        private static void Apply(State s)
        {
            var si = S.sceneInfo;
            var mc = Singleton<MapCtrl>.Instance;
            if (s.Sun != si.sunLightType && M.isSunLightInfo)
            {
                // Studio's own button: it sets the scene's value and the map's light
                try { AccessTools.Method(typeof(MapCtrl), "OnClickSunLightType").Invoke(mc, new object[] { s.Sun }); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("Map sun: " + e.Message); si.sunLightType = s.Sun; }
            }
            if (s.Option != si.mapOption)
            {
                si.mapOption = s.Option;
                M.visibleOption = s.Option;
            }
            si.caMap.pos = s.Pos;
            si.caMap.rot = s.Rot;
            if (M.mapRoot != null)
            {
                M.mapRoot.transform.localPosition = s.Pos;
                M.mapRoot.transform.localRotation = Quaternion.Euler(s.Rot);
            }
            try { AccessTools.Method(typeof(MapCtrl), "UpdateUI")?.Invoke(mc, null); } catch { /* the panel isn't open */ }
        }

        /// <summary>Load a map (-1: none), wait for it, then its options (when given) and a first picture (when there's none).</summary>
        private IEnumerator LoadThen(int no, State options, bool picture)
        {
            if (M.no != no)
            {
                S.AddMap(no, false, false, true);
                yield return null;
                float t0 = Time.realtimeSinceStartup;
                while ((M.isLoading || M.no != no) && Time.realtimeSinceStartup - t0 < 120f) yield return null;
                yield return null;
                yield return null;
            }
            if (options != null) { options.No = no; Apply(options); }
            if (picture && no >= 0 && !File.Exists(PicPath(no)))
            {
                yield return new WaitForEndOfFrame();
                Broadcast(no, Picture(no, false));
            }
            StudioBridgePlugin.Instance?.Broadcast("maps.changed", Current());
        }

        private sealed class MapUndo : IUndoEntry
        {
            private readonly State _s;
            private readonly string _key;
            public MapUndo(State s, string label, string key = null) { _s = s; Label = label; _key = key; }
            public string Label { get; }
            public bool Absorbs(IUndoEntry newer) => _key != null && newer is MapUndo n && n._key == _key;
            public IUndoEntry Restore()
            {
                var now = State.Now();
                if (_s.No == now.No) Apply(_s);
                else _i.StartCoroutine(_i.LoadThen(_s.No, _s.Copy(), false));
                StudioBridgePlugin.Instance?.Broadcast("maps.changed", Current());
                return new MapUndo(now, Label, _key == null ? null : _key + "|undo");
            }
        }

        // ------------------------------------------------------------------ pictures

        /// <summary>
        /// The map without the characters: from a standing view a few metres back from its middle (or from Studio's view),
        /// with its sky and light. UserData/StudioEX/map-thumbs/&lt;no&gt;.jpg.
        /// </summary>
        private static bool Picture(int no, bool fromView)
        {
            var main = Camera.main;
            if (main == null) return false;
            const int W = 384, H = 216;
            var go = new GameObject("KF map picture") { hideFlags = HideFlags.HideAndDontSave };
            var rt = RenderTexture.GetTemporary(W, H, 24);
            var prevActive = RenderTexture.active;
            Texture2D tex = null;
            var hidden = new List<Renderer>();
            try
            {
                var cam = go.AddComponent<Camera>();
                cam.CopyFrom(main);
                cam.enabled = false;
                int chara = 0;
                foreach (var l in new[] { "Chara", "Character", "UI", "Studio/Col", "Studio/Select" })
                {
                    int n = LayerMask.NameToLayer(l);
                    if (n >= 0) chara |= 1 << n;
                }
                cam.cullingMask = main.cullingMask & ~chara;
                if (!fromView)
                {
                    // from the map's middle at head height, step back the way with the most room (walls stop a ray;
                    // a map without colliders gives the full distance) and look at the middle
                    var root = M.mapRoot != null ? M.mapRoot.transform : null;
                    var target = (root != null ? root.position : Vector3.zero) + Vector3.up * 1.2f;
                    float yaw = root != null ? root.eulerAngles.y : 0f;
                    Vector3 best = Quaternion.Euler(0f, yaw, 0f) * Vector3.back;
                    float room = -1f;
                    for (int k = 0; k < 8; k++)
                    {
                        var dir = Quaternion.Euler(-8f, yaw + 180f + k * 45f, 0f) * Vector3.forward;
                        float free = Physics.Raycast(target, dir, out var hit, 6f, ~chara, QueryTriggerInteraction.Ignore) ? hit.distance : 6f;
                        if (free > room + 0.25f) { room = free; best = dir; }
                    }
                    cam.transform.position = target + best * Mathf.Clamp(room - 0.35f, 0.8f, 5f);
                    cam.transform.rotation = Quaternion.LookRotation(target - cam.transform.position);
                    cam.fieldOfView = 62f;
                    cam.nearClipPlane = 0.05f;
                    cam.farClipPlane = Mathf.Max(main.farClipPlane, 500f);
                }
                cam.aspect = (float)W / H;
                cam.targetTexture = rt;
                // the scene's own things (characters, items, lights' helpers) out of the picture for this one frame
                foreach (var r in SceneRenderers()) if (r.enabled) { r.enabled = false; hidden.Add(r); }
                cam.Render();
                RenderTexture.active = rt;
                tex = new Texture2D(W, H, TextureFormat.RGB24, false);
                tex.ReadPixels(new Rect(0, 0, W, H), 0, 0);
                tex.Apply();
                File.WriteAllBytes(PicPath(no), tex.EncodeToJPG(82));
                return true;
            }
            catch (Exception e)
            {
                StudioBridgePlugin.Logger.LogWarning("Map picture " + no + ": " + e.Message);
                return false;
            }
            finally
            {
                foreach (var r in hidden) if (r != null) r.enabled = true;
                RenderTexture.active = prevActive;
                RenderTexture.ReleaseTemporary(rt);
                if (tex != null) Destroy(tex);
                Destroy(go);
            }
        }

        /// <summary>Every renderer of the scene's objects (characters, items, folders' contents, lights).</summary>
        private static IEnumerable<Renderer> SceneRenderers()
        {
            foreach (var oci in S.dicObjectCtrl.Values)
            {
                GameObject root = null;
                if (oci is OCIChar c) root = c.charInfo != null ? c.charInfo.gameObject : null;
                else if (oci is OCIItem it) root = it.objectItem;
                else if (oci is OCIFolder f) root = f.objectItem;
                else if (oci is OCILight l) root = l.objectLight;
                else if (oci is OCIRoute rt) root = rt.objectItem;
                if (root == null) continue;
                foreach (var r in root.GetComponentsInChildren<Renderer>(false)) yield return r;
            }
        }

        private static Coroutine _batch;
        private static bool _cancel;
        /// <summary>Another scene came in during the batch: stop, and don't put the old scene's map back into it.</summary>
        private static bool _keepScene;

        /// <summary>A scene is loading or new: a running batch stops where it is.</summary>
        public static void SceneReset()
        {
            if (_batch == null) return;
            _cancel = true;
            _keepScene = true;
        }

        /// <summary>One step of a map load; a failure ends it (logged) instead of the whole batch.</summary>
        private static bool Step(IEnumerator e)
        {
            try { return e.MoveNext(); }
            catch (Exception ex) { StudioBridgePlugin.Logger.LogWarning("Map pictures: " + ex.Message); return false; }
        }
        private static int _queued, _done;

        private static Dictionary<string, object> BatchStatus() => new Dictionary<string, object> { { "running", _batch != null }, { "queued", _queued }, { "done", _done } };

        /// <summary>Every map in turn: loaded, pictured, then the scene's own map and its settings come back.</summary>
        private IEnumerator Batch(List<int> todo)
        {
            var back = State.Now();
            _queued = todo.Count;
            _done = 0;
            try
            {
                foreach (var no in todo)
                {
                    if (_cancel) break;
                    // the timeline playing or a render: wait (a render must not see maps change)
                    while ((TimelineApi.Playing() || Time.captureFramerate > 0 || AudioTrack.Silenced) && !_cancel) yield return null;
                    var load = LoadThen(no, null, false);
                    while (Step(load)) yield return load.Current;
                    yield return new WaitForEndOfFrame();
                    bool ok = M.no == no && Picture(no, false);
                    _queued--;
                    _done++;
                    Broadcast(no, ok);
                }
            }
            finally
            {
                _queued = 0;
            }
            if (!_keepScene)
            {
                var restore = LoadThen(back.No, back, false);
                while (Step(restore)) yield return restore.Current;
            }
            _batch = null;
            StudioBridgePlugin.Instance?.Broadcast("maps.picture", new Dictionary<string, object> { { "no", -1 }, { "ok", true }, { "queued", 0 }, { "finished", true } });
        }

        // ------------------------------------------------------------------ backgrounds and frames

        private static string Kind(Dictionary<string, object> a)
        {
            string k = a.GetString("kind") ?? "bg";
            if (k != "bg" && k != "frame") throw new BridgeException("Unknown kind: " + k);
            return k;
        }

        private static string Dir(string kind)
        {
            var d = Path.GetFullPath(UserData.Create(kind));
            Directory.CreateDirectory(d);
            return d;
        }

        private static IEnumerable<string> Files(string kind) =>
            Directory.GetFiles(Dir(kind)).Where(f => { var e = Path.GetExtension(f).ToLowerInvariant(); return e == ".png" || e == ".jpg" || e == ".jpeg"; }).OrderBy(f => f, StringComparer.OrdinalIgnoreCase);

        /// <summary>The file's own name when it's one of the pictures in that folder (nothing else: no paths).</summary>
        private static string SafeName(string kind, string file)
        {
            string name = Path.GetFileName(file ?? "");
            return Files(kind).Select(Path.GetFileName).FirstOrDefault(f => string.Equals(f, name, StringComparison.OrdinalIgnoreCase));
        }

        private static BackgroundCtrl BgCtrl() => S != null ? Traverse.Create(S).Field("m_BackgroundCtrl").GetValue<BackgroundCtrl>() : null;

        private static string CurrentBg(string kind) => (kind == "bg" ? S.sceneInfo.background : S.sceneInfo.frame) ?? "";

        private static void SetBg(string kind, string file)
        {
            if (kind == "bg")
            {
                var c = BgCtrl() ?? throw new BridgeException("Studio is still starting");
                if (file.Length == 0)
                {
                    c.Load("");
                    S.sceneInfo.background = "";
                }
                else if (!c.Load(file)) throw new BridgeException("Studio couldn't load that picture");
                if (file.Length > 0)
                {
                    S.sceneInfo.background = file;
                    c.isVisible = true; // picked: shown (Studio's own switch could be off)
                }
            }
            else
            {
                var f = S.frameCtrl ?? throw new BridgeException("Studio is still starting");
                if (file.Length == 0) { f.Release(); S.sceneInfo.frame = ""; }
                else if (!f.Load(file)) throw new BridgeException("Studio couldn't load that frame");
                else S.sceneInfo.frame = file;
            }
            StudioBridgePlugin.Instance?.Broadcast("bg.changed", new Dictionary<string, object> { { "kind", kind } });
        }

        private static Dictionary<string, object> BgList(string kind)
        {
            var dir = Dir(kind);
            var c = kind == "bg" ? BgCtrl() : null;
            return new Dictionary<string, object>
            {
                { "kind", kind }, { "folder", dir }, { "current", CurrentBg(kind) },
                { "visible", c == null || c.isVisible },
                { "files", Files(kind).Take(2000).Select(f => (object)new Dictionary<string, object> { { "file", Path.GetFileName(f) }, { "size", new FileInfo(f).Length } }).ToList() },
            };
        }

        private sealed class BgUndo : IUndoEntry
        {
            private readonly string _kind, _file;
            public BgUndo(string kind, string file, string label) { _kind = kind; _file = file; Label = label; }
            public string Label { get; }
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                string now = CurrentBg(_kind);
                try { SetBg(_kind, SafeName(_kind, _file) ?? ""); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Undo " + Label + ": " + e.Message); }
                return new BgUndo(_kind, now, Label);
            }
        }
    }
}
