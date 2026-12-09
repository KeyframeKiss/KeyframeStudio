using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Character › Wet: liquids painted on a character's (or item's) parts with the sculpt brush in its "wet" tool. Each
    /// liquid is a layer — its colour, how see-through, gloss, darkening, and an amount that can be keyed — and each part
    /// keeps how wet it is, per layer, in a texture of its own (see ShapeWetTex), saved with the sculpting.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        /// <summary>A liquid: what it looks like, and how much of it shows (keyable).</summary>
        internal sealed class WetLayer
        {
            public int Id;
            public string Name;
            public Color32 Color = new Color32(255, 255, 255, 255);
            public float Opacity;        // 0 clear like water … 1 thick like paint: its own colour shows this much
            public float Gloss = 0.6f;   // how shiny
            public float Darken = 0.35f; // how much darker what's under it gets (clear liquids)
            public float Amount = 1f;    // all of it, fading in or out (keyable)
            public bool Shown = true;
            public WetLayer Clone() => (WetLayer)MemberwiseClone();
            public Dictionary<string, object> Out(int parts) => new Dictionary<string, object>
            {
                { "id", Id }, { "name", Name }, { "color", Hex(Color) }, { "opacity", (double)Opacity }, { "gloss", (double)Gloss },
                { "darken", (double)Darken }, { "amount", (double)Amount }, { "shown", Shown }, { "parts", parts },
            };
        }

        /// <summary>The liquid being painted (made — water — and picked when there's none).</summary>
        private static WetLayer ActiveWet(CharaShape cs, bool make)
        {
            var l = cs.WetLayers.FirstOrDefault(x => x.Id == cs.WetActive);
            if (l != null || !make) return l;
            l = cs.WetLayers.FirstOrDefault() ?? NewWet(cs, "Water");
            cs.WetActive = l.Id;
            return l;
        }

        private static WetLayer NewWet(CharaShape cs, string name)
        {
            name = (name ?? "").Trim();
            if (name.Length == 0) { int k = cs.WetLayers.Count + 1; while (cs.WetLayers.Any(x => x.Name == "Liquid " + k)) k++; name = "Liquid " + k; }
            string plain = name;
            for (int k = 2; cs.WetLayers.Any(x => x.Name == name); k++) name = plain + " " + k;
            var l = new WetLayer { Id = cs.NextWet++, Name = name };
            cs.WetLayers.Add(l);
            return l;
        }

        /// <summary>The wet brush, into the picked liquid (see PaintWetTex).</summary>
        private static void PaintWet(Part p, Vector3 hit, float radius, float amount, bool soften, bool mirror)
        {
            var layer = ActiveWet(ShapeOf(p.Cha, true), true);
            PaintWetTex(p, layer.Id, hit, radius, amount, soften, mirror);
            WetChanged();
        }

        /// <summary>
        /// {id, op, …} → the state. The liquids: add {name?, color?, opacity?, gloss?, darken?} · activate {layer} ·
        /// rename {layer, name} · set {layer?, color?, opacity?, gloss?, darken?, amount?, shown?, drag?} · delete {layer}.
        /// Painted wetness (the picked liquid, or {layer}; {all: true} every liquid): clear (a part, or every part) ·
        /// fill (a part) · soften {steps?}. look {…}: set on the picked liquid. One undo step each (a slider drag: one).
        /// </summary>
        private static object WetCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, true);
            string op = a.GetString("op") ?? "";
            var before = cs.CloneState();
            WetLayer L0() => (a.Has("layer") ? cs.WetLayers.FirstOrDefault(x => x.Id == a.GetInt("layer", -1)) : ActiveWet(cs, true)) ?? throw new BridgeException("No such liquid");
            void Look(WetLayer l)
            {
                if (a.Has("color")) l.Color = ParseHex(a.GetString("color"));
                if (a.Has("opacity")) l.Opacity = Mathf.Clamp01(a.GetFloat("opacity"));
                if (a.Has("gloss")) l.Gloss = Mathf.Clamp01(a.GetFloat("gloss"));
                if (a.Has("darken")) l.Darken = Mathf.Clamp01(a.GetFloat("darken"));
                if (a.Has("amount")) l.Amount = Mathf.Clamp01(a.GetFloat("amount"));
                if (a.Has("shown")) l.Shown = a.GetBool("shown");
            }
            string label;
            switch (op)
            {
                case "add":
                    {
                        if (cs.WetLayers.Count >= FileLiquidsMax) throw new BridgeException("That's the most liquids a character can have (" + FileLiquidsMax + ")");
                        var l = NewWet(cs, a.GetString("name"));
                        Look(l);
                        cs.WetActive = l.Id;
                        label = "New liquid";
                        break;
                    }
                case "activate":
                    cs.WetActive = L0().Id;
                    StudioBridgePlugin.Instance?.Broadcast("shape.changed", new Dictionary<string, object> { { "id", a.GetInt("id") } });
                    return Instance.State(a); // not an edit
                case "rename":
                    {
                        string name = (a.GetString("name") ?? "").Trim();
                        if (name.Length == 0) throw new BridgeException("Name the liquid");
                        L0().Name = name;
                        label = "Rename a liquid";
                        break;
                    }
                case "set":
                case "look":
                    Look(L0());
                    label = a.Has("amount") ? "Liquid amount" : "Liquid look";
                    break;
                case "delete":
                    {
                        var l = L0();
                        foreach (var d in cs.Data.Values) { d.Wets.Remove(l.Id); d.WetsOld.Remove(l.Id); }
                        cs.Drips.RemoveAll(x => x.Layer == l.Id);
                        ClearFluid(owner, l.Id); // its flowing liquid too (it would paint the liquid back on)
                        int at = cs.WetLayers.IndexOf(l);
                        cs.WetLayers.Remove(l);
                        if (cs.WetActive == l.Id) cs.WetActive = cs.WetLayers.Count > 0 ? cs.WetLayers[Mathf.Clamp(at - 1, 0, cs.WetLayers.Count - 1)].Id : -1;
                        label = "Delete a liquid";
                        break;
                    }
                case "clear":
                case "fill":
                case "soften":
                    {
                        string path = a.GetString("path");
                        bool all = a.GetBool("all");
                        var layer = all ? null : L0();
                        bool WetHere(PartData d) => all ? d.AnyWet() : d.Wets.TryGetValue(layer.Id, out var w) && w != null && w.Any() || d.WetsOld.TryGetValue(layer.Id, out var o) && o != null;
                        var parts = new List<Part>();
                        foreach (var r in Renderers(owner))
                        {
                            string kind = Kind(owner, r.transform);
                            if (!Sculptable(r, kind)) continue;
                            if (path != null ? PathOf(owner, r) != path : !(cs.Data.TryGetValue(KeyOf(owner, r, kind), out var d) && WetHere(d))) continue;
                            try { parts.Add(PartOf(owner, r)); }
                            catch { /* unreadable: left alone */ }
                        }
                        if (path != null && parts.Count == 0) throw new BridgeException("No such part");
                        if (op == "fill" && (path == null || all)) throw new BridgeException("Pick a part first: Fill covers that part with the picked liquid");
                        int steps = Mathf.Clamp(a.GetInt("steps", 1), 1, 20);
                        foreach (var p in parts)
                        {
                            if (op == "clear")
                            {
                                if (p.Data == null) continue;
                                if (all) { p.Data.Wets.Clear(); p.Data.WetsOld.Clear(); }
                                else { p.Data.Wets.Remove(layer.Id); p.Data.WetsOld.Remove(layer.Id); }
                                continue;
                            }
                            if (p.Data == null && op != "fill") continue; // nothing on it to soften
                            if (p.Data != null) UpgradeOldWet(p, p.Data);
                            foreach (var lid in all ? p.Data.Wets.Keys.ToList() : new List<int> { layer.Id })
                                WholeWet(p, lid, op == "fill", steps);
                        }
                        label = op == "clear" ? "Dry off" : op == "fill" ? "Cover with liquid" : "Soften wetness";
                        break;
                    }
                default: throw new BridgeException("Unknown wetness action");
            }
            Push(owner, before, label, op == "set" || op == "look" ? a.GetString("drag") : null);
            Changed(owner);
            WetChanged();
            return Instance.State(a);
        }

        /// <summary>The liquids for the state, each with how many parts it's on.</summary>
        private static List<object> WetLayersOut(CharaShape cs) =>
            cs.WetLayers.Select(l => (object)l.Out(cs.Data.Values.Count(d => d.Wets.TryGetValue(l.Id, out var w) && w != null && w.Any() || d.WetsOld.ContainsKey(l.Id)))).ToList();

        // ------------------------------------------------------------------ the wet look, drawn in the camera's own render

        /// <summary>One wet draw: a part's renderer (or a drip streak mesh), our material (its wetness and liquid), a sub-mesh.</summary>
        internal struct WetDraw { public Renderer R; public Mesh Mesh; public Material M; public int Sub; public bool Tint; }

        /// <summary>A part's wetness for one liquid on the graphics card, and our material per sub-mesh.</summary>
        private sealed class WetGpu
        {
            public Texture2D Tex;
            public WetMap Src;
            public long Ver = -1;
            public Material[] Mats = new Material[0];
            public bool Used;
            public void Release()
            {
                if (Tex != null) Destroy(Tex);
                Tex = null;
                foreach (var m in Mats) if (m != null) Destroy(m);
                Mats = new Material[0];
            }
        }

        private static readonly Dictionary<KeyValuePair<Renderer, int>, WetGpu> _wetGpu = new Dictionary<KeyValuePair<Renderer, int>, WetGpu>();
        private static readonly List<Part> _wetParts = new List<Part>();
        private static int _wetVer, _wetListVer = -1, _wetListFrame = -1000, _wantFrame = -1;
        private static bool _want;

        // ------------------------------------------------------------------ rain (Look › Atmosphere › Weather)

        internal const string RainName = "Rain";

        /// <summary>
        /// Soak a character (or an item) in rain: a clear "Rain" liquid over every part, made once. Its amount then
        /// follows the weather (RainAmount). One undo step. → the liquid's id
        /// </summary>
        internal static int SoakInRain(int id)
        {
            var owner = OwnerOf(id) ?? throw new BridgeException("Select a character or an item");
            var cs = ShapeOf(owner, true);
            var before = cs.CloneState();
            var l = cs.WetLayers.FirstOrDefault(x => x.Name == RainName);
            if (l == null)
            {
                if (cs.WetLayers.Count >= FileLiquidsMax) throw new BridgeException("That's the most liquids a character can have (" + FileLiquidsMax + ")");
                l = NewWet(cs, RainName);
                l.Opacity = 0f;
                l.Gloss = 0.75f;
                l.Darken = 0.4f;
                l.Color = new Color32(235, 242, 255, 255);
            }
            foreach (var r in Renderers(owner))
            {
                string kind = Kind(owner, r.transform);
                if (!Sculptable(r, kind)) continue;
                Part p;
                try { p = PartOf(owner, r); }
                catch { continue; } // unreadable: left alone
                if (p.Data != null) UpgradeOldWet(p, p.Data);
                WholeWet(p, l.Id, true, 1);
            }
            Push(owner, before, "Soak in rain");
            Changed(owner);
            WetChanged();
            return l.Id;
        }

        /// <summary>Tests: how wet the rain has made anyone (-1: nobody has the Rain liquid).</summary>
        internal static float RainNow()
        {
            float m = -1f;
            foreach (var cs in Shapes.Values)
                foreach (var l in cs.WetLayers)
                    if (l.Name == RainName) m = Mathf.Max(m, l.Amount);
            return m;
        }

        /// <summary>While it rains: every Rain liquid at this amount (following the weather, not an undo step).</summary>
        internal static void RainAmount(float amount)
        {
            amount = Mathf.Clamp01(amount);
            foreach (var cs in Shapes.Values)
                foreach (var l in cs.WetLayers)
                    if (l.Name == RainName) l.Amount = amount;
        }

        /// <summary>Wetness changed: uploaded again, and the picture effects switched on if they weren't.</summary>
        private static void WetChanged()
        {
            _wetVer++;
            _wantFrame = -1;
            // nothing wet any more: the effects go off, and with them WetDraws' own clean-up, so what's on the graphics
            // card for it goes now
            if (!WetWanted()) ReleaseWetGpu();
            try { FxApi.Refresh(); } catch { /* effects unavailable: the tint still shows */ }
        }

        /// <summary>The wetness textures, materials and layouts on the graphics card, and the drips' meshes, gone.</summary>
        private static void ReleaseWetGpu()
        {
            foreach (var g in _wetGpu.Values) g.Release();
            _wetGpu.Clear();
            ReleaseGeo();
            ReleaseDrips();
        }

        /// <summary>Whether anything in the scene is wet (the picture effects stay on for it).</summary>
        internal static bool WetWanted()
        {
            if (FluidWanted()) return true;
            if (Time.frameCount == _wantFrame) return _want;
            _wantFrame = Time.frameCount;
            _want = false;
            foreach (var kv in Shapes)
                if (kv.Key != null && kv.Value.WetLayers.Any(l => l.Shown && l.Amount > 0.001f) && (kv.Value.Drips.Count > 0 || kv.Value.Data.Values.Any(d => d.Wets.Count > 0 || d.WetsOld.Count > 0))) { _want = true; break; }
            return _want;
        }

        /// <summary>The lights the liquids are lit by (set on each material).</summary>
        internal struct WetLights { public Vector4[] Pos, Dir, Col; public int Count; }

        private static void SetLights(Material m, WetLights l)
        {
            m.SetVectorArray("_KfWLPos", l.Pos);
            m.SetVectorArray("_KfWLDir", l.Dir);
            m.SetVectorArray("_KfWLCol", l.Col);
            m.SetFloat("_KfWLCount", l.Count);
        }

        private static void SetLiquid(Material m, WetLayer l)
        {
            m.SetFloat("_KfWetAmount", Mathf.Clamp01(l.Amount));
            Color c = l.Color;
            var lin = QualitySettings.activeColorSpace == ColorSpace.Linear ? c.linear : c;
            m.SetColor("_KfWetColor", new Color(lin.r, lin.g, lin.b, Mathf.Clamp01(l.Opacity)));
            m.SetVector("_KfWetLook", new Vector4(l.Gloss, l.Darken, 0, 0));
        }

        /// <summary>Every shown wet part, once per liquid on it, ready to draw with the wet surface shader.</summary>
        internal static List<WetDraw> WetDraws(Shader surface, WetLights lights, Camera cam)
        {
            var draws = new List<WetDraw>();
            // while the Wet page has the brush: the wet areas tinted too, on the one being painted (Studio's own view only)
            var me = Instance;
            bool tintOn = me != null && me._on && Set.Tool == "wet" && me._cha != null && cam == Camera.main && cam.targetTexture == null && Time.captureFramerate == 0 && !StillsApi.Capturing;
            float tintAlpha = Mathf.Clamp01(Set.MaskAlpha + 0.1f);
            if (Time.frameCount - _wetListFrame > 30 || _wetListVer != _wetVer)
            {
                // which parts are wet: from the saved data too (a loaded character's parts haven't been read yet)
                _wetListFrame = Time.frameCount;
                _wetListVer = _wetVer;
                _wetParts.Clear();
                foreach (var kv in Shapes.ToList())
                {
                    var owner = kv.Key;
                    if (owner == null || !kv.Value.Data.Values.Any(d => d.Wets.Count > 0 || d.WetsOld.Count > 0)) continue;
                    foreach (var r in Renderers(owner))
                    {
                        string kind = Kind(owner, r.transform);
                        if (!Sculptable(r, kind) || !kv.Value.Data.TryGetValue(KeyOf(owner, r, kind), out var d) || d.Wets.Count == 0 && d.WetsOld.Count == 0) continue;
                        try { var p = PartOf(owner, r); if (p.Data == d) { UpgradeOldWet(p, d); _wetParts.Add(p); } }
                        catch { /* unreadable */ }
                    }
                }
            }
            foreach (var g in _wetGpu.Values) g.Used = false;
            foreach (var p in _wetParts)
            {
                if (p.Renderer == null || !Shown(p.Renderer)) continue;
                var cs = p.Shape;
                var d = p.Data;
                if (cs == null || d == null) continue;
                var mesh = MeshOf(p.Renderer);
                if (mesh == null || mesh.vertexCount != d.Vertices) continue;
                bool tint = tintOn && (p.Cha == me._cha || me._targets.Contains(p.Cha));
                var L = LayoutOf(p);
                WetGeo geo = null;
                // in the liquids' order: the later one lies on top
                foreach (var l in cs.WetLayers)
                {
                    if (!l.Shown || l.Amount <= 0.001f && !tint || !d.Wets.TryGetValue(l.Id, out var w) || !Fits(L, w)) continue;
                    if (geo == null) geo = GeoOf(p, mesh);
                    var key = new KeyValuePair<Renderer, int>(p.Renderer, l.Id);
                    if (!_wetGpu.TryGetValue(key, out var g)) _wetGpu[key] = g = new WetGpu();
                    g.Used = true;
                    var tex = WetTexOf(g, w);
                    int subs = mesh.subMeshCount;
                    if (g.Mats.Length != subs)
                    {
                        foreach (var m in g.Mats) if (m != null) Destroy(m);
                        g.Mats = new Material[subs];
                    }
                    for (int s = 0; s < subs; s++)
                    {
                        var m = g.Mats[s];
                        if (m == null || m.shader != surface)
                        {
                            if (m != null) Destroy(m);
                            g.Mats[s] = m = new Material(surface) { hideFlags = HideFlags.HideAndDontSave };
                        }
                        m.SetTexture("_KfWetTex", tex);
                        m.SetVector("_KfWetTexSize", new Vector4(1f / w.W, 1f / w.H, s < geo.SubFirst.Length ? geo.SubFirst[s] : 0, 0));
                        m.SetBuffer("_KfRest", geo.Rest);
                        m.SetBuffer("_KfTri", geo.Tri);
                        SetLiquid(m, l);
                        SetLights(m, lights);
                        if (tint)
                        {
                            Color col = l.Opacity >= 0.2f ? (Color)l.Color : new Color(0.3f, 0.75f, 1f, 1f);
                            m.SetColor("_KfWetTint", new Color(col.r, col.g, col.b, tintAlpha));
                        }
                        draws.Add(new WetDraw { R = p.Renderer, M = m, Sub = s, Tint = tint });
                    }
                }
            }
            // what's gone (a character reloaded, an outfit changed, a liquid deleted or dried off)
            foreach (var k in _wetGpu.Keys.Where(k => k.Key == null || !_wetGpu[k].Used).ToList())
            {
                _wetGpu[k].Release();
                _wetGpu.Remove(k);
            }
            foreach (var r in _wetGeo.Keys.Where(r => r == null || !_wetGpu.Keys.Any(k => k.Key == r)).ToList())
            {
                _wetGeo[r].Release();
                _wetGeo.Remove(r);
            }
            return draws;
        }

        /// <summary>A wetness texture on the graphics card, sent again when it's changed.</summary>
        private static Texture2D WetTexOf(WetGpu g, WetMap w)
        {
            if (g.Tex == null || g.Tex.width != w.W || g.Tex.height != w.H)
            {
                if (g.Tex != null) Destroy(g.Tex);
                g.Tex = new Texture2D(w.W, w.H, TextureFormat.Alpha8, false, true)
                {
                    hideFlags = HideFlags.HideAndDontSave, wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear, name = "Keyframe Studio wetness",
                };
                g.Ver = -1;
            }
            if (g.Src != w || g.Ver != w.Version)
            {
                g.Tex.LoadRawTextureData(w.Data);
                g.Tex.Apply(false);
                g.Src = w;
                g.Ver = w.Version;
            }
            return g.Tex;
        }

        /// <summary>A new scene: the graphics card's copies go.</summary>
        private static void ClearWet()
        {
            ReleaseWetGpu();
            _wetParts.Clear();
            _wetVer++;
        }
    }
}
