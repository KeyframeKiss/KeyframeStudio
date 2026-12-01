using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The shape editor's subdivision: a part with more points to sculpt. Each level splits every triangle in four (a new
    /// point on each edge), the new points' skinning, texture places and the mesh's own blend shapes taken from the edge's
    /// two ends; with smoothing the new points follow the surface's curve (Phong tessellation) instead of sitting flat.
    /// The game's mesh's points keep their numbers and the new ones come after, so sculpting carries up and down levels.
    /// Unity 5.6 meshes hold at most 65,000 points: a level that would pass that is refused.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        private const int MaxPoints = 65000;

        private sealed class Subdivided
        {
            public List<Mesh> Levels = new List<Mesh>();          // [0] the game's mesh, [1] one level finer…
            public List<int[][]> Parents = new List<int[][]>();   // step k → k+1: each new point's two parents
        }

        private static readonly Dictionary<string, Subdivided> SubCache = new Dictionary<string, Subdivided>();

        /// <summary>The game's mesh at a level of subdivision (built once, kept).</summary>
        private static Subdivided SubdividedOf(Mesh game, int level, bool smooth)
        {
            string key = game.GetInstanceID() + (smooth ? "s" : "f");
            if (!SubCache.TryGetValue(key, out var s) || s.Levels[0] == null) SubCache[key] = s = new Subdivided { Levels = { game } };
            while (s.Levels.Count <= level)
            {
                var from = s.Levels[s.Levels.Count - 1];
                var next = Split(from, smooth, out var parents);
                s.Levels.Add(next);
                s.Parents.Add(parents);
            }
            return s;
        }

        /// <summary>How many points a level would have (without building it): each edge adds one.</summary>
        private static int PointsAt(Mesh m, int levels)
        {
            int v = m.vertexCount;
            long t = m.triangles.Length / 3;
            for (int k = 0; k < levels; k++)
            {
                v += (int)(t * 3 / 2) + 1; // about one new point per edge (each edge shared by two faces)
                t *= 4;
            }
            return v;
        }

        /// <summary>One level: every triangle split in four.</summary>
        private static Mesh Split(Mesh src, bool smooth, out int[][] parents)
        {
            var V = src.vertices;
            var N = src.normals;
            int n = V.Length;
            bool hasN = N != null && N.Length == n;
            var T4 = src.tangents;
            bool hasT = T4 != null && T4.Length == n;
            var C = src.colors;
            bool hasC = C != null && C.Length == n;
            var W = src.boneWeights;
            bool hasW = W != null && W.Length == n;
            var uvs = new List<List<Vector2>>();
            for (int ch = 0; ch < 4; ch++)
            {
                var l = new List<Vector2>();
                src.GetUVs(ch, l);
                uvs.Add(l.Count == n ? l : null);
            }
            // smoothing: the surface's direction at each point, the same for points split at texture seams
            Vector3[] SN = null;
            if (smooth && hasN)
            {
                var sum = new Dictionary<long, Vector3>();
                long K(Vector3 p) => ((long)Mathf.Round(p.x * 50000f) * 73856093L) ^ ((long)Mathf.Round(p.y * 50000f) * 19349663L) ^ ((long)Mathf.Round(p.z * 50000f) * 83492791L);
                for (int i = 0; i < n; i++) { long k = K(V[i]); sum[k] = (sum.TryGetValue(k, out var s) ? s : Vector3.zero) + N[i]; }
                SN = new Vector3[n];
                for (int i = 0; i < n; i++) SN[i] = sum[K(V[i])].normalized;
            }

            var newParents = new List<int[]>();
            var edge = new Dictionary<long, int>();
            int Mid(int a, int b)
            {
                long k = a < b ? ((long)a << 32) | (uint)b : ((long)b << 32) | (uint)a;
                if (edge.TryGetValue(k, out int at)) return at;
                at = n + newParents.Count;
                edge[k] = at;
                newParents.Add(a < b ? new[] { a, b } : new[] { b, a });
                return at;
            }
            var subs = new List<int[]>();
            for (int s = 0; s < src.subMeshCount; s++)
            {
                var tris = src.GetTriangles(s);
                var outT = new int[tris.Length * 4];
                int o = 0;
                for (int t = 0; t + 2 < tris.Length; t += 3)
                {
                    int a = tris[t], b = tris[t + 1], c = tris[t + 2];
                    int ab = Mid(a, b), bc = Mid(b, c), ca = Mid(c, a);
                    outT[o++] = a; outT[o++] = ab; outT[o++] = ca;
                    outT[o++] = ab; outT[o++] = b; outT[o++] = bc;
                    outT[o++] = ca; outT[o++] = bc; outT[o++] = c;
                    outT[o++] = ab; outT[o++] = bc; outT[o++] = ca;
                }
                subs.Add(outT);
            }
            int total = n + newParents.Count;
            if (total > MaxPoints) throw new BridgeException("That would be " + total.ToString("N0") + " points: more than Koikatsu's Unity can hold in one mesh (65,000)");
            parents = newParents.ToArray();

            var v2 = new Vector3[total];
            Array.Copy(V, v2, n);
            var n2 = hasN ? new Vector3[total] : null;
            if (hasN) Array.Copy(N, n2, n);
            var t2 = hasT ? new Vector4[total] : null;
            if (hasT) Array.Copy(T4, t2, n);
            var c2 = hasC ? new Color[total] : null;
            if (hasC) Array.Copy(C, c2, n);
            var w2 = hasW ? new BoneWeight[total] : null;
            if (hasW) Array.Copy(W, w2, n);
            var uv2 = uvs.Select(l => l == null ? null : new List<Vector2>(l)).ToList();
            for (int k = 0; k < parents.Length; k++)
            {
                int a = parents[k][0], b = parents[k][1], i = n + k;
                var m = (V[a] + V[b]) * 0.5f;
                if (SN != null)
                {
                    // Phong tessellation: the midpoint taken onto each end's tangent plane, averaged (three quarters of the way)
                    var pa = m - Vector3.Dot(m - V[a], SN[a]) * SN[a];
                    var pb = m - Vector3.Dot(m - V[b], SN[b]) * SN[b];
                    m = Vector3.Lerp(m, (pa + pb) * 0.5f, 0.75f);
                }
                v2[i] = m;
                if (hasN) n2[i] = (N[a] + N[b]).normalized;
                if (hasT) { var tt = ((Vector3)T4[a] + (Vector3)T4[b]).normalized; t2[i] = new Vector4(tt.x, tt.y, tt.z, T4[a].w); }
                if (hasC) c2[i] = Color.Lerp(C[a], C[b], 0.5f);
                if (hasW) w2[i] = MixWeights(W[a], W[b]);
                for (int ch = 0; ch < 4; ch++) if (uv2[ch] != null) uv2[ch].Add((uvs[ch][a] + uvs[ch][b]) * 0.5f);
            }

            var mesh = new Mesh { name = src.name + " (finer)" };
            mesh.vertices = v2;
            if (hasN) mesh.normals = n2;
            if (hasT) mesh.tangents = t2;
            if (hasC) mesh.colors = c2;
            for (int ch = 0; ch < 4; ch++) if (uv2[ch] != null) mesh.SetUVs(ch, uv2[ch]);
            if (hasW) { mesh.boneWeights = w2; mesh.bindposes = src.bindposes; }
            mesh.subMeshCount = subs.Count;
            for (int s = 0; s < subs.Count; s++) mesh.SetTriangles(subs[s], s);
            // the mesh's own blend shapes, the new points taking their edge's average
            for (int k = 0; k < src.blendShapeCount; k++)
                for (int f = 0; f < src.GetBlendShapeFrameCount(k); f++)
                {
                    Vector3[] dv = new Vector3[n], dn = new Vector3[n], dt = new Vector3[n];
                    src.GetBlendShapeFrameVertices(k, f, dv, dn, dt);
                    mesh.AddBlendShapeFrame(src.GetBlendShapeName(k), src.GetBlendShapeFrameWeight(k, f), Extend(dv, parents), Extend(dn, parents), Extend(dt, parents));
                }
            mesh.bounds = src.bounds;
            return mesh;
        }

        private static BoneWeight MixWeights(BoneWeight a, BoneWeight b)
        {
            var w = new Dictionary<int, float>();
            void Add(int i, float x) { if (x > 0f) w[i] = (w.TryGetValue(i, out var y) ? y : 0f) + x * 0.5f; }
            Add(a.boneIndex0, a.weight0); Add(a.boneIndex1, a.weight1); Add(a.boneIndex2, a.weight2); Add(a.boneIndex3, a.weight3);
            Add(b.boneIndex0, b.weight0); Add(b.boneIndex1, b.weight1); Add(b.boneIndex2, b.weight2); Add(b.boneIndex3, b.weight3);
            var top = w.OrderByDescending(kv => kv.Value).Take(4).ToList();
            float sum = top.Sum(kv => kv.Value);
            if (sum <= 0f) return a;
            var o = new BoneWeight();
            if (top.Count > 0) { o.boneIndex0 = top[0].Key; o.weight0 = top[0].Value / sum; }
            if (top.Count > 1) { o.boneIndex1 = top[1].Key; o.weight1 = top[1].Value / sum; }
            if (top.Count > 2) { o.boneIndex2 = top[2].Key; o.weight2 = top[2].Value / sum; }
            if (top.Count > 3) { o.boneIndex3 = top[3].Key; o.weight3 = top[3].Value / sum; }
            return o;
        }

        /// <summary>Per-point values for a finer level: the new points take their edge's average.</summary>
        private static Vector3[] Extend(Vector3[] a, int[][] parents)
        {
            int n = a.Length;
            var o = new Vector3[n + parents.Length];
            Array.Copy(a, o, n);
            for (int k = 0; k < parents.Length; k++) o[n + k] = (a[parents[k][0]] + a[parents[k][1]]) * 0.5f;
            return o;
        }

        /// <summary>
        /// {id, path, level: 0–2, smooth?} → {points}: the part made finer (or back to the game's own points). Its sculpting
        /// and hidden faces carry over. One undo step.
        /// </summary>
        private static object SubdivideCommand(Dictionary<string, object> a)
        {
            var owner = ChaOf(a);
            string path = a.GetString("path");
            var r = Renderers(owner).FirstOrDefault(x => PathOf(owner, x) == path) ?? throw new BridgeException("No such part");
            string kind = Kind(owner, r.transform);
            if (!Sculptable(r, kind)) throw new BridgeException("That part can't be sculpted");
            int level = Mathf.Clamp(a.GetInt("level", 1), 0, 2);
            bool smooth = a.GetBool("smooth", true);
            var p = PartOf(owner, r);
            var game = p.Game ?? p.Original;
            var cs = ShapeOf(owner, true);
            string key = KeyOf(owner, r, kind);
            cs.Data.TryGetValue(key, out var d);
            int fromLevel = d?.Subdiv ?? 0;
            bool fromSmooth = d?.SubSmooth ?? true;
            if (level == fromLevel && (level == 0 || smooth == fromSmooth)) return new Dictionary<string, object> { { "points", p.Base.Length } };
            if (level > 0 && PointsAt(game, level) > MaxPoints * 1.05f) throw new BridgeException("Too many points for one level more: Koikatsu's Unity holds at most 65,000 in a mesh");
            var before = Snap(owner);
            var chainTo = level > 0 ? SubdividedOf(game, level, smooth) : null;
            if (d != null)
            {
                // the sculpting, from its level to the new one (a change of smoothing goes down to the game's points and up again)
                var chainFrom = fromLevel > 0 ? SubdividedOf(game, fromLevel, fromSmooth) : null;
                int down = smooth == fromSmooth ? Math.Min(level, fromLevel) : 0;
                int baseCount = down == 0 ? game.vertexCount : (chainTo ?? chainFrom).Levels[down].vertexCount;
                foreach (var map in new[] { d.Delta, d.Follow })
                    foreach (var k in map.Keys.ToList())
                    {
                        var arr = map[k];
                        if (arr.Length > baseCount) Array.Resize(ref arr, baseCount);
                        for (int s = down; s < level; s++) arr = Extend(arr, chainTo.Parents[s]);
                        map[k] = arr;
                    }
                foreach (var mid in d.Masks.Keys.ToList())
                {
                    // the masks the same way (a new point: its edge's ends' average)
                    var mk = d.Masks[mid];
                    if (mk == null) { d.Masks.Remove(mid); continue; }
                    if (mk.Length > baseCount) Array.Resize(ref mk, baseCount);
                    for (int s = down; s < level; s++)
                    {
                        var par = chainTo.Parents[s];
                        var o = new float[mk.Length + par.Length];
                        Array.Copy(mk, o, mk.Length);
                        for (int k2 = 0; k2 < par.Length; k2++) o[mk.Length + k2] = (mk[par[k2][0]] + mk[par[k2][1]]) * 0.5f;
                        mk = o;
                    }
                    d.Masks[mid] = mk;
                }
                d.MaskStamp = d.TintStamp = -1;
                foreach (var lid in d.Wets.Keys.ToList())
                {
                    // wetness the same way
                    var wt = d.Wets[lid];
                    if (wt == null) { d.Wets.Remove(lid); continue; }
                    if (wt.Length > baseCount) Array.Resize(ref wt, baseCount);
                    for (int s = down; s < level; s++)
                    {
                        var par = chainTo.Parents[s];
                        var o = new float[wt.Length + par.Length];
                        Array.Copy(wt, o, wt.Length);
                        for (int k2 = 0; k2 < par.Length; k2++) o[wt.Length + k2] = (wt[par[k2][0]] + wt[par[k2][1]]) * 0.5f;
                        wt = o;
                    }
                    d.Wets[lid] = wt;
                }
                var hidden = new HashSet<int>();
                foreach (int h in d.Hidden)
                {
                    int f = h;
                    for (int s = fromLevel; s > down; s--) f /= 4;
                    var fs = new List<int> { f };
                    for (int s = down; s < level; s++) fs = fs.SelectMany(x => new[] { 4 * x, 4 * x + 1, 4 * x + 2, 4 * x + 3 }).ToList();
                    foreach (int x in fs) hidden.Add(x);
                }
                d.Hidden = hidden;
                d.NormalD.Clear();
            }
            else cs.Data[key] = d = new PartData();
            d.Subdiv = level;
            d.SubSmooth = smooth;
            d.Vertices = level > 0 ? chainTo.Levels[level].vertexCount : game.vertexCount;
            // the part is read again, at its new level
            Drop(p);
            Parts.Remove(r);
            Followers.Clear();
            var q = PartOf(owner, r);
            Build(q);
            if (level == 0 && !d.Any()) cs.Data.Remove(key);
            Push(owner, before, level > fromLevel ? "Subdivide a part" : "Fewer points");
            Changed(owner);
            return new Dictionary<string, object> { { "points", q.Base.Length } };
        }
    }
}
