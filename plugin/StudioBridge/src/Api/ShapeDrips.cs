using System;
using System.Collections.Generic;
using System.Globalization;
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
            int face = aim.Face;
            var cam = Camera.main;
            if (cam != null && Vector3.Dot(FaceNormal(p, face), cam.transform.position - aim.Point) < 0f)
            {
                // the ray found the inside of two-sided cloth: start on its flipped copy, the side you see
                var edges = EdgeFaces(p);
                long key = EdgeKey(p.Weld[p.Tris[t]], p.Weld[p.Tris[t + 1]]);
                if (edges.TryGetValue(key, out var fs))
                    foreach (int g in fs)
                        if (g != face && Twin(p, face, g)) { face = g; t = g * 3; break; }
            }
            var bary = Barycentric(aim.Point, p.Posed[p.Tris[t]], p.Posed[p.Tris[t + 1]], p.Posed[p.Tris[t + 2]]);
            var cs = ShapeOf(owner, true);
            if (cs.Drips.Count >= FileDripsMax) throw new BridgeException("That's the most drips a character can have (" + FileDripsMax + ")");
            var layer = ActiveWet(cs, true);
            int seed = UnityEngine.Random.Range(1, 1000000);
            // the size you set last, varied so no two look alike
            float len = cs.DripLength * Mathf.Lerp(0.6f, 1.4f, Rand(seed, 1));
            float wid = cs.DripWidth * Mathf.Lerp(0.6f, 1.45f, Rand(seed, 2));
            float spd = Mathf.Lerp(0.025f, 0.075f, Rand(seed, 3));
            var d = new Drip
            {
                Id = cs.NextDrip++, Layer = layer.Id, Key = p.Key, Face = face, Bary = bary, Length = len, Width = wid, Speed = spd,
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
                if (d.Face < 0 || d.Face >= p.Tris.Length / 3) continue;
                Pose(p);
                int t = d.Face * 3;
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
        private static readonly Dictionary<Part, Dictionary<long, List<int>>> _edgeFaces = new Dictionary<Part, Dictionary<long, List<int>>>();

        private static Dictionary<long, List<int>> EdgeFaces(Part p)
        {
            if (_edgeFaces.TryGetValue(p, out var m)) return m;
            Topology(p);
            m = new Dictionary<long, List<int>>();
            for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                for (int e = 0; e < 3; e++)
                {
                    long k = EdgeKey(p.Weld[p.Tris[t + e]], p.Weld[p.Tris[t + (e + 1) % 3]]);
                    if (!m.TryGetValue(k, out var fs)) m[k] = fs = new List<int>(2);
                    if (!fs.Contains(t / 3)) fs.Add(t / 3);
                }
            return _edgeFaces[p] = m;
        }

        /// <summary>Whether two triangles are the same three (welded) points — a two-sided cloth's flipped copy.</summary>
        private static bool Twin(Part p, int f, int g)
        {
            var T = p.Tris;
            int a = p.Weld[T[f * 3]], b = p.Weld[T[f * 3 + 1]], c = p.Weld[T[f * 3 + 2]];
            for (int k = 0; k < 3; k++)
            {
                int v = p.Weld[T[g * 3 + k]];
                if (v != a && v != b && v != c) return false;
            }
            return true;
        }

        private static Vector3 FaceNormal(Part p, int f)
        {
            var T = p.Tris;
            var P = p.Posed;
            return Vector3.Cross(P[T[f * 3 + 1]] - P[T[f * 3]], P[T[f * 3 + 2]] - P[T[f * 3]]).normalized;
        }

        private static long EdgeKey(int a, int b) => a < b ? ((long)a << 32) | (uint)b : ((long)b << 32) | (uint)a;

        /// <summary>
        /// Where a drip runs, as points with the surface's direction at each: from its start, downhill along the posed
        /// surface for this length (wandering a little, its own way), stopping on a flat spot or the part's edge.
        /// </summary>
        private static void DripPath(Part p, Drip d, float length, List<Vector3> pts, List<Vector3> nrm, List<int> faces = null)
        {
            pts.Clear();
            nrm.Clear();
            faces?.Clear();
            var T = p.Tris;
            var P = p.Posed;
            int f = d.Face;
            if (f < 0 || f >= T.Length / 3) return; // (f * 3 would overflow for a huge one)
            var edges = EdgeFaces(p);
            Vector3 A = P[T[f * 3]], B = P[T[f * 3 + 1]], C = P[T[f * 3 + 2]];
            var at = A * d.Bary.x + B * d.Bary.y + C * d.Bary.z;
            var n = Vector3.Cross(B - A, C - A).normalized;
            pts.Add(at);
            nrm.Add(n);
            faces?.Add(f);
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
                    faces?.Add(f);
                }
                if (left <= 1e-5f) break;
                long key = EdgeKey(p.Weld[T[f * 3 + edge]], p.Weld[T[f * 3 + (edge + 1) % 3]]);
                if (!edges.TryGetValue(key, out var fs)) break;
                // across the edge: the neighbour on the same side (not this triangle's flipped copy, nor the far side
                // of a two-sided cloth)
                int next = -1;
                float bestDot = -0.2f;
                foreach (int g in fs)
                {
                    if (g == f || Twin(p, f, g)) continue;
                    float dd = Vector3.Dot(FaceNormal(p, g), n);
                    if (dd > bestDot) { bestDot = dd; next = g; }
                }
                if (next < 0) break; // the part's edge
                f = next;
                at += dir * 1e-5f;
            }
        }

        // ---- the streak

        private static readonly List<Vector3> _dp = new List<Vector3>(), _dn = new List<Vector3>(), _bp = new List<Vector3>(), _bn = new List<Vector3>();
        private static readonly List<int> _df = new List<int>();

        // across a streak: where each of its five points sits (an angle round the top), and how far from the middle (the
        // shader makes a coloured liquid thickest along the middle, a clear one see-through there with darker edges)
        private static readonly float[] SecAngle = { -1.35f, -0.7f, 0f, 0.7f, 1.35f };
        private static readonly float[] SecAcross = { 1f, 0.52f, 0f, 0.52f, 1f };
        private const int SecN = 5;

        /// <summary>A rounded section of a streak: five points round its top, lying on the surface at the edges.</summary>
        private static void Section(List<Vector3> vs, List<Vector3> ns, List<Color> cs, Vector3 a, Vector3 n, Vector3 side, float r, float wet)
        {
            float lift = 0.0012f;
            for (int k = 0; k < SecN; k++)
            {
                float th = SecAngle[k];
                float sx = Mathf.Sin(th), cy = Mathf.Cos(th);
                vs.Add(a + n * (lift + cy * r * 0.55f) + side * (sx * r));
                ns.Add((side * sx + n * cy * 0.9f).normalized);
                cs.Add(new Color(1, 1, SecAcross[k], wet));
            }
        }

        private static void Join(List<int> ts, int r0, int r1)
        {
            for (int k = 0; k + 1 < SecN; k++)
            {
                ts.Add(r0 + k); ts.Add(r1 + k); ts.Add(r0 + k + 1);
                ts.Add(r0 + k + 1); ts.Add(r1 + k); ts.Add(r1 + k + 1);
            }
        }

        /// <summary>
        /// One streak along a path: thin and faint where it starts, its width changing along the way (fixed on the
        /// surface, so nothing slides as it runs), gathering into a rounded bead at its front.
        /// </summary>
        private static readonly List<Vector3> _sp = new List<Vector3>(), _sn = new List<Vector3>();

        /// <summary>
        /// A path walked triangle by triangle turns at every edge: resampled at an even spacing, then smoothed (its
        /// directions too), so a streak flows instead of zigzagging. The ends stay where they are.
        /// </summary>
        private static void SmoothPath(List<Vector3> P, List<Vector3> N, float spacing, List<Vector3> outP, List<Vector3> outN)
        {
            outP.Clear();
            outN.Clear();
            if (P.Count < 2) { outP.AddRange(P); outN.AddRange(N); return; }
            outP.Add(P[0]);
            outN.Add(N[0]);
            float carry = 0f;
            for (int i = 1; i < P.Count; i++)
            {
                var a = P[i - 1];
                var b = P[i];
                float seg = (b - a).magnitude;
                float t = spacing - carry;
                while (t <= seg)
                {
                    float k = t / Mathf.Max(seg, 1e-6f);
                    outP.Add(Vector3.Lerp(a, b, k));
                    outN.Add(Vector3.Lerp(N[i - 1], N[i], k).normalized);
                    t += spacing;
                }
                carry = seg - (t - spacing);
            }
            if ((outP[outP.Count - 1] - P[P.Count - 1]).sqrMagnitude > spacing * spacing * 0.04f) { outP.Add(P[P.Count - 1]); outN.Add(N[N.Count - 1]); }
            var onSurface = new List<Vector3>(outP);
            for (int pass = 0; pass < 3; pass++)
                for (int i = 1; i < outP.Count - 1; i++)
                {
                    outP[i] = (outP[i - 1] + outP[i] * 2f + outP[i + 1]) * 0.25f;
                    outN[i] = (outN[i - 1] + outN[i] * 2f + outN[i + 1]).normalized;
                }
            // smoothing cuts corners, and on a rounded thigh or arm that's under the skin: out again to at least where
            // the surface was
            for (int i = 0; i < outP.Count; i++)
            {
                float under = Vector3.Dot(onSurface[i] - outP[i], outN[i]);
                if (under > 0f) outP[i] += outN[i] * under;
            }
        }

        private static void Streak(List<Vector3> P0, List<Vector3> N0, Drip d, float startAlong, float fadeIn, float beadScale, float shadow,
            List<Vector3> vs, List<Vector3> ns, List<Color> cols, List<int> ts)
        {
            SmoothPath(P0, N0, Mathf.Max(0.0015f, d.Width * 0.6f), _sp, _sn);
            var P = _sp;
            var N = _sn;
            int body = P.Count;
            if (body < 2) return;
            float swell = 0.15f + Rand(d.Seed, 9) * 0.35f, sf = 60f + Rand(d.Seed, 10) * 80f;
            float bead = d.Width * 0.5f * beadScale;
            float along = startAlong;
            int baseV = vs.Count;
            for (int i = 0; i < body; i++)
            {
                if (i > 0) along += (P[i] - P[i - 1]).magnitude;
                var n = N[i].normalized;
                var tan = (P[Mathf.Min(body - 1, i + 1)] - P[Mathf.Max(0, i - 1)]).normalized;
                var side = Vector3.Cross(n, tan).normalized;
                // in fixed distances along the surface: thin over its first 2 cm, then its own swelling
                float r = d.Width * 0.5f * Mathf.Lerp(0.35f, 1f, Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(along / 0.02f))) * (1f + swell * Mathf.Sin(along * sf + d.Seed));
                if (i > body - 5) r = Mathf.Lerp(r, bead, (i - (body - 5)) / 5f); // gathering into the bead
                float wet = Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(along / Mathf.Max(1e-4f, fadeIn)));
                Section(vs, ns, cols, P[i], n, side, Mathf.Max(r, d.Width * 0.12f), wet);
                if (i > 0) Join(ts, baseV + (i - 1) * SecN, baseV + i * SecN);
            }
            // a soft shadow on the surface around it, so it reads as lying on top
            int shadowV = vs.Count;
            along = startAlong;
            for (int i = 0; i < body; i++)
            {
                if (i > 0) along += (P[i] - P[i - 1]).magnitude;
                var n = N[i].normalized;
                var tan = (P[Mathf.Min(body - 1, i + 1)] - P[Mathf.Max(0, i - 1)]).normalized;
                var side = Vector3.Cross(n, tan).normalized;
                float r = d.Width * 0.5f * Mathf.Lerp(0.35f, 1f, Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(along / 0.02f))) * 1.45f;
                float w = Mathf.SmoothStep(0f, 1f, Mathf.Clamp01(along / Mathf.Max(1e-4f, fadeIn))) * 0.35f * shadow;
                var at = P[i] + n * 0.0003f;
                vs.Add(at - side * r); ns.Add(n); cols.Add(new Color(0, 0, 0, 0));
                vs.Add(at); ns.Add(n); cols.Add(new Color(0, 0, 0, w));
                vs.Add(at + side * r); ns.Add(n); cols.Add(new Color(0, 0, 0, 0));
                if (i == 0) continue;
                int r0 = shadowV + (i - 1) * 3, r1 = shadowV + i * 3;
                ts.Add(r0); ts.Add(r1); ts.Add(r0 + 1); ts.Add(r0 + 1); ts.Add(r1); ts.Add(r1 + 1);
                ts.Add(r0 + 1); ts.Add(r1 + 1); ts.Add(r0 + 2); ts.Add(r0 + 2); ts.Add(r1 + 1); ts.Add(r1 + 2);
            }
            // the bead's round front
            var last = P[body - 1];
            var lastN = N[body - 1].normalized;
            var tail = (last - P[body - 2]).normalized;
            var lastSide = Vector3.Cross(lastN, tail).normalized;
            // (its rows come after the shadow's points: joined by where they really are)
            int prevRow = baseV + (body - 1) * SecN;
            for (int k = 1; k <= 4; k++)
            {
                float x = k / 4f;
                int row = vs.Count;
                Section(vs, ns, cols, last + tail * bead * 1.1f * x, lastN, lastSide, bead * Mathf.Sqrt(Mathf.Max(0f, 1f - x * x)) + 1e-5f, 1f);
                Join(ts, prevRow, row);
                prevRow = row;
            }
        }

        /// <summary>
        /// One liquid's drips on a character as one mesh in world space: each an uneven rounded streak a little off the
        /// surface, with a bead at its front; some split, a thinner branch running off from a fixed spot once the drip
        /// has passed it. Wetness in the vertex colour.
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
                DripPath(p, d, d.Length * shown, _dp, _dn, _df);
                if (_dp.Count < 2) continue;
                int vs0 = vs.Count, ts0 = ts.Count;
                float beadScale = 1.25f + Rand(d.Seed, 11) * 0.7f;
                // the soft shadow beside it: for thick liquids; clear ones barely shade what's under them
                float shadow = 0.15f + 0.85f * Mathf.Clamp01(cs.WetLayers.FirstOrDefault(l => l.Id == d.Layer)?.Opacity ?? 0f);
                Streak(_dp, _dn, d, 0f, 0.012f, beadScale, shadow, vs, ns, cols, ts);
                // a split: from a fixed distance down, once the drip has got that far
                if (Rand(d.Seed, 12) < 0.4f)
                {
                    float total = 0f;
                    for (int i = 1; i < _dp.Count; i++) total += (_dp[i] - _dp[i - 1]).magnitude;
                    float at = Mathf.Lerp(0.3f, 0.6f, Rand(d.Seed, 13)) * d.Length;
                    float past = total - at;
                    if (past > d.Width)
                    {
                        float acc = 0f;
                        for (int i = 1; i < _dp.Count; i++)
                        {
                            float seg = (_dp[i] - _dp[i - 1]).magnitude;
                            if (acc + seg < at) { acc += seg; continue; }
                            var start = Vector3.Lerp(_dp[i - 1], _dp[i], (at - acc) / Mathf.Max(seg, 1e-6f));
                            int f = _df[i];
                            var T = p.Tris;
                            if (f * 3 + 2 >= T.Length) break;
                            var branch = new Drip
                            {
                                Face = f, Bary = Barycentric(start, p.Posed[T[f * 3]], p.Posed[T[f * 3 + 1]], p.Posed[T[f * 3 + 2]]),
                                Width = d.Width * Mathf.Lerp(0.45f, 0.7f, Rand(d.Seed, 14)), Seed = d.Seed * 31 + 7,
                            };
                            float blen = Mathf.Min(past * Mathf.Lerp(0.5f, 0.85f, Rand(d.Seed, 15)), d.Length * Mathf.Lerp(0.25f, 0.5f, Rand(d.Seed, 16)));
                            DripPath(p, branch, blen, _bp, _bn);
                            Streak(_bp, _bn, branch, 0.02f, 0.006f, 1.2f, shadow, vs, ns, cols, ts);
                            break;
                        }
                    }
                }
                if (vs.Count > DripPointsMax)
                {
                    // one mesh holds 65,535 points at most (Unity 5.6) and past that none of it shows: this drip is left
                    // out, and the rest with it
                    vs.RemoveRange(vs0, vs.Count - vs0);
                    ns.RemoveRange(vs0, ns.Count - vs0);
                    cols.RemoveRange(vs0, cols.Count - vs0);
                    ts.RemoveRange(ts0, ts.Count - ts0);
                    break;
                }
            }
            mesh.Clear();
            mesh.SetVertices(vs);
            mesh.SetNormals(ns);
            mesh.SetColors(cols);
            mesh.SetTriangles(ts, 0);
            mesh.RecalculateBounds();
        }

        private const int DripPointsMax = 65000;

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
                if (set.Mat == null || set.Mat.shader != ribbon)
                {
                    if (set.Mat != null) Destroy(set.Mat);
                    set.Mat = new Material(ribbon) { hideFlags = HideFlags.HideAndDontSave };
                }
                SetLiquid(set.Mat, layer);
                SetLights(set.Mat, lights);
                into.Add(new WetDraw { Mesh = set.Mesh, M = set.Mat, Sub = 0 });
            }
        }

        /// <summary>Every drip streak's mesh and material gone (a new scene, or nothing wet any more).</summary>
        private static void ReleaseDrips()
        {
            foreach (var s in _dripSets.Values)
            {
                if (s.Mesh != null) Destroy(s.Mesh);
                if (s.Mat != null) Destroy(s.Mat);
            }
            _dripSets.Clear();
            _dripListVer = -1;
        }

        /// <summary>
        /// {id, op, …}: add {path?, at:[x,y,z], from?:[x,y,z]} (where a ray hits; the picked liquid) · set {drip or drips:[…],
        /// length?, width?, speed?, start?, layer?} · size {length?, width?} (the next drips' size) · delete {drip or drips} ·
        /// clear · run {amount, drag?} · flow {on} · restart (every drip starts again at the playhead) · mark {drips} (shown
        /// in Studio's view, not an edit) · path {drip} (tests: its points now). → the state (path: the points). One undo
        /// step each (a slider drag: one).
        /// </summary>
        private static object DripCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            var cs = ShapeOf(owner, true);
            string op = a.GetString("op") ?? "";
            Drip D0() => cs.Drips.FirstOrDefault(x => x.Id == a.GetInt("drip", -1)) ?? throw new BridgeException("No such drip");
            // the drips asked about: {drips:[ids]} (those still there), or {drip}
            List<Drip> Ds()
            {
                if (!a.Has("drips")) return new List<Drip> { D0() };
                var want = new HashSet<int>(a.GetList("drips").Select(x => Convert.ToInt32(x, CultureInfo.InvariantCulture)));
                var found = cs.Drips.Where(x => want.Contains(x.Id)).ToList();
                if (found.Count == 0) throw new BridgeException("No such drip");
                return found;
            }
            if (op == "mark")
            {
                var ids = a.Has("drips") ? new HashSet<int>(a.GetList("drips").Select(x => Convert.ToInt32(x, CultureInfo.InvariantCulture))) : new HashSet<int>();
                if (ids.Count == 0) _dripMarks.Remove(owner);
                else _dripMarks[owner] = ids;
                return Instance.State(a);
            }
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
            if (op == "mesh")
            {
                // tests: every drip's streak built now — its size, and its longest triangle edge (a streak's triangles
                // are never much longer than its width and spacing)
                var items = new List<KeyValuePair<Part, Drip>>();
                foreach (var d in cs.Drips)
                {
                    var r = Renderers(owner).FirstOrDefault(x => KeyOf(owner, x, Kind(owner, x.transform)) == d.Key);
                    if (r != null) items.Add(new KeyValuePair<Part, Drip>(PartOf(owner, r), d));
                }
                var m = new Mesh();
                try
                {
                    BuildDrips(items, cs, now, m);
                    var v = m.vertices;
                    var t = m.triangles;
                    float longest = 0f;
                    for (int i = 0; i + 2 < t.Length; i += 3)
                        longest = Mathf.Max(longest, Mathf.Max((v[t[i]] - v[t[i + 1]]).magnitude, Mathf.Max((v[t[i + 1]] - v[t[i + 2]]).magnitude, (v[t[i + 2]] - v[t[i]]).magnitude)));
                    return new Dictionary<string, object> { { "vertices", v.Length }, { "triangles", t.Length / 3 }, { "longest", (double)longest } };
                }
                finally { Destroy(m); }
            }
            var before = cs.CloneState();
            string label;
            switch (op)
            {
                case "add":
                    {
                        var cam = Camera.main ?? throw new BridgeException("Studio's camera isn't there");
                        var at = V3(a, "at");
                        var from = a.Has("from") ? V3(a, "from") : cam.transform.position;
                        var aim = AimAt(owner, new Ray(from, (at - from).normalized), a.GetString("path"));
                        if (AddDrip(owner, aim) == null) throw new BridgeException("Nothing there to drip from");
                        label = "Add a drip";
                        break;
                    }
                case "set":
                    {
                        var list = Ds();
                        int layer = a.Has("layer") ? a.GetInt("layer", -1) : -1;
                        if (layer >= 0 && !cs.WetLayers.Any(l => l.Id == layer)) throw new BridgeException("No such liquid");
                        foreach (var d in list)
                        {
                            if (a.Has("length")) d.Length = Mathf.Clamp(a.GetFloat("length"), 0.005f, 1f);
                            if (a.Has("width")) d.Width = Mathf.Clamp(a.GetFloat("width"), 0.001f, 0.03f);
                            if (a.Has("speed")) d.Speed = Mathf.Clamp(a.GetFloat("speed"), 0.002f, 1f);
                            if (a.Has("start")) d.Start = a.GetFloat("start");
                            if (layer >= 0) d.Layer = layer;
                        }
                        label = list.Count > 1 ? "Drips" : "Drip";
                        break;
                    }
                case "size":
                    if (a.Has("length")) cs.DripLength = Mathf.Clamp(a.GetFloat("length"), 0.005f, 1f);
                    if (a.Has("width")) cs.DripWidth = Mathf.Clamp(a.GetFloat("width"), 0.001f, 0.03f);
                    label = "Drip size";
                    break;
                case "delete":
                    {
                        var list = Ds();
                        foreach (var d in list) cs.Drips.Remove(d);
                        label = list.Count > 1 ? "Delete drips" : "Delete a drip";
                        break;
                    }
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
        /// <summary>The drips picked in the list, per owner: shown in Studio's view (see DrawDripMarks).</summary>
        private static readonly Dictionary<Component, HashSet<int>> _dripMarks = new Dictionary<Component, HashSet<int>>();

        private static Material _markMat;

        /// <summary>
        /// The drips picked in the Wet page's list, outlined in Studio's own view (never a render or still): the whole way
        /// each will run, and a ring where it starts that shows through whatever's in front, so it can be found.
        /// </summary>
        private static void DrawDripMarks(Camera cam)
        {
            if (_dripMarks.Count == 0) return;
            foreach (var k in _dripMarks.Keys.Where(k => k == null).ToList()) _dripMarks.Remove(k);
            if (_markMat == null)
            {
                _markMat = new Material(Shader.Find("Hidden/Internal-Colored")) { hideFlags = HideFlags.HideAndDontSave };
                _markMat.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.SrcAlpha);
                _markMat.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
                _markMat.SetInt("_Cull", (int)UnityEngine.Rendering.CullMode.Off);
                _markMat.SetInt("_ZWrite", 0);
                _markMat.SetInt("_ZTest", (int)UnityEngine.Rendering.CompareFunction.Always);
            }
            var eye = cam.transform.position;
            var accent = new Color(1f, 0.62f, 0.2f, 1f);
            foreach (var kv in _dripMarks)
            {
                var owner = kv.Key;
                var cs = ShapeOf(owner, false);
                if (cs == null) continue;
                foreach (var d in cs.Drips)
                {
                    if (!kv.Value.Contains(d.Id)) continue;
                    var r = Renderers(owner).FirstOrDefault(x => KeyOf(owner, x, Kind(owner, x.transform)) == d.Key);
                    if (r == null || !Shown(r)) continue;
                    Part p;
                    try { p = PartOf(owner, r); } catch { continue; }
                    Pose(p);
                    DripPath(p, d, d.Length, _dp, _dn);
                    if (_dp.Count < 1) continue;
                    _markMat.SetPass(0);
                    GL.PushMatrix();
                    GL.MultMatrix(Matrix4x4.identity);
                    // the way it runs: a line just off the surface
                    GL.Begin(GL.LINES);
                    for (int i = 1; i < _dp.Count; i++)
                    {
                        var a0 = _dp[i - 1] + _dn[i - 1] * 0.003f;
                        var b0 = _dp[i] + _dn[i] * 0.003f;
                        GL.Color(new Color(accent.r, accent.g, accent.b, 0.9f));
                        GL.Vertex(a0);
                        GL.Vertex(b0);
                    }
                    GL.End();
                    // a ring where it starts, facing the camera
                    var c = _dp[0];
                    var f = (eye - c).normalized;
                    var u = Vector3.Cross(f, Mathf.Abs(f.y) < 0.95f ? Vector3.up : Vector3.right).normalized;
                    var v = Vector3.Cross(f, u);
                    float rad = Mathf.Max(0.004f, d.Width * 1.4f) * Mathf.Max(1f, (eye - c).magnitude * 0.6f);
                    GL.Begin(GL.LINES);
                    GL.Color(accent);
                    for (int k2 = 0; k2 < 24; k2++)
                    {
                        float t0 = k2 / 24f * Mathf.PI * 2f, t1 = (k2 + 1) / 24f * Mathf.PI * 2f;
                        GL.Vertex(c + (u * Mathf.Cos(t0) + v * Mathf.Sin(t0)) * rad);
                        GL.Vertex(c + (u * Mathf.Cos(t1) + v * Mathf.Sin(t1)) * rad);
                    }
                    GL.End();
                    GL.PopMatrix();
                }
            }
        }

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
