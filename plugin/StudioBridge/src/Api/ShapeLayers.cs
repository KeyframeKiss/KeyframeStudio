using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Xml;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;
using TL = Timeline.Timeline;
using InterpolableModel = Timeline.InterpolableModel;

namespace StudioEX.Bridge.Api
{
    /// <summary>The shape editor's layers: weights, mute / solo, joint drivers, Timeline tracks, and its commands.</summary>
    internal sealed partial class ShapeApi
    {
        // ------------------------------------------------------------------ weights

        /// <summary>What a layer shows at now: its weight × its joint driver; muted, or others soloed: nothing.</summary>
        internal static float Effective(CharaShape cs, Layer l)
        {
            if (l.Mute) return 0f;
            if (!l.Solo && cs.Layers.Any(x => x.Solo)) return 0f;
            return Mathf.Clamp01(l.Weight) * (l.Driver != null ? l.DriverValue : 1f);
        }

        private static float Wrap(float a)
        {
            a = (a + 180f) % 360f;
            if (a < 0f) a += 360f;
            return a - 180f;
        }

        private static readonly System.Reflection.FieldInfo F_openRate = HarmonyLib.AccessTools.Field(typeof(FBSBase), "openRate");

        /// <summary>
        /// What a driver reads now: a joint's stored angle on one axis (from rest, in the editor's direction), a joint's
        /// place on one axis, or how open the mouth or eyes are (%). (Clothes are read in Drive.)
        /// </summary>
        private static float Reading(CharaShape cs, Driver d)
        {
            switch (d.Kind)
            {
                case "mouth":
                case "eyes":
                    {
                        var ch = cs.Cha as ChaControl;
                        FBSBase f = d.Kind == "mouth" ? (FBSBase)ch?.mouthCtrl : ch?.eyesCtrl;
                        if (f == null || F_openRate == null) return float.NaN;
                        return (float)F_openRate.GetValue(f) * 100f;
                    }
                case "move":
                    {
                        var t = JointOf(cs, d.Joint);
                        return t == null ? float.NaN : t.localPosition[d.Axis] * d.Sign;
                    }
                default:
                    {
                        var t = JointOf(cs, d.Joint);
                        if (t == null) return float.NaN;
                        float a = t.localEulerAngles[d.Axis];
                        return Wrap(a - d.Rest) * d.Sign;
                    }
            }
        }

        /// <summary>A piece of clothing's driver: the layer shows while the piece is in one of the chosen states.</summary>
        private static float ClothesValue(CharaShape cs, Driver d)
        {
            var st = (cs.Cha as ChaControl)?.fileStatus;
            if (st == null || d.Slot < 0 || d.Slot >= st.clothesState.Length) return 0f;
            if (d.OutfitOnly >= 0 && st.coordinateType != d.OutfitOnly) return 0f;
            int s = Mathf.Clamp(st.clothesState[d.Slot], 0, 3);
            return (d.States & (1 << s)) != 0 ? 1f : 0f;
        }

        /// <summary>
        /// A joint of the owner's by name, kept once found. One that isn't there (a card made for another body) is looked
        /// for again only every couple of seconds — not every frame (now: look again whatever).
        /// </summary>
        private static Transform JointOf(CharaShape cs, string name, bool now = false)
        {
            if (cs.Cha == null || string.IsNullOrEmpty(name)) return null;
            if (cs.Joints == null) cs.Joints = new Dictionary<string, Transform>();
            if (cs.Joints.TryGetValue(name, out var t))
            {
                if (t != null) return t;
                if (!now && Time.unscaledTime < cs.JointsRetry) return null;
            }
            t = cs.Cha.GetComponentsInChildren<Transform>(true).FirstOrDefault(x => x.name == name);
            cs.Joints[name] = t;
            if (t == null) cs.JointsRetry = Time.unscaledTime + 2f;
            return t;
        }

        /// <summary>Each joint-driven layer's share now: 0 at its From reading, 1 at its To reading (eased when Smooth).</summary>
        private static void Drive(CharaShape cs)
        {
            foreach (var l in cs.Layers)
            {
                var d = l.Driver;
                if (d == null) { l.DriverValue = 1f; continue; }
                if (d.Kind == "clothes") { l.DriverValue = ClothesValue(cs, d); continue; }
                float v = Reading(cs, d);
                if (float.IsNaN(v)) { l.DriverValue = 0f; continue; }
                float span = d.To - d.From;
                float t = Mathf.Abs(span) < 1e-4f ? (v >= d.To ? 1f : 0f) : Mathf.Clamp01((v - d.From) / span);
                l.DriverValue = d.Smooth ? t * t * (3f - 2f * t) : t;
            }
        }

        // ------------------------------------------------------------------ commands

