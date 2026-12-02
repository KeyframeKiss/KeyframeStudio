using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The shape editor's masks: several named masks per character, each with a colour, a strength and on / shown
    /// switches; the Mask brush paints the active one. Tools that shape a mask: fill, clear, invert, from the pick, grow,
    /// shrink, smooth, sharpen, and from where a sculpt layer moved things.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        internal static string Hex(Color32 c) => "#" + c.r.ToString("x2") + c.g.ToString("x2") + c.b.ToString("x2");

        private static Color32 ParseHex(string s)
        {
            s = (s ?? "").Trim().TrimStart('#');
            if (s.Length != 6 || !int.TryParse(s, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int v)) throw new BridgeException("A colour is #rrggbb");
            return new Color32((byte)(v >> 16), (byte)(v >> 8), (byte)v, 255);
        }

        private static readonly string[] MaskShapeOps = { "clear", "fill", "invert", "pick", "unpick", "grow", "shrink", "smooth", "sharpen", "layer" };

        /// <summary>
        /// {id, op, mask?, …} → the state (plus {masked}: the part's masked points, when one part was worked on).
        /// The masks: add {name?} · activate · rename {name} · set {strength?, on?, shown?, color?: "#rrggbb", drag?} ·
        /// duplicate · merge {into} · delete. A mask's shape (the active mask unless {mask}): clear · fill · invert ·
        /// pick (the picked points masked) · unpick (all but the picked) · grow · shrink · smooth · sharpen {steps?} ·
        /// layer {layer}: masked where that sculpt layer moved things. The part: {path}, the picked part, or the part the
        /// brush is limited to; with none, clear / grow / shrink / smooth / sharpen work on every part the mask is on,
        /// layer on every part the layer is on. One undo step each.
        /// </summary>
        private object MaskCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, true);
            string op = a.GetString("op") ?? "";
            var before = cs.CloneState();
            MaskLayer M0() => cs.MaskLayerOf(a.GetInt("mask", cs.MaskActive)) ?? throw new BridgeException("No such mask");
            string label;
            int? masked = null;
            switch (op)
            {
                case "add":
                    {
                        if (cs.Masks.Count >= FileMasksMax) throw new BridgeException("That's the most masks a character can have (" + FileMasksMax + ")");
                        var ml = NewMask(cs, a.GetString("name"));
                        cs.MaskActive = ml.Id;
                        label = "New mask";
                        break;
                    }
                case "activate":
                    cs.MaskActive = M0().Id;
                    StudioBridgePlugin.Instance?.Broadcast("shape.changed", new Dictionary<string, object> { { "id", a.GetInt("id") } });
                    return State(a); // not an edit
                case "rename":
                    {
                        string name = (a.GetString("name") ?? "").Trim();
                        if (name.Length == 0) throw new BridgeException("Name the mask");
                        M0().Name = name;
                        label = "Rename a mask";
                        break;
                    }
                case "set":
                    {
                        var ml = M0();
                        if (a.Has("strength")) ml.Strength = Mathf.Clamp01(a.GetFloat("strength"));
                        if (a.Has("on")) ml.On = a.GetBool("on");
                        if (a.Has("shown")) ml.Shown = a.GetBool("shown");
                        if (a.Has("color")) ml.Color = ParseHex(a.GetString("color"));
                        label = a.Has("strength") ? "Mask strength" : a.Has("color") ? "Mask colour" : "Mask on / off";
                        break;
                    }
                case "duplicate":
                    {
                        var src = M0();
                        var ml = NewMask(cs, src.Name + " copy");
                        ml.Strength = src.Strength;
                        ml.On = src.On;
                        foreach (var d in cs.Data.Values)
                            if (d.Masks.TryGetValue(src.Id, out var m) && m != null) d.Masks[ml.Id] = (float[])m.Clone();
                        cs.MaskActive = ml.Id;
                        label = "Duplicate a mask";
                        break;
                    }
                case "merge":
                    {
                        var src = M0();
                        var into = cs.MaskLayerOf(a.GetInt("into", -1)) ?? throw new BridgeException("Merge into which mask?");
                        if (into == src) throw new BridgeException("Pick another mask to merge into");
                        foreach (var d in cs.Data.Values)
                        {
                            if (!d.Masks.TryGetValue(src.Id, out var m) || m == null) continue;
                            if (!d.Masks.TryGetValue(into.Id, out var t) || t == null || t.Length != m.Length) d.Masks[into.Id] = t = new float[m.Length];
                            // what it protected stays protected: at the strength it had, measured in the other's
                            float k = Mathf.Clamp01(src.Strength) / Mathf.Max(Mathf.Clamp01(into.Strength), 1e-3f);
                            for (int i = 0; i < m.Length; i++) t[i] = Mathf.Max(t[i], Mathf.Clamp01(m[i] * k));
                            d.Masks.Remove(src.Id);
                        }
                        cs.Masks.Remove(src);
                        if (cs.MaskActive == src.Id) cs.MaskActive = into.Id;
                        label = "Merge masks";
                        break;
                    }
                case "delete":
                    {
                        var ml = M0();
                        foreach (var d in cs.Data.Values) d.Masks.Remove(ml.Id);
                        int at = cs.Masks.IndexOf(ml);
                        cs.Masks.Remove(ml);
                        if (cs.MaskActive == ml.Id) cs.MaskActive = cs.Masks.Count > 0 ? cs.Masks[Mathf.Clamp(at - 1, 0, cs.Masks.Count - 1)].Id : -1;
                        label = "Delete a mask";
                        break;
                    }
                default:
                    {
                        if (!MaskShapeOps.Contains(op)) throw new BridgeException("Unknown mask action");
                        var ml = a.Has("mask") ? M0() : ActiveMask(cs, true);
                        var parts = MaskTargets(owner, cs, ml, op, a);
                        foreach (var p in parts) ShapeMask(p, cs, ml, op, a);
                        if (parts.Count == 1) masked = parts[0].Data?.MaskedCount() ?? 0;
                        label = op == "clear" ? "Clear a mask" : op == "pick" || op == "unpick" ? "Mask the pick" : "Shape a mask";
                        break;
                    }
            }
            cs.MasksChanged();
            Push(owner, before, label, op == "set" ? a.GetString("drag") : null);
            Changed(owner);
            var o = (Dictionary<string, object>)State(a);
            if (masked.HasValue) o["masked"] = masked.Value;
            return o;
        }

        /// <summary>The parts a mask action works on (see MaskCommand).</summary>
        private List<Part> MaskTargets(Component owner, CharaShape cs, MaskLayer ml, string op, Dictionary<string, object> a)
        {
            int layer = op == "layer" ? a.GetInt("layer", -1) : -1;
            if (op == "layer" && cs.LayerOf(layer) == null) throw new BridgeException("Which sculpt layer?");
            // the part: named, or the one with picked points (Select mode), or the one the brush is limited to
            bool picked = (Set.Mode == "select" || op == "pick" || op == "unpick") && _selPart != null && _selPart.Cha == owner && _sel.Count > 0;
            string path = a.GetString("path") ?? (picked ? PathOf(owner, _selPart.Renderer) : Set.Part);
            if (path != null)
            {
                var r = Renderers(owner).FirstOrDefault(x => PathOf(owner, x) == path) ?? throw new BridgeException("No such part");
                var p = PartOf(owner, r);
                if ((op == "pick" || op == "unpick") && (_selPart != p || _sel.Count == 0)) throw new BridgeException("Pick some points of that part first");
                return new List<Part> { p };
            }
            if (op == "pick" || op == "unpick") throw new BridgeException("Pick some points first (Select mode)");
            if (op == "fill" || op == "invert") throw new BridgeException("Pick a part first: the mask fills or flips that part");
            var list = new List<Part>();
            foreach (var r in Renderers(owner))
            {
                string kind = Kind(owner, r.transform);
                if (!Sculptable(r, kind) || !cs.Data.TryGetValue(KeyOf(owner, r, kind), out var d)) continue;
                bool on = op == "layer"
                    ? NonZero(d.Delta.TryGetValue(layer, out var x) ? x : null) || NonZero(d.Follow.TryGetValue(layer, out var y) ? y : null)
                    : d.Masks.TryGetValue(ml.Id, out var m) && m != null && m.Any(v => v > 0f);
                if (!on) continue;
                try { list.Add(PartOf(owner, r)); }
                catch { /* a part that can't be read: left alone */ }
            }
            if (list.Count == 0 && op == "layer") throw new BridgeException("That layer hasn't moved anything yet");
            return list;
        }

        /// <summary>One mask action on one part.</summary>
        private void ShapeMask(Part p, CharaShape cs, MaskLayer ml, string op, Dictionary<string, object> a)
        {
            var m = MaskValues(p, ml.Id, true);
            int n = m.Length;
            switch (op)
            {
                case "clear": Array.Clear(m, 0, n); break;
                case "fill": for (int i = 0; i < n; i++) m[i] = 1f; break;
                case "invert": for (int i = 0; i < n; i++) m[i] = 1f - m[i]; break;
                case "pick": foreach (int i in _sel) if (i < n) m[i] = 1f; break;
                case "unpick": for (int i = 0; i < n; i++) m[i] = _sel.Contains(i) ? 0f : 1f; break;
                case "layer":
                    {
                        // fully masked where it moved half a millimetre or more, fading in below that
                        int layer = a.GetInt("layer", -1);
                        var d = p.Data;
                        d.Delta.TryGetValue(layer, out var dl);
                        d.Follow.TryGetValue(layer, out var fl);
                        for (int i = 0; i < n; i++)
                        {
                            float moved = (dl != null && i < dl.Length ? dl[i] : Vector3.zero).magnitude + (fl != null && i < fl.Length ? fl[i] : Vector3.zero).magnitude;
                            m[i] = Mathf.Max(m[i], Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(moved / 0.0005f)));
                        }
                        break;
                    }
                default:
                    {
                        // grow / shrink / smooth / sharpen: across the surface, a ring of neighbours per step
                        Topology(p);
                        int steps = Mathf.Clamp(a.GetInt("steps", 1), 1, 20);
                        var root = new float[n];
                        for (int i = 0; i < n; i++) { int r = p.Weld[i]; if (m[i] > root[r]) root[r] = m[i]; }
                        var next = new float[n];
                        for (int s = 0; s < steps; s++)
                        {
                            for (int r = 0; r < n; r++)
                            {
                                if (p.Group[r] == null) continue;
                                var near = p.Near[r];
                                float v = root[r];
                                switch (op)
                                {
                                    case "grow": foreach (int j in near) if (root[j] > v) v = root[j]; break;
                                    case "shrink": foreach (int j in near) if (root[j] < v) v = root[j]; break;
                                    case "smooth":
                                        {
                                            float sum = v;
                                            foreach (int j in near) sum += root[j];
                                            v = sum / (near.Count + 1);
                                            break;
                                        }
                                    case "sharpen": v = Mathf.Clamp01((v - 0.5f) * 1.6f + 0.5f); break;
                                }
                                next[r] = v;
                            }
                            var t = root;
                            root = next;
                            next = t;
                        }
                        for (int i = 0; i < n; i++) m[i] = root[p.Weld[i]];
                        break;
                    }
            }
            for (int i = 0; i < n; i++) if (m[i] < 1e-4f) m[i] = 0f;
            if (!m.Any(x => x > 0f)) p.Data.Masks.Remove(ml.Id);
        }
    }
}
