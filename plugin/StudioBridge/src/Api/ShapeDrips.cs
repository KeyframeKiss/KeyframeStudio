using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Character › Wet › Drips: a drip of one of the liquids starts on a spot of a part and runs down the surface as it's
    /// posed now — across the triangles, downhill, until its length, a flat spot or an edge — drawn as an uneven streak
    /// with a bead at its end and droplets left behind. With Flow on, each drip runs down over the timeline from when it
    /// was placed, at its own speed, in fits and starts; Run (keyable) scales how far they've got.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        internal sealed class Drip
        {
            public int Id;
            public int Layer;            // the liquid
            public string Key;           // the part (KeyOf)
            public int Face;             // the triangle it starts on, and where on it
            public Vector3 Bary;
            public float Length = 0.08f; // metres, all the way run
            public float Width = 0.005f;
            public float Speed = 0.04f;  // metres a second, with Flow on
            public float Start = -1f;    // when it starts to run (timeline seconds); below 0: already run
            public int Seed;
            public Drip Clone() => (Drip)MemberwiseClone();
        }

        private static float Rand(int seed, int salt)
        {
            uint h = (uint)(seed * 73856093) ^ (uint)(salt * 19349663);
            h ^= h >> 13; h *= 0x5bd1e995; h ^= h >> 15;
            return (h & 0xFFFFFF) / (float)0x1000000;
        }

        /// <summary>
        /// Adds a drip of the picked liquid where the ray hit, a little different from the last one (length, width, speed),
        /// starting to run at the playhead. → the drip, or null: nothing hit.
        /// </summary>
        private static Drip AddDrip(Component owner, Aim aim)
        {
            if (aim == null || aim.Face < 0) return null;
            var p = aim.Part;
            Pose(p);
            int t = aim.Face * 3;
            if (t + 2 >= p.Tris.Length) return null;
            var bary = Barycentric(aim.Point, p.Posed[p.Tris[t]], p.Posed[p.Tris[t + 1]], p.Posed[p.Tris[t + 2]]);
            var cs = ShapeOf(owner, true);
            var layer = ActiveWet(cs, true);
            int seed = UnityEngine.Random.Range(1, 1000000);
            // the size you set last, varied so no two look alike
            float len = cs.DripLength * Mathf.Lerp(0.6f, 1.4f, Rand(seed, 1));
            float wid = cs.DripWidth * Mathf.Lerp(0.6f, 1.45f, Rand(seed, 2));
            float spd = Mathf.Lerp(0.025f, 0.075f, Rand(seed, 3));
            var d = new Drip
            {
                Id = cs.NextDrip++, Layer = layer.Id, Key = p.Key, Face = aim.Face, Bary = bary, Length = len, Width = wid, Speed = spd,
                Start = TimelineApi.Available ? TimelineApi.PlaybackTime() : -1f, Seed = seed,
            };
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

        /// <summary>
        /// How much of a drip's length shows now: Run × (with Flow) how far it has got since its start, at its speed,
        /// in fits and starts (slower, then quicker — always onward).
        /// </summary>
        private static float DripShown(CharaShape cs, Drip d, float now)
        {
            float f = Mathf.Clamp01(cs.DripRun);
            if (!cs.DripFlow || d.Start < 0f) return f;
            float e = now - d.Start;
            if (e <= 0f) return 0f;
            float w = 2.4f + Rand(d.Seed, 4) * 1.6f;
            float eff = e + 0.85f * Mathf.Sin(e * w + Rand(d.Seed, 5) * 6.28f) / w - 0.85f * Mathf.Sin(Rand(d.Seed, 5) * 6.28f) / w;
            return f * Mathf.Clamp01(Mathf.Max(0f, eff) * d.Speed / Mathf.Max(1e-4f, d.Length));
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
        /// surface for this length (wandering a little, its own way), stopping on a flat spot or the part's edge.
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
            if (length <= 1e-5f) return;
            float left = length, gone = 0f;
            float wander = 0.12f + Rand(d.Seed, 6) * 0.3f, f1 = 40f + Rand(d.Seed, 7) * 40f, f2 = 110f + Rand(d.Seed, 8) * 60f;
            var down = Vector3.down;
            for (int it = 0; it < 400 && left > 1e-5f; it++)
            {
                A = P[T[f * 3]]; B = P[T[f * 3 + 1]]; C = P[T[f * 3 + 2]];
                n = Vector3.Cross(B - A, C - A);
                if (n.sqrMagnitude < 1e-16f) break;
                n.Normalize();
                var dir = down - n * Vector3.Dot(down, n);
                if (dir.magnitude < 0.12f) break; // flat: it pools there
                dir.Normalize();
                float wob = Mathf.Sin(gone * f1 + d.Seed * 0.37f) * wander + Mathf.Sin(gone * f2 + d.Seed) * wander * 0.35f;
                dir = Quaternion.AngleAxis(wob * Mathf.Rad2Deg, n) * dir;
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

        /// <summary>A rounded tube section's ring of three points (left, top, right) with their directions.</summary>
        private static void Section(List<Vector3> vs, List<Vector3> ns, List<Color> cs, Vector3 a, Vector3 n, Vector3 side, float r, float wet)
        {
            float lift = 0.0009f + r * 0.4f;
            vs.Add(a + n * 0.0009f - side * r); ns.Add((n * 0.45f - side).normalized);
            vs.Add(a + n * lift); ns.Add(n);
            vs.Add(a + n * 0.0009f + side * r); ns.Add((n * 0.45f + side).normalized);
            var c = new Color(1, 1, 1, wet);
            cs.Add(c); cs.Add(c); cs.Add(c);
        }

        private static void Join(List<int> ts, int r0, int r1)
        {
            ts.Add(r0); ts.Add(r1); ts.Add(r0 + 1);
            ts.Add(r0 + 1); ts.Add(r1); ts.Add(r1 + 1);
            ts.Add(r0 + 1); ts.Add(r1 + 1); ts.Add(r0 + 2);
            ts.Add(r0 + 2); ts.Add(r1 + 1); ts.Add(r1 + 2);
        }

        /// <summary>A small round droplet on the surface (a short tube, round both ends).</summary>
        private static void Droplet(List<Vector3> vs, List<Vector3> ns, List<Color> cs, List<int> ts, Vector3 at, Vector3 n, Vector3 along, float r)
        {
            var side = Vector3.Cross(n, along).normalized;
            int b = vs.Count;
            for (int k = 0; k <= 4; k++)
            {
                float x = k / 4f * 2f - 1f;
                Section(vs, ns, cs, at + along * (x * r * 1.2f), n, side, r * Mathf.Sqrt(Mathf.Max(0f, 1f - x * x)), 1f);
                if (k > 0) Join(ts, b + (k - 1) * 3, b + k * 3);
            }
        }

        /// <summary>
        /// One liquid's drips on a character as one mesh in world space: each an uneven streak a little off the surface,
        /// thin at the top, with a bead at the end and a few droplets left behind (each drip its own way); wetness in the
        /// vertex colour.
        /// </summary>
        private static void BuildDrips(List<KeyValuePair<Part, Drip>> drips, CharaShape cs, float now, Mesh mesh)
        {
            var vs = new List<Vector3>();
            var ns = new List<Vector3>();
            var cols = new List<Color>();
            var ts = new List<int>();
            foreach (var kv in drips)
            {
                var p = kv.Key;
                var d = kv.Value;
                float shown = DripShown(cs, d, now);
                if (shown <= 0.001f) continue;
                Pose(p);
                DripPath(p, d, d.Length * shown, _dp, _dn);
                if (_dp.Count < 2) continue;
                if (vs.Count > 60000) break;
                int body = _dp.Count;
                float total = 0f;
                for (int i = 1; i < body; i++) total += (_dp[i] - _dp[i - 1]).magnitude;
                // its own character: how much it swells and thins along the way, and how big its bead is
                float swell = 0.15f + Rand(d.Seed, 9) * 0.35f, sf = 60f + Rand(d.Seed, 10) * 80f;
                float bead = d.Width * 0.5f * (1.25f + Rand(d.Seed, 11) * 0.7f);
                float along = 0f;
                int baseV = vs.Count;
                for (int i = 0; i < body; i++)
                {
                    if (i > 0) along += (_dp[i] - _dp[i - 1]).magnitude;
                    var n = _dn[i].normalized;
                    var tan = (_dp[Mathf.Min(body - 1, i + 1)] - _dp[Mathf.Max(0, i - 1)]).normalized;
                    var side = Vector3.Cross(n, tan).normalized;
                    float t = total > 1e-6f ? Mathf.Clamp01(along / total) : 1f;
                    float r = d.Width * 0.5f * Mathf.Lerp(0.4f, 1f, Mathf.Sqrt(t)) * (1f + swell * Mathf.Sin(along * sf + d.Seed));
                    if (i > body - 5) r = Mathf.Lerp(r, bead, (i - (body - 5)) / 5f); // gathering into the bead
                    float wet = Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(t * 8f)); // fades in at the very top
                    Section(vs, ns, cols, _dp[i], n, side, Mathf.Max(r, d.Width * 0.12f), wet);
                    if (i > 0) Join(ts, baseV + (i - 1) * 3, baseV + i * 3);
                }
                // the bead's round end
                var last = _dp[body - 1];
                var lastN = _dn[body - 1].normalized;
                var tail = (last - _dp[body - 2]).normalized;
                var lastSide = Vector3.Cross(lastN, tail).normalized;
                int endRow = baseV + (body - 1) * 3;
                for (int k = 1; k <= 4; k++)
                {
                    float x = k / 4f;
                    Section(vs, ns, cols, last + tail * bead * 1.1f * x, lastN, lastSide, bead * Mathf.Sqrt(Mathf.Max(0f, 1f - x * x)) + 1e-5f, 1f);
                    Join(ts, endRow + (k - 1) * 3, endRow + k * 3);
                }
                // droplets left behind along the way
                int drops = (int)(Rand(d.Seed, 12) * 4f);
                for (int k = 0; k < drops; k++)
                {
                    float at = Mathf.Lerp(0.2f, 0.85f, Rand(d.Seed, 20 + k)) * total;
                    float acc = 0f;
                    for (int i = 1; i < body; i++)
                    {
                        float seg = (_dp[i] - _dp[i - 1]).magnitude;
                        if (acc + seg < at) { acc += seg; continue; }
                        var n = _dn[i].normalized;
                        var dir = (_dp[i] - _dp[i - 1]).normalized;
                        var side = Vector3.Cross(n, dir).normalized;
                        float off = (Rand(d.Seed, 30 + k) - 0.5f) * d.Width * 2.2f;
                        Droplet(vs, ns, cols, ts, Vector3.Lerp(_dp[i - 1], _dp[i], (at - acc) / Mathf.Max(seg, 1e-6f)) + side * off, n, dir, d.Width * (0.35f + Rand(d.Seed, 40 + k) * 0.35f));
                        break;
                    }
                }
            }
            mesh.Clear();
            mesh.SetVertices(vs);
            mesh.SetNormals(ns);
            mesh.SetColors(cols);
            mesh.SetTriangles(ts, 0);
            mesh.RecalculateBounds();
        }

        /// <summary>One liquid's drips on one character with their parts (read from the saved data too), rebuilt now and then.</summary>
        private sealed class DripSet
        {
            public readonly List<KeyValuePair<Part, Drip>> Items = new List<KeyValuePair<Part, Drip>>();
            public Mesh Mesh;
            public Material Mat;
            public int Frame = -1;
        }

        private static readonly Dictionary<KeyValuePair<Component, int>, DripSet> _dripSets = new Dictionary<KeyValuePair<Component, int>, DripSet>();
        private static int _dripListVer = -1, _dripListFrame = -1000;

        /// <summary>Every character's drips, one streak mesh per liquid, for the wet step (with the ribbon shader).</summary>
        internal static void DripDraws(Shader ribbon, WetLights lights, List<WetDraw> into)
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
                    {
                        if (!byKey.TryGetValue(d.Key, out var p)) continue;
                        var k = new KeyValuePair<Component, int>(owner, d.Layer);
                        if (!_dripSets.TryGetValue(k, out var set)) _dripSets[k] = set = new DripSet();
                        set.Items.Add(new KeyValuePair<Part, Drip>(p, d));
                    }
                }
                foreach (var gone in _dripSets.Keys.Where(k => k.Key == null || !Shapes.ContainsKey(k.Key) || _dripSets[k].Items.Count == 0).ToList())
                {
                    var s = _dripSets[gone];
                    if (s.Mesh != null) Destroy(s.Mesh);
                    if (s.Mat != null) Destroy(s.Mat);
                    _dripSets.Remove(gone);
                }
            }
            float now = TimelineApi.Available ? TimelineApi.PlaybackTime() : 0f;
            foreach (var kv in _dripSets)
            {
                var set = kv.Value;
                if (kv.Key.Key == null || !Shapes.TryGetValue(kv.Key.Key, out var cs) || set.Items.Count == 0) continue;
                var layer = cs.WetLayers.FirstOrDefault(l => l.Id == kv.Key.Value);
                if (layer == null || !layer.Shown || layer.Amount <= 0.001f || cs.DripRun <= 0.001f) continue;
                var shown = set.Items.Where(x => x.Key.Renderer != null && Shown(x.Key.Renderer)).ToList();
                if (shown.Count == 0) continue;
                if (set.Mesh == null) { set.Mesh = new Mesh { hideFlags = HideFlags.HideAndDontSave }; set.Mesh.MarkDynamic(); }
                if (set.Frame != Time.frameCount)
                {
                    set.Frame = Time.frameCount;
                    BuildDrips(shown, cs, now, set.Mesh);
                }
                if (set.Mesh.vertexCount == 0) continue;
                if (set.Mat == null || set.Mat.shader != ribbon) set.Mat = new Material(ribbon) { hideFlags = HideFlags.HideAndDontSave };
                SetLiquid(set.Mat, layer);
                SetLights(set.Mat, lights);
                into.Add(new WetDraw { Mesh = set.Mesh, M = set.Mat, Sub = 0 });
            }
        }

        /// <summary>
        /// {id, op, …}: add {path?, at:[x,y,z], from?:[x,y,z]} (where a ray hits; the picked liquid) · set {drip, length?,
        /// width?, speed?, start?} · size {length?, width?} (the next drips' size) · delete {drip} · clear · run {amount, drag?} ·
        /// flow {on} · restart (every drip starts again at the playhead) · path {drip} (tests: its points now). → the
        /// state (path: the points). One undo step each (a slider drag: one).
        /// </summary>
        private static object DripCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, true);
            string op = a.GetString("op") ?? "";
            Drip D0() => cs.Drips.FirstOrDefault(x => x.Id == a.GetInt("drip", -1)) ?? throw new BridgeException("No such drip");
            float now = TimelineApi.Available ? TimelineApi.PlaybackTime() : 0f;
            if (op == "path")
            {
                var d = D0();
                var r = Renderers(owner).FirstOrDefault(x => KeyOf(owner, x, Kind(owner, x.transform)) == d.Key) ?? throw new BridgeException("Its part isn't there");
                var p = PartOf(owner, r);
                Pose(p);
                DripPath(p, d, d.Length * DripShown(cs, d, now), _dp, _dn);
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
                        if (a.Has("speed")) d.Speed = Mathf.Clamp(a.GetFloat("speed"), 0.002f, 1f);
                        if (a.Has("start")) d.Start = a.GetFloat("start");
                        label = "Drip";
                        break;
                    }
                case "size":
                    if (a.Has("length")) cs.DripLength = Mathf.Clamp(a.GetFloat("length"), 0.005f, 1f);
                    if (a.Has("width")) cs.DripWidth = Mathf.Clamp(a.GetFloat("width"), 0.001f, 0.03f);
                    label = "Drip size";
                    break;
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
                case "flow":
                    cs.DripFlow = a.GetBool("on", true);
                    label = cs.DripFlow ? "Drips run over time" : "Drips stay put";
                    break;
                case "restart":
                    foreach (var d in cs.Drips) d.Start = now;
                    label = "Drips start again";
                    break;
                default: throw new BridgeException("Unknown drip action");
            }
            Push(owner, before, label, op == "run" || op == "set" || op == "size" ? a.GetString("drag") : null);
            Changed(owner);
            WetChanged();
            return Instance.State(a);
        }

        /// <summary>Drips for the state: id, liquid, part (path), length, width, speed, start.</summary>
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
                { "id", d.Id }, { "layer", d.Layer }, { "part", paths.TryGetValue(d.Key, out var pth) ? pth : null }, { "length", (double)d.Length },
                { "width", (double)d.Width }, { "speed", (double)d.Speed }, { "start", (double)d.Start },
            }).ToList();
        }
    }
}
