using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Wetness painted into a texture of its own per part, as fine as the brush rather than as coarse as the mesh. The
    /// game's texture layout can't be used: Koikatsu's meshes reuse it (both legs share one place, a hand overlaps a
    /// thigh), so each triangle gets a small square of its own instead, sized to the triangle, and the shader finds its
    /// place in it from which triangle it's drawing and where on it. The brush works on the part at rest, so wetness
    /// stays put however the part is posed. Undo copies a texture only when it's changed (the copy left behind is packed).
    /// </summary>
    internal sealed partial class ShapeApi
    {
        /// <summary>One liquid's wetness on one part (one byte a texel, in the part's layout), packed while only undo holds it.</summary>
        internal sealed class WetMap
        {
            public int W, H;
            private byte[] _data;
            private byte[] _packed;
            public bool Frozen;   // shared with an undo step: copied before it's changed
            public long Version = ++_mapVer; // a new number on every change (for what's worked out from it)
            public void Touch() => Version = ++_mapVer;

            public WetMap(int w, int h, byte[] data) { W = w; H = h; _data = data; }

            /// <summary>One as saved (packed): unpacked when it's first used.</summary>
            public static WetMap FromPacked(int w, int h, byte[] packed) => new WetMap(w, h, null) { _packed = packed };

            public byte[] Data
            {
                get
                {
                    if (_data == null && _packed != null) { _data = Unpack(_packed, W * H); _packed = null; }
                    return _data;
                }
            }

            /// <summary>Kept only by undo now: packed small.</summary>
            public void Pack()
            {
                if (_data == null) return;
                _packed = PackBytes(_data);
                _data = null;
            }

            public WetMap Copy() => new WetMap(W, H, (byte[])Data.Clone());

            public bool Any()
            {
                if (_data == null && _packed != null)
                {
                    // read from the packed bytes (see PackBytes), not unpacked for it
                    var p = _packed;
                    for (int i = 0; i < p.Length;)
                    {
                        int h = p[i++];
                        if (h >= 128) { if (i < p.Length && p[i] > 0) return true; i++; }
                        else for (int k = 0; k <= h && i < p.Length; k++) if (p[i++] > 0) return true;
                    }
                    return false;
                }
                var d = Data;
                for (int i = 0; i < d.Length; i++) if (d[i] > 0) return true;
                return false;
            }
        }

        private static long _mapVer;

        /// <summary>
        /// Packed small: a run of one value as (128 + count−1, value); anything else as (count−1, the bytes) — up to 128
        /// either way. Wetness is mostly empty or full with soft edges, so it packs to a few percent; never much bigger.
        /// </summary>
        internal static byte[] PackBytes(byte[] d)
        {
            var o = new List<byte>(d.Length / 16 + 16);
            int i = 0, n = d.Length;
            while (i < n)
            {
                int run = 1;
                while (i + run < n && run < 128 && d[i + run] == d[i]) run++;
                if (run >= 3)
                {
                    o.Add((byte)(128 + run - 1));
                    o.Add(d[i]);
                    i += run;
                    continue;
                }
                // bytes as they are, up to the next run of three
                int start = i, len = 0;
                while (i < n && len < 128)
                {
                    if (i + 2 < n && d[i] == d[i + 1] && d[i] == d[i + 2]) break;
                    i++; len++;
                }
                o.Add((byte)(len - 1));
                for (int k = 0; k < len; k++) o.Add(d[start + k]);
            }
            return o.ToArray();
        }

        internal static byte[] Unpack(byte[] p, int length)
        {
            var d = new byte[length];
            int at = 0, i = 0;
            while (i < p.Length && at < length)
            {
                int h = p[i++];
                if (h >= 128)
                {
                    if (i >= p.Length) break;
                    byte v = p[i++];
                    for (int k = 0; k <= h - 128 && at < length; k++) d[at++] = v;
                }
                else
                    for (int k = 0; k <= h && i < p.Length && at < length; k++) d[at++] = p[i++];
            }
            return d;
        }

        // ------------------------------------------------------------------ the layout: a square per triangle

        /// <summary>
        /// A part's wetness layout: each triangle's square (N×N texels; texel (i, j) is the point i/(N−1) of the way along
        /// its first edge and j/(N−1) along its second — past the far edge, the same plane continued, so the texture's
        /// smoothing never mixes in another triangle). Worked out from the mesh alone, so a saved texture fits it again.
        /// </summary>
        internal sealed class WetLayout
        {
            public int W, H, Tris;
            public int[] X, Y, N;
            public Vector3[] Mid;     // each triangle's middle at rest, and how far its corners are from it
            public float[] Reach, Area;
            public float Spacing;     // about how far apart texels are, at rest
            public float TotalArea;
        }

        private const int LayoutWidth = 2048;
        private static readonly Dictionary<Part, WetLayout> _layouts = new Dictionary<Part, WetLayout>();

        /// <summary>How many texels a part's wetness may have (the body and clothes more: they're big).</summary>
        private static int WetBudget(string kind) => kind == "body" || kind == "clothes" ? 2400000 : 600000;

        private static WetLayout LayoutOf(Part p)
        {
            if (_layouts.TryGetValue(p, out var L)) return L;
            foreach (var k in _layouts.Keys.Where(k => !Live(k)).ToList()) _layouts.Remove(k);
            return _layouts[p] = MakeLayout(p.Base, p.Tris, WetBudget(p.Kind));
        }

        private static WetLayout MakeLayout(Vector3[] B, int[] T, int budget)
        {
            int nt = T.Length / 3;
            var L = new WetLayout { Tris = nt, X = new int[nt], Y = new int[nt], N = new int[nt], Mid = new Vector3[nt], Reach = new float[nt], Area = new float[nt] };
            var longest = new float[nt];
            for (int t = 0; t < nt; t++)
            {
                Vector3 a = B[T[t * 3]], b = B[T[t * 3 + 1]], c = B[T[t * 3 + 2]];
                var mid = (a + b + c) / 3f;
                L.Mid[t] = mid;
                L.Reach[t] = Mathf.Sqrt(Mathf.Max((a - mid).sqrMagnitude, Mathf.Max((b - mid).sqrMagnitude, (c - mid).sqrMagnitude)));
                L.Area[t] = Vector3.Cross(b - a, c - a).magnitude * 0.5f;
                L.TotalArea += L.Area[t];
                longest[t] = Mathf.Max((b - a).magnitude, (c - a).magnitude);
            }
            // texels about this far apart on the surface, as fine as the budget allows (a square holds a triangle twice)
            float s = Mathf.Max(1e-5f, Mathf.Sqrt(4f * L.TotalArea / Mathf.Max(1, budget - nt * 4)));
            var order = Enumerable.Range(0, nt).ToArray();
            for (int tries = 0; ; tries++)
            {
                for (int t = 0; t < nt; t++) L.N[t] = Mathf.Clamp(Mathf.CeilToInt(longest[t] / s) + 1, 2, 64);
                Array.Sort(order, (x, y) => L.N[y] != L.N[x] ? L.N[y] - L.N[x] : x - y);
                // shelves: rows of squares, each row as tall as its first (tallest)
                int x0 = 0, y0 = 0, row = 0;
                foreach (int t in order)
                {
                    int n = L.N[t];
                    if (x0 + n > LayoutWidth) { y0 += row; x0 = 0; row = 0; }
                    if (row == 0) row = n;
                    L.X[t] = x0;
                    L.Y[t] = y0;
                    x0 += n;
                }
                L.W = LayoutWidth;
                L.H = Mathf.Max(1, y0 + row);
                if ((long)L.W * L.H <= (long)budget * 5 / 4 && L.H <= 4096 || tries > 30) break;
                s *= 1.12f;
            }
            L.Spacing = s;
            return L;
        }

        /// <summary>Whether a texture belongs to a layout (its size).</summary>
        private static bool Fits(WetLayout L, WetMap m) => m != null && m.W == L.W && m.H == L.H;

        // ------------------------------------------------------------------ painting

        /// <summary>A liquid's texture on a part, writable now (copied first if undo holds it; made when asked).</summary>
        private static WetMap WetMapOf(Part p, int layer, bool make)
        {
            var d = p.Data;
            if (d == null)
            {
                if (!make) return null;
                var cs = ShapeOf(p.Cha, true);
                if (!cs.Data.TryGetValue(p.Key, out d) || d.Vertices != p.Base.Length) cs.Data[p.Key] = d = new PartData { Vertices = p.Base.Length };
            }
            UpgradeOldWet(p, d);
            var L = LayoutOf(p);
            if (d.Wets.TryGetValue(layer, out var m) && Fits(L, m))
            {
                if (!m.Frozen) return m;
                var copy = m.Copy();
                m.Pack(); // only undo has the old one now
                return d.Wets[layer] = copy;
            }
            if (!make) return null;
            return d.Wets[layer] = new WetMap(L.W, L.H, new byte[L.W * L.H]);
        }

        /// <summary>Wetness saved per point (before textures): spread over each triangle's square once the part is read.</summary>
        private static void UpgradeOldWet(Part p, PartData d)
        {
            if (d.WetsOld.Count == 0) return;
            UpgradeOldWet(LayoutOf(p), p.Tris, p.Base.Length, d);
        }

        /// <summary>The same, by a mesh's triangles and point count and its layout.</summary>
        private static void UpgradeOldWet(WetLayout L, int[] T, int points, PartData d)
        {
            if (d.WetsOld.Count == 0) return;
            foreach (var kv in d.WetsOld)
            {
                var w = kv.Value;
                if (w == null || w.Length != points) continue;
                var data = new byte[L.W * L.H];
                for (int t = 0; t < L.Tris; t++)
                {
                    float wa = w[T[t * 3]], wb = w[T[t * 3 + 1]], wc = w[T[t * 3 + 2]];
                    if (wa <= 0f && wb <= 0f && wc <= 0f) continue;
                    int n = L.N[t];
                    for (int j = 0; j < n; j++)
                        for (int i = 0; i < n; i++)
                        {
                            float u = i / (n - 1f), v = j / (n - 1f);
                            data[(L.Y[t] + j) * L.W + L.X[t] + i] = (byte)Mathf.RoundToInt(Mathf.Clamp01(wa * (1 - u - v) + wb * u + wc * v) * 255f);
                        }
                }
                d.Wets[kv.Key] = new WetMap(L.W, L.H, data);
            }
            d.WetsOld.Clear();
        }

        /// <summary>
        /// The brush on a part's wetness: on (amount below 0: off), or evened out (soften), round the spot it's on — that
        /// spot found on the part at rest; mirrored on the other side when asked.
        /// </summary>
        private static void PaintWetTex(Part p, int layer, Vector3 hit, float radius, float amount, bool soften, bool mirror)
        {
            Pose(p);
            // the nearest point's skinning takes the spot (and the brush's size) back to rest
            int near = -1;
            float bd = float.MaxValue;
            for (int i = 0; i < p.Posed.Length; i++) { float d2 = (p.Posed[i] - hit).sqrMagnitude; if (d2 < bd) { bd = d2; near = i; } }
            if (near < 0) return;
            var M = p.Skinning[near];
            float scale = Mathf.Pow(Mathf.Abs(M.determinant), 1f / 3f);
            if (scale < 1e-6f) return;
            var rest = M.inverse.MultiplyPoint3x4(hit);
            if (p.Work != null && near < p.Work.Length) rest -= p.Work[near];
            radius /= scale;
            var map = WetMapOf(p, layer, true);
            var L = LayoutOf(p);
            Dab(p, L, map, rest, radius, amount, soften);
            if (mirror) Dab(p, L, map, new Vector3(-rest.x, rest.y, rest.z), radius, amount, soften);
            map.Touch();
        }

        /// <summary>Every texel of a triangle's square, with the point at rest it stands for.</summary>
        private delegate void TexelVisit(int index, Vector3 pos);

        private static void Texels(Part p, WetLayout L, int t, TexelVisit visit) => Texels(p.Base, p.Tris, L, t, visit);

        private static void Texels(Vector3[] B, int[] T, WetLayout L, int t, TexelVisit visit)
        {
            Vector3 a = B[T[t * 3]], e1 = B[T[t * 3 + 1]] - a, e2 = B[T[t * 3 + 2]] - a;
            int n = L.N[t];
            float k = 1f / (n - 1);
            for (int j = 0; j < n; j++)
            {
                int row = (L.Y[t] + j) * L.W + L.X[t];
                var rowStart = a + e2 * (j * k);
                for (int i = 0; i < n; i++) visit(row + i, rowStart + e1 * (i * k));
            }
        }

        private static void Dab(Part p, WetLayout L, WetMap map, Vector3 at, float radius, float amount, bool soften)
        {
            var data = map.Data;
            if (soften)
            {
                Soften(p, L, data, new[] { at }, radius, Mathf.Clamp01(Mathf.Abs(amount) * 3f));
                return;
            }
            float r2 = radius * radius;
            for (int t = 0; t < L.Tris; t++)
            {
                float reach = radius + L.Reach[t];
                if ((L.Mid[t] - at).sqrMagnitude > reach * reach) continue;
                Texels(p, L, t, (i, pos) =>
                {
                    float d2 = (pos - at).sqrMagnitude;
                    if (d2 >= r2) return;
                    float f = Fall(Mathf.Sqrt(d2) / radius);
                    data[i] = (byte)Mathf.Clamp(Mathf.RoundToInt(data[i] + amount * 3f * f * 255f), 0, 255);
                });
            }
        }

        /// <summary>
        /// Evened out round some spots (within radius of any; strength 0..1, fading to the edge): each texel moves toward
        /// the average of the texels near it on the surface — across triangles, found by where they are at rest.
        /// </summary>
        private static void Soften(Part p, WetLayout L, byte[] data, Vector3[] spots, float radius, float strength, bool[] whole = null)
        {
            float h = Mathf.Max(radius * 0.22f, L.Spacing * 2.5f);
            float reachAll = radius + h;
            var idx = new List<int>();
            var pos = new List<Vector3>();
            var inner = new List<float>(); // how much it's softened (0: only read)
            for (int t = 0; t < L.Tris; t++)
            {
                if (whole != null)
                {
                    // these triangles all through
                    if (!whole[t]) continue;
                    Texels(p, L, t, (i, q) => { idx.Add(i); pos.Add(q); inner.Add(1f); });
                    continue;
                }
                bool nearAny = false;
                foreach (var s in spots) { float rr = reachAll + L.Reach[t]; if ((L.Mid[t] - s).sqrMagnitude <= rr * rr) { nearAny = true; break; } }
                if (!nearAny) continue;
                Texels(p, L, t, (i, q) =>
                {
                    float best = float.MaxValue;
                    foreach (var s in spots) best = Mathf.Min(best, (q - s).sqrMagnitude);
                    if (best > reachAll * reachAll) return;
                    idx.Add(i);
                    pos.Add(q);
                    inner.Add(best < radius * radius ? Fall(Mathf.Sqrt(best) / radius) : 0f);
                });
            }
            if (idx.Count == 0) return;
            // the average in each cell of a grid at rest (half as wide as the softening), then each texel moves toward
            // the averages round it, weighted by how near (only cells with some surface in them count)
            float c = h * 0.5f;
            var sums = new Dictionary<long, Vector2>(); // x the values' sum, y how many
            long Cell(int x, int y, int z) => ((long)(x & 0xFFFFF) << 40) | ((long)(y & 0xFFFFF) << 20) | (long)(z & 0xFFFFF);
            for (int k = 0; k < idx.Count; k++)
            {
                var q = pos[k];
                long key = Cell(Mathf.FloorToInt(q.x / c), Mathf.FloorToInt(q.y / c), Mathf.FloorToInt(q.z / c));
                sums.TryGetValue(key, out var v);
                sums[key] = new Vector2(v.x + data[idx[k]], v.y + 1);
            }
            for (int k = 0; k < idx.Count; k++)
            {
                if (inner[k] <= 0f) continue;
                var q = pos[k];
                float fx = q.x / c - 0.5f, fy = q.y / c - 0.5f, fz = q.z / c - 0.5f;
                int x0 = Mathf.FloorToInt(fx), y0 = Mathf.FloorToInt(fy), z0 = Mathf.FloorToInt(fz);
                float tx = fx - x0, ty = fy - y0, tz = fz - z0;
                float sum = 0f, wsum = 0f;
                for (int dz = 0; dz <= 1; dz++)
                    for (int dy = 0; dy <= 1; dy++)
                        for (int dx = 0; dx <= 1; dx++)
                        {
                            if (!sums.TryGetValue(Cell(x0 + dx, y0 + dy, z0 + dz), out var v) || v.y <= 0) continue;
                            float w = (dx == 0 ? 1 - tx : tx) * (dy == 0 ? 1 - ty : ty) * (dz == 0 ? 1 - tz : tz);
                            sum += w * v.x / v.y;
                            wsum += w;
                        }
                int i = idx[k];
                if (wsum > 1e-4f) data[i] = (byte)Mathf.RoundToInt(Mathf.Lerp(data[i], sum / wsum, strength * inner[k]));
            }
        }

        /// <summary>A whole part: covered in the liquid, or evened out a few times.</summary>
        private static void WholeWet(Part p, int layer, bool fill, int steps)
        {
            var map = WetMapOf(p, layer, true);
            var L = LayoutOf(p);
            var data = map.Data;
            if (fill) { for (int i = 0; i < data.Length; i++) data[i] = 255; }
            else
            {
                // every wet triangle and the ones round it (within a couple of centimetres), evened out
                float radius = Mathf.Max(L.Spacing * 6f, 0.02f), g = radius;
                long Cell(Vector3 q) => ((long)(Mathf.FloorToInt(q.x / g) & 0xFFFFF) << 40) | ((long)(Mathf.FloorToInt(q.y / g) & 0xFFFFF) << 20) | (long)(Mathf.FloorToInt(q.z / g) & 0xFFFFF);
                for (int s = 0; s < steps; s++)
                {
                    var wetCells = new HashSet<long>();
                    for (int t = 0; t < L.Tris; t++)
                    {
                        int n = L.N[t];
                        bool wet = false;
                        for (int j = 0; j < n && !wet; j++)
                        {
                            int row = (L.Y[t] + j) * L.W + L.X[t];
                            for (int i = 0; i < n; i++) if (data[row + i] > 0) { wet = true; break; }
                        }
                        if (!wet) continue;
                        for (int dz = -1; dz <= 1; dz++)
                            for (int dy = -1; dy <= 1; dy++)
                                for (int dx = -1; dx <= 1; dx++)
                                    wetCells.Add(Cell(L.Mid[t] + new Vector3(dx, dy, dz) * g));
                    }
                    if (wetCells.Count == 0) break;
                    var whole = new bool[L.Tris];
                    for (int t = 0; t < L.Tris; t++) whole[t] = wetCells.Contains(Cell(L.Mid[t]));
                    Soften(p, L, data, null, radius, 1f, whole);
                }
            }
            map.Touch();
        }

        /// <summary>
        /// The part subdivided (or less): its wetness moved into the new layout — each new triangle reads the old
        /// triangles it came from (or that came from it) at the same place on the surface. A, FB, FT: the old level's
        /// layout, points and triangles; Z, TB, TT: the new level's.
        /// </summary>
        private static void ResampleWet(WetLayout A, Vector3[] FB, int[] FT, WetLayout Z, Vector3[] TB, int[] TT, PartData d, int fromLevel, int toLevel, int down)
        {
            if (d.Wets.Count == 0) return;
            foreach (var lid in d.Wets.Keys.ToList())
            {
                var m = d.Wets[lid];
                if (!Fits(A, m)) { d.Wets.Remove(lid); continue; }
                var src = m.Data;
                var dst = new byte[Z.W * Z.H];
                for (int t = 0; t < Z.Tris; t++)
                {
                    int anc = t >> (2 * (toLevel - down));
                    int first = anc << (2 * (fromLevel - down)), count = 1 << (2 * (fromLevel - down));
                    if (first >= A.Tris) continue;
                    count = Math.Min(count, A.Tris - first);
                    Texels(TB, TT, Z, t, (i, q) => dst[i] = Sample(A, FB, FT, src, first, count, q));
                }
                d.Wets[lid] = new WetMap(Z.W, Z.H, dst);
            }
        }

        /// <summary>The wetness at a point at rest, from whichever of some triangles it's on (or nearest).</summary>
        private static byte Sample(WetLayout L, Vector3[] B, int[] T, byte[] data, int first, int count, Vector3 q)
        {
            int best = -1;
            float bu = 0, bv = 0, bout = float.MaxValue;
            for (int t = first; t < first + count; t++)
            {
                Vector3 a = B[T[t * 3]], e1 = B[T[t * 3 + 1]] - a, e2 = B[T[t * 3 + 2]] - a, dq = q - a;
                float d00 = Vector3.Dot(e1, e1), d01 = Vector3.Dot(e1, e2), d11 = Vector3.Dot(e2, e2);
                float den = d00 * d11 - d01 * d01;
                if (Mathf.Abs(den) < 1e-14f) continue;
                float d20 = Vector3.Dot(dq, e1), d21 = Vector3.Dot(dq, e2);
                float u = (d11 * d20 - d01 * d21) / den, v = (d00 * d21 - d01 * d20) / den;
                float outside = Mathf.Max(0, -u) + Mathf.Max(0, -v) + Mathf.Max(0, u + v - 1);
                if (outside < bout) { bout = outside; best = t; bu = u; bv = v; }
            }
            if (best < 0) return 0;
            bu = Mathf.Clamp01(bu); bv = Mathf.Clamp01(bv);
            int n = L.N[best];
            float x = bu * (n - 1), y = bv * (n - 1);
            int x0 = Mathf.Min((int)x, n - 2), y0 = Mathf.Min((int)y, n - 2);
            float fx = x - x0, fy = y - y0;
            int row0 = (L.Y[best] + y0) * L.W + L.X[best] + x0, row1 = row0 + L.W;
            float v0 = Mathf.Lerp(data[row0], data[row0 + 1], fx), v1 = Mathf.Lerp(data[row1], data[row1 + 1], fx);
            return (byte)Mathf.RoundToInt(Mathf.Lerp(v0, v1, fy));
        }

        // ------------------------------------------------------------------ how much is wet

        /// <summary>A part's share wet (see WetShare), for the state: the part read when it's wet and hasn't been.</summary>
        private static double WetShareOf(Component owner, Renderer r, PartData d)
        {
            if (d == null || d.Wets.Count == 0 && d.WetsOld.Count == 0) return 0;
            Part p = null;
            try { p = PartOf(owner, r); if (p.Data != d) p = null; }
            catch { /* unreadable */ }
            return WetShare(p, d);
        }

        /// <summary>How much of a part is wet, with any liquid: a share of its surface (0..100), worked out once per change.</summary>
        private static double WetShare(Part p, PartData d)
        {
            if (d == null) return 0;
            if (p != null && d.WetsOld.Count > 0) UpgradeOldWet(p, d);
            if (d.WetsOld.Count > 0) return d.WetsOld.Values.Any(w => w != null && w.Any(x => x > 0.01f)) ? 1 : 0;
            if (p == null) return d.Wets.Values.Any(m => m != null && m.Any()) ? 1 : 0;
            var L = LayoutOf(p);
            var maps = d.Wets.Values.Where(m => Fits(L, m)).ToList();
            if (maps.Count == 0) return 0;
            long key = maps.Count;
            foreach (var m in maps) key = key * 1000003 + m.Version;
            if (key == d.WetKey) return d.WetPct;
            var datas = maps.Select(m => m.Data).ToList();
            double wetArea = 0;
            for (int t = 0; t < L.Tris; t++)
            {
                int n = L.N[t], all = 0, wet = 0;
                for (int j = 0; j < n; j++)
                {
                    int row = (L.Y[t] + j) * L.W + L.X[t];
                    for (int i = 0; i + j < n; i++)
                    {
                        all++;
                        foreach (var m in datas) if (m[row + i] > 3) { wet++; break; }
                    }
                }
                if (wet > 0) wetArea += L.Area[t] * wet / all;
            }
            d.WetKey = key;
            return d.WetPct = L.TotalArea <= 0 ? 0 : Math.Round(100.0 * wetArea / L.TotalArea, 3);
        }

        // ------------------------------------------------------------------ on the graphics card

        /// <summary>
        /// A part's layout for the shader, for the mesh it's drawn with now (faces left out are missing from it): each
        /// point at rest, and per drawn triangle how to find where on it a point is, and its square.
        /// </summary>
        internal sealed class WetGeo
        {
            public Mesh Mesh;
            public int Cut;
            public ComputeBuffer Rest, Tri;
            public int[] SubFirst = new int[0];
            public void Release()
            {
                Rest?.Release(); Tri?.Release();
                Rest = Tri = null;
            }
        }

        private static readonly Dictionary<Renderer, WetGeo> _wetGeo = new Dictionary<Renderer, WetGeo>();

        private static WetGeo GeoOf(Part p, Mesh drawn)
        {
            // which faces are left out (they change the drawn triangles' order)
            int cut = 0;
            var hidden = p.FacesCut ? p.Data?.Hidden : null;
            if (hidden != null) { cut = hidden.Count; foreach (int h in hidden) cut = cut * 31 + h; }
            if (_wetGeo.TryGetValue(p.Renderer, out var g) && g.Mesh == drawn && g.Cut == cut && g.Rest != null && g.Rest.count == p.Base.Length) return g;
            g?.Release();
            g = new WetGeo { Mesh = drawn, Cut = cut };
            var L = LayoutOf(p);
            var B = p.Base;
            var T = p.Tris;
            g.Rest = new ComputeBuffer(B.Length, 12);
            g.Rest.SetData(B);
            // the drawn triangles, in their order: ours, less any left out (the same order otherwise)
            int subs = drawn.subMeshCount;
            g.SubFirst = new int[subs];
            var rows = new List<Vector4>();
            int ours = 0;
            for (int s = 0; s < subs; s++)
            {
                g.SubFirst[s] = rows.Count / 3;
                var st = drawn.GetTriangles(s);
                for (int k = 0; k + 2 < st.Length; k += 3)
                {
                    while (ours < L.Tris && !(T[ours * 3] == st[k] && T[ours * 3 + 1] == st[k + 1] && T[ours * 3 + 2] == st[k + 2])) ours++;
                    int t = ours < L.Tris ? ours++ : -1;
                    if (t < 0) { rows.Add(Vector4.zero); rows.Add(Vector4.zero); rows.Add(new Vector4(0, 0, 2, 0)); continue; }
                    Vector3 a = B[T[t * 3]], e1 = B[T[t * 3 + 1]] - a, e2 = B[T[t * 3 + 2]] - a;
                    float d00 = Vector3.Dot(e1, e1), d01 = Vector3.Dot(e1, e2), d11 = Vector3.Dot(e2, e2);
                    float den = d00 * d11 - d01 * d01;
                    if (Mathf.Abs(den) < 1e-14f) den = 1e-14f;
                    var r0 = (e1 * d11 - e2 * d01) / den;
                    var r1 = (e2 * d00 - e1 * d01) / den;
                    rows.Add(new Vector4(r0.x, r0.y, r0.z, -Vector3.Dot(r0, a)));
                    rows.Add(new Vector4(r1.x, r1.y, r1.z, -Vector3.Dot(r1, a)));
                    rows.Add(new Vector4(L.X[t], L.Y[t], L.N[t], 0));
                }
            }
            g.Tri = new ComputeBuffer(Math.Max(1, rows.Count), 16);
            if (rows.Count > 0) g.Tri.SetData(rows.ToArray());
            return _wetGeo[p.Renderer] = g;
        }

        private static void ReleaseGeo()
        {
            foreach (var g in _wetGeo.Values) g.Release();
            _wetGeo.Clear();
        }
    }
}
