using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using BepInEx.Bootstrap;
using ExtensibleSaveFormat;
using HarmonyLib;
using KKAPI.Studio.SaveLoad;
using KKAPI.Utilities;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Projectors (light / shadow shapes cast onto characters and the set) and lights that keep aiming at a
    /// character. A projector lives on a Studio folder, so it's moved and rotated with Studio's own handles,
    /// animated like any object, and deleted like one. Both are saved with the scene and undoable.
    /// LightManager (when installed) does the aiming at a character's body in its own saved format.
    /// </summary>
    internal static class LightsApi
    {
        private const string LightManagerGuid = "keelhauled.lightmanager";
        public static readonly string[] Shapes = { "circle", "ring", "heart", "star", "blinds", "window", "leaves", "caustics" };
        public static readonly string[] Modes = { "light", "shadow", "paint" };

        public static void Register(CommandRouter r)
        {
            r.Add("proj.list", a => List());
            r.Add("proj.add", Add);
            r.Add("proj.set", SetProj);
            // takes a projector off (its folder too, unless other things were put in it); undoable
            r.Add("proj.remove", a =>
            {
                var f = SceneApi.FindOci(a.GetInt("id", -1)) as OCIFolder;
                var p = f != null ? ProjectorOf(f) : null;
                if (p == null) throw new BridgeException("That projector is gone");
                UndoStack.Push(new ProjAddUndo(f, p.Data.Copy(), "Remove projector").Restore());
                return List();
            });
            // shader debug view: 0 off, 1 solid, 2 projected uv, 3 distance, 4 facing
            r.Add("proj.debug", a => { foreach (var kv in ProjectorFolders()) ProjectorOf(kv.Value).Debug(a.GetFloat("mode")); return true; });
            r.Add("aim.list", a => AimList());
            r.Add("aim.set", SetAim);
            r.Add("light.charaList", a => CharaLightList());
            r.Add("light.lightsChara", SetLightsChara);
            r.Add("light.fx", SetLightFxCmd);
            if (TimelineApi.Available)
            {
                try { RegisterTracks(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Projectors can't be animated (Timeline): " + e.Message); }
            }
            try { RegisterSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Projectors / aimed lights won't be saved with scenes (KKAPI): " + e.Message); }
        }

        private static Studio.Studio S => Singleton<Studio.Studio>.Instance;
        /// <summary>The scene's objects; none while Studio is still starting (so the lists come back empty, not failing).</summary>
        private static Dictionary<int, ObjectCtrlInfo> Objs => S?.dicObjectCtrl ?? new Dictionary<int, ObjectCtrlInfo>();

        // ================================================================== projectors

        internal sealed class ProjData
        {
            public string Shape = "circle", Mode = "light", Target = "all";
            public float[] Color = { 1f, 0.85f, 0.6f, 0.8f };
            public float Angle = 30f, Range = 12f, Soft = 0.3f, Falloff = 0.4f, Count = 6f, Spin = 0f;
            /// <summary>How fast a moving shape (caustics) moves.</summary>
            public float Speed = 1f;
            /// <summary>Caustics: 0 = straight lines … 1 = wavy, curling lines.</summary>
            public float Curve = 0.5f;
            /// <summary>The look that placed it ("": the user's own). The next look replaces these; changing one makes it the user's.</summary>
            public string Look = "";
            /// <summary>Its colour: one (solid), from Colour to Colour2 (gradient), or every hue (rainbow).</summary>
            public string Fill = "solid";
            public float[] Color2 = { 0.4f, 0.6f, 1f, 1f };
            /// <summary>Which way a gradient or rainbow runs: across (at FillAngle), out from the middle, or around the centre.</summary>
            public string FillStyle = "across";
            public float FillAngle = 0f;
            /// <summary>A rainbow cycling through its colours (turns a second; 0 = still).</summary>
            public float HueSpeed = 0f;
            /// <summary>A gradient's colours, 2 to 6: r, g, b and where along it (0..1). None: Colour → Colour2.</summary>
            public List<float[]> Stops = new List<float[]>();
            /// <summary>Where a gradient or rainbow is centred (-1..1 of the shape across and up).</summary>
            public float CenterX, CenterY;

            /// <summary>The gradient's stops as drawn: its own, else Colour at the start and Colour2 at the end.</summary>
            public List<float[]> StopsNow() => Stops.Count >= 2 ? Stops : new List<float[]>
            {
                new[] { Color[0], Color[1], Color[2], 0f }, new[] { Color2[0], Color2[1], Color2[2], 1f },
            };

            public static readonly string[] Fills = { "solid", "gradient", "rainbow" };
            public static readonly string[] FillStyles = { "across", "middle", "around" };

            public ProjData Copy()
            {
                var d = (ProjData)MemberwiseClone();
                d.Color = (float[])Color.Clone();
                d.Color2 = (float[])Color2.Clone();
                d.Stops = Stops.Select(s => (float[])s.Clone()).ToList();
                return d;
            }

            public Dictionary<string, object> Wire() => new Dictionary<string, object>
            {
                { "shape", Shape }, { "mode", Mode }, { "target", Target },
                { "color", Color.Select(x => (object)(double)x).ToList() },
                { "angle", (double)Angle }, { "range", (double)Range }, { "soft", (double)Soft }, { "falloff", (double)Falloff },
                { "count", (double)Count }, { "spin", (double)Spin }, { "speed", (double)Speed }, { "curve", (double)Curve }, { "look", Look },
                { "fill", Fill }, { "color2", Color2.Select(x => (object)(double)x).ToList() }, { "fillStyle", FillStyle },
                { "fillAngle", (double)FillAngle }, { "hueSpeed", (double)HueSpeed },
                { "stops", StopsNow().Select(s => (object)s.Select(x => (object)(double)x).ToList()).ToList() },
                { "centerX", (double)CenterX }, { "centerY", (double)CenterY },
            };

            public void Read(Dictionary<string, object> v)
            {
                float F(string k, float cur, float lo, float hi) => v.ContainsKey(k) ? Mathf.Clamp(Convert.ToSingle(v[k], CultureInfo.InvariantCulture), lo, hi) : cur;
                if (v.ContainsKey("shape")) Shape = Shapes.Contains(Convert.ToString(v["shape"])) ? Convert.ToString(v["shape"]) : throw new BridgeException("Unknown shape");
                if (v.ContainsKey("mode")) Mode = Modes.Contains(Convert.ToString(v["mode"])) ? Convert.ToString(v["mode"]) : throw new BridgeException("Unknown mode");
                if (v.ContainsKey("target")) Target = new[] { "all", "chars", "set" }.Contains(Convert.ToString(v["target"])) ? Convert.ToString(v["target"]) : throw new BridgeException("Unknown target");
                if (v.ContainsKey("color") && v["color"] is List<object> c && c.Count >= 3)
                    Color = Enumerable.Range(0, 4).Select(i => i < c.Count ? Convert.ToSingle(c[i], CultureInfo.InvariantCulture) : Color[i]).ToArray();
                Angle = F("angle", Angle, 2, 120);
                Range = F("range", Range, 0.5f, 100);
                Soft = F("soft", Soft, 0, 1);
                Falloff = F("falloff", Falloff, 0, 1);
                Count = F("count", Count, 2, 24);
                Spin = F("spin", Spin, -360, 360);
                Speed = F("speed", Speed, 0, 5);
                Curve = F("curve", Curve, 0, 1);
                if (v.ContainsKey("fill")) Fill = Fills.Contains(Convert.ToString(v["fill"])) ? Convert.ToString(v["fill"]) : throw new BridgeException("Unknown fill");
                if (v.ContainsKey("fillStyle")) FillStyle = FillStyles.Contains(Convert.ToString(v["fillStyle"])) ? Convert.ToString(v["fillStyle"]) : throw new BridgeException("Unknown fill style");
                if (v.ContainsKey("color2") && v["color2"] is List<object> c2 && c2.Count >= 3)
                    Color2 = Enumerable.Range(0, 4).Select(i => i < c2.Count ? Convert.ToSingle(c2[i], CultureInfo.InvariantCulture) : Color2[i]).ToArray();
                FillAngle = F("fillAngle", FillAngle, -360, 360);
                HueSpeed = F("hueSpeed", HueSpeed, -2, 2);
                CenterX = F("centerX", CenterX, -1, 1);
                CenterY = F("centerY", CenterY, -1, 1);
                if (v.ContainsKey("stops") && v["stops"] is List<object> sl)
                {
                    var stops = new List<float[]>();
                    foreach (var o in sl.Take(6))
                    {
                        if (!(o is List<object> s) || s.Count < 4) continue;
                        var st = s.Take(4).Select(x => Convert.ToSingle(x, CultureInfo.InvariantCulture)).ToArray();
                        if (st.Any(x => float.IsNaN(x) || float.IsInfinity(x))) continue;
                        for (int i = 0; i < 4; i++) st[i] = Mathf.Clamp01(st[i]);
                        stops.Add(st);
                    }
                    if (stops.Count == 1) throw new BridgeException("A gradient needs at least two colours");
                    Stops = stops.OrderBy(s => s[3]).ToList();
                }
                if (v.ContainsKey("look")) { string lk = Convert.ToString(v["look"]) ?? ""; Look = lk.Length > 200 ? lk.Substring(0, 200) : lk; }
            }
        }

        /// <summary>The projector on a folder's object (a child, so the folder's own transform stays Studio's).</summary>
        internal sealed class KfProjector : MonoBehaviour
        {
            public ProjData Data = new ProjData();
            public OCIFolder Folder;
            public string Id = Guid.NewGuid().ToString("N");
            private Projector _p;
            private Material _m;
            // each projector its own stencil bit (the top four), so overlapping projectors each still apply once: the
            // first bit no live projector holds (only a fifth one at once has to share)
            private static readonly List<KfProjector> Live = new List<KfProjector>();
            private static int _spare;
            private int _stencil;

            private void Awake()
            {
                Live.RemoveAll(x => x == null);
                _stencil = new[] { 128, 64, 32, 16 }.FirstOrDefault(b => !Live.Any(x => x._stencil == b));
                if (_stencil == 0) _stencil = 128 >> (_spare++ % 4);
                Live.Add(this);
                _p = gameObject.AddComponent<Projector>();
                _p.nearClipPlane = 0.05f;
                try
                {
                    _m = new Material(FxApi.GetShader("Projector")) { hideFlags = HideFlags.DontSave };
                    _p.material = _m;
                    Apply();
                }
                catch (Exception e)
                {
                    _p.enabled = false;
                    StudioBridgePlugin.Logger.LogWarning("Projector can't draw: " + e.Message);
                }
            }

            private void OnDestroy()
            {
                Live.Remove(this);
                if (_m != null) Destroy(_m);
            }

            // Studio folders don't hide anything themselves: follow the folder's eye in the scene list
            private void LateUpdate()
            {
                if (_p == null || _m == null) return;
                bool on = Folder?.treeNodeObject == null || Folder.treeNodeObject.visible;
                if (_p.enabled != on) _p.enabled = on;
                if (on)
                {
                    _m.SetVector("_KfProjDir", transform.forward);
                    // moving shapes (caustics) and cycling rainbows by the air's clock: the same at any moment of the
                    // timeline, renders too
                    if (Data.Shape == "caustics" || (Data.Fill == "rainbow" && Data.HueSpeed != 0f)) _m.SetFloat("_KfTime", Atmos.ClockNow());
                }
                // Unity skips projectors on layers the camera doesn't draw, and Studio's camera leaves out Default
                var cam = Camera.main;
                if (cam != null && (cam.cullingMask & (1 << gameObject.layer)) == 0)
                    for (int i = 0; i < 32; i++)
                        if ((cam.cullingMask & (1 << i)) != 0 && i != 10) { gameObject.layer = i; break; }
            }

            public Dictionary<string, object> Diag() => new Dictionary<string, object>
            {
                { "active", isActiveAndEnabled }, { "projector", _p != null && _p.isActiveAndEnabled },
                { "pos", new List<object> { (double)transform.position.x, (double)transform.position.y, (double)transform.position.z } },
                { "fwd", new List<object> { (double)transform.forward.x, (double)transform.forward.y, (double)transform.forward.z } },
                { "shader", _m != null && _m.shader != null ? _m.shader.name + (_m.shader.isSupported ? "" : " (unsupported)") : "none" },
                { "layer", gameObject.layer },
            };

            public void Debug(float mode)
            {
                if (_m == null) return;
                _m.SetFloat("_KfDebug", mode);
                if (mode > 0.5) { _m.SetFloat("_SrcBlend", (float)UnityEngine.Rendering.BlendMode.One); _m.SetFloat("_DstBlend", (float)UnityEngine.Rendering.BlendMode.Zero); }
                else Apply();
            }

            public void Apply()
            {
                if (_p == null || _m == null) return;
                // the beam a little wider than the shape (more the softer it is), and the shape drawn smaller by the same
                // amount: the same size where it lands, with room for its soft edge to fade out inside the beam's square
                float tanHalf = Mathf.Tan(Mathf.Clamp(Data.Angle, 2f, 120f) * 0.5f * Mathf.Deg2Rad);
                float fit = Mathf.Max(1f, (0.93f + Mathf.Clamp01(Data.Soft) * 0.5f) / 0.86f);
                float fov = Mathf.Min(170f, 2f * Mathf.Atan(tanHalf * fit) * Mathf.Rad2Deg);
                _p.fieldOfView = fov;
                _m.SetFloat("_KfFit", Mathf.Tan(fov * 0.5f * Mathf.Deg2Rad) / tanHalf);
                _p.farClipPlane = Data.Range;
                _p.aspectRatio = 1;
                // characters are on layer 10
                _p.ignoreLayers = Data.Target == "chars" ? ~(1 << 10) : Data.Target == "set" ? 1 << 10 : 0;
                _m.SetColor("_KfColor", new Color(Data.Color[0], Data.Color[1], Data.Color[2], Data.Color[3]));
                _m.SetFloat("_KfStencil", _stencil);
                _m.SetFloat("_KfShape", Array.IndexOf(Shapes, Data.Shape));
                _m.SetFloat("_KfSoft", Data.Soft);
                _m.SetFloat("_KfFalloff", Data.Falloff);
                _m.SetFloat("_KfCount", Data.Count);
                _m.SetFloat("_KfSpin", Data.Spin * Mathf.Deg2Rad);
                _m.SetFloat("_KfSpeed", Data.Speed);
                _m.SetFloat("_KfCurve", Data.Curve);
                _m.SetFloat("_KfFill", Array.IndexOf(ProjData.Fills, Data.Fill));
                _m.SetFloat("_KfFillStyle", Array.IndexOf(ProjData.FillStyles, Data.FillStyle));
                _m.SetFloat("_KfFillAngle", Data.FillAngle * Mathf.Deg2Rad);
                _m.SetFloat("_KfHueSpeed", Data.HueSpeed);
                _m.SetColor("_KfColor2", new Color(Data.Color2[0], Data.Color2[1], Data.Color2[2], 1f));
                // the gradient's stops, always six (the shader's array keeps the size it's first given)
                var stops = Data.StopsNow();
                var arr = new List<Vector4>(6);
                for (int i = 0; i < 6; i++)
                {
                    var s = stops[Mathf.Min(i, stops.Count - 1)];
                    arr.Add(new Vector4(s[0], s[1], s[2], i < stops.Count ? s[3] : 1f));
                }
                _m.SetVectorArray("_KfStops", arr);
                _m.SetFloat("_KfStopCount", stops.Count);
                _m.SetVector("_KfCenter", new Vector4(Data.CenterX, Data.CenterY, 0f, 0f));
                bool mul = Data.Mode == "shadow";
                _m.SetFloat("_KfMul", mul ? 1 : 0);
                _m.SetFloat("_KfPaint", Data.Mode == "paint" ? 1 : 0);
                // caustics as light: multiplied in at twice (darker between the lines, brighter on them), so they show on
                // a bright floor as well as a dark one
                bool x2 = Data.Shape == "caustics" && Data.Mode == "light";
                _m.SetFloat("_KfX2", x2 ? 1 : 0);
                if (x2)
                {
                    _m.SetFloat("_SrcBlend", (float)UnityEngine.Rendering.BlendMode.DstColor);
                    _m.SetFloat("_DstBlend", (float)UnityEngine.Rendering.BlendMode.SrcColor);
                    return;
                }
                // light: add; shadow: multiply; paint: alpha blend
                _m.SetFloat("_SrcBlend", (float)(mul ? UnityEngine.Rendering.BlendMode.DstColor : Data.Mode == "paint" ? UnityEngine.Rendering.BlendMode.SrcAlpha : UnityEngine.Rendering.BlendMode.One));
                _m.SetFloat("_DstBlend", (float)(mul ? UnityEngine.Rendering.BlendMode.Zero : Data.Mode == "paint" ? UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha : UnityEngine.Rendering.BlendMode.One));
            }
        }

        /// <summary>A projector folder (with nothing else in it) taken away as an undoable step; false when it isn't one.</summary>
        internal static bool RemoveProjectorUndoable(OCIFolder f)
        {
            var p = ProjectorOf(f);
            if (p == null || (f.treeNodeObject != null && f.treeNodeObject.child.Count > 0)) return false;
            UndoStack.Push(new ProjAddUndo(f, p.Data.Copy(), "Remove projector").Restore());
            return true;
        }

        private static KfProjector ProjectorOf(OCIFolder f)
        {
            if (f?.objectItem == null) return null;
            // folders inside this one are children too: the projector is a direct child carrying KfProjector
            var t = f.objectItem.transform;
            for (int i = 0; i < t.childCount; i++)
            {
                var p = t.GetChild(i).GetComponent<KfProjector>();
                if (p != null) return p;
            }
            return null;
        }

        private static KfProjector ProjectorById(string id) =>
            ProjectorFolders().Select(kv => ProjectorOf(kv.Value)).FirstOrDefault(p => p != null && p.Id == id);

        private static KfProjector Attach(OCIFolder f, ProjData d, string id = null)
        {
            var existing = ProjectorOf(f);
            if (existing != null) { existing.Data = d.Copy(); existing.Apply(); return existing; }
            var go = new GameObject("KF Projector");
            go.transform.SetParent(f.objectItem.transform, false);
            var p = go.AddComponent<KfProjector>();
            p.Folder = f;
            if (id != null) p.Id = id;
            p.Data = d.Copy();
            p.Apply();
            return p;
        }

        private static IEnumerable<KeyValuePair<int, OCIFolder>> ProjectorFolders() =>
            Objs.Where(kv => kv.Value is OCIFolder f && ProjectorOf(f) != null).Select(kv => new KeyValuePair<int, OCIFolder>(kv.Key, (OCIFolder)kv.Value));

        private static object List() => new Dictionary<string, object>
        {
            { "items", ProjectorFolders().Select(kv => (object)new Dictionary<string, object>
                {
                    { "id", kv.Key }, { "name", kv.Value.name },
                    { "visible", kv.Value.treeNodeObject != null && kv.Value.treeNodeObject.visible },
                    { "values", ProjectorOf(kv.Value).Data.Wire() },
                    { "diag", ProjectorOf(kv.Value).Diag() },
                }).ToList() },
            { "shapes", Shapes.Cast<object>().ToList() },
            { "modes", Modes.Cast<object>().ToList() },
        };

        // ------------------------------------------------------------------ for looks: relative to a character

        /// <summary>Projectors in the scene, positioned relative to <paramref name="anchor"/> (or the world when null).</summary>
        public static List<object> CaptureProjectors(Transform anchor)
        {
            var list = new List<object>();
            foreach (var kv in ProjectorFolders())
            {
                var t = kv.Value.objectItem.transform;
                var pos = anchor != null ? Quaternion.Inverse(Yaw(anchor)) * (t.position - anchor.position) : t.position;
                var rot = anchor != null ? Quaternion.Inverse(Yaw(anchor)) * t.rotation : t.rotation;
                var vals = ProjectorOf(kv.Value).Data.Wire();
                vals["look"] = ""; // set to the look's own name when it's applied
                list.Add(new Dictionary<string, object>
                {
                    { "values", vals }, { "visible", kv.Value.treeNodeObject == null || kv.Value.treeNodeObject.visible },
                    { "pos", new List<object> { (double)pos.x, (double)pos.y, (double)pos.z } }, { "rot", new List<object> { (double)rot.eulerAngles.x, (double)rot.eulerAngles.y, (double)rot.eulerAngles.z } },
                    { "relative", anchor != null },
                });
            }
            return list;
        }

        /// <summary>Same settings and (within a centimetre / half a degree) the same place.</summary>
        private static bool SameProjector(Dictionary<string, object> a, Dictionary<string, object> b)
        {
            // the values without the look's name (older looks don't have it)
            string Vals(Dictionary<string, object> d) => d.GetObject("values") is Dictionary<string, object> v ? Json.Serialize(v.Where(x => x.Key != "look").OrderBy(x => x.Key, StringComparer.Ordinal).ToDictionary(x => x.Key, x => x.Value)) : "";
            if (Vals(a) != Vals(b)) return false;
            float[] V(Dictionary<string, object> d, string k) => ((List<object>)d[k]).Select(x => Convert.ToSingle(x, CultureInfo.InvariantCulture)).ToArray();
            var pa = V(a, "pos"); var pb = V(b, "pos");
            var ra = Quaternion.Euler(V(a, "rot")[0], V(a, "rot")[1], V(a, "rot")[2]);
            var rb = Quaternion.Euler(V(b, "rot")[0], V(b, "rot")[1], V(b, "rot")[2]);
            return Vector3.Distance(new Vector3(pa[0], pa[1], pa[2]), new Vector3(pb[0], pb[1], pb[2])) < 0.01f && Quaternion.Angle(ra, rb) < 0.5f;
        }

        private static Quaternion Yaw(Transform t) => Quaternion.Euler(0, t.eulerAngles.y, 0);

        /// <summary>
        /// A look's projectors in place of the ones an earlier look placed (the user's own, and ones changed by hand,
        /// stay; one already there with the same values and place is kept, not doubled). Undoable.
        /// </summary>
        public static int ReplaceProjectors(List<object> list, Transform anchor, string look)
        {
            look = string.IsNullOrEmpty(look) ? "look" : look;
            var wanted = (list ?? new List<object>()).OfType<Dictionary<string, object>>().Take(64).ToList();
            // what's there now, each with its look-relative values and place
            var now = ProjectorFolders().Select(kv => new { f = kv.Value, d = ProjectorOf(kv.Value).Data }).ToList();
            var captured = CaptureProjectors(anchor).OfType<Dictionary<string, object>>().ToList(); // same order as now
            var keep = new HashSet<OCIFolder>();
            var skip = new HashSet<Dictionary<string, object>>();
            foreach (var o in wanted)
                for (int i = 0; i < now.Count && i < captured.Count; i++)
                {
                    if (keep.Contains(now[i].f)) continue;
                    bool same;
                    try { same = SameProjector(captured[i], o); } catch { same = false; }
                    if (!same) continue;
                    keep.Add(now[i].f);
                    skip.Add(o);
                    break;
                }
            foreach (var x in now)
            {
                if (x.d.Look == "" || keep.Contains(x.f)) continue;
                UndoStack.Push(new ProjAddUndo(x.f, x.d.Copy(), "Remove projector").Restore());
            }
            int n = 0;
            foreach (var o in wanted)
            {
                if (skip.Contains(o)) continue;
                var d = new ProjData();
                if (o.GetObject("values") is Dictionary<string, object> v)
                    try { d.Read(v); } catch { continue; } // an odd value in a shared look: that one is left out
                d.Look = look;
                // a look is a shared file: odd numbers (text, endless, huge) mean "here"
                float[] Nums(string k, float lim)
                {
                    var l = o.GetList(k);
                    var res = new float[3];
                    for (int i = 0; i < 3 && i < l.Count; i++)
                    {
                        float x;
                        try { x = Convert.ToSingle(l[i], CultureInfo.InvariantCulture); } catch { x = 0f; }
                        res[i] = float.IsNaN(x) || float.IsInfinity(x) ? 0f : Mathf.Clamp(x, -lim, lim);
                    }
                    return res;
                }
                var p = Nums("pos", 10000f);
                var r = Nums("rot", 360f);
                Vector3 pos = new Vector3(p[0], p[1], p[2]);
                Quaternion rot = Quaternion.Euler(r[0], r[1], r[2]);
                if (o.GetBool("relative") && anchor != null) { pos = anchor.position + Yaw(anchor) * pos; rot = Yaw(anchor) * rot; }
                var f = AddObjectFolder.Add();
                if (f == null) continue;
                f.name = Title(d);
                f.objectInfo.changeAmount.pos = pos;
                f.objectInfo.changeAmount.rot = rot.eulerAngles;
                Attach(f, d);
                if (!o.GetBool("visible", true) && f.treeNodeObject != null) f.treeNodeObject.SetVisible(false);
                UndoStack.Push(new ProjAddUndo(f, d));
                n++;
            }
            return n;
        }

        private static string Title(ProjData d) =>
            "Projector · " + char.ToUpperInvariant(d.Shape[0]) + d.Shape.Substring(1) + (d.Mode == "light" ? "" : " " + d.Mode);

        /// <summary>args: {values?} — a new projector in front of what the camera looks at, up at a window's angle, aimed at it.</summary>
        private static object Add(Dictionary<string, object> a)
        {
            var d = new ProjData();
            if (a.ContainsKey("values") && a["values"] is Dictionary<string, object> v) d.Read(v);
            if (S == null) throw new BridgeException("Studio is still starting");
            FxApi.GetShader("Projector"); // fail before creating anything
            var f = AddObjectFolder.Add() ?? throw new BridgeException("Studio couldn't add a folder");
            f.name = Title(d);
            var cam = S.cameraCtrl;
            Vector3 target = cam != null ? cam.targetPos : Vector3.zero;
            Vector3 toCam = Camera.main != null ? Camera.main.transform.position - target : Vector3.back;
            toCam.y = 0;
            if (toCam.sqrMagnitude < 1e-4f) toCam = Vector3.back;
            // from the camera's side and a little to one side, about 35° up — like light through a window, so shapes
            // land on the character's front instead of streaking down from overhead
            var pos = target + (Quaternion.AngleAxis(30f, Vector3.up) * toCam.normalized) * 2.3f + Vector3.up * 1.6f;
            var rot = Quaternion.LookRotation(target - pos);
            f.objectInfo.changeAmount.pos = pos;
            f.objectInfo.changeAmount.rot = rot.eulerAngles;
            Attach(f, d);
            UndoStack.Push(new ProjAddUndo(f, d));
            return f.objectInfo.dicKey;
        }

        /// <summary>args: {id, values}</summary>
        private static object SetProj(Dictionary<string, object> a)
        {
            var f = SceneApi.FindOci(a.GetInt("id", -1)) as OCIFolder;
            var p = ProjectorOf(f) ?? throw new BridgeException("That projector isn't in the scene any more");
            var prev = p.Data.Copy();
            if (!(a.ContainsKey("values") && a["values"] is Dictionary<string, object> v)) throw new BridgeException("No values");
            var next = p.Data.Copy();
            next.Read(v); // all or nothing: a bad value leaves the projector as it was
            if (v.Keys.Any(k => k != "look")) next.Look = ""; // changed by hand: the user's own now, kept by the next look
            p.Data = next;
            p.Apply();
            string oldTitle = Title(prev);
            if (f.name == oldTitle) f.name = Title(p.Data); // keep the automatic name in step (not a name the user gave)
            UndoStack.Push(new ProjSetUndo(p.Id, prev, p.Id + "|" + string.Join(",", v.Keys.OrderBy(k => k).ToArray())));
            return p.Data.Wire();
        }

        private sealed class ProjSetUndo : IUndoEntry
        {
            private readonly string _id;
            private readonly ProjData _d;
            private readonly string _key;
            public ProjSetUndo(string id, ProjData d, string key) { _id = id; _d = d; _key = key; }
            public string Label => "Projector";
            public bool Absorbs(IUndoEntry newer) => newer is ProjSetUndo n && n._key == _key;
            public IUndoEntry Restore()
            {
                var p = ProjectorById(_id);
                if (p == null) return new ProjSetUndo(_id, _d, _key);
                var f = p.Folder;
                var now = p.Data.Copy();
                if (f != null && f.name == Title(now)) f.name = Title(_d);
                p.Data = _d.Copy();
                p.Apply();
                return new ProjSetUndo(_id, now, _key + "|undo");
            }
        }

        private sealed class ProjAddUndo : IUndoEntry
        {
            private readonly OCIFolder _f;
            private readonly ProjData _d;
            private readonly string _label;
            public ProjAddUndo(OCIFolder f, ProjData d, string label = "Add projector") { _f = f; _d = d; _label = label; }
            public string Label => _label;
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                // where it is in the world, its name and the folder it's in: put back there, not at the scene's root
                var t = _f.objectItem != null ? _f.objectItem.transform : null;
                var pos = t != null ? t.position : _f.objectInfo.changeAmount.pos;
                var rot = t != null ? t.rotation : Quaternion.Euler(_f.objectInfo.changeAmount.rot);
                var parent = _f.treeNodeObject != null ? _f.treeNodeObject.parent : null;
                string name = _f.name;
                var p = ProjectorOf(_f);
                var d = p?.Data.Copy() ?? _d;
                string id = p?.Id;
                if (_f.treeNodeObject != null && _f.treeNodeObject.child.Count > 0)
                {
                    // the folder holds other things now: keep it, take only the projector off it
                    if (p != null) UnityEngine.Object.DestroyImmediate(p.gameObject);
                    return new ProjReattachUndo(_f, d, id, _label);
                }
                if (_f.treeNodeObject != null) S.treeNodeCtrl.DeleteNode(_f.treeNodeObject);
                return new ProjReAddUndo(d, pos, rot, parent, name, id, _label);
            }
        }

        private sealed class ProjReattachUndo : IUndoEntry
        {
            private readonly OCIFolder _f;
            private readonly ProjData _d;
            private readonly string _id, _label;
            public ProjReattachUndo(OCIFolder f, ProjData d, string id, string label) { _f = f; _d = d; _id = id; _label = label; }
            public string Label => _label;
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                if (_f?.objectItem == null) return null;
                Attach(_f, _d, _id);
                return new ProjAddUndo(_f, _d, _label);
            }
        }

        private sealed class ProjReAddUndo : IUndoEntry
        {
            private readonly ProjData _d;
            private readonly Vector3 _pos;
            private readonly Quaternion _rot;
            private readonly Studio.TreeNodeObject _parent;
            private readonly string _name, _id, _label;
            public ProjReAddUndo(ProjData d, Vector3 pos, Quaternion rot, Studio.TreeNodeObject parent, string name, string id, string label)
            { _d = d; _pos = pos; _rot = rot; _parent = parent; _name = name; _id = id; _label = label; }
            public string Label => _label;
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var f = AddObjectFolder.Add();
                f.name = string.IsNullOrEmpty(_name) ? Title(_d) : _name;
                // back into its folder when that's still there, then the same place in the world
                if (_parent != null && S.dicInfo.ContainsKey(_parent)) S.treeNodeCtrl.SetParent(f.treeNodeObject, _parent);
                var up = f.objectItem != null ? f.objectItem.transform.parent : null;
                f.objectInfo.changeAmount.pos = up != null ? up.InverseTransformPoint(_pos) : _pos;
                f.objectInfo.changeAmount.rot = (up != null ? Quaternion.Inverse(up.rotation) * _rot : _rot).eulerAngles;
                Attach(f, _d, _id);
                return new ProjAddUndo(f, _d, _label);
            }
        }

        // ------------------------------------------------------------------ Timeline tracks (one per projector folder)

        private static KfProjector Proj(ObjectCtrlInfo oci) => ProjectorOf(oci as OCIFolder);

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterTracks()
        {
            Func<ObjectCtrlInfo, bool> fits = oci => Proj(oci) != null;
            void F(string id, string name, Func<ProjData, float> get, Action<ProjData, float> set) =>
                TimelineImpl.AddObjectFloatModel("Keyframe Studio", "proj." + id, "Projector " + name, fits,
                    oci => get(Proj(oci).Data),
                    (oci, v) => { var p = Proj(oci); set(p.Data, v); p.Apply(); });
            F("angle", "size", d => d.Angle, (d, v) => d.Angle = Mathf.Clamp(v, 2, 120));
            F("soft", "softness", d => d.Soft, (d, v) => d.Soft = Mathf.Clamp01(v));
            F("spin", "turn", d => d.Spin, (d, v) => d.Spin = v);
            F("count", "slats / points", d => d.Count, (d, v) => d.Count = Mathf.Clamp(v, 2, 24));
            F("range", "reach", d => d.Range, (d, v) => d.Range = Mathf.Clamp(v, 0.5f, 100));
            F("falloff", "distance fade", d => d.Falloff, (d, v) => d.Falloff = Mathf.Clamp01(v));
            F("speed", "speed", d => d.Speed, (d, v) => d.Speed = Mathf.Clamp(v, 0, 5));
            F("curve", "curves", d => d.Curve, (d, v) => d.Curve = Mathf.Clamp01(v));
            F("fillAngle", "gradient angle", d => d.FillAngle, (d, v) => d.FillAngle = Mathf.Clamp(v, -360, 360));
            F("hueSpeed", "rainbow cycle", d => d.HueSpeed, (d, v) => d.HueSpeed = Mathf.Clamp(v, -2, 2));
            F("centerX", "gradient centre across", d => d.CenterX, (d, v) => d.CenterX = Mathf.Clamp(v, -1, 1));
            F("centerY", "gradient centre up", d => d.CenterY, (d, v) => d.CenterY = Mathf.Clamp(v, -1, 1));
            TimelineImpl.AddObjectColorModel("Keyframe Studio", "proj.color", "Projector colour", fits,
                oci => { var c = Proj(oci).Data.Color; return new Vector4(c[0], c[1], c[2], c[3]); },
                (oci, v) => { var p = Proj(oci); p.Data.Color = new[] { v.x, v.y, v.z, Mathf.Clamp01(v.w) }; p.Apply(); });
            TimelineImpl.AddObjectColorModel("Keyframe Studio", "proj.color2", "Projector second colour", fits,
                oci => { var c = Proj(oci).Data.Color2; return new Vector4(c[0], c[1], c[2], 1f); },
                (oci, v) => { var p = Proj(oci); p.Data.Color2 = new[] { v.x, v.y, v.z, 1f }; p.Apply(); });
        }

        // ================================================================== aiming lights

        internal sealed class KfAim : MonoBehaviour
        {
            public int TargetId;
            public string Bone = "head";
            public float Speed = 4f;
            public Transform Target;
            public Quaternion Original;

            private void LateUpdate()
            {
                if (Target == null) return;
                var dir = Target.position - transform.position;
                if (dir.sqrMagnitude < 1e-6f) return;
                transform.rotation = Quaternion.Slerp(transform.rotation, Quaternion.LookRotation(dir), 1 - Mathf.Exp(-Speed * Time.deltaTime));
            }
        }

        private static readonly Dictionary<string, string> AimBones = new Dictionary<string, string>
        {
            { "body", null }, { "head", "cf_j_head" }, { "chest", "cf_j_spine03" }, { "hips", "cf_j_hips" },
        };

        private static float OffAngle(Transform light, Transform target) =>
            target == null ? -1f : Vector3.Angle(light.forward, target.position - light.position);

        private static bool LightManagerInstalled => Chainloader.PluginInfos.ContainsKey(LightManagerGuid);
        private static bool _useLightManager = true;

        private static Transform AimTransform(OCIChar c, string bone)
        {
            if (bone == "body" || !AimBones.TryGetValue(bone, out var n) || n == null) return c.charInfo.objBody != null ? c.charInfo.objBody.transform : c.charInfo.transform;
            return c.charInfo.GetComponentsInChildren<Transform>(true).FirstOrDefault(t => t.name == n) ?? c.charInfo.transform;
        }

        /// <summary>A field of LightManager's aim, or the fallback when a version of it doesn't have it.</summary>
        private static T Their<T>(Component c, string field, T fallback)
        {
            try { return AccessTools.Field(c.GetType(), field)?.GetValue(c) is T v ? v : fallback; }
            catch { return fallback; }
        }

        private static Component TheirAim(OCILight l)
        {
            var t = AccessTools.TypeByName("LightManager.Core.TrackTransform");
            return t != null && l.light != null ? l.light.gameObject.GetComponent(t) : null;
        }

        private static object AimList()
        {
            var lights = new List<object>();
            foreach (var kv in Objs)
                if (kv.Value is OCILight l && l.light != null && l.lightType != LightType.Point)
                {
                    var ours = l.light.GetComponent<KfAim>();
                    var theirs = TheirAim(l);
                    int target = ours != null ? ours.TargetId : theirs != null ? Their(theirs, "targetKey", -1) : -1;
                    lights.Add(new Dictionary<string, object>
                    {
                        { "id", kv.Key }, { "name", SceneApi.DisplayName(l) }, { "type", l.lightType.ToString() },
                        { "target", target }, { "bone", ours != null ? ours.Bone : theirs != null ? "body" : "" },
                        { "speed", (double)(ours != null ? ours.Speed : theirs != null ? Their(theirs, "rotationSpeed", 4f) : 4f) },
                        { "provider", ours != null ? "Keyframe Studio" : theirs != null ? "LightManager" : "" },
                        // how far off target it points (degrees), for checks
                        { "offAngle", (double)OffAngle(l.light.transform, ours != null ? ours.Target : theirs != null ? Their<Transform>(theirs, "target", null) : null) },
                    });
                }
            return new Dictionary<string, object>
            {
                { "lights", lights }, { "bones", AimBones.Keys.Cast<object>().ToList() },
                { "lightManager", LightManagerInstalled }, { "useLightManager", _useLightManager },
            };
        }

        /// <summary>args: {id, target (-1 = stop), bone, speed} or {useLightManager}</summary>
        private static object SetAim(Dictionary<string, object> a)
        {
            if (a.Has("useLightManager")) _useLightManager = a.GetBool("useLightManager", true);
            if (!a.Has("id")) return AimList();
            var l = SceneApi.FindOci(a.GetInt("id")) as OCILight ?? throw new BridgeException("Pick a light");
            if (l.lightType == LightType.Point) throw new BridgeException("Point lights shine every way — aim a spot or directional light");
            var before = Snapshot(l);
            int target = a.Has("target") ? a.GetInt("target") : before.Target;
            string bone = a.Has("bone") ? a.GetString("bone") : before.Bone ?? "head";
            float speed = a.Has("speed") ? Mathf.Clamp(a.GetFloat("speed"), 0.2f, 30f) : before.Speed;
            if (!AimBones.ContainsKey(bone)) throw new BridgeException("Unknown body part: " + bone);
            ApplyAim(l, new AimState { Target = target, Bone = bone, Speed = speed });
            UndoStack.Push(new AimUndo(l, before, l.objectInfo.dicKey + "|aim|" + string.Join(",", a.Keys.OrderBy(k => k).ToArray())));
            return AimList();
        }

        private struct AimState
        {
            public int Target;
            public string Bone;
            public float Speed;
            public bool Theirs;
        }

        private static AimState Snapshot(OCILight l)
        {
            var ours = l.light.GetComponent<KfAim>();
            if (ours != null) return new AimState { Target = ours.TargetId, Bone = ours.Bone, Speed = ours.Speed };
            var theirs = TheirAim(l);
            if (theirs != null) return new AimState { Target = Their(theirs, "targetKey", -1), Bone = "body", Speed = Their(theirs, "rotationSpeed", 4f), Theirs = true };
            return new AimState { Target = -1, Bone = "head", Speed = 4f };
        }

        private static void ApplyAim(OCILight l, AimState st)
        {
            var ours = l.light.GetComponent<KfAim>();
            var theirs = TheirAim(l);
            Quaternion? original = ours != null ? ours.Original : (Quaternion?)null;
            if (ours != null) UnityEngine.Object.DestroyImmediate(ours);
            if (theirs != null) UnityEngine.Object.DestroyImmediate(theirs);
            var chara = st.Target >= 0 ? SceneApi.FindOci(st.Target) as OCIChar : null;
            if (chara == null)
            {
                if (original.HasValue) l.light.transform.localRotation = original.Value; // back to where Studio had it
                return;
            }
            bool useTheirs = st.Bone == "body" && LightManagerInstalled && _useLightManager && l.lightType == LightType.Spot;
            if (useTheirs)
            {
                var t = AccessTools.TypeByName("LightManager.Core.TrackTransform");
                // only a LightManager that still has the fields this was written for; else ours aims it
                if (t != null && new[] { "target", "targetKey", "targetName", "rotationSpeed" }.All(n => AccessTools.Field(t, n) != null))
                {
                    var c = l.light.gameObject.AddComponent(t);
                    AccessTools.Field(t, "target").SetValue(c, chara.charInfo.objBody.transform);
                    AccessTools.Field(t, "targetKey").SetValue(c, chara.objectInfo.dicKey);
                    AccessTools.Field(t, "targetName").SetValue(c, chara.charInfo.chaFile.parameter.fullname);
                    AccessTools.Field(t, "rotationSpeed").SetValue(c, st.Speed);
                    return;
                }
            }
            var aim = l.light.gameObject.AddComponent<KfAim>();
            aim.Original = original ?? l.light.transform.localRotation;
            aim.TargetId = chara.objectInfo.dicKey;
            aim.Bone = st.Bone;
            aim.Speed = st.Speed;
            aim.Target = AimTransform(chara, st.Bone);
        }

        private sealed class AimUndo : IUndoEntry
        {
            private readonly OCILight _l;
            private readonly AimState _st;
            private readonly string _key;
            public AimUndo(OCILight l, AimState st, string key) { _l = l; _st = st; _key = key; }
            public string Label => "Aim light";
            public bool Absorbs(IUndoEntry newer) => newer is AimUndo n && n._key == _key;
            public IUndoEntry Restore()
            {
                if (_l?.light == null) return new AimUndo(_l, _st, _key);
                var now = Snapshot(_l);
                ApplyAim(_l, _st);
                return new AimUndo(_l, now, _key + "|undo");
            }
        }

        // ================================================================== lights that reach characters
        // Studio's Add › Light lights are made for the map: their layer mask leaves out the characters' layer (10), so
        // only the built-in character light ever lights a character. "Lights characters" adds that layer (and keeps the
        // light's own mask to go back to); saved with the scene.

        internal sealed class KfLightsChara : MonoBehaviour
        {
            public int OriginalMask;
        }

        private const int CharaLayer = 10;
        internal static BepInEx.Configuration.ConfigEntry<bool> NewLightsChara;

        private static bool LightsChara(OCILight l) => l?.light != null && (l.light.GetComponent<KfLightsChara>() != null || (l.light.cullingMask & (1 << CharaLayer)) != 0);

        /// <summary>After "who draws character lights" changes: each switched light's mask follows.</summary>
        internal static void SyncCharaMasks()
        {
            var s = Singleton<Studio.Studio>.Instance;
            if (s == null) return;
            foreach (var o in s.dicObjectCtrl.Values)
                if (o is OCILight l && l.light != null && l.light.GetComponent<KfLightsChara>() != null) ApplyLightsChara(l, true);
        }

        /// <summary>Lights to draw onto characters now: switched to light characters (or made for them), on and shown.</summary>
        internal static List<Light> CharaLightsNow()
        {
            var list = new List<Light>();
            var s = Singleton<Studio.Studio>.Instance;
            if (s == null) return list;
            foreach (var o in s.dicObjectCtrl.Values)
            {
                if (!(o is OCILight l) || l.light == null || !l.light.enabled || !l.light.gameObject.activeInHierarchy || l.light.intensity <= 0f) continue;
                var mark = l.light.GetComponent<KfLightsChara>();
                if (mark != null || (l.light.cullingMask & (1 << CharaLayer)) != 0) list.Add(l.light);
            }
            list.AddRange(AtmosObjects.FireLights()); // campfires' flickering light
            return list;
        }

        internal static void ApplyLightsChara(OCILight l, bool on)
        {
            if (l?.light == null) return;
            var mark = l.light.GetComponent<KfLightsChara>();
            if (on)
            {
                if (mark == null) { mark = l.light.gameObject.AddComponent<KfLightsChara>(); mark.OriginalMask = l.light.cullingMask; }
                // drawn by us: the light itself stays off the characters' layer (no double light on Az-shaded ones);
                // else the shaders take it the usual way
                if (FxApi.CharaLightOurs) l.light.cullingMask = mark.OriginalMask & ~(1 << CharaLayer);
                else l.light.cullingMask |= 1 << CharaLayer;
            }
            else
            {
                if (mark != null) { l.light.cullingMask = mark.OriginalMask & ~(1 << CharaLayer); UnityEngine.Object.DestroyImmediate(mark); } // now: the list returned next must not see it
                else l.light.cullingMask &= ~(1 << CharaLayer);
            }
        }

        private static object CharaLightList()
        {
            var list = new List<object>();
            foreach (var kv in Objs)
                if (kv.Value is OCILight l && l.light != null)
                    list.Add(new Dictionary<string, object>
                    {
                        { "id", kv.Key }, { "name", SceneApi.DisplayName(l) }, { "type", l.lightType.ToString() },
                        { "lightsChara", LightsChara(l) }, { "byUs", l.light.GetComponent<KfLightsChara>() != null },
                        { "flare", FlareOf(l) }, { "beam", BeamOf(l) },
                    });
            return list;
        }

        // ================================================================== a light's own flare and beam
        // Look › Picture's "Flares on lights" and "Light beams" use every light that's on; a light can be left out of
        // either. Saved with the scene (only the ones left out).

        internal sealed class KfLightFx : MonoBehaviour
        {
            public bool Flare = true, Beam = true;
        }

        internal static bool FlareOf(OCILight l) => l?.light?.GetComponent<KfLightFx>()?.Flare ?? true;
        internal static bool BeamOf(OCILight l) => l?.light?.GetComponent<KfLightFx>()?.Beam ?? true;

        private static void SetLightFx(OCILight l, bool? flare, bool? beam)
        {
            if (l?.light == null) return;
            var fx = l.light.GetComponent<KfLightFx>() ?? l.light.gameObject.AddComponent<KfLightFx>();
            if (flare.HasValue) fx.Flare = flare.Value;
            if (beam.HasValue) fx.Beam = beam.Value;
            if (fx.Flare && fx.Beam) UnityEngine.Object.DestroyImmediate(fx);
        }

        /// <summary>The scene's lights that are on and shown (for flares and beams), with their own settings.</summary>
        private static readonly List<OCILight> _lightsOn = new List<OCILight>();
        private static int _lightsOnFrame = -1;

        /// <summary>The scene's lights that are on (looked up once a frame; read only).</summary>
        internal static List<OCILight> LightsOn()
        {
            if (_lightsOnFrame == Time.frameCount && _lightsOn.All(l => l.light != null)) return _lightsOn;
            _lightsOnFrame = Time.frameCount;
            _lightsOn.Clear();
            var s = Singleton<Studio.Studio>.Instance;
            if (s == null) return _lightsOn;
            foreach (var kv in s.dicObjectCtrl.OrderBy(x => x.Key))
                if (kv.Value is OCILight l && l.light != null && l.light.enabled && l.light.gameObject.activeInHierarchy && l.light.intensity > 0f) _lightsOn.Add(l);
            return _lightsOn;
        }

        /// <summary>args: {ids | id, flare?, beam?} — a light's own flare / beam on or off. One undo step.</summary>
        private static object SetLightFxCmd(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids");
            if (ids.Count == 0 && a.Has("id")) ids.Add(a["id"]);
            var lights = ids.Select(i => SceneApi.FindOci(Convert.ToInt32(i)) as OCILight).Where(l => l?.light != null).ToList();
            if (lights.Count == 0) throw new BridgeException("No light");
            bool? flare = a.Has("flare") ? a.GetBool("flare") : (bool?)null;
            bool? beam = a.Has("beam") ? a.GetBool("beam") : (bool?)null;
            UndoStack.Push(new SnapUndo(flare.HasValue ? (flare.Value ? "Light's flare on" : "Light's flare off") : (beam == true ? "Light's beam on" : "Light's beam off"), null, () =>
            {
                var was = lights.ToDictionary(l => l, l => new[] { FlareOf(l), BeamOf(l) });
                return () => { foreach (var kv in was) SetLightFx(kv.Key, kv.Value[0], kv.Value[1]); };
            }));
            foreach (var l in lights) SetLightFx(l, flare, beam);
            return CharaLightList();
        }

        private static object SetLightsChara(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids");
            if (ids.Count == 0 && a.Has("id")) ids.Add(a["id"]);
            bool on = a.GetBool("on", true);
            var lights = ids.Select(i => SceneApi.FindOci(Convert.ToInt32(i)) as OCILight).Where(l => l?.light != null).ToList();
            if (lights.Count == 0) throw new BridgeException("No light");
            var before = lights.ToDictionary(l => l, l => LightsChara(l));
            UndoStack.Push(new SnapUndo(on ? "Light the characters" : "Map only", null, () =>
            {
                var was = lights.ToDictionary(l => l, l => LightsChara(l));
                return () => { foreach (var kv in was) if (kv.Key?.light != null && LightsChara(kv.Key) != kv.Value) ApplyLightsChara(kv.Key, kv.Value); };
            }));
            foreach (var l in lights) ApplyLightsChara(l, on);
            if (on) FxApi.EnsureCharaLight(); // drawn by us unless switched to the shaders
            return CharaLightList();
        }

        // ================================================================== saved with the scene

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<LightsSceneData>(StudioBridgePlugin.GUID + ".lights");

        private sealed class LightsSceneData : SceneCustomFunctionController
        {
            /// <summary>Studio copied objects (its Duplicate / Copy): a copied projector folder or light keeps what Keyframe Studio added to it.</summary>
            protected override void OnObjectsCopied(ReadOnlyDictionary<int, ObjectCtrlInfo> copiedItems)
            {
                foreach (var kv in copiedItems)
                {
                    try
                    {
                        var orig = SceneApi.FindOci(kv.Key);
                        if (orig is OCIFolder of && kv.Value is OCIFolder nf && ProjectorOf(of) is KfProjector p)
                        {
                            var d = p.Data.Copy();
                            d.Look = ""; // a copy is the user's own, kept by the next look
                            Attach(nf, d);
                        }
                        if (orig is OCILight ol && kv.Value is OCILight nl && ol.light != null && nl.light != null)
                        {
                            if (ol.light.GetComponent<KfLightsChara>() != null) ApplyLightsChara(nl, true);
                            if (ol.light.GetComponent<KfLightFx>() is KfLightFx fx) SetLightFx(nl, fx.Flare, fx.Beam);
                            if (ol.light.GetComponent<KfAim>() is KfAim aim) ApplyAim(nl, new AimState { Target = aim.TargetId, Bone = aim.Bone, Speed = aim.Speed });
                        }
                    }
                    catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("A copied light or projector lost its settings: " + e.Message); }
                }
            }

            protected override void OnSceneSave()
            {
                var projs = ProjectorFolders().Select(kv => (object)new Dictionary<string, object> { { "id", kv.Key }, { "values", ProjectorOf(kv.Value).Data.Wire() } }).ToList();
                var aims = new List<object>();
                foreach (var kv in Objs)
                    if (kv.Value is OCILight l && l.light != null && l.light.GetComponent<KfAim>() is KfAim aim)
                        aims.Add(new Dictionary<string, object> { { "id", kv.Key }, { "target", aim.TargetId }, { "bone", aim.Bone }, { "speed", (double)aim.Speed } });
                var chara = new List<object>();
                foreach (var kv in Objs)
                    if (kv.Value is OCILight l && l.light != null && l.light.GetComponent<KfLightsChara>() != null) chara.Add(kv.Key);
                var lfx = new List<object>();
                foreach (var kv in Objs)
                    if (kv.Value is OCILight l && l.light != null && l.light.GetComponent<KfLightFx>() is KfLightFx f)
                        lfx.Add(new Dictionary<string, object> { { "id", kv.Key }, { "flare", f.Flare }, { "beam", f.Beam } });
                if (projs.Count == 0 && aims.Count == 0 && chara.Count == 0 && lfx.Count == 0) { SetExtendedData(null); return; }
                SetExtendedData(new PluginData { version = 1, data = new Dictionary<string, object> { { "json", Json.Serialize(new Dictionary<string, object> { { "projectors", projs }, { "aims", aims }, { "lightsChara", chara }, { "lightFx", lfx } }) } } });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                var d = GetExtendedData();
                if (d?.data == null || !d.data.TryGetValue("json", out var raw) || !(raw is string json)) return;
                try
                {
                    if (!(Json.Parse(json) is Dictionary<string, object> all)) return;
                    if (all.TryGetValue("projectors", out var ps) && ps is List<object> pl)
                        foreach (var o in pl.OfType<Dictionary<string, object>>())
                            if (loadedItems.TryGetValue(Convert.ToInt32(o["id"]), out var oci) && oci is OCIFolder f && o["values"] is Dictionary<string, object> v)
                            {
                                try
                                {
                                    var pd = new ProjData();
                                    pd.Read(v);
                                    Attach(f, pd);
                                }
                                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't restore a projector: " + e.Message); }
                            }
                    if (all.TryGetValue("lightsChara", out var lc) && lc is List<object> ll)
                        foreach (var o in ll)
                            if (loadedItems.TryGetValue(Convert.ToInt32(o), out var oci) && oci is OCILight l)
                                ApplyLightsChara(l, true);
                    if (all.TryGetValue("lightFx", out var lf) && lf is List<object> lfl)
                        foreach (var o in lfl.OfType<Dictionary<string, object>>())
                        {
                            try
                            {
                                if (o.TryGetValue("id", out var idv) && loadedItems.TryGetValue(Convert.ToInt32(idv), out var oci) && oci is OCILight l)
                                    SetLightFx(l, !(o.TryGetValue("flare", out var fv) && fv is bool fb) || fb, !(o.TryGetValue("beam", out var bv) && bv is bool bb) || bb);
                            }
                            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't restore a light's flare / beam: " + e.Message); }
                        }
                    if (all.TryGetValue("aims", out var ai) && ai is List<object> al)
                        foreach (var o in al.OfType<Dictionary<string, object>>())
                            if (loadedItems.TryGetValue(Convert.ToInt32(o["id"]), out var oci) && oci is OCILight l
                                && loadedItems.TryGetValue(Convert.ToInt32(o["target"]), out var t))
                            {
                                try { ApplyAim(l, new AimState { Target = t.objectInfo.dicKey, Bone = Convert.ToString(o["bone"]), Speed = Convert.ToSingle(o["speed"], CultureInfo.InvariantCulture) }); }
                                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't restore an aimed light: " + e.Message); }
                            }
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't read the scene's projectors / aimed lights: " + e.Message); }
            }
        }
    }
}
