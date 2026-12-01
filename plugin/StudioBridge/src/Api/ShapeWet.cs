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
    /// keeps how wet each point is, per layer, saved with the sculpting.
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
            var l = new WetLayer { Id = cs.NextWet++, Name = name };
            cs.WetLayers.Add(l);
            return l;
        }

        /// <summary>A part's wetness for a liquid (made when first painted).</summary>
        private static float[] WetOf(Part p, int layer, bool make)
        {
            var d = p.Data;
            if (d == null)
            {
                if (!make) return null;
                var cs = ShapeOf(p.Cha, true);
                if (!cs.Data.TryGetValue(p.Key, out d) || d.Vertices != p.Base.Length) cs.Data[p.Key] = d = new PartData { Vertices = p.Base.Length };
            }
            if (d.Wets.TryGetValue(layer, out var w) && w != null && w.Length == d.Vertices) return w;
            if (!make) return null;
            return d.Wets[layer] = new float[d.Vertices];
        }

        /// <summary>
        /// The wet brush, into the picked liquid: on (amount below 0: off), or evened out with its neighbours (soften),
        /// mirrored when Mirror is on. Welded points (a texture seam) stay the same.
        /// </summary>
        private static void PaintWet(Part p, Vector3 hit, float radius, float amount, bool soften, bool mirror)
        {
            Pose(p);
            var layer = ActiveWet(ShapeOf(p.Cha, true), true);
            var w = WetOf(p, layer.Id, true);
            float r2 = radius * radius;
            var changed = new List<int>();
            if (soften) Topology(p);
            float[] before = soften ? (float[])w.Clone() : null;
            for (int i = 0; i < p.Posed.Length; i++)
            {
                float d2 = (p.Posed[i] - hit).sqrMagnitude;
                if (d2 >= r2) continue;
                float f = Fall(Mathf.Sqrt(d2) / radius);
                if (soften)
                {
                    var near = p.Near[i];
                    if (near.Count == 0) continue;
                    float avg = 0f;
                    foreach (int j in near) avg += before[j];
                    avg /= near.Count;
                    w[i] = Mathf.Lerp(w[i], avg, Mathf.Clamp01(Mathf.Abs(amount) * 3f) * f);
                }
                else w[i] = Mathf.Clamp01(w[i] + amount * 3f * f);
                changed.Add(i);
            }
            if (p.Group != null)
                foreach (int i in changed)
                {
                    var g = p.Group[p.Weld[i]];
                    if (g != null) foreach (int j in g) w[j] = w[i];
                }
            if (mirror)
            {
                var map = MirrorMap(p);
                foreach (int i in changed) { int j = map[i]; if (j >= 0 && j != i) w[j] = w[i]; }
            }
            for (int i = 0; i < w.Length; i++) if (w[i] < 1e-4f) w[i] = 0f;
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
                        foreach (var d in cs.Data.Values) d.Wets.Remove(l.Id);
                        cs.Drips.RemoveAll(x => x.Layer == l.Id);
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
                        bool WetHere(PartData d) => all ? d.AnyWet() : d.Wets.TryGetValue(layer.Id, out var w) && w != null && w.Any(x => x > 0f);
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
                                if (all) p.Data.Wets.Clear();
                                else p.Data.Wets.Remove(layer.Id);
                                continue;
                            }
                            foreach (var lid in all ? p.Data.Wets.Keys.ToList() : new List<int> { layer.Id })
                            {
                                var w = WetOf(p, lid, true);
                                if (op == "fill") { for (int i = 0; i < w.Length; i++) w[i] = 1f; continue; }
                                Topology(p);
                                for (int s = 0; s < steps; s++)
                                {
                                    var b = (float[])w.Clone();
                                    for (int i = 0; i < w.Length; i++)
                                    {
                                        var near = p.Near[i];
                                        if (near.Count == 0) continue;
                                        float sum = b[i];
                                        foreach (int j in near) sum += b[j];
                                        w[i] = sum / (near.Count + 1);
                                    }
                                }
                            }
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
            cs.WetLayers.Select(l => (object)l.Out(cs.Data.Values.Count(d => d.Wets.TryGetValue(l.Id, out var w) && w != null && w.Any(x => x > 0.01f)))).ToList();

        // ------------------------------------------------------------------ the wet look, drawn in the camera's own render

        /// <summary>One wet draw: a part's renderer (or a drip streak mesh), our material (its wetness and liquid), a sub-mesh.</summary>
        internal struct WetDraw { public Renderer R; public Mesh Mesh; public Material M; public int Sub; }

        /// <summary>A part's wetness for one liquid on the graphics card, and our material per sub-mesh.</summary>
        private sealed class WetGpu
        {
            public ComputeBuffer Buf;
            public float[] Src;
            public int Ver = -1;
            public Material[] Mats = new Material[0];
            public bool Used;
            public void Release()
            {
                Buf?.Release();
                Buf = null;
                foreach (var m in Mats) if (m != null) Destroy(m);
                Mats = new Material[0];
            }
        }

        private static readonly Dictionary<KeyValuePair<Renderer, int>, WetGpu> _wetGpu = new Dictionary<KeyValuePair<Renderer, int>, WetGpu>();
        private static readonly List<Part> _wetParts = new List<Part>();
        private static int _wetVer, _wetListVer = -1, _wetListFrame = -1000, _wantFrame = -1;
        private static bool _want;

        /// <summary>Wetness changed: uploaded again, and the picture effects switched on if they weren't.</summary>
        private static void WetChanged()
        {
            _wetVer++;
            _wantFrame = -1;
            try { FxApi.Refresh(); } catch { /* effects unavailable: the tint still shows */ }
        }

        /// <summary>Whether anything in the scene is wet (the picture effects stay on for it).</summary>
        internal static bool WetWanted()
        {
            if (Time.frameCount == _wantFrame) return _want;
            _wantFrame = Time.frameCount;
            _want = false;
            foreach (var kv in Shapes)
                if (kv.Key != null && kv.Value.WetLayers.Any(l => l.Shown && l.Amount > 0.001f) && (kv.Value.Drips.Count > 0 || kv.Value.Data.Values.Any(d => d.Wets.Count > 0))) { _want = true; break; }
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
        internal static List<WetDraw> WetDraws(Shader surface, WetLights lights)
        {
            var draws = new List<WetDraw>();
            if (Time.frameCount - _wetListFrame > 30 || _wetListVer != _wetVer)
            {
                // which parts are wet: from the saved data too (a loaded character's parts haven't been read yet)
                _wetListFrame = Time.frameCount;
                _wetListVer = _wetVer;
                _wetParts.Clear();
                foreach (var kv in Shapes.ToList())
                {
                    var owner = kv.Key;
                    if (owner == null || !kv.Value.Data.Values.Any(d => d.Wets.Count > 0)) continue;
                    foreach (var r in Renderers(owner))
                    {
                        string kind = Kind(owner, r.transform);
                        if (!Sculptable(r, kind) || !kv.Value.Data.TryGetValue(KeyOf(owner, r, kind), out var d) || d.Wets.Count == 0) continue;
                        try { var p = PartOf(owner, r); if (p.Data == d) _wetParts.Add(p); }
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
                // in the liquids' order: the later one lies on top
                foreach (var l in cs.WetLayers)
                {
                    if (!l.Shown || l.Amount <= 0.001f || !d.Wets.TryGetValue(l.Id, out var w) || w == null || w.Length != d.Vertices) continue;
                    var key = new KeyValuePair<Renderer, int>(p.Renderer, l.Id);
                    if (!_wetGpu.TryGetValue(key, out var g)) _wetGpu[key] = g = new WetGpu();
                    g.Used = true;
                    if (g.Buf == null || g.Buf.count != w.Length) { g.Buf?.Release(); g.Buf = new ComputeBuffer(w.Length, 4); g.Ver = -1; }
                    if (g.Src != w || g.Ver != _wetVer) { g.Buf.SetData(w); g.Src = w; g.Ver = _wetVer; }
                    int subs = mesh.subMeshCount;
                    if (g.Mats.Length != subs)
                    {
                        foreach (var m in g.Mats) if (m != null) Destroy(m);
                        g.Mats = new Material[subs];
                    }
                    for (int s = 0; s < subs; s++)
                    {
                        var m = g.Mats[s];
                        if (m == null || m.shader != surface) g.Mats[s] = m = new Material(surface) { hideFlags = HideFlags.HideAndDontSave };
                        m.SetBuffer("_KfWet", g.Buf);
                        SetLiquid(m, l);
                        SetLights(m, lights);
                        draws.Add(new WetDraw { R = p.Renderer, M = m, Sub = s });
                    }
                }
            }
            // what's gone (a character reloaded, an outfit changed, a liquid deleted or dried off)
            foreach (var k in _wetGpu.Keys.Where(k => k.Key == null || !_wetGpu[k].Used).ToList())
            {
                _wetGpu[k].Release();
                _wetGpu.Remove(k);
            }
            return draws;
        }

        /// <summary>A new scene: the graphics card's copies go.</summary>
        private static void ClearWet()
        {
            foreach (var g in _wetGpu.Values) g.Release();
            _wetGpu.Clear();
            _wetParts.Clear();
            _wetVer++;
        }

        /// <summary>
        /// While the Wet page has the brush: the wet areas tinted in Studio's view (in each liquid's colour — clear ones
        /// water blue — by how wet), on every part of the one being painted. Never in renders or stills.
        /// </summary>
        private void DrawWetTint(Camera cam)
        {
            if (_cha == null) return;
            var eye = cam.transform.position;
            const float lift = 0.0012f;
            float alpha = Mathf.Clamp01(Set.MaskAlpha + 0.1f);
            bool begun = false;
            foreach (var p in Parts.Values)
            {
                if (p.Renderer == null || p.Cha != _cha && !_targets.Contains(p.Cha) || !Shown(p.Renderer)) continue;
                var d = p.Data;
                var cs = p.Shape;
                if (d == null || cs == null || d.Wets.Count == 0) continue;
                Pose(p);
                var P = p.Posed;
                var T = p.Tris;
                foreach (var l in cs.WetLayers)
                {
                    if (!l.Shown || !d.Wets.TryGetValue(l.Id, out var w) || w == null || w.Length != p.Base.Length) continue;
                    Color col = l.Opacity >= 0.2f ? (Color)l.Color : new Color(0.3f, 0.75f, 1f, 1f);
                    if (!begun)
                    {
                        WireMat.SetPass(0);
                        GL.PushMatrix();
                        GL.MultMatrix(Matrix4x4.identity);
                        GL.Begin(GL.TRIANGLES);
                        begun = true;
                    }
                    for (int t = 0; t + 2 < T.Length; t += 3)
                    {
                        int i0 = T[t], i1 = T[t + 1], i2 = T[t + 2];
                        if (w[i0] < 0.01f && w[i1] < 0.01f && w[i2] < 0.01f) continue;
                        col.a = w[i0] * alpha; GL.Color(col); GL.Vertex(P[i0] + (eye - P[i0]).normalized * lift);
                        col.a = w[i1] * alpha; GL.Color(col); GL.Vertex(P[i1] + (eye - P[i1]).normalized * lift);
                        col.a = w[i2] * alpha; GL.Color(col); GL.Vertex(P[i2] + (eye - P[i2]).normalized * lift);
                    }
                }
            }
            if (begun)
            {
                GL.End();
                GL.PopMatrix();
            }
        }
    }
}
