using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;
using UnityEngine.Rendering;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Character › Wet, flowing liquid (a trial): liquid poured onto a character runs over the posed body and clothes,
    /// clings, drips off and pools on the floor — thousands of small particles that push apart, hold together and slide
    /// along the surface, drawn as one smooth liquid in the picked liquid's look (their depth smoothed on screen, then
    /// shaded: see-through and bending what's behind it when clear, its colour when not, with gloss). Where it touches it
    /// can leave the picked liquid painted on. It runs live (not yet on the timeline) and isn't saved.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        // ------------------------------------------------------------------ settings

        internal sealed class FluidSettings
        {
            public float Size = 0.0035f;  // a particle's radius (m): how fine the liquid is
            public float Thick = 0.15f;   // 0 runny like water … 1 thick like honey
            public float Flow = 360f;     // particles a second while pouring
            public float Seconds = 1.5f;  // how long a click pours
            public bool Wets = true;      // what it touches gets wet (the picked liquid)
            public bool Paused;
        }

        internal static readonly FluidSettings FluidSet = new FluidSettings();

        private const int FluidMax = 12000;

        private sealed class Pour
        {
            public Vector3 At, Dir;
            public float Until, Carry;
        }

        /// <summary>One liquid's particles round one owner.</summary>
        private sealed class FluidSim
        {
            public Component Owner;
            public int Layer;
            public int N;
            public Vector3[] X = new Vector3[FluidMax], P = new Vector3[FluidMax], V = new Vector3[FluidMax], Cn = new Vector3[FluidMax];
            public int[] Hit = new int[FluidMax];   // the part it's touching (−1: none), for the wetness it leaves
            public float[] Age = new float[FluidMax];
            public readonly List<Pour> Pours = new List<Pour>();
            public float Floor;
            public float NextWet;
            public Mesh Mesh;
            public int MeshN = -1;
        }

        private static readonly List<FluidSim> _sims = new List<FluidSim>();
        private static float _fluidMs, _colMs, _stepMs;
        private static int _colTris, _touching, _rebuilds;
        private static int _fluidVer;

        /// <summary>Whether there's flowing liquid to draw (the picture effects stay on for it).</summary>
        internal static bool FluidWanted() => _sims.Count > 0;

        private static FluidSim SimOf(Component owner, int layer)
        {
            var s = _sims.FirstOrDefault(x => x.Owner == owner && x.Layer == layer);
            if (s != null) return s;
            s = new FluidSim { Owner = owner, Layer = layer, Floor = owner.transform.position.y };
            _sims.Add(s);
            try { FxApi.Refresh(); } catch { /* effects unavailable */ }
            return s;
        }

        /// <summary>Liquid poured from above a spot on the character (what the Pour brush does on a click).</summary>
        private static void StartPour(Component owner, Vector3 point, Vector3 normal)
        {
            var cs = ShapeOf(owner, true);
            var layer = ActiveWet(cs, true);
            var s = SimOf(owner, layer.Id);
            // from a little above and out from the spot, down onto it
            var from = point + Vector3.up * 0.07f + normal * 0.02f;
            s.Pours.Add(new Pour { At = from, Dir = (point - from).normalized, Until = Time.time + FluidSet.Seconds });
            WetChanged();
        }

        // ------------------------------------------------------------------ the simulation

        private void FluidTick()
        {
            if (_sims.Count == 0) return;
            foreach (var s in _sims.Where(x => x.Owner == null).ToList()) DropSim(s); // its owner deleted
            if (_sims.Count == 0) { WetChanged(); return; }
            if (FluidSet.Paused) return;
            var watch = System.Diagnostics.Stopwatch.StartNew();
            // two steps a frame, together as long as the frame (no faster than real time when Studio is slow)
            float frame = Mathf.Clamp(Time.deltaTime, 1f / 240f, 1f / 30f);
            const int steps = 2;
            float dt = frame / steps;
            foreach (var s in _sims.ToList())
            {
                Emit(s, frame);
                if (s.N == 0 && s.Pours.Count == 0) { DropSim(s); continue; }
                var w0 = System.Diagnostics.Stopwatch.StartNew();
                var col = Colliders(s);
                _colMs = Mathf.Lerp(_colMs, (float)w0.Elapsed.TotalMilliseconds, 0.2f);
                _colTris = col.Count;
                w0 = System.Diagnostics.Stopwatch.StartNew();
                for (int k = 0; k < steps; k++) StepSim(s, col, dt);
                _stepMs = Mathf.Lerp(_stepMs, (float)w0.Elapsed.TotalMilliseconds, 0.2f);
                _touching = 0;
                for (int i = 0; i < s.N; i++) if (s.Hit[i] >= 0) _touching++;
                Trail(s, col);
            }
            _fluidMs = Mathf.Lerp(_fluidMs, (float)watch.Elapsed.TotalMilliseconds, 0.2f);
            _fluidVer++;
            if (_sims.Count == 0) WetChanged(); // the last of it gone
        }

        private static void DropSim(FluidSim s)
        {
            if (s.Mesh != null) Destroy(s.Mesh);
            s.Mesh = null;
            _sims.Remove(s);
        }

        private const float PourSpeed = 0.6f;

        /// <summary>
        /// A pour lays its stream down a slice at a time, each slice a little disc of particles at their resting distance
        /// apart — as many across as the flow needs — so the stream starts out as liquid, not squashed together.
        /// </summary>
        private static void Emit(FluidSim s, float dt)
        {
            float r = FluidSet.Size, spacing = r * 1.7f;
            s.Pours.RemoveAll(p => Time.time > p.Until);
            // particles across a slice: the flow over the slices a second
            int across = Mathf.Clamp(Mathf.RoundToInt(FluidSet.Flow / (PourSpeed / spacing)), 1, 19);
            foreach (var p in s.Pours)
            {
                p.Carry += PourSpeed * dt;
                var side = Vector3.Cross(p.Dir, Mathf.Abs(p.Dir.y) < 0.9f ? Vector3.up : Vector3.right).normalized;
                var up = Vector3.Cross(side, p.Dir);
                while (p.Carry >= spacing)
                {
                    p.Carry -= spacing;
                    float turn = UnityEngine.Random.value * Mathf.PI * 2f;
                    for (int k = 0; k < across; k++)
                    {
                        if (s.N >= FluidMax) Remove(s, 0); // the oldest makes room
                        int i = s.N++;
                        // the middle, then rings round it, each at the resting distance
                        Vector2 o = Vector2.zero;
                        if (k > 0 && k < 7) { float a = turn + (k - 1) * Mathf.PI / 3f; o = new Vector2(Mathf.Cos(a), Mathf.Sin(a)) * spacing; }
                        else if (k >= 7) { float a = turn + (k - 7) * Mathf.PI / 6f; o = new Vector2(Mathf.Cos(a), Mathf.Sin(a)) * spacing * 1.9f; }
                        s.X[i] = p.At + side * o.x + up * o.y + p.Dir * p.Carry;
                        s.P[i] = s.X[i];
                        s.V[i] = p.Dir * PourSpeed;
                        s.Cn[i] = Vector3.zero;
                        s.Hit[i] = -1;
                        s.Age[i] = 0f;
                    }
                }
            }
        }

        private static void Remove(FluidSim s, int i)
        {
            int last = --s.N;
            if (i == last) return;
            s.X[i] = s.X[last]; s.P[i] = s.P[last]; s.V[i] = s.V[last]; s.Cn[i] = s.Cn[last]; s.Hit[i] = s.Hit[last]; s.Age[i] = s.Age[last];
        }

        // ---- what it runs over: the owner's shown body and clothes, posed, near the liquid

        private sealed class FluidColliders
        {
            public readonly List<Part> Parts = new List<Part>();
            public Vector3[] A = new Vector3[0], B = new Vector3[0], C = new Vector3[0], N = new Vector3[0];
            public int[] PartOf = new int[0];
            public int Count;
            // triangles by grid cell (a hashed table of linked lists)
            public int[] Head = new int[1 << 15], Next = new int[0], Tri = new int[0];
            public int Entries;
            public float Cell;
            // what they were made for: kept while the parts haven't moved and the liquid is still inside
            public Component Owner;
            public Vector3 Lo, Hi;
            public float Sign = float.NaN;
            public int Frame = -1;
        }

        private static readonly List<Vector3> _boneAt = new List<Vector3>();
        private static readonly List<Quaternion> _boneTurn = new List<Quaternion>();

        /// <summary>
        /// Whether the owner's parts have moved more than a hair since the triangles were taken (each bone half a
        /// millimetre, or a fraction of a degree) — a breath or a jiggle doesn't count; a shown part changing does.
        /// </summary>
        private static bool PoseMoved(Component owner, bool remember)
        {
            int k = 0;
            bool moved = false;
            foreach (var rr in Renderers(owner))
            {
                if (!Shown(rr)) continue;
                var bones = rr is SkinnedMeshRenderer sk && sk.bones != null ? sk.bones : new[] { rr.transform };
                foreach (var b in bones)
                {
                    if (b == null) continue;
                    var q = b.position;
                    var o = b.rotation;
                    if (remember)
                    {
                        if (k < _boneAt.Count) { _boneAt[k] = q; _boneTurn[k] = o; } else { _boneAt.Add(q); _boneTurn.Add(o); }
                    }
                    else if (k >= _boneAt.Count || (_boneAt[k] - q).sqrMagnitude > 0.0005f * 0.0005f || Mathf.Abs(Quaternion.Dot(_boneTurn[k], o)) < 0.99999f) { moved = true; break; }
                    k++;
                }
                if (moved) break;
            }
            if (remember) { _boneAt.RemoveRange(k, _boneAt.Count - k); _boneTurn.RemoveRange(k, _boneTurn.Count - k); }
            return moved || !remember && k != _boneAt.Count;
        }

        private static readonly FluidColliders _col = new FluidColliders();
        private const int HashMask = (1 << 15) - 1;

        private static int Hash(int x, int y, int z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & HashMask;

        private static FluidColliders Colliders(FluidSim s)
        {
            var c = _col;
            float r = FluidSet.Size;
            float rc = r * 0.9f;
            // the region the liquid is in (and where it's coming from); what's lying in a pool on the floor doesn't count
            var lo = Vector3.one * float.MaxValue;
            var hi = Vector3.one * float.MinValue;
            for (int i = 0; i < s.N; i++)
            {
                if (s.X[i].y < s.Floor + r * 4f) continue;
                lo = Vector3.Min(lo, s.X[i]);
                hi = Vector3.Max(hi, s.X[i]);
            }
            foreach (var p in s.Pours) { lo = Vector3.Min(lo, p.At); hi = Vector3.Max(hi, p.At); }
            if (lo.x > hi.x) { c.Parts.Clear(); c.Count = 0; c.Entries = 0; c.Owner = null; return c; }
            bool inside = lo.x >= c.Lo.x && lo.y >= c.Lo.y && lo.z >= c.Lo.z && hi.x <= c.Hi.x && hi.y <= c.Hi.y && hi.z <= c.Hi.z;
            if (c.Owner == s.Owner && inside && Mathf.Abs(c.Cell - Mathf.Max(0.008f, r * 3f)) < 1e-6f && !PoseMoved(s.Owner, false)) return c;
            PoseMoved(s.Owner, true);
            _rebuilds++;
            c.Parts.Clear();
            c.Count = 0;
            c.Entries = 0;
            c.Owner = s.Owner;
            lo -= Vector3.one * 0.08f;
            hi += Vector3.one * 0.08f;
            c.Lo = lo;
            c.Hi = hi;
            foreach (var rr in Renderers(s.Owner))
            {
                string kind = Kind(s.Owner, rr.transform);
                if (kind != "body" && kind != "clothes" && kind != "item" && kind != "map" || !Sculptable(rr, kind) || !Shown(rr)) continue;
                var b = rr.bounds;
                if (b.max.x < lo.x || b.min.x > hi.x || b.max.y < lo.y || b.min.y > hi.y || b.max.z < lo.z || b.min.z > hi.z) continue;
                Part p;
                try { p = PartOf(s.Owner, rr); } catch { continue; }
                Pose(p);
                int pi = c.Parts.Count;
                c.Parts.Add(p);
                var P = p.Posed;
                var T = p.Tris;
                var hidden = p.FacesCut ? p.Data?.Hidden : null;
                for (int t = 0; t + 2 < T.Length; t += 3)
                {
                    Vector3 a = P[T[t]], bb = P[T[t + 1]], cc = P[T[t + 2]];
                    if (Mathf.Max(a.x, Mathf.Max(bb.x, cc.x)) < lo.x || Mathf.Min(a.x, Mathf.Min(bb.x, cc.x)) > hi.x) continue;
                    if (Mathf.Max(a.y, Mathf.Max(bb.y, cc.y)) < lo.y || Mathf.Min(a.y, Mathf.Min(bb.y, cc.y)) > hi.y) continue;
                    if (Mathf.Max(a.z, Mathf.Max(bb.z, cc.z)) < lo.z || Mathf.Min(a.z, Mathf.Min(bb.z, cc.z)) > hi.z) continue;
                    if (hidden != null && hidden.Contains(t / 3)) continue;
                    var n = Vector3.Cross(bb - a, cc - a);
                    float len = n.magnitude;
                    if (len < 1e-10f) continue;
                    if (c.Count >= c.A.Length)
                    {
                        int size = Math.Max(1024, c.A.Length * 2);
                        Array.Resize(ref c.A, size); Array.Resize(ref c.B, size); Array.Resize(ref c.C, size); Array.Resize(ref c.N, size); Array.Resize(ref c.PartOf, size);
                    }
                    c.A[c.Count] = a; c.B[c.Count] = bb; c.C[c.Count] = cc; c.N[c.Count] = n / len; c.PartOf[c.Count] = pi;
                    c.Count++;
                }
            }
            // into the grid: each triangle in every cell its box (grown by a particle's reach) touches
            c.Cell = Mathf.Max(0.008f, r * 3f);
            for (int i = 0; i < c.Head.Length; i++) c.Head[i] = -1;
            float inv = 1f / c.Cell;
            for (int t = 0; t < c.Count; t++)
            {
                var mn = Vector3.Min(c.A[t], Vector3.Min(c.B[t], c.C[t])) - Vector3.one * rc;
                var mx = Vector3.Max(c.A[t], Vector3.Max(c.B[t], c.C[t])) + Vector3.one * rc;
                int x0 = Mathf.FloorToInt(mn.x * inv), x1 = Mathf.FloorToInt(mx.x * inv);
                int y0 = Mathf.FloorToInt(mn.y * inv), y1 = Mathf.FloorToInt(mx.y * inv);
                int z0 = Mathf.FloorToInt(mn.z * inv), z1 = Mathf.FloorToInt(mx.z * inv);
                if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 125) continue; // a huge triangle (a wall): the floor stands in
                for (int x = x0; x <= x1; x++)
                    for (int y = y0; y <= y1; y++)
                        for (int z = z0; z <= z1; z++)
                        {
                            if (c.Entries >= c.Tri.Length) { int size = Math.Max(4096, c.Tri.Length * 2); Array.Resize(ref c.Tri, size); Array.Resize(ref c.Next, size); }
                            int h = Hash(x, y, z);
                            c.Tri[c.Entries] = t;
                            c.Next[c.Entries] = c.Head[h];
                            c.Head[h] = c.Entries++;
                        }
            }
            return c;
        }

        // ---- one step: gravity, the particles pushing apart and holding together, the surfaces, friction

        private static int[] _pHead = new int[1 << 15], _pNext = new int[FluidMax];
        private static int[] _pairA = new int[0], _pairB = new int[0];
        private static readonly Vector3[] _fdx = new Vector3[FluidMax];
        private static readonly int[] _fdn = new int[FluidMax];

        private static void StepSim(FluidSim s, FluidColliders c, float dt)
        {
            int n = s.N;
            if (n == 0) return;
            float r = FluidSet.Size, thick = Mathf.Clamp01(FluidSet.Thick);
            float spacing = r * 1.7f, reach = spacing * 1.9f;
            var g = new Vector3(0f, -9.81f, 0f);
            // move
            for (int i = 0; i < n; i++)
            {
                s.V[i] += g * dt;
                s.P[i] = s.X[i];
                s.X[i] += s.V[i] * dt;
                s.Age[i] += dt;
            }
            // neighbours, once: every pair near enough, from a grid of cells as wide as a particle reaches
            float inv = 1f / reach;
            for (int i = 0; i < _pHead.Length; i++) _pHead[i] = -1;
            for (int i = 0; i < n; i++)
            {
                int h = Hash(Mathf.FloorToInt(s.X[i].x * inv), Mathf.FloorToInt(s.X[i].y * inv), Mathf.FloorToInt(s.X[i].z * inv));
                _pNext[i] = _pHead[h];
                _pHead[h] = i;
            }
            int pairs = 0;
            float reach2 = reach * reach * 1.1f;
            for (int i = 0; i < n; i++)
            {
                var xi = s.X[i];
                int cx = Mathf.FloorToInt(xi.x * inv), cy = Mathf.FloorToInt(xi.y * inv), cz = Mathf.FloorToInt(xi.z * inv);
                for (int dx = -1; dx <= 1; dx++)
                    for (int dy = -1; dy <= 1; dy++)
                        for (int dz = -1; dz <= 1; dz++)
                            for (int j = _pHead[Hash(cx + dx, cy + dy, cz + dz)]; j >= 0; j = _pNext[j])
                            {
                                if (j <= i) continue;
                                var d = s.X[j] - xi;
                                if (d.x * d.x + d.y * d.y + d.z * d.z >= reach2) continue;
                                if (pairs >= _pairA.Length) { Array.Resize(ref _pairA, Math.Max(8192, _pairA.Length * 2)); Array.Resize(ref _pairB, _pairA.Length); }
                                _pairA[pairs] = i;
                                _pairB[pairs] = j;
                                pairs++;
                            }
            }
            // apart where too close, together a little where just apart (the pull that makes drops and streams); each
            // particle moves by the average of what its neighbours ask, never more than a fraction of its size
            float cohesion = Mathf.Lerp(0.12f, 0.22f, thick);
            for (int iter = 0; iter < 3; iter++)
            {
                for (int i = 0; i < n; i++) { _fdx[i] = Vector3.zero; _fdn[i] = 0; }
                for (int k = 0; k < pairs; k++)
                {
                    int i = _pairA[k], j = _pairB[k];
                    var d = s.X[j] - s.X[i];
                    float d2 = d.sqrMagnitude;
                    if (d2 >= reach * reach || d2 < 1e-14f) continue;
                    float dist = Mathf.Sqrt(d2);
                    var dir = d / dist;
                    float corr = dist < spacing ? (spacing - dist) * 0.5f : -(dist - spacing) * cohesion * (1f - (dist - spacing) / (reach - spacing));
                    _fdx[i] -= dir * corr; _fdn[i]++;
                    _fdx[j] += dir * corr; _fdn[j]++;
                }
                float cap = r * 0.35f;
                for (int i = 0; i < n; i++)
                {
                    if (_fdn[i] == 0) continue;
                    var m = _fdx[i] * (1.6f / (_fdn[i] + 0.6f));
                    float len = m.magnitude;
                    if (len > cap) m *= cap / len;
                    s.X[i] += m;
                }
            }
            // the surfaces: never inside, and (thin cloth) never through
            float rc = r * 0.9f;
            float cinv = 1f / c.Cell;
            for (int i = 0; i < n; i++)
            {
                bool clung = s.Hit[i] >= 0;
                s.Hit[i] = -1;
                s.Cn[i] = Vector3.zero;
                if (c.Count > 0 && c.Entries > 0)
                {
                    for (int pass = 0; pass < 2; pass++)
                    {
                        var x = s.X[i];
                        int h = Hash(Mathf.FloorToInt(x.x * cinv), Mathf.FloorToInt(x.y * cinv), Mathf.FloorToInt(x.z * cinv));
                        bool moved = false;
                        for (int e = c.Head[h]; e >= 0; e = c.Next[e])
                        {
                            int t = c.Tri[e];
                            var nrm = c.N[t];
                            var a0 = c.A[t];
                            float now = Vector3.Dot(x - a0, nrm), was = Vector3.Dot(s.P[i] - a0, nrm);
                            if (now > rc * 1.4f && was > rc * 1.4f || now < -rc * 1.4f && was < -rc * 1.4f) continue; // clear of its plane, both before and now
                            float side = was >= 0f ? 1f : -1f;
                            Vector3 push;
                            Vector3 q;
                            if (was * now < 0f)
                            {
                                // it crossed the plane: through the triangle itself (a thin cloth, a fast drop), back to the side it was on
                                var ip = s.P[i] + (x - s.P[i]) * (was / (was - now));
                                var qi = ClosestOnTri(ip, a0, c.B[t], c.C[t]);
                                if ((qi - ip).sqrMagnitude < rc * rc * 0.01f) { q = qi; push = nrm * side; }
                                else
                                {
                                    q = ClosestOnTri(x, a0, c.B[t], c.C[t]);
                                    var dd = x - q;
                                    float dd2 = dd.sqrMagnitude;
                                    if (dd2 >= rc * rc || dd2 < 1e-12f) continue;
                                    push = dd / Mathf.Sqrt(dd2);
                                }
                            }
                            else
                            {
                                q = ClosestOnTri(x, a0, c.B[t], c.C[t]);
                                var d = x - q;
                                float d2 = d.sqrMagnitude;
                                float band = rc * 1.4f;
                                if (d2 >= rc * rc)
                                {
                                    if (!clung || d2 >= band * band) continue;
                                    float dist = Mathf.Sqrt(d2);
                                    x -= d / dist * ((dist - rc) * 0.25f);
                                    s.Cn[i] += d / dist;
                                    s.Hit[i] = c.PartOf[t];
                                    continue;
                                }
                                push = d2 < 1e-12f ? nrm * side : d / Mathf.Sqrt(d2);
                            }
                            x = q + push * rc;
                            s.Cn[i] += push;
                            s.Hit[i] = c.PartOf[t];
                            moved = true;
                        }
                        s.X[i] = x;
                        if (!moved) break;
                    }
                }
                if (s.X[i].y < s.Floor + rc) { s.X[i].y = s.Floor + rc; s.Cn[i] += Vector3.up; }
            }
            // velocities from where they got to; on a surface: no bounce, and friction (more for a thick liquid)
            float friction = Mathf.Lerp(0.03f, 0.3f, thick);
            for (int i = 0; i < n; i++)
            {
                var v = (s.X[i] - s.P[i]) / dt;
                var cn = s.Cn[i];
                if (cn.sqrMagnitude > 1e-8f)
                {
                    cn.Normalize();
                    float vn = Vector3.Dot(v, cn);
                    var vt = v - cn * vn;
                    if (vn < 0f) vn = 0f;
                    v = vt * (1f - friction) + cn * vn * 0.1f;
                }
                if (v.sqrMagnitude > 9f) v = v.normalized * 3f;
                s.V[i] = v;
            }
            // viscosity: each moves a little with those round it (much more when thick)
            float visc = Mathf.Lerp(0.03f, 0.3f, thick);
            for (int i = 0; i < n; i++) { _fdx[i] = Vector3.zero; _fdn[i] = 0; }
            for (int k = 0; k < pairs; k++)
            {
                int i = _pairA[k], j = _pairB[k];
                var dv = s.V[j] - s.V[i];
                _fdx[i] += dv; _fdn[i]++;
                _fdx[j] -= dv; _fdn[j]++;
            }
            for (int i = 0; i < n; i++) if (_fdn[i] > 0) s.V[i] += _fdx[i] * (visc / _fdn[i]);
            // gone: fallen far below the floor
            for (int i = s.N - 1; i >= 0; i--) if (s.X[i].y < s.Floor - 1f) Remove(s, i);
        }

        /// <summary>The nearest point on a triangle (Ericson, Real-Time Collision Detection 5.1.5).</summary>
        private static Vector3 ClosestOnTri(Vector3 p, Vector3 a, Vector3 b, Vector3 c)
        {
            var ab = b - a; var ac = c - a; var ap = p - a;
            float d1 = Vector3.Dot(ab, ap), d2 = Vector3.Dot(ac, ap);
            if (d1 <= 0f && d2 <= 0f) return a;
            var bp = p - b;
            float d3 = Vector3.Dot(ab, bp), d4 = Vector3.Dot(ac, bp);
            if (d3 >= 0f && d4 <= d3) return b;
            float vc = d1 * d4 - d3 * d2;
            if (vc <= 0f && d1 >= 0f && d3 <= 0f) return a + ab * (d1 / (d1 - d3));
            var cp = p - c;
            float d5 = Vector3.Dot(ab, cp), d6 = Vector3.Dot(ac, cp);
            if (d6 >= 0f && d5 <= d6) return c;
            float vb = d5 * d2 - d1 * d6;
            if (vb <= 0f && d2 >= 0f && d6 <= 0f) return a + ac * (d2 / (d2 - d6));
            float va = d3 * d6 - d5 * d4;
            if (va <= 0f && d4 - d3 >= 0f && d5 - d6 >= 0f) return b + (c - b) * ((d4 - d3) / (d4 - d3 + (d5 - d6)));
            float den = 1f / (va + vb + vc);
            return a + ab * (vb * den) + ac * (vc * den);
        }

        /// <summary>Now and then, where it touches gets wet with the liquid (a few spots at a time).</summary>
        private static void Trail(FluidSim s, FluidColliders c)
        {
            if (!FluidSet.Wets || Time.time < s.NextWet || s.N == 0) return;
            s.NextWet = Time.time + 0.25f;
            // its liquid deleted meanwhile: nothing painted (it would make wetness of a liquid that isn't there)
            var cs = ShapeOf(s.Owner, false);
            if (cs == null || !cs.WetLayers.Any(l => l.Id == s.Layer)) return;
            int done = 0;
            for (int k = 0; k < 24 && done < 6; k++)
            {
                int i = UnityEngine.Random.Range(0, s.N);
                int pi = s.Hit[i];
                if (pi < 0 || pi >= c.Parts.Count || !Live(c.Parts[pi])) continue; // (a part read again since: not that one's data)
                try { PaintWetTex(c.Parts[pi], s.Layer, s.X[i], FluidSet.Size * 3f, 0.25f, false, false); done++; }
                catch { /* a part gone meanwhile */ }
            }
            if (done > 0) WetChanged();
        }

        // ------------------------------------------------------------------ drawing

        /// <summary>
        /// The flowing liquid, drawn at the end of the camera's render: each particle's front as a little sphere into a
        /// depth picture (and how much liquid there is, front to back), the depth smoothed so the drops run together,
        /// then shaded over the picture (only in front of what's really there).
        /// </summary>
        internal static void FluidDraw(CommandBuffer cb, Camera cam, Shader fluid, WetLights lights)
        {
            if (_sims.Count == 0 || fluid == null) return;
            if (_fluidMat == null || _fluidMat.shader != fluid)
            {
                if (_fluidMat != null) Destroy(_fluidMat);
                _fluidMat = new Material(fluid) { hideFlags = HideFlags.HideAndDontSave };
            }
            var m = _fluidMat;
            int depth = Shader.PropertyToID("_KfFluidDepthRT"), depth2 = Shader.PropertyToID("_KfFluidDepth2"), thick = Shader.PropertyToID("_KfFluidThickRT"), thick2 = Shader.PropertyToID("_KfFluidThick2"), scene = Shader.PropertyToID("_KfFluidScene");
            var proj = GL.GetGPUProjectionMatrix(cam.projectionMatrix, true);
            foreach (var s in _sims)
            {
                if (s.N == 0) continue;
                var cs = ShapeOf(s.Owner, false);
                var layer = cs?.WetLayers.FirstOrDefault(l => l.Id == s.Layer);
                if (layer != null && !layer.Shown) continue;
                var mesh = FluidMesh(s);
                float r = FluidSet.Size;
                cb.SetGlobalFloat("_KfFluidR", r);
                cb.SetGlobalVector("_KfFluidProj", new Vector4(cam.projectionMatrix.m00, cam.projectionMatrix.m11, 0, 0));
                cb.SetGlobalMatrix("_KfFluidCamToWorld", cam.cameraToWorldMatrix);
                // the particles' fronts: nearest wins
                cb.GetTemporaryRT(depth, -1, -1, 24, FilterMode.Point, RenderTextureFormat.RFloat);
                cb.SetRenderTarget(depth);
                cb.ClearRenderTarget(true, true, new Color(0, 0, 0, 0));
                cb.DrawMesh(mesh, Matrix4x4.identity, m, 0, 0);
                // how much liquid, front to back
                cb.GetTemporaryRT(thick, -1, -1, 0, FilterMode.Bilinear, RenderTextureFormat.RHalf);
                cb.SetRenderTarget(thick);
                cb.ClearRenderTarget(false, true, new Color(0, 0, 0, 0));
                cb.DrawMesh(mesh, Matrix4x4.identity, m, 0, 1);
                // smoothed, across then down
                cb.GetTemporaryRT(depth2, -1, -1, 0, FilterMode.Point, RenderTextureFormat.RFloat);
                for (int k = 0; k < 2; k++)
                {
                    cb.SetGlobalVector("_KfFluidBlurDir", new Vector4(1, 0, 0, 0));
                    cb.Blit(depth, depth2, m, 2);
                    cb.SetGlobalVector("_KfFluidBlurDir", new Vector4(0, 1, 0, 0));
                    cb.Blit(depth2, depth, m, 2);
                }
                // the amount smoothed too (it sets how see-through and how coloured)
                cb.GetTemporaryRT(thick2, -1, -1, 0, FilterMode.Bilinear, RenderTextureFormat.RHalf);
                for (int k = 0; k < 2; k++)
                {
                    cb.SetGlobalVector("_KfFluidBlurDir", new Vector4(1, 0, 0, 0));
                    cb.Blit(thick, thick2, m, 4);
                    cb.SetGlobalVector("_KfFluidBlurDir", new Vector4(0, 1, 0, 0));
                    cb.Blit(thick2, thick, m, 4);
                }
                cb.ReleaseTemporaryRT(thick2);
                // shaded over the picture
                cb.GetTemporaryRT(scene, -1, -1, 0, FilterMode.Bilinear, RenderTextureFormat.Default);
                cb.Blit(BuiltinRenderTextureType.CameraTarget, scene);
                cb.SetGlobalTexture("_KfFluidDepth", depth);
                cb.SetGlobalTexture("_KfFluidThick", thick);
                if (layer != null)
                {
                    Color col = layer.Color;
                    var lin = QualitySettings.activeColorSpace == ColorSpace.Linear ? col.linear : col;
                    cb.SetGlobalVector("_KfFluidColor", new Vector4(lin.r, lin.g, lin.b, Mathf.Clamp01(layer.Opacity)));
                    cb.SetGlobalVector("_KfFluidLook", new Vector4(layer.Gloss, layer.Darken, Mathf.Clamp01(layer.Amount), _fluidDebug));
                }
                else
                {
                    cb.SetGlobalVector("_KfFluidColor", new Vector4(1, 1, 1, 0));
                    cb.SetGlobalVector("_KfFluidLook", new Vector4(0.6f, 0.35f, 1, 0));
                }
                cb.Blit(scene, BuiltinRenderTextureType.CameraTarget, m, 3);
                cb.ReleaseTemporaryRT(depth);
                cb.ReleaseTemporaryRT(depth2);
                cb.ReleaseTemporaryRT(thick);
                cb.ReleaseTemporaryRT(scene);
            }
        }

        private static Material _fluidMat;
        private static int _fluidDebug; // tests: 1 the surface's directions, 2 depth, 3 amount

        /// <summary>The particles as camera-facing squares (the shader makes them spheres): four corners each, at its middle.</summary>
        private static Mesh FluidMesh(FluidSim s)
        {
            if (s.Mesh == null) { s.Mesh = new Mesh { name = "Keyframe Studio liquid", hideFlags = HideFlags.HideAndDontSave }; s.Mesh.MarkDynamic(); }
            int n = Math.Min(s.N, 16000);
            var vs = new Vector3[n * 4];
            for (int i = 0; i < n; i++) { var x = s.X[i]; vs[i * 4] = x; vs[i * 4 + 1] = x; vs[i * 4 + 2] = x; vs[i * 4 + 3] = x; }
            if (s.MeshN != n)
            {
                s.Mesh.Clear();
                s.Mesh.vertices = vs;
                var uv = new Vector2[n * 4];
                var tris = new int[n * 6];
                for (int i = 0; i < n; i++)
                {
                    uv[i * 4] = new Vector2(-1, -1); uv[i * 4 + 1] = new Vector2(1, -1); uv[i * 4 + 2] = new Vector2(1, 1); uv[i * 4 + 3] = new Vector2(-1, 1);
                    int b = i * 4;
                    tris[i * 6] = b; tris[i * 6 + 1] = b + 2; tris[i * 6 + 2] = b + 1;
                    tris[i * 6 + 3] = b; tris[i * 6 + 4] = b + 3; tris[i * 6 + 5] = b + 2;
                }
                s.Mesh.uv = uv;
                s.Mesh.triangles = tris;
                s.MeshN = n;
            }
            else s.Mesh.vertices = vs;
            s.Mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 10000f);
            return s.Mesh;
        }

        /// <summary>A new scene: no liquid.</summary>
        private static void ClearFluid()
        {
            foreach (var s in _sims) if (s.Mesh != null) Destroy(s.Mesh);
            _sims.Clear();
        }

        /// <summary>One liquid's flowing liquid on an owner gone (the liquid was deleted).</summary>
        private static void ClearFluid(Component owner, int layer)
        {
            foreach (var s in _sims.Where(x => x.Owner == owner && x.Layer == layer).ToList()) DropSim(s);
        }

        // ------------------------------------------------------------------ the command

        /// <summary>
        /// {op, …}: pour {id, at:[x,y,z], dir?:[x,y,z]} (from that point, down or along dir; the picked liquid) · clear {id?} ·
        /// set {size?, thick?, flow?, seconds?, wets?, paused?} · state. → {particles, ms, pouring, settings}.
        /// </summary>
        private static object FluidCommand(Dictionary<string, object> a)
        {
            string op = a.GetString("op") ?? "state";
            switch (op)
            {
                case "pour":
                    {
                        var owner = ChaOf(a);
                        var cs = ShapeOf(owner, true);
                        var layer = ActiveWet(cs, true);
                        var s = SimOf(owner, layer.Id);
                        var at = V3(a, "at");
                        var dir = a.Has("dir") ? V3(a, "dir").normalized : Vector3.down;
                        s.Pours.Add(new Pour { At = at, Dir = dir, Until = Time.time + FluidSet.Seconds });
                        WetChanged();
                        break;
                    }
                case "clear":
                    if (a.Has("id"))
                    {
                        var owner = ChaOf(a);
                        foreach (var s in _sims.Where(x => x.Owner == owner).ToList()) DropSim(s);
                    }
                    else ClearFluid();
                    WetChanged();
                    break;
                case "set":
                    if (a.Has("size")) FluidSet.Size = Mathf.Clamp(a.GetFloat("size"), 0.0015f, 0.012f);
                    if (a.Has("thick")) FluidSet.Thick = Mathf.Clamp01(a.GetFloat("thick"));
                    if (a.Has("flow")) FluidSet.Flow = Mathf.Clamp(a.GetFloat("flow"), 20f, 3000f);
                    if (a.Has("seconds")) FluidSet.Seconds = Mathf.Clamp(a.GetFloat("seconds"), 0.1f, 20f);
                    if (a.Has("wets")) FluidSet.Wets = a.GetBool("wets");
                    if (a.Has("paused")) FluidSet.Paused = a.GetBool("paused");
                    if (a.Has("debug")) _fluidDebug = a.GetInt("debug", 0);
                    break;
                case "state":
                    break;
                default: throw new BridgeException("Unknown liquid action");
            }
            return FluidOut();
        }

        private static Dictionary<string, object> FluidOut() => new Dictionary<string, object>
        {
            { "particles", _sims.Sum(s => s.N) }, { "pouring", _sims.Any(s => s.Pours.Count > 0) }, { "ms", Math.Round(_fluidMs, 2) },
            { "size", (double)FluidSet.Size }, { "thick", (double)FluidSet.Thick }, { "flow", (double)FluidSet.Flow }, { "seconds", (double)FluidSet.Seconds },
            { "wets", FluidSet.Wets }, { "paused", FluidSet.Paused },
            { "bounds", FluidBounds() }, { "colMs", Math.Round(_colMs, 2) }, { "stepMs", Math.Round(_stepMs, 2) }, { "tris", _colTris }, { "touching", _touching }, { "maxSpeed", Math.Round(_sims.Count == 0 ? 0 : _sims.Max(x => { float m = 0; for (int i = 0; i < x.N; i++) m = Mathf.Max(m, x.V[i].magnitude); return m; }), 3) }, { "rebuilds", _rebuilds },
            { "parts", _col.Parts.Select(p => (object)p.Kind).ToList() },
        };

        /// <summary>Tests: where the liquid is (its lowest and highest points), or null.</summary>
        private static object FluidBounds()
        {
            var lo = Vector3.one * float.MaxValue;
            var hi = Vector3.one * float.MinValue;
            int n = 0;
            foreach (var s in _sims) for (int i = 0; i < s.N; i++) { lo = Vector3.Min(lo, s.X[i]); hi = Vector3.Max(hi, s.X[i]); n++; }
            return n == 0 ? null : new Dictionary<string, object> { { "min", L(lo) }, { "max", L(hi) } };
        }
    }
}
