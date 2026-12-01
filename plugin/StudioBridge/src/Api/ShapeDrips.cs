using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Character › Wet › Drips: a drip starts on a spot of a part and runs down the surface as it's posed now — across
    /// the triangles, downhill, until its length, a flat spot or an edge — drawn as a thin rounded streak with the wet
    /// look (into the same wet picture step). How far drips have run is keyable.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        internal sealed class Drip
        {
            public int Id;
            public string Key;          // the part (KeyOf)
            public int Face;            // the triangle it starts on, and where on it
            public Vector3 Bary;
            public float Length = 0.08f; // metres, at Run 100%
            public float Width = 0.005f;
            public int Seed;
            public Drip Clone() => (Drip)MemberwiseClone();
        }

        /// <summary>Adds a drip where the ray hits a part (the brush's spot). → the drip, or null: nothing hit.</summary>
        private static Drip AddDrip(Component owner, Aim aim)
        {
            if (aim == null || aim.Face < 0) return null;
            var p = aim.Part;
            Pose(p);
            int t = aim.Face * 3;
            if (t + 2 >= p.Tris.Length) return null;
            var bary = Barycentric(aim.Point, p.Posed[p.Tris[t]], p.Posed[p.Tris[t + 1]], p.Posed[p.Tris[t + 2]]);
            var cs = ShapeOf(owner, true);
            var d = new Drip { Id = cs.NextDrip++, Key = p.Key, Face = aim.Face, Bary = bary, Length = cs.Drips.LastOrDefault()?.Length ?? 0.08f, Width = cs.Drips.LastOrDefault()?.Width ?? 0.005f, Seed = UnityEngine.Random.Range(0, 100000) };
            cs.Drips.Add(d);
            return d;
        }

        /// <summary>Shift-click with the drip brush: the drips that start inside the brush go.</summary>
        private static void RemoveDripsNear(Component owner, Vector3 at, float radius)
        {
            var cs = ShapeOf(owner, false);
            if (cs == null) return;
            foreach (var d in cs.Drips.ToList())
            {
                var r = Renderers(owner).FirstOrDefault(x => KeyOf(owner, x, Kind(owner, x.transform)) == d.Key);
                if (r == null) continue;
                Part p;
                try { p = PartOf(owner, r); } catch { continue; }
                Pose(p);
                int t = d.Face * 3;
                if (t + 2 >= p.Tris.Length) continue;
                var s = p.Posed[p.Tris[t]] * d.Bary.x + p.Posed[p.Tris[t + 1]] * d.Bary.y + p.Posed[p.Tris[t + 2]] * d.Bary.z;
                if ((s - at).sqrMagnitude <= radius * radius) cs.Drips.Remove(d);
            }
        }

        private static Vector3 Barycentric(Vector3 p, Vector3 a, Vector3 b, Vector3 c)
        {
            Vector3 v0 = b - a, v1 = c - a, v2 = p - a;
            float d00 = Vector3.Dot(v0, v0), d01 = Vector3.Dot(v0, v1), d11 = Vector3.Dot(v1, v1), d20 = Vector3.Dot(v2, v0), d21 = Vector3.Dot(v2, v1);
            float den = d00 * d11 - d01 * d01;
            if (Mathf.Abs(den) < 1e-12f) return new Vector3(1f / 3, 1f / 3, 1f / 3);
            float v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
            return new Vector3(1 - v - w, v, w);
        }

        // ---- the path down the surface

        /// <summary>A part's triangles across each edge (welded points: a texture seam is no edge).</summary>
        private static readonly Dictionary<Part, Dictionary<long, int[]>> _edgeFaces = new Dictionary<Part, Dictionary<long, int[]>>();

        private static Dictionary<long, int[]> EdgeFaces(Part p)
        {
            if (_edgeFaces.TryGetValue(p, out var m)) return m;
            Topology(p);
            m = new Dictionary<long, int[]>();
            for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                for (int e = 0; e < 3; e++)
                {
                    long k = EdgeKey(p.Weld[p.Tris[t + e]], p.Weld[p.Tris[t + (e + 1) % 3]]);
                    if (!m.TryGetValue(k, out var fs)) m[k] = new[] { t / 3, -1 };
                    else if (fs[1] < 0 && fs[0] != t / 3) fs[1] = t / 3;
                }
            return _edgeFaces[p] = m;
        }

        private static long EdgeKey(int a, int b) => a < b ? ((long)a << 32) | (uint)b : ((long)b << 32) | (uint)a;

        /// <summary>
        /// Where a drip runs, as points with the surface's direction at each: from its start, downhill along the posed
        /// surface for this length (a little wander, by its seed), stopping on a flat spot or the part's edge.
        /// </summary>
        private static void DripPath(Part p, Drip d, float length, List<Vector3> pts, List<Vector3> nrm)
        {
            pts.Clear();
            nrm.Clear();
            var T = p.Tris;
            var P = p.Posed;
            int f = d.Face;
            if (f < 0 || f * 3 + 2 >= T.Length) return;
            var edges = EdgeFaces(p);
            Vector3 A = P[T[f * 3]], B = P[T[f * 3 + 1]], C = P[T[f * 3 + 2]];
            var at = A * d.Bary.x + B * d.Bary.y + C * d.Bary.z;
            var n = Vector3.Cross(B - A, C - A).normalized;
            pts.Add(at);
            nrm.Add(n);
            float left = length, gone = 0f;
            var down = Vector3.down;
            for (int it = 0; it < 400 && left > 1e-5f; it++)
            {
                A = P[T[f * 3]]; B = P[T[f * 3 + 1]]; C = P[T[f * 3 + 2]];
                n = Vector3.Cross(B - A, C - A);
                if (n.sqrMagnitude < 1e-16f) break;
                n.Normalize();
                // which way is down along this triangle (two-sided: the side facing up is as good)
                var dir = down - n * Vector3.Dot(down, n);
                if (dir.magnitude < 0.12f) break; // flat: it pools there
                dir.Normalize();
                // a little wander, so drips aren't ruler-straight
                float wob = Mathf.Sin(gone * 55f + d.Seed * 0.37f) * 0.22f + Mathf.Sin(gone * 131f + d.Seed) * 0.08f;
                dir = Quaternion.AngleAxis(wob * Mathf.Rad2Deg, n) * dir;
                // where it leaves this triangle
                float best = float.MaxValue;
                int edge = -1;
                var V = new[] { A, B, C };
                for (int e = 0; e < 3; e++)
                {
                    var e0 = V[e];
                    var ev = V[(e + 1) % 3] - e0;
                    var w = at - e0;
                    float den = Vector3.Dot(Vector3.Cross(dir, ev), n);
                    if (Mathf.Abs(den) < 1e-12f) continue;
                    float s = -Vector3.Dot(Vector3.Cross(w, ev), n) / den;
                    float u = Vector3.Dot(Vector3.Cross(w, dir), n) / -den;
                    if (s > 1e-6f && u >= -1e-4f && u <= 1.0001f && s < best) { best = s; edge = e; }
                }
                if (edge < 0) break;
                float step = Mathf.Min(best, left);
                at += dir * step;
                left -= step;
                gone += step;
                if ((at - pts[pts.Count - 1]).sqrMagnitude > d.Width * d.Width * 0.25f || left <= 1e-5f)
                {
                    pts.Add(at);
                    nrm.Add(n);
                }
                if (left <= 1e-5f) break;
                // across the edge to the next triangle
                long key = EdgeKey(p.Weld[T[f * 3 + edge]], p.Weld[T[f * 3 + (edge + 1) % 3]]);
                if (!edges.TryGetValue(key, out var fs)) break;
                int next = fs[0] == f ? fs[1] : fs[0];
                if (next < 0) break; // the part's edge
                f = next;
                at += dir * 1e-5f;
            }
        }

        // ---- the streak

        private static readonly List<Vector3> _dp = new List<Vector3>(), _dn = new List<Vector3>();

        /// <summary>
        /// A character's drips as one mesh in world space: each a rounded streak a little off the surface, thin at the
        /// top, with a bead at the end; wetness in the vertex colour (the wet picture step reads it).
        /// </summary>
        private static void BuildDrips(List<KeyValuePair<Part, Drip>> drips, float run, Mesh mesh)
        {
            var vs = new List<Vector3>();
            var ns = new List<Vector3>();
            var cs = new List<Color>();
            var ts = new List<int>();
            foreach (var kv in drips)
            {
                var p = kv.Key;
                var d = kv.Value;
                Pose(p);
                DripPath(p, d, Mathf.Max(0f, d.Length * run), _dp, _dn);
                if (_dp.Count < 2) continue;
                if (vs.Count > 60000) break;
                // the bead: on past the end, rounder and a little wider
                var last = _dp[_dp.Count - 1];
                var tail = (last - _dp[_dp.Count - 2]).normalized;
                int body = _dp.Count;
                for (int k = 1; k <= 4; k++)
                {
                    _dp.Add(last + tail * d.Width * 0.45f * k);
                    _dn.Add(_dn[_dn.Count - 1]);
                }
                int rows = _dp.Count;
                float total = 0f;
                for (int i = 1; i < body; i++) total += (_dp[i] - _dp[i - 1]).magnitude;
                float along = 0f;
                int baseV = vs.Count;
                for (int i = 0; i < rows; i++)
                {
                    if (i > 0 && i < body) along += (_dp[i] - _dp[i - 1]).magnitude;
                    var a = _dp[i];
                    var n = _dn[i].normalized;
                    var tan = (_dp[Mathf.Min(rows - 1, i + 1)] - _dp[Mathf.Max(0, i - 1)]).normalized;
                    var side = Vector3.Cross(n, tan).normalized;
                    float t = total > 1e-6f ? Mathf.Clamp01(along / total) : 1f;
                    float r = d.Width * 0.5f * Mathf.Lerp(0.45f, 1f, t);
                    if (i >= body)
                    {
                        // the bead's round end
                        float k = (i - body + 1) / 4f;
                        r = d.Width * 0.5f * 1.45f * Mathf.Sqrt(Mathf.Max(0f, 1f - k * k));
                    }
                    else if (i > body - 4) r = Mathf.Lerp(r, d.Width * 0.5f * 1.45f, (i - (body - 4)) / 4f);
                    float lift = 0.0009f + r * 0.35f;
                    vs.Add(a + n * 0.0009f - side * r); ns.Add((n * 0.45f - side).normalized);
                    vs.Add(a + n * lift); ns.Add(n);
                    vs.Add(a + n * 0.0009f + side * r); ns.Add((n * 0.45f + side).normalized);
                    float wet = Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(t * 8f)); // fades in at the very top
                    var c = new Color(1, 1, 1, wet);
                    cs.Add(c); cs.Add(c); cs.Add(c);
                    if (i == 0) continue;
                    int r0 = baseV + (i - 1) * 3, r1 = baseV + i * 3;
                    ts.Add(r0); ts.Add(r1); ts.Add(r0 + 1);
                    ts.Add(r0 + 1); ts.Add(r1); ts.Add(r1 + 1);
                    ts.Add(r0 + 1); ts.Add(r1 + 1); ts.Add(r0 + 2);
                    ts.Add(r0 + 2); ts.Add(r1 + 1); ts.Add(r1 + 2);
                }
            }
            mesh.Clear();
            mesh.SetVertices(vs);
            mesh.SetNormals(ns);
            mesh.SetColors(cs);
            mesh.SetTriangles(ts, 0);
            mesh.RecalculateBounds();
        }

        /// <summary>A character's drips with their parts (read from the saved data too), rebuilt now and then.</summary>
        private sealed class DripSet
        {
            public readonly List<KeyValuePair<Part, Drip>> Items = new List<KeyValuePair<Part, Drip>>();
            public Mesh Mesh;
            public Material Mat;
            public int Frame = -1;
        }

        private static readonly Dictionary<Component, DripSet> _dripSets = new Dictionary<Component, DripSet>();
        private static int _dripListVer = -1, _dripListFrame = -1000;

        /// <summary>Every character's drips as streak meshes for the wet picture step (with the ribbon shader).</summary>
        internal static void DripDraws(Shader ribbon, List<WetDraw> into)
        {
            if (ribbon == null) return;
            if (Time.frameCount - _dripListFrame > 30 || _dripListVer != _wetVer)
            {
                _dripListFrame = Time.frameCount;
                _dripListVer = _wetVer;
                foreach (var s in _dripSets.Values) s.Items.Clear();
                foreach (var kv in Shapes.ToList())
                {
                    var owner = kv.Key;
                    if (owner == null || kv.Value.Drips.Count == 0) continue;
                    if (!_dripSets.TryGetValue(owner, out var set)) _dripSets[owner] = set = new DripSet();
                    var byKey = new Dictionary<string, Part>();
                    foreach (var r in Renderers(owner))
                    {
                        string kind = Kind(owner, r.transform);
                        if (!Sculptable(r, kind)) continue;
                        string key = KeyOf(owner, r, kind);
                        if (!kv.Value.Drips.Any(d => d.Key == key) || byKey.ContainsKey(key)) continue;
                        try { byKey[key] = PartOf(owner, r); }
                        catch { /* unreadable */ }
                    }
                    foreach (var d in kv.Value.Drips)
                        if (byKey.TryGetValue(d.Key, out var p)) set.Items.Add(new KeyValuePair<Part, Drip>(p, d));
                }
                foreach (var gone in _dripSets.Keys.Where(k => k == null || !Shapes.ContainsKey(k)).ToList())
                {
                    var s = _dripSets[gone];
                    if (s.Mesh != null) Destroy(s.Mesh);
                    if (s.Mat != null) Destroy(s.Mat);
                    _dripSets.Remove(gone);
                }
            }
            foreach (var kv in _dripSets)
            {
                var set = kv.Value;
                if (kv.Key == null || !Shapes.TryGetValue(kv.Key, out var cs) || set.Items.Count == 0 || cs.Wet.Amount <= 0.001f || cs.DripRun <= 0.001f) continue;
                var shown = set.Items.Where(x => x.Key.Renderer != null && Shown(x.Key.Renderer)).ToList();
                if (shown.Count == 0) continue;
                if (set.Mesh == null) { set.Mesh = new Mesh { hideFlags = HideFlags.HideAndDontSave }; set.Mesh.MarkDynamic(); }
                if (set.Frame != Time.frameCount)
                {
                    set.Frame = Time.frameCount;
                    BuildDrips(shown, Mathf.Clamp01(cs.DripRun), set.Mesh);
                }
                if (set.Mesh.vertexCount == 0) continue;
                if (set.Mat == null || set.Mat.shader != ribbon) set.Mat = new Material(ribbon) { hideFlags = HideFlags.HideAndDontSave };
                set.Mat.SetFloat("_KfWetAmount", Mathf.Clamp01(cs.Wet.Amount));
                set.Mat.SetVector("_KfWetLook", new Vector4(cs.Wet.Gloss, cs.Wet.Darken, 0, 0));
                into.Add(new WetDraw { Mesh = set.Mesh, M = set.Mat, Sub = 0 });
            }
        }

        /// <summary>
        /// {id, op, …}: add {path, at:[x,y,z], from?:[x,y,z]} (where a ray hits that part) · set {drip, length?, width?} ·
        /// delete {drip} · clear · run {amount, drag?} · path {drip} (tests: its points now). → the state (path: the points).
        /// One undo step each (a slider drag: one).
        /// </summary>
        private static object DripCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, true);
            string op = a.GetString("op") ?? "";
            Drip D0() => cs.Drips.FirstOrDefault(x => x.Id == a.GetInt("drip", -1)) ?? throw new BridgeException("No such drip");
            if (op == "path")
            {
                var d = D0();
                var r = Renderers(owner).FirstOrDefault(x => KeyOf(owner, x, Kind(owner, x.transform)) == d.Key) ?? throw new BridgeException("Its part isn't there");
                var p = PartOf(owner, r);
                Pose(p);
                DripPath(p, d, d.Length * Mathf.Clamp01(cs.DripRun), _dp, _dn);
                return _dp.Select(v => (object)L(v)).ToList();
            }
            var before = cs.CloneState();
            string label;
            switch (op)
            {
                case "add":
                    {
                        var cam = Camera.main ?? throw new BridgeException("Studio's camera isn't there");
                        var at = V3(a.GetList("at"));
                        var from = a.Has("from") ? V3(a.GetList("from")) : cam.transform.position;
                        var aim = AimAt(owner, new Ray(from, (at - from).normalized), a.GetString("path"));
                        if (AddDrip(owner, aim) == null) throw new BridgeException("Nothing there to drip from");
                        label = "Add a drip";
                        break;
                    }
                case "set":
                    {
                        var d = D0();
                        if (a.Has("length")) d.Length = Mathf.Clamp(a.GetFloat("length"), 0.005f, 1f);
                        if (a.Has("width")) d.Width = Mathf.Clamp(a.GetFloat("width"), 0.001f, 0.03f);
                        label = "Drip";
                        break;
                    }
                case "delete":
                    cs.Drips.Remove(D0());
                    label = "Delete a drip";
                    break;
                case "clear":
                    cs.Drips.Clear();
                    label = "Clear the drips";
                    break;
                case "run":
                    cs.DripRun = Mathf.Clamp01(a.GetFloat("amount", 1f));
                    label = "Drips run";
                    break;
                default: throw new BridgeException("Unknown drip action");
            }
            Push(owner, before, label, op == "run" || op == "set" ? a.GetString("drag") : null);
            Changed(owner);
            WetChanged();
            return Instance.State(a);
        }

        /// <summary>Drips for the state: id, part (path), length, width.</summary>
        private static List<object> DripsOut(Component owner, CharaShape cs)
        {
            var paths = new Dictionary<string, string>();
            foreach (var r in Renderers(owner))
            {
                string kind = Kind(owner, r.transform);
                if (Sculptable(r, kind)) paths[KeyOf(owner, r, kind)] = PathOf(owner, r);
            }
            return cs.Drips.Select(d => (object)new Dictionary<string, object>
            {
                { "id", d.Id }, { "part", paths.TryGetValue(d.Key, out var pth) ? pth : null }, { "length", (double)d.Length }, { "width", (double)d.Width },
            }).ToList();
        }
    }
}
