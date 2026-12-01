using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Character › Wet: wetness painted on a character's (or item's) parts with the sculpt brush in its "wet" tool —
    /// how wet each point is, per part, saved with the sculpting — and the look it gets (amount, gloss, darkening).
    /// </summary>
    internal sealed partial class ShapeApi
    {
        /// <summary>How the wet areas look: one per character, the amount keyable.</summary>
        internal sealed class WetLook
        {
            public float Amount = 1f;   // all of it, fading the whole thing in or out (keyable)
            public float Gloss = 0.6f;  // how shiny
            public float Darken = 0.35f; // how much darker wet things get
            public WetLook Clone() => (WetLook)MemberwiseClone();
            public Dictionary<string, object> Out() => new Dictionary<string, object> { { "amount", (double)Amount }, { "gloss", (double)Gloss }, { "darken", (double)Darken } };
        }

        /// <summary>A part's wetness (made when first painted).</summary>
        private static float[] WetOf(Part p, bool make)
        {
            var d = p.Data;
            if (d == null)
            {
                if (!make) return null;
                var cs = ShapeOf(p.Cha, true);
                if (!cs.Data.TryGetValue(p.Key, out d) || d.Vertices != p.Base.Length) cs.Data[p.Key] = d = new PartData { Vertices = p.Base.Length };
            }
            if (d.Wet == null || d.Wet.Length != d.Vertices)
            {
                if (!make) return null;
                d.Wet = new float[d.Vertices];
            }
            return d.Wet;
        }

        /// <summary>
        /// The wet brush: wetness on (amount below 0: off), or evened out with its neighbours (soften), mirrored when
        /// Mirror is on. Welded points (a texture seam) stay the same.
        /// </summary>
        private static void PaintWet(Part p, Vector3 hit, float radius, float amount, bool soften, bool mirror)
        {
            Pose(p);
            var w = WetOf(p, true);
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
        /// {id, op, path?, …}: clear (a part, or every part) · fill (a part) · soften {steps?} (a part, or every wet part) ·
        /// look {amount?, gloss?, darken?, drag?}. → the state. One undo step each (a slider drag: one).
        /// </summary>
        private static object WetCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, true);
            string op = a.GetString("op") ?? "";
            var before = cs.CloneState();
            string label;
            switch (op)
            {
                case "look":
                    {
                        if (a.Has("amount")) cs.Wet.Amount = Mathf.Clamp01(a.GetFloat("amount"));
                        if (a.Has("gloss")) cs.Wet.Gloss = Mathf.Clamp01(a.GetFloat("gloss"));
                        if (a.Has("darken")) cs.Wet.Darken = Mathf.Clamp01(a.GetFloat("darken"));
                        label = "Wet look";
                        break;
                    }
                case "clear":
                case "fill":
                case "soften":
                    {
                        string path = a.GetString("path");
                        var parts = new List<Part>();
                        foreach (var r in Renderers(owner))
                        {
                            string kind = Kind(owner, r.transform);
                            if (!Sculptable(r, kind)) continue;
                            if (path != null ? PathOf(owner, r) != path : !(cs.Data.TryGetValue(KeyOf(owner, r, kind), out var d) && d.AnyWet())) continue;
                            try { parts.Add(PartOf(owner, r)); }
                            catch { /* unreadable: left alone */ }
                        }
                        if (path != null && parts.Count == 0) throw new BridgeException("No such part");
                        if (op == "fill" && path == null) throw new BridgeException("Pick a part first: Fill makes that part all wet");
                        int steps = Mathf.Clamp(a.GetInt("steps", 1), 1, 20);
                        foreach (var p in parts)
                        {
                            if (op == "clear") { if (p.Data != null) p.Data.Wet = null; continue; }
                            var w = WetOf(p, true);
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
                        label = op == "clear" ? "Dry off" : op == "fill" ? "Wet all over" : "Soften wetness";
                        break;
                    }
                default: throw new BridgeException("Unknown wetness action");
            }
            Push(owner, before, label, op == "look" ? a.GetString("drag") : null);
            Changed(owner);
            WetChanged();
            return Instance.State(a);
        }

        // ------------------------------------------------------------------ the wet look, drawn by the picture effects

        /// <summary>One wet part's draw for the picture effects: its renderer, our material (with its wetness), a sub-mesh.</summary>
        internal struct WetDraw { public Renderer R; public Mesh Mesh; public Material M; public int Sub; }

        /// <summary>A wet part's wetness on the graphics card, and our material per sub-mesh.</summary>
        private sealed class WetGpu
        {
            public ComputeBuffer Buf;
            public float[] Src;
            public int Ver = -1;
            public Material[] Mats = new Material[0];
            public void Release()
            {
                Buf?.Release();
                Buf = null;
                foreach (var m in Mats) if (m != null) Destroy(m);
                Mats = new Material[0];
            }
        }

        private static readonly Dictionary<Renderer, WetGpu> _wetGpu = new Dictionary<Renderer, WetGpu>();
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
                if (kv.Key != null && kv.Value.Wet.Amount > 0.001f && (kv.Value.Drips.Count > 0 || kv.Value.Data.Values.Any(d => d.Wet != null))) { _want = true; break; }
            return _want;
        }

        /// <summary>Every shown wet part, ready to draw with the wet geometry shader (its wetness uploaded when it changed).</summary>
        internal static List<WetDraw> WetDraws(Shader geo)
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
                    if (owner == null || !kv.Value.Data.Values.Any(d => d.Wet != null)) continue;
                    foreach (var r in Renderers(owner))
                    {
                        string kind = Kind(owner, r.transform);
                        if (!Sculptable(r, kind) || !kv.Value.Data.TryGetValue(KeyOf(owner, r, kind), out var d) || d.Wet == null) continue;
                        try { var p = PartOf(owner, r); if (p.Data == d) _wetParts.Add(p); }
                        catch { /* unreadable */ }
                    }
                }
            }
            foreach (var p in _wetParts)
            {
                if (p.Renderer == null || !Shown(p.Renderer)) continue;
                var cs = p.Shape;
                var d = p.Data;
                if (cs == null || d?.Wet == null || cs.Wet.Amount <= 0.001f) continue;
                var mesh = MeshOf(p.Renderer);
                if (mesh == null || mesh.vertexCount != d.Wet.Length) continue;
                if (!_wetGpu.TryGetValue(p.Renderer, out var g)) _wetGpu[p.Renderer] = g = new WetGpu();
                if (g.Buf == null || g.Buf.count != d.Wet.Length) { g.Buf?.Release(); g.Buf = new ComputeBuffer(d.Wet.Length, 4); g.Ver = -1; }
                if (g.Src != d.Wet || g.Ver != _wetVer) { g.Buf.SetData(d.Wet); g.Src = d.Wet; g.Ver = _wetVer; }
                int subs = mesh.subMeshCount;
                if (g.Mats.Length != subs)
                {
                    foreach (var m in g.Mats) if (m != null) Destroy(m);
                    g.Mats = new Material[subs];
                }
                for (int s = 0; s < subs; s++)
                {
                    var m = g.Mats[s];
                    if (m == null || m.shader != geo) g.Mats[s] = m = new Material(geo) { hideFlags = HideFlags.HideAndDontSave };
                    m.SetBuffer("_KfWet", g.Buf);
                    m.SetFloat("_KfWetAmount", Mathf.Clamp01(cs.Wet.Amount));
                    m.SetVector("_KfWetLook", new Vector4(cs.Wet.Gloss, cs.Wet.Darken, 0, 0));
                    draws.Add(new WetDraw { R = p.Renderer, M = m, Sub = s });
                }
            }
            // what's gone (a character reloaded, an outfit changed)
            foreach (var r in _wetGpu.Keys.Where(r => r == null || !_wetParts.Any(p => p.Renderer == r)).ToList())
            {
                _wetGpu[r].Release();
                _wetGpu.Remove(r);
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
        /// While the Wet page has the brush: the wet areas tinted in Studio's view (water blue, by how wet), on every
        /// part of the one being painted. Never in renders or stills.
        /// </summary>
        private void DrawWetTint(Camera cam)
        {
            if (_cha == null) return;
            var eye = cam.transform.position;
            const float lift = 0.0012f;
            var col = new Color(0.3f, 0.75f, 1f, 1f);
            float alpha = Mathf.Clamp01(Set.MaskAlpha + 0.1f);
            bool begun = false;
            foreach (var p in Parts.Values)
            {
                if (p.Renderer == null || p.Cha != _cha && !_targets.Contains(p.Cha) || !Shown(p.Renderer)) continue;
                var w = p.Data?.Wet;
                if (w == null || w.Length != p.Base.Length) continue;
                Pose(p);
                var P = p.Posed;
                var T = p.Tris;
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
            if (begun)
            {
                GL.End();
                GL.PopMatrix();
            }
        }
    }
}