        public static void Register(CommandRouter r)
        {
            r.Add("shape.state", a => Instance.State(a));
            r.Add("shape.brush", a => Instance.Configure(a));
            r.Add("shape.reset", Reset);
            r.Add("shape.stroke", StrokeCommand);
            r.Add("shape.simulate", a => Instance.Simulate(a));
            r.Add("shape.layer", LayerCommand);
            r.Add("shape.copy", Copy);
            r.Add("shape.shows", Shows);
            r.Add("shape.focus", Focus);
            r.Add("shape.select", a => Instance.SelectCommand(a));
            r.Add("shape.transform", a => Instance.TransformCommand(a));
            r.Add("shape.faces", a => Instance.FacesCommand(a));
            r.Add("shape.subdivide", SubdivideCommand);
            r.Add("shape.mask", a => Instance.MaskCommand(a));
            r.Add("shape.wet", WetCommand);
            r.Add("shape.drip", DripCommand);
            r.Add("shape.fluid", FluidCommand);
            r.Add("shape.wetDebug", a => FxApi.WetDebugNow());
            r.Add("shape.presets", a => PresetList());
            r.Add("shape.presetSave", PresetSave);
            r.Add("shape.presetLoad", PresetLoad);
            r.Add("shape.presetDelete", PresetDelete);
            try { RegisterSaving(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Sculpting won't be saved with cards (KKAPI): " + e.Message); }
            if (TimelineApi.Available)
            {
                try { Tracks.Register(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Sculpt layers can't be animated (Timeline): " + e.Message); }
            }
        }

        /// <summary>The owner a command is about: {id} a character or studio item, or -2 for the map.</summary>
        private static Component ChaOf(Dictionary<string, object> a)
        {
            int id = a.GetInt("id", -1);
            return OwnerOf(id) ?? throw new BridgeException(id == -2 ? "No map is loaded" : "Select a character or an item");
        }

        private object Configure(Dictionary<string, object> a)
        {
            if (a.Has("id"))
            {
                var cha = ChaOf(a);
                if (_cha != cha) { EndStroke(true); _hover = null; }
                SetCha(cha);
                _targets.Clear();
                _targets.Add(cha);
            }
            if (a.Has("ids"))
            {
                // several at once: the brush paints whichever is under it
                foreach (var o in a.GetList("ids"))
                {
                    var c = OwnerOf(Convert.ToInt32(o));
                    if (c != null && !_targets.Contains(c)) _targets.Add(c);
                }
            }
            if (a.Has("brush"))
            {
                string b = a.GetString("brush");
                if (!new[] { "inflate", "deflate", "smooth", "relax", "flatten", "pinch", "crease", "grab", "mask" }.Contains(b)) throw new BridgeException("No such brush");
                Set.Brush = b;
            }
            if (a.Has("radius")) Set.Radius = Mathf.Clamp(a.GetFloat("radius"), 0.005f, 0.5f);
            if (a.Has("strength")) Set.Strength = Mathf.Clamp(a.GetFloat("strength"), 0.01f, 1f);
            if (a.Has("mirror")) Set.Mirror = a.GetBool("mirror");
            if (a.Has("follow")) Set.Follow = a.GetBool("follow");
            if (a.Has("wireAlpha")) Set.WireAlpha = Mathf.Clamp(a.GetFloat("wireAlpha"), 0.02f, 1f);
            if (a.Has("tool"))
            {
                string tl = a.GetString("tool");
                if (tl != "sculpt" && tl != "wet") throw new BridgeException("No such tool");
                if (tl != Set.Tool) { EndStroke(true); _hover = null; }
                if (tl == "sculpt") _dripMarks.Clear(); // the Wet page is gone: its picked drips aren't shown
                Set.Tool = tl;
            }
            if (a.Has("wetBrush"))
            {
                string wb = a.GetString("wetBrush");
                if (wb != "wet" && wb != "dry" && wb != "soften" && wb != "drip" && wb != "pour") throw new BridgeException("No such brush");
                Set.WetBrush = wb;
            }
            if (a.Has("maskTint")) Set.MaskTint = a.GetBool("maskTint");
            if (a.Has("maskAlpha")) Set.MaskAlpha = Mathf.Clamp(a.GetFloat("maskAlpha"), 0.05f, 1f);
            if (a.Has("keepOnReplace")) Set.KeepOnReplace = a.GetBool("keepOnReplace");
            if (a.Has("mode"))
            {
                string md = a.GetString("mode");
                if (md != "brush" && md != "select") throw new BridgeException("No such mode");
                if (md != Set.Mode) { EndStroke(true); if (_tf != null) EndTransform(true); _boxing = false; _hover = null; }
                Set.Mode = md;
            }
            if (a.Has("soft")) { Set.Soft = Mathf.Clamp(a.GetFloat("soft"), 0f, 0.5f); _selW = null; }
            if (a.Has("falloff"))
            {
                string fo = a.GetString("falloff");
                if (!new[] { "smooth", "sphere", "linear", "sharp", "constant" }.Contains(fo)) throw new BridgeException("No such falloff");
                Set.Falloff = fo;
                _selW = null;
            }
            if (a.Has("pick"))
            {
                string pk = a.GetString("pick");
                if (pk != "points" && pk != "faces") throw new BridgeException("Pick points or faces");
                if (pk != Set.Pick)
                {
                    Set.Pick = pk;
                    // the pick carries over: points become the faces they cover, faces their points
                    if (pk == "faces") FacesOfPoints();
                    else _selFaces.Clear();
                    SendSelection();
                }
            }
            if (a.Has("pen")) { Set.Pen = a.GetBool("pen"); PenHook(Set.Pen); }
            if (a.Has("wire")) Set.Wire = a.GetBool("wire");
            if (a.Has("part")) Set.Part = string.IsNullOrEmpty(a.GetString("part")) ? null : a.GetString("part");
            if (a.Has("on"))
            {
                bool on = a.GetBool("on");
                if (on && _cha == null) throw new BridgeException("Select the character to sculpt");
                if (!on) { EndStroke(true); _hover = null; }
                _on = on;
            }
            if (a.Keys.Any(k => !BrushArgs.Contains(k))) SendSettings(); // the app's other window shows it too
            return State(a);
        }

        private static Dictionary<string, object> SettingsOut() => new Dictionary<string, object>
        {
            { "on", Instance != null && Instance._on }, { "brush", Set.Brush }, { "radius", (double)Set.Radius }, { "strength", (double)Set.Strength },
            { "mirror", Set.Mirror }, { "follow", Set.Follow }, { "wire", Set.Wire }, { "wireAlpha", (double)Set.WireAlpha }, { "maskTint", Set.MaskTint }, { "tool", Set.Tool }, { "wetBrush", Set.WetBrush }, { "maskAlpha", (double)Set.MaskAlpha }, { "keepOnReplace", Set.KeepOnReplace }, { "mode", Set.Mode }, { "pick", Set.Pick }, { "falloff", Set.Falloff }, { "soft", (double)Set.Soft }, { "pen", Set.Pen }, { "pressure", (double)PenPressure() }, { "part", Set.Part },
        };

        private static Dictionary<string, object> DriverOut(Driver d) => d == null ? null : new Dictionary<string, object>
        {
            { "kind", d.Kind }, { "slot", d.Slot }, { "states", d.States }, { "outfitOnly", d.OutfitOnly },
            { "joint", d.Joint }, { "axis", d.Axis }, { "sign", (double)d.Sign }, { "rest", (double)d.Rest },
            { "from", (double)d.From }, { "to", (double)d.To }, { "smooth", d.Smooth },
        };

        /// <summary>{id?} → {on, chara, settings, parts:[…], layers:[{id, name, weight, mute, solo, driver, live, reading, parts}], active, hover}</summary>
        private object State(Dictionary<string, object> a)
        {
            var o = new Dictionary<string, object>
            {
                { "on", _on }, { "chara", _cha != null ? (object)IdOf(_cha) : null }, { "settings", SettingsOut() },
                { "targets", _targets.Where(x => x != null).Select(x => (object)IdOf(x)).ToList() },
                { "hover", _hover != null ? PathOf(_hover.Part.Cha, _hover.Part.Renderer) : null },
                { "stroking", _stroke != null },
                { "selection", SelectionOut() },
            };
            int id = a.GetInt("id", _cha != null ? IdOf(_cha) : -1);
            var cha = id != -1 ? OwnerOf(id) : null;
            if (cha != null)
            {
                var cs = ShapeOf(cha, false);
                if (cs != null) Drive(cs); // what each layer shows at, as of now
                var list = new List<object>();
                var maskParts = new Dictionary<int, List<object>>(); // mask → the parts it's on
                foreach (var r in Renderers(cha))
                {
                    string kind = Kind(cha, r.transform);
                    if (!Sculptable(r, kind)) continue;
                    var m = MeshOf(r);
                    if (m == null) continue;
                    string key = KeyOf(cha, r, kind);
                    PartData d = null;
                    bool edited = cs != null && cs.Data.TryGetValue(key, out d) && d.Any();
                    if (d != null)
                        foreach (var kv in d.Masks)
                            if (kv.Value != null && kv.Value.Any(x => x > 0.01f))
                                (maskParts.TryGetValue(kv.Key, out var mp) ? mp : maskParts[kv.Key] = new List<object>()).Add(PathOf(cha, r));
                    list.Add(new Dictionary<string, object>
                    {
                        { "path", PathOf(cha, r) }, { "kind", kind }, { "skinned", r is SkinnedMeshRenderer }, { "vertices", m.vertexCount },
                        { "shown", Shown(r) }, { "readable", Readable(m) }, { "edited", edited }, { "slot", SlotOf(cha, r.transform, kind) },
                        { "subdiv", d?.Subdiv ?? 0 }, { "smooth", d?.SubSmooth ?? true },
                        { "masked", d?.MaskedCount() ?? 0 },
                        { "wet", WetShareOf(cha, r, d) },
                        { "layers", edited ? d.Delta.Keys.Concat(d.Follow.Keys).Distinct().Where(k => NonZero(d.Delta.TryGetValue(k, out var x) ? x : null) || NonZero(d.Follow.TryGetValue(k, out var y) ? y : null)).Select(k => (object)k).ToList() : new List<object>() },
                    });
                }
                o["parts"] = list;
                o["layers"] = cs == null ? new List<object>() : cs.Layers.Select(l => (object)new Dictionary<string, object>
                {
                    { "id", l.Id }, { "name", l.Name }, { "weight", (double)l.Weight }, { "mute", l.Mute }, { "solo", l.Solo },
                    { "driver", DriverOut(l.Driver) }, { "live", (double)Effective(cs, l) },
                    { "reading", l.Driver != null && l.Driver.Kind != "clothes" && !float.IsNaN(Reading(cs, l.Driver)) ? (object)(double)Reading(cs, l.Driver) : null },
                    { "parts", cs.Data.Values.Count(d => NonZero(d.Delta.TryGetValue(l.Id, out var x) ? x : null) || NonZero(d.Follow.TryGetValue(l.Id, out var y) ? y : null)) },
                }).ToList();
                o["active"] = cs?.Active ?? -1;
                o["masks"] = cs == null ? new List<object>() : cs.Masks.Select(m => (object)new Dictionary<string, object>
                {
                    { "id", m.Id }, { "name", m.Name }, { "color", Hex(m.Color) }, { "strength", (double)m.Strength }, { "on", m.On }, { "shown", m.Shown },
                    { "parts", maskParts.TryGetValue(m.Id, out var mp) ? mp : new List<object>() },
                }).ToList();
                o["maskActive"] = cs?.MaskActive ?? -1;
                o["wetLayers"] = cs == null ? new List<object>() : WetLayersOut(cs);
                o["wetActive"] = cs?.WetActive ?? -1;
                o["dripFlow"] = cs?.DripFlow ?? true;
                o["dripSize"] = new Dictionary<string, object> { { "length", (double)(cs?.DripLength ?? 0.08f) }, { "width", (double)(cs?.DripWidth ?? 0.005f) } };
                o["drips"] = cs == null ? new List<object>() : DripsOut(cha, cs);
                o["dripRun"] = (double)(cs?.DripRun ?? 1f);
            }
            return o;
        }

        /// <summary>Which hair (back, front, side, extension) or clothes slot (top, bottom…) a part belongs to (-1: none).</summary>
        private static int SlotOf(Component owner, Transform t, string kind)
        {
            if (!(owner is ChaControl cha)) return -1;
            var gs = kind == "hair" ? cha.objHair : kind == "clothes" ? cha.objClothes : kind == "accessory" ? cha.objAccessory : null;
            if (gs == null) return -1;
            for (int i = 0; i < gs.Length; i++) if (gs[i] != null && t.IsChildOf(gs[i].transform)) return i;
            return -1;
        }

        /// <summary>{id, path?, layer?} → that part (every layer), that layer (every part) or all of it, back to how the game made it. One undo step.</summary>
        private static object Reset(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            var cs = ShapeOf(cha, false);
            if (cs == null) return 0;
            string only = a.GetString("path");
            int layer = a.GetInt("layer", -1);
            var before = cs.CloneState();
            int n = 0;
            foreach (var kv in cs.Data)
            {
                bool body = false;
                if (only != null)
                {
                    // a part by its path (clothes: in the outfit worn now); resetting the body takes what follows it too
                    string path = kv.Key.StartsWith("outfit", StringComparison.Ordinal) ? kv.Key.Substring(kv.Key.IndexOf(':') + 1) : kv.Key;
                    bool mine = path == only && (!kv.Key.StartsWith("outfit", StringComparison.Ordinal) || kv.Key.StartsWith("outfit" + ((cha as ChaControl)?.fileStatus.coordinateType ?? -1) + ":", StringComparison.Ordinal));
                    if (!mine) continue;
                    body = !kv.Key.StartsWith("outfit", StringComparison.Ordinal) && only.EndsWith("o_body_a", StringComparison.Ordinal);
                }
                var d = kv.Value;
                if (!d.Any()) continue;
                n++;
                foreach (var k in d.Delta.Keys.ToList()) if (layer < 0 || k == layer) d.Delta.Remove(k);
                foreach (var k in d.Follow.Keys.ToList()) if (layer < 0 || k == layer) d.Follow.Remove(k);
                foreach (var k in d.NormalD.Keys.ToList()) if (layer < 0 || k == layer) d.NormalD.Remove(k);
                if (layer < 0)
                {
                    d.Hidden.Clear();
                    // back to the game's points the way Subdivide goes down (masks, wetness and drips come along); a part
                    // not on now (another outfit's) can't be measured, so it stays as fine as it is
                    if (d.Subdiv > 0 && GameMeshFor(cha, kv.Key, out var game, out string kind))
                    {
                        bool carried;
                        try { carried = Relevel(cs, kv.Key, d, game, kind, 0, true); }
                        catch (Exception) { carried = false; } // (its finer mesh can't be made: nothing was changed yet)
                        if (!carried) d.Subdiv = 0;
                    }
                }
                if (body)
                    foreach (var c in cs.Data.Values) { c.Follow.Clear(); foreach (var k in c.NormalD.Keys.ToList()) if (!c.Delta.ContainsKey(k)) c.NormalD.Remove(k); }
            }
            if (n == 0) return 0;
            foreach (var d in cs.Data.Values)
                foreach (var k in d.NormalD.Keys.ToList()) d.NormalD.Remove(k); // worked out again from what's left
            Push(cha, before, only != null ? "Reset a part's shape" : layer >= 0 ? "Reset a sculpt layer" : "Reset the sculpting");
            Put(cha, cs);
            return n;
        }

        /// <summary>
        /// One step of a brush, from a script or test: {id, at:[x,y,z], from?:[x,y,z] (default Studio's camera), brush?,
        /// radius?, strength?, mirror?, follow?, path?, drag?} → {hit, path, kind, moved, edited, layer, ms}. Steps with the
        /// same drag are one undo step.
        /// </summary>
        private static object StrokeCommand(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            var cam = Camera.main ?? throw new BridgeException("Studio's camera isn't there");
            var at = V3(a, "at");
            var from = a.Has("from") ? V3(a, "from") : cam.transform.position;
            var ray = new Ray(from, (at - from).normalized);
            var sw = Stopwatch.StartNew();
            var aim = AimAt(cha, ray, a.GetString("path"));
            if (aim == null) return new Dictionary<string, object> { { "hit", false } };
            string brush = a.GetString("brush") ?? Set.Brush;
            float radius = a.Has("radius") ? a.GetFloat("radius") : Set.Radius;
            float amount = a.Has("strength") ? a.GetFloat("strength") : Set.Strength;
            if (brush == "deflate") { brush = "inflate"; amount = -amount; }
            bool follow = a.Has("follow") ? a.GetBool("follow") : Set.Follow;
            var before = Snap(cha);
            if (brush == "wet" || brush == "dry" || brush == "soften")
            {
                PaintWet(aim.Part, aim.Point, radius, brush == "dry" ? -Mathf.Abs(amount) : Mathf.Abs(amount), brush == "soften", a.Has("mirror") ? a.GetBool("mirror") : Set.Mirror);
                Push(cha, before, "Wetness", a.GetString("drag"));
                Changed(cha);
                return new Dictionary<string, object> { { "hit", true }, { "path", PathOf(cha, aim.Part.Renderer) }, { "kind", aim.Part.Kind }, { "wet", WetShare(aim.Part, aim.Part.Data) } };
            }
            if (brush == "mask")
            {
                PaintMask(aim.Part, aim.Point, radius, amount, a.Has("mirror") ? a.GetBool("mirror") : Set.Mirror);
                Push(cha, before, "Paint the mask", a.GetString("drag"));
                Changed(cha);
                return new Dictionary<string, object> { { "hit", true }, { "path", PathOf(cha, aim.Part.Renderer) }, { "kind", aim.Part.Kind }, { "masked", aim.Part.Data?.MaskedCount() ?? 0 }, { "mask", ShapeOf(cha, true).MaskActive } };
            }
            var layer = Target(cha, out float scale, out string why) ?? throw new BridgeException(why);
            if (follow && aim.Part.Kind == "body") FollowersOf(aim.Part);
            var delta = DeltaOf(aim.Part, layer.Id, false);
            int was = delta.Count(d => d != Vector3.zero);
            Apply(aim.Part, layer, scale, brush, aim.Point, aim.Normal, radius, amount, aim.Point, aim.Normal, a.Has("mirror") ? a.GetBool("mirror") : Set.Mirror, follow);
            Push(cha, before, "Sculpt", a.GetString("drag"));
            Changed(cha);
            int now = delta.Count(d => d != Vector3.zero);
            return new Dictionary<string, object>
            {
                { "hit", true }, { "path", PathOf(cha, aim.Part.Renderer) }, { "kind", aim.Part.Kind }, { "point", L(aim.Point) },
                { "moved", now - was }, { "edited", now }, { "layer", layer.Id }, { "ms", sw.Elapsed.TotalMilliseconds },
            };
        }

        /// <summary>Tests: {at:[px,py], press?, release?, shift?, ctrl?, end?, screenOf?:[x,y,z]} → the brush's state.</summary>
        private object Simulate(Dictionary<string, object> a)
        {
            if (a.Has("screenOf"))
            {
                var cam = Camera.main;
                var sp = cam != null ? cam.WorldToScreenPoint(V3(a, "screenOf")) : Vector3.zero;
                return new Dictionary<string, object> { { "screen", L(sp) }, { "size", new List<object> { Screen.width, Screen.height } } };
            }
            if (a.GetBool("end")) { _simMouse = null; _simHeld = false; _simDown = false; _simShift = _simCtrl = false; return State(a); }
            var at = a.GetList("at");
            if (at.Count >= 2) _simMouse = new Vector2(Convert.ToSingle(at[0]), Convert.ToSingle(at[1]));
            _simShift = a.GetBool("shift");
            _simCtrl = a.GetBool("ctrl");
            if (a.GetBool("press")) { _simDown = true; _simHeld = true; }
            if (a.GetBool("release")) { _simHeld = false; }
            var st = (Dictionary<string, object>)State(a);
            st["cameraBlocked"] = BlocksCamera;
            return st;
        }

        // ---- layers

        /// <summary>
        /// {id, op, layer?, …}: add {name?} · activate · rename {name} · set {weight?, mute?, solo?, drag?} ·
        /// driver {driver:{joint, axis, sign, rest, from, to, smooth} | null, toPose?: the To reading from the joint now, drag?} ·
        /// mirror {from: "left" | "right"} · merge {into} · delete. → the state. One undo step each (a set or driver drag: one).
        /// </summary>
        private static object LayerCommand(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            var cs = ShapeOf(cha, true);
            string op = a.GetString("op") ?? "";
            var before = cs.CloneState();
            Layer L0() => cs.LayerOf(a.GetInt("layer", cs.Active)) ?? throw new BridgeException("No such layer");
            string label;
            bool rebuild = false;
            switch (op)
            {
                case "add":
                    {
                        if (cs.Layers.Count >= FileLayersMax) throw new BridgeException("That's the most layers a character can have (" + FileLayersMax + ")");
                        string name = (a.GetString("name") ?? "").Trim();
                        if (name.Length == 0) { int k = cs.Layers.Count + 1; while (cs.Layers.Any(x => x.Name == "Layer " + k)) k++; name = "Layer " + k; }
                        var l = new Layer { Id = cs.NextId++, Name = name };
                        cs.Layers.Add(l);
                        cs.Active = l.Id;
                        label = "New sculpt layer";
                        break;
                    }
                case "activate":
                    cs.Active = L0().Id;
                    StudioBridgePlugin.Instance?.Broadcast("shape.changed", new Dictionary<string, object> { { "id", a.GetInt("id") } });
                    return Instance.State(a); // not an edit
                case "rename":
                    {
                        string name = (a.GetString("name") ?? "").Trim();
                        if (name.Length == 0) throw new BridgeException("Name the layer");
                        L0().Name = name;
                        label = "Rename a sculpt layer";
                        break;
                    }
                case "set":
                    {
                        var l = L0();
                        if (a.Has("weight")) l.Weight = Mathf.Clamp01(a.GetFloat("weight"));
                        if (a.Has("mute")) l.Mute = a.GetBool("mute");
                        if (a.Has("solo")) l.Solo = a.GetBool("solo");
                        label = a.Has("weight") ? "Layer weight" : "Layer on / off";
                        break;
                    }
                case "driver":
                    {
                        var l = L0();
                        if (a.ContainsKey("driver") && a["driver"] == null) l.Driver = null;
                        else
                        {
                            var d = (a.Has("driver") ? a["driver"] as Dictionary<string, object> : null) ?? new Dictionary<string, object>();
                            var dr = l.Driver?.Clone() ?? new Driver();
                            if (d.Has("kind"))
                            {
                                string k = d.GetString("kind");
                                if (!new[] { "turn", "move", "clothes", "mouth", "eyes" }.Contains(k)) throw new BridgeException("No such kind of trigger");
                                if (k != dr.Kind)
                                {
                                    // sensible ranges for the new kind
                                    dr.From = 0f;
                                    dr.To = k == "turn" ? 90f : k == "move" ? 0.1f : 100f;
                                }
                                dr.Kind = k;
                            }
                            if (d.Has("slot")) dr.Slot = Mathf.Clamp(d.GetInt("slot"), 0, 8);
                            if (d.Has("states")) dr.States = d.GetInt("states") & 15;
                            if (d.Has("outfitOnly")) dr.OutfitOnly = d.GetInt("outfitOnly", -1);
                            if (d.Has("joint")) dr.Joint = d.GetString("joint");
                            if (d.Has("axis")) dr.Axis = Mathf.Clamp(d.GetInt("axis"), 0, 2);
                            if (d.Has("sign")) dr.Sign = d.GetFloat("sign") < 0 ? -1f : 1f;
                            if (d.Has("rest")) dr.Rest = d.GetFloat("rest");
                            if (d.Has("from")) dr.From = d.GetFloat("from");
                            if (d.Has("to")) dr.To = d.GetFloat("to");
                            if (d.Has("smooth")) dr.Smooth = d.GetBool("smooth");
                            bool jointKind = dr.Kind == "turn" || dr.Kind == "move";
                            if (jointKind && (string.IsNullOrEmpty(dr.Joint) || JointOf(cs, dr.Joint, true) == null)) throw new BridgeException("That joint isn't on this character");
                            float now = dr.Kind == "clothes" ? float.NaN : Reading(cs, dr);
                            float step = dr.Kind == "move" ? 1000f : 10f;
                            if (a.GetBool("toPose") && !float.IsNaN(now)) dr.To = Mathf.Round(now * step) / step;
                            if (a.GetBool("fromPose") && !float.IsNaN(now)) dr.From = Mathf.Round(now * step) / step;
                            l.Driver = dr;
                        }
                        label = "Layer driver";
                        break;
                    }
                case "mirror":
                    MirrorLayer(cha, cs, L0(), a.GetString("from") == "left");
                    label = "Mirror a sculpt layer";
                    break;
                case "merge":
                    {
                        var l = L0();
                        var into = cs.LayerOf(a.GetInt("into", -1)) ?? throw new BridgeException("Merge into which layer?");
                        if (into == l) throw new BridgeException("Pick another layer to merge into");
                        if (l.Driver != null || into.Driver != null) throw new BridgeException("Layers that follow a joint keep their own: merge layers without one");
                        // by the weights set by hand (mute and solo are only for now): what it showed at, measured in the other's
                        if (Mathf.Clamp01(into.Weight) < 1e-3f) throw new BridgeException("The layer “" + into.Name + "” is at 0%: turn it up to merge into it");
                        float wl = Mathf.Clamp01(l.Weight), wi = Mathf.Clamp01(into.Weight);
                        foreach (var d in cs.Data.Values)
                        {
                            foreach (var map in new[] { d.Delta, d.Follow })
                            {
                                if (!map.TryGetValue(l.Id, out var src)) continue;
                                if (!map.TryGetValue(into.Id, out var dst)) map[into.Id] = dst = new Vector3[src.Length];
                                for (int i = 0; i < src.Length; i++) dst[i] += src[i] * (wl / wi);
                                map.Remove(l.Id);
                            }
                            d.NormalD.Remove(l.Id);
                            d.NormalD.Remove(into.Id);
                        }
                        cs.Layers.Remove(l);
                        if (cs.Active == l.Id) cs.Active = into.Id;
                        label = "Merge sculpt layers";
                        rebuild = true;
                        break;
                    }
                case "delete":
                    {
                        var l = L0();
                        foreach (var d in cs.Data.Values) { d.Delta.Remove(l.Id); d.Follow.Remove(l.Id); d.NormalD.Remove(l.Id); }
                        int at = cs.Layers.IndexOf(l);
                        cs.Layers.Remove(l);
                        if (cs.Active == l.Id) cs.Active = cs.Layers.Count > 0 ? cs.Layers[Mathf.Clamp(at - 1, 0, cs.Layers.Count - 1)].Id : -1;
                        label = "Delete a sculpt layer";
                        rebuild = true;
                        break;
                    }
                default: throw new BridgeException("Unknown layer action");
            }
            Push(cha, before, label, op == "set" || op == "driver" ? a.GetString("drag") : null);
            if (rebuild) Put(cha, cs);
            else Changed(cha);
            return Instance.State(a);
        }

        /// <summary>One side of a layer copied onto the other, mirrored (every part; the body's clothes follow).</summary>
        private static void MirrorLayer(Component cha, CharaShape cs, Layer l, bool fromLeft)
        {
            foreach (var r in Renderers(cha))
            {
                string kind = Kind(cha, r.transform);
                if (!Sculptable(r, kind)) continue;
                if (!cs.Data.TryGetValue(KeyOf(cha, r, kind), out var d) || !d.Delta.TryGetValue(l.Id, out var delta)) continue;
                Part p;
                try { p = PartOf(cha, r); }
                catch { continue; }
                if (p.Data == null) continue;
                var map = MirrorMap(p);
                float right = RightSign(p);
                var changed = new HashSet<int>();
                for (int i = 0; i < delta.Length; i++)
                {
                    int j = map[i];
                    if (j < 0 || j == i) continue;
                    bool srcIsRight = p.Base[i].x * right > 0f;
                    if (srcIsRight == fromLeft) continue; // i is on the side being written
                    delta[j] = new Vector3(-delta[i].x, delta[i].y, delta[i].z);
                    changed.Add(j);
                }
                if (changed.Count == 0) continue;
                d.NormalD.Remove(l.Id);
                Pose(p);
                Changed(p, l.Id, changed, kind == "body");
            }
        }

        /// <summary>Which way (+x or −x of the mesh) is the character's right: from where its right upper arm is bound.</summary>
        private static float RightSign(Part p)
        {
            if (p.Skin != null && p.Bind != null)
            {
                var bones = p.Skin.bones;
                for (int b = 0; b < bones.Length && b < p.Bind.Length; b++)
                    if (bones[b] != null && bones[b].name.EndsWith("_R", StringComparison.Ordinal) && bones[b].name.StartsWith("cf_j_", StringComparison.Ordinal))
                    {
                        float x = p.Bind[b].inverse.GetColumn(3).x;
                        if (Mathf.Abs(x) > 1e-4f) return Mathf.Sign(x);
                    }
            }
            return -1f;
        }

        /// <summary>{id: from, to:[ids]} → the characters given this one's layers (parts whose meshes match). One undo step.</summary>
        private static object Copy(Dictionary<string, object> a)
        {
            var src = ChaOf(a);
            var cs = ShapeOf(src, false);
            if (cs == null || cs.Layers.Count == 0) throw new BridgeException("This character has no sculpting to copy");
            var targets = a.GetList("to").Select(o => SceneApi.FindOci(Convert.ToInt32(o)) as OCIChar).Where(c => c?.charInfo != null && c.charInfo != src).Select(c => c.charInfo).Distinct().ToList();
            if (targets.Count == 0) throw new BridgeException("Pick the characters to copy to");
            int n = 0;
            UndoStack.BeginGroup();
            try
            {
                foreach (var t in targets)
                {
                    var before = ShapeOf(t, true).CloneState();
                    var copy = before.CloneState();
                    // clothes are each outfit's own: only the body and hair go across, in place of theirs (its clothes'
                    // sculpting, masks, liquids and drips stay); what its clothes did to follow its body goes, made again below
                    foreach (var d in copy.Data.Values) d.Follow.Clear();
                    bool Outfit(string k) => k.StartsWith("outfit", StringComparison.Ordinal);
                    PutLayers(t, copy, cs, false, k => !Outfit(k), k => Outfit(k) ? null : k, false);
                    Push(t, before, "Copy sculpting");
                    Put(t, copy);
                    // the clothes follow the copied body
                    foreach (var r in Renderers(t))
                    {
                        if (Kind(t, r.transform) != "body" || !Sculptable(r, "body")) continue;
                        Part p;
                        try { p = PartOf(t, r); } catch { continue; }
                        if (p.Data == null) continue;
                        foreach (var l in copy.Layers) if (p.Data.Delta.ContainsKey(l.Id)) Changed(p, l.Id, Enumerable.Range(0, p.Base.Length).ToList(), true);
                    }
                    n++;
                }
            }
            finally { UndoStack.EndGroup("Copy sculpting"); }
            return n;
        }

        /// <summary>{id, path} → Studio's camera turned to that part (its middle, at a distance to see all of it).</summary>
        private static object Focus(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            string path = a.GetString("path");
            var r = Renderers(cha).FirstOrDefault(x => PathOf(cha, x) == path) ?? throw new BridgeException("No such part");
            var cc = SceneApi.Studio.cameraCtrl;
            var b = r.bounds;
            var d = cc.Export();
            d.pos = b.center;
            d.distance = new Vector3(0f, 0f, -Mathf.Clamp(b.extents.magnitude * 2.6f, 0.15f, 6f));
            cc.Import(d);
            return true;
        }

        /// <summary>
        /// Tests: {id, path} → {moved}: how far the sculpting moves the part as the renderer draws it now (the skinned mesh
        /// baked with our layers at their weights, against baked with them at 0).
        /// </summary>
        private static object Shows(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            string path = a.GetString("path");
            var r = Renderers(cha).FirstOrDefault(x => PathOf(cha, x) == path) as SkinnedMeshRenderer ?? throw new BridgeException("No such skinned part");
            if (!Parts.TryGetValue(r, out var p) || p.Copy == null) return new Dictionary<string, object> { { "moved", 0.0 }, { "ours", false } };
            foreach (var cs in Shapes.Values) Drive(cs);
            Weigh(p, true);
            var on = new Mesh();
            r.BakeMesh(on);
            var keep = p.ShapeIndex.Values.Where(i => i < p.Copy.blendShapeCount).ToDictionary(i => i, i => r.GetBlendShapeWeight(i));
            foreach (var i in keep.Keys) r.SetBlendShapeWeight(i, 0f);
            var off = new Mesh();
            r.BakeMesh(off);
            foreach (var kv in keep) r.SetBlendShapeWeight(kv.Key, kv.Value);
            var v1 = on.vertices;
            var v0 = off.vertices;
            float most = 0f;
            int count = 0;
            for (int i = 0; i < v1.Length && i < v0.Length; i++)
            {
                float d = (v1[i] - v0[i]).magnitude;
                most = Mathf.Max(most, d);
                if (d > 1e-5f) count++;
            }
            UnityEngine.Object.Destroy(on);
            UnityEngine.Object.Destroy(off);
            return new Dictionary<string, object>
            {
                { "moved", (double)most }, { "count", count }, { "ours", MeshOf(r) == p.Copy }, { "shapes", p.Copy.blendShapeCount },
                { "weights", keep.Select(kv => (object)(double)kv.Value).ToList() },
            };
        }

        // ------------------------------------------------------------------ Timeline: a layer's weight as a track

        /// <summary>On its own: without Timeline a class holding these delegates can't load, and would take ShapeApi with it.</summary>
        private static class Tracks
        {
            [MethodImpl(MethodImplOptions.NoInlining)]
            internal static void Register()
            {
                Layer LayerFor(ObjectCtrlInfo oci, object p)
                {
                    var cs = oci is OCIChar c ? ShapeOf(c.charInfo, false) : null;
                    return cs != null && int.TryParse(p as string, NumberStyles.Integer, CultureInfo.InvariantCulture, out int id) ? cs.LayerOf(id) : null;
                }
                TL.AddInterpolableModel(new InterpolableModel("Keyframe Studio", "shape.weight", "Sculpt layer weight",
                    (oci, p, l, r, f) => { var x = LayerFor(oci, p); if (x != null) x.Weight = Mathf.Clamp01(Mathf.LerpUnclamped((float)l, (float)r, f)); },
                    null,
                    oci => oci is OCIChar c && ShapeOf(c.charInfo, false)?.Layers.Count > 0,
                    (oci, p) => LayerFor(oci, p)?.Weight ?? 0f,
                    (p, node) => float.Parse(node.Attributes["value"].Value, CultureInfo.InvariantCulture),
                    (p, w, o) => w.WriteAttributeString("value", ((float)o).ToString("R", CultureInfo.InvariantCulture)),
                    oci => (oci is OCIChar c ? ShapeOf(c.charInfo, false)?.Active ?? -1 : -1).ToString(CultureInfo.InvariantCulture),
                    (oci, node) => node.Attributes["parameter"]?.Value,
                    (oci, w, p) => w.WriteAttributeString("parameter", (string)p),
                    null, true,
                    (name, oci, p) => "Sculpt: " + (LayerFor(oci, p)?.Name ?? "layer " + p)));
                // Character › Wet: how much of the painted wetness shows
                // a liquid by its id (older tracks said "amount": the first liquid)
                WetLayer WetFor(ObjectCtrlInfo oci, object p)
                {
                    var cs = oci is OCIChar c ? ShapeOf(c.charInfo, false) : null;
                    if (cs == null) return null;
                    return int.TryParse(p as string, NumberStyles.Integer, CultureInfo.InvariantCulture, out int id) ? cs.WetLayers.FirstOrDefault(l => l.Id == id) : cs.WetLayers.FirstOrDefault();
                }
                TL.AddInterpolableModel(new InterpolableModel("Keyframe Studio", "shape.wet", "Liquid amount",
                    (oci, p, l, r, f) => { var x = WetFor(oci, p); if (x != null) x.Amount = Mathf.Clamp01(Mathf.LerpUnclamped((float)l, (float)r, f)); },
                    null,
                    oci => oci is OCIChar c && ShapeOf(c.charInfo, false)?.WetLayers.Count > 0,
                    (oci, p) => WetFor(oci, p)?.Amount ?? 0f,
                    (p, node) => float.Parse(node.Attributes["value"].Value, CultureInfo.InvariantCulture),
                    (p, w, o) => w.WriteAttributeString("value", ((float)o).ToString("R", CultureInfo.InvariantCulture)),
                    oci => (oci is OCIChar c ? ShapeOf(c.charInfo, false)?.WetActive ?? -1 : -1).ToString(CultureInfo.InvariantCulture),
                    (oci, node) => node.Attributes["parameter"]?.Value ?? "amount",
                    (oci, w, p) => w.WriteAttributeString("parameter", (string)p),
                    null, true,
                    (name, oci, p) => "Liquid: " + (WetFor(oci, p)?.Name ?? "liquid")));
                // … and how far the drips have run
                TL.AddInterpolableModel(new InterpolableModel("Keyframe Studio", "shape.drips", "Drips run",
                    (oci, p, l, r, f) => { var x = oci is OCIChar c ? ShapeOf(c.charInfo, false) : null; if (x != null) x.DripRun = Mathf.Clamp01(Mathf.LerpUnclamped((float)l, (float)r, f)); },
                    null,
                    oci => oci is OCIChar c && ShapeOf(c.charInfo, false)?.Drips.Count > 0,
                    (oci, p) => (oci is OCIChar c ? ShapeOf(c.charInfo, false)?.DripRun : null) ?? 1f,
                    (p, node) => float.Parse(node.Attributes["value"].Value, CultureInfo.InvariantCulture),
                    (p, w, o) => w.WriteAttributeString("value", ((float)o).ToString("R", CultureInfo.InvariantCulture)),
                    oci => "run",
                    (oci, node) => node.Attributes["parameter"]?.Value ?? "run",
                    (oci, w, p) => w.WriteAttributeString("parameter", (string)p),
                    null, true,
                    (name, oci, p) => "Drips run"));
            }
        }
    }
}
