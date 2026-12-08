using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Snapping in Studio's view: what's under the pointer (the exact surfaces of items, the map and characters), how
    /// far an object reaches in a direction (its lowest point, its box), boxes to line up with, and "drop onto what's
    /// below". Items carry no colliders, so surfaces get hidden ones of their own: built the first time the pointer
    /// passes over them, kept for later, on the Ignore Raycast layer and switched on only during a gesture, so other
    /// raycasts never see them. Characters are baked to their current pose once per gesture. A model PhysX can't
    /// use falls back to its box.
    /// </summary>
    internal static class Snapping
    {
        private const int Layer = 2; // Ignore Raycast: left out of Physics.Raycast's default mask

        public struct Hit
        {
            public Vector3 Point, Normal;
            public float Distance;
            public string Owner;
        }

        /// <summary>Something to line up with: one object's box (or one part of the map).</summary>
        public sealed class Box
        {
            public Bounds B;
            public string Owner;
        }

        private sealed class Surf
        {
            public Renderer R;
            public Mesh Src, Baked;
            public GameObject Holder;
            public MeshCollider Mc;
            public bool Failed, Skinned, On;
            public int BakedFor = -1;
            public Vector4 Pose; // the bones as they were baked (unchanged: the bake still fits)
        }

        private sealed class Owner
        {
            public Transform Root;
            public string Name;
            public bool Map;
        }

        private static readonly Dictionary<Renderer, Surf> Cache = new Dictionary<Renderer, Surf>();
        private static readonly List<Renderer> Scene = new List<Renderer>();
        private static readonly Dictionary<Renderer, Owner> Owners = new Dictionary<Renderer, Owner>();
        private static readonly List<Surf> Live = new List<Surf>();
        private static GameObject _root;
        private static int _gesture;
        private static bool _open;

        public static void Register(CommandRouter r)
        {
            // drop objects (the selection) onto what's below them: {ids?}
            r.Add("snap.drop", Drop);
            // tests: an object's extent in the world {id} → {min, max}
            r.Add("snap.bounds", a =>
            {
                var oci = SceneApi.FindOci(a.GetInt("id", -1)) ?? throw new BridgeException("No such object");
                var t = oci.guideObject?.transformTarget ?? throw new BridgeException("That object has no place");
                var b = ShapeOf(t).WorldBox(t.rotation);
                return new Dictionary<string, object> { { "min", V(t.position + b.min) }, { "max", V(t.position + b.max) } };
            });
            // tests: what's under a point of Studio's view {at: [x, y]} (screen pixels, bottom-left origin)
            r.Add("snap.cast", a =>
            {
                var cam = Camera.main ?? throw new BridgeException("Studio's camera isn't there");
                var at = a.GetList("at");
                var ray = cam.ScreenPointToRay(new Vector3(Convert.ToSingle(at[0]), Convert.ToSingle(at[1]), 0f));
                var sw = Stopwatch.StartNew();
                try
                {
                    bool ok = Cast(ray, null, double.MaxValue, out var h, out _);
                    return new Dictionary<string, object>
                    {
                        { "hit", ok }, { "point", ok ? V(h.Point) : null }, { "normal", ok ? V(h.Normal) : null }, { "owner", ok ? h.Owner : null },
                        { "ms", Math.Round(sw.Elapsed.TotalMilliseconds, 2) }, { "surfaces", Cache.Count }, { "onLayer", Cache.Values.All(s => s.Holder == null || s.Holder.layer == Layer) },
                    };
                }
                finally { End(); }
            });
            // tests: Studio's camera, and how many hidden surfaces are switched on (none outside a gesture)
            r.Add("snap.view", a =>
            {
                var cam = Camera.main ?? throw new BridgeException("Studio's camera isn't there");
                // {aim: {target: [x,y,z], distance, pitch, yaw}}: point Studio's camera (tests set up their view)
                if (a.GetObject("aim") is Dictionary<string, object> aim)
                {
                    var cc = Singleton<Studio.Studio>.Instance.cameraCtrl;
                    var d = cc.Export();
                    var tg = aim.GetList("target");
                    d.pos = new Vector3(Convert.ToSingle(tg[0]), Convert.ToSingle(tg[1]), Convert.ToSingle(tg[2]));
                    d.rotate = new Vector3(aim.GetFloat("pitch", 30f), aim.GetFloat("yaw", 0f), 0f);
                    d.distance = new Vector3(0f, 0f, -aim.GetFloat("distance", 4f));
                    cc.Import(d);
                }
                var t = cam.transform;
                return new Dictionary<string, object>
                {
                    { "pos", V(t.position) }, { "fwd", V(t.forward) }, { "up", V(t.up) }, { "right", V(t.right) },
                    { "surfaces", Cache.Count }, { "switchedOn", Cache.Values.Count(s => s.Mc != null && s.Mc.enabled) },
                };
            });
            // tests: where moving an object to a place lines it up {id, to: [x,y,z], tol} → {pos, with}
            r.Add("snap.edges", a =>
            {
                var oci = SceneApi.FindOci(a.GetInt("id", -1)) ?? throw new BridgeException("No such object");
                var t = oci.guideObject.transformTarget;
                var to = a.GetList("to");
                var p = new Vector3(Convert.ToSingle(to[0]), Convert.ToSingle(to[1]), Convert.ToSingle(to[2]));
                try
                {
                    var used = new List<Box>();
                    var q = EdgeSnap(ShapeOf(t).WorldBox(t.rotation), p, Boxes(r2 => r2.transform.IsChildOf(t)), new[] { true, true, true }, a.GetFloat("tol", 0.05f), used);
                    return new Dictionary<string, object> { { "pos", V(q) }, { "with", used.Select(x => (object)x.Owner).ToList() } };
                }
                finally { End(); }
            });
        }

        private static List<object> V(Vector3 v) => new List<object> { (double)v.x, (double)v.y, (double)v.z };

        // ================================================================== a gesture

        /// <summary>A drag (or a drop) starts: the scene's surfaces as they are now.</summary>
        public static void Begin()
        {
            if (_open) return;
            _open = true;
            _gesture++;
            Scene.Clear();
            Owners.Clear();
            foreach (var dead in Cache.Where(kv => kv.Key == null).ToList())
            {
                Forget(dead.Value);
                Cache.Remove(dead.Key);
            }
            var studio = Singleton<Studio.Studio>.Instance;
            if (studio == null) return;
            var roots = new Dictionary<Transform, Owner>();
            foreach (var oci in studio.dicObjectCtrl.Values)
            {
                GameObject go = oci is OCIItem it ? it.objectItem : oci is OCIChar ch && ch.charInfo != null ? ch.charInfo.gameObject : null;
                if (go != null && !roots.ContainsKey(go.transform)) roots[go.transform] = new Owner { Root = go.transform, Name = SceneApi.DisplayName(oci) };
            }
            Transform map = null;
            try { map = Singleton<Map>.Instance?.mapRoot?.transform; }
            catch { /* no map */ }
            if (map != null && !roots.ContainsKey(map)) roots[map] = new Owner { Root = map, Name = "the map", Map = true };
            foreach (var root in roots.Keys.ToList())
                foreach (var r in root.GetComponentsInChildren<Renderer>(false))
                {
                    if (Owners.ContainsKey(r)) continue;
                    // the nearest object above it owns it (an item on an item is its own)
                    var t = r.transform;
                    while (t != null && !roots.ContainsKey(t)) t = t.parent;
                    if (t == null) continue;
                    Owners[r] = roots[t];
                    Scene.Add(r);
                }
        }

        /// <summary>The gesture is over: the hidden surfaces switch off (they stay built for the next one).</summary>
        public static void End()
        {
            foreach (var s in Live)
                if (s.Mc != null) s.Mc.enabled = false;
            foreach (var s in Live) s.On = false;
            Live.Clear();
            Scene.Clear();
            Owners.Clear();
            _open = false;
        }

        /// <summary>The scene is changing: every surface goes, and lets go of the old scene's models.</summary>
        public static void SceneReset()
        {
            End();
            foreach (var s in Cache.Values) Forget(s);
            Cache.Clear();
        }

        private static void Forget(Surf s)
        {
            if (s.Holder != null) UnityEngine.Object.Destroy(s.Holder);
            if (s.Baked != null) UnityEngine.Object.Destroy(s.Baked);
        }

        private static Transform Root
        {
            get
            {
                if (_root == null)
                {
                    _root = new GameObject("KF snap surfaces") { layer = Layer, hideFlags = HideFlags.HideAndDontSave };
                    UnityEngine.Object.DontDestroyOnLoad(_root);
                }
                return _root.transform;
            }
        }

        /// <summary>A renderer's model, when it's one to snap to (shown, a mesh, not shadow-only).</summary>
        private static Mesh MeshOf(Renderer r, out bool skinned)
        {
            skinned = false;
            if (r == null || !r.enabled || !r.gameObject.activeInHierarchy) return null;
            if (r.shadowCastingMode == UnityEngine.Rendering.ShadowCastingMode.ShadowsOnly) return null;
            Mesh m = null;
            if (r is SkinnedMeshRenderer s) { skinned = true; m = s.sharedMesh; }
            else if (r is MeshRenderer) { var f = r.GetComponent<MeshFilter>(); m = f != null ? f.sharedMesh : null; }
            return m != null && m.vertexCount > 0 ? m : null;
        }

        // ================================================================== what's under the pointer

        /// <summary>
        /// The nearest surface along the ray. Surfaces not built yet are built nearest first; past `budgetMs` it stops
        /// and says `pending` (the caller holds still for a frame rather than snapping to the wrong thing).
        /// </summary>
        public static bool Cast(Ray ray, Func<Renderer, bool> skip, double budgetMs, out Hit hit, out bool pending)
        {
            hit = default;
            pending = false;
            Begin();
            var cands = new List<KeyValuePair<float, Renderer>>();
            foreach (var r in Scene)
            {
                if (MeshOf(r, out _) == null || skip != null && skip(r)) continue;
                var b = r.bounds;
                if (b.IntersectRay(ray, out float d)) cands.Add(new KeyValuePair<float, Renderer>(d, r));
            }
            if (cands.Count == 0) return false;
            cands.Sort((x, y) => x.Key.CompareTo(y.Key));
            var sw = Stopwatch.StartNew();
            float best = float.MaxValue;
            bool found = false;
            foreach (var c in cands)
            {
                if (c.Key > best) break; // its box starts past what's been hit
                var s = Ready(c.Value, sw, budgetMs, out bool wait);
                if (wait) { pending = true; return false; }
                if (s == null) continue;
                if (s.Failed)
                {
                    if (c.Key <= 1e-3f || c.Key >= best) continue; // (inside its box: no face to land on)
                    best = c.Key;
                    hit = BoxHit(ray, c.Value.bounds, c.Key);
                }
                else
                {
                    Sync(s);
                    // something huge around the camera is terrain close by, and the sky further off
                    var rb = c.Value.bounds;
                    float far = rb.extents.sqrMagnitude > 150f * 150f && rb.Contains(ray.origin) ? 150f : 100000f;
                    if (!s.Mc.Raycast(ray, out var h, Mathf.Min(best, far)) || h.distance >= best) continue;
                    best = h.distance;
                    hit = new Hit { Point = h.point, Normal = h.normal, Distance = h.distance };
                }
                hit.Owner = Owners.TryGetValue(c.Value, out var o) ? o.Name : null;
                found = true;
            }
            return found;
        }

        private static Hit BoxHit(Ray ray, Bounds b, float d)
        {
            var p = ray.GetPoint(d);
            var n = Vector3.up;
            float bestGap = float.MaxValue;
            for (int k = 0; k < 3; k++)
            {
                float lo = Mathf.Abs(p[k] - b.min[k]), hi = Mathf.Abs(p[k] - b.max[k]);
                if (lo < bestGap) { bestGap = lo; n = -Axis(k); }
                if (hi < bestGap) { bestGap = hi; n = Axis(k); }
            }
            return new Hit { Point = p, Normal = n, Distance = d };
        }

        private static Vector3 Axis(int k) => k == 0 ? Vector3.right : k == 1 ? Vector3.up : Vector3.forward;

        /// <summary>A renderer's hidden surface, built (or re-baked for this gesture) when needed and switched on.</summary>
        private static Surf Ready(Renderer r, Stopwatch sw, double budgetMs, out bool wait)
        {
            wait = false;
            var mesh = MeshOf(r, out bool skinned);
            if (mesh == null) return null;
            Cache.TryGetValue(r, out var s);
            if (s != null && s.Src == mesh && (s.Failed || !s.Skinned || s.BakedFor == _gesture))
            {
                On(s);
                return s;
            }
            // a character not moved since its last bake keeps it
            if (s != null && s.Src == mesh && s.Skinned && s.Mc != null && s.Mc.sharedMesh != null && (PoseOf((SkinnedMeshRenderer)r) - s.Pose).sqrMagnitude < 1e-10f)
            {
                s.BakedFor = _gesture;
                On(s);
                return s;
            }
            if (sw.Elapsed.TotalMilliseconds > budgetMs) { wait = true; return null; }
            if (s == null) Cache[r] = s = new Surf { R = r };
            Build(s, mesh, skinned);
            return s;
        }

        private static void On(Surf s)
        {
            if (s.Failed || s.Mc == null) return;
            if (!s.Mc.enabled) s.Mc.enabled = true;
            if (!s.On) { s.On = true; Live.Add(s); }
        }

        private static void Build(Surf s, Mesh mesh, bool skinned)
        {
            s.Src = mesh;
            s.Skinned = skinned;
            s.Failed = false;
            if (!mesh.isReadable) { s.Failed = true; return; }
            if (s.Holder == null)
            {
                s.Holder = new GameObject("surface") { layer = Layer, hideFlags = HideFlags.HideAndDontSave };
                s.Holder.transform.SetParent(Root, false);
                s.Mc = s.Holder.AddComponent<MeshCollider>();
            }
            var use = mesh;
            if (skinned)
            {
                if (s.Baked == null) s.Baked = new Mesh { hideFlags = HideFlags.HideAndDontSave };
                try { ((SkinnedMeshRenderer)s.R).BakeMesh(s.Baked); }
                catch { s.Failed = true; return; }
                s.BakedFor = _gesture;
                s.Pose = PoseOf((SkinnedMeshRenderer)s.R);
                use = s.Baked;
            }
            On(s);
            // PhysX says so in the log when it can't use a model ("cleaning the mesh failed")
            bool bad = false;
            Application.LogCallback watch = (msg, st, type) => { if (type == LogType.Error || type == LogType.Warning) bad = true; };
            Application.logMessageReceived += watch;
            try
            {
                Sync(s);
                s.Mc.sharedMesh = null;
                s.Mc.sharedMesh = use;
            }
            catch { bad = true; }
            finally { Application.logMessageReceived -= watch; }
            if (bad || s.Mc.sharedMesh == null || s.Mc.bounds.size.sqrMagnitude <= 0f)
            {
                s.Failed = true;
                s.Mc.enabled = false;
            }
        }

        /// <summary>Where a skinned model's bones are, in a few numbers (any bone moved or turned changes them).</summary>
        private static Vector4 PoseOf(SkinnedMeshRenderer r)
        {
            var sum = Vector4.zero;
            var bones = r.bones;
            for (int i = 0; i < bones.Length; i++)
            {
                var b = bones[i];
                if (b == null) continue;
                var p = b.position;
                var q = b.rotation;
                float w = i + 1;
                var k = b.lossyScale;
                sum += new Vector4(p.x * w, p.y * w, p.z * w, (q.x + q.y * 2f + q.z * 3f + q.w * 4f + k.x * 5f + k.y * 6f + k.z * 7f) * w);
            }
            int shapes = r.sharedMesh != null ? r.sharedMesh.blendShapeCount : 0;
            for (int i = 0; i < shapes; i++) sum.w += r.GetBlendShapeWeight(i) * (i + 1);
            var t = r.transform;
            return sum + new Vector4(t.position.x, t.position.y, t.position.z, t.rotation.y);
        }

        /// <summary>The hidden surface where its model is now.</summary>
        private static void Sync(Surf s)
        {
            var src = s.R.transform;
            var h = s.Holder.transform;
            var scale = s.Skinned ? Vector3.one : src.lossyScale; // (a baked model carries its scale already)
            if (h.position != src.position) h.position = src.position;
            if (h.rotation != src.rotation) h.rotation = src.rotation;
            if (h.localScale != scale) h.localScale = scale;
        }

        // ================================================================== an object's shape

        /// <summary>An object's points (its models' vertices) as offsets from its pivot, in its own turn (scaled).</summary>
        public sealed class Shape
        {
            public Vector3[] P;
            public Bounds Box;

            /// <summary>How far the shape reaches the other way along `dir` (the object's own frame): min of p·dir.</summary>
            public float Min(Vector3 dir)
            {
                float m = float.MaxValue;
                var p = P;
                for (int i = 0; i < p.Length; i++)
                {
                    float d = p[i].x * dir.x + p[i].y * dir.y + p[i].z * dir.z;
                    if (d < m) m = d;
                }
                return m;
            }

            /// <summary>Its box along the world's axes when turned to `rot`, around the pivot.</summary>
            public Bounds WorldBox(Quaternion rot) => Foot(rot, float.MaxValue);

            /// <summary>The box of just its points up to a height above the pivot: what it stands on.</summary>
            public Bounds Foot(Quaternion rot, float upTo)
            {
                Vector3 lo = Vector3.one * float.MaxValue, hi = -lo;
                foreach (var v in P)
                {
                    var p = rot * v;
                    if (p.y > upTo) continue;
                    lo = Vector3.Min(lo, p);
                    hi = Vector3.Max(hi, p);
                }
                return lo.x > hi.x ? new Bounds() : new Bounds((lo + hi) / 2f, hi - lo);
            }
        }

        /// <summary>
        /// What an object rests on: everything on it; a character, their body and shoes (hair, skirts and accessories
        /// hang and swing: nobody stands on their hair).
        /// </summary>
        private static IEnumerable<Renderer> Solid(Transform t)
        {
            var all = t.GetComponentsInChildren<Renderer>(false);
            var cha = t.GetComponent<ChaControl>();
            if (cha == null) return all;
            var shoes = new List<Transform>();
            if (cha.objClothes != null)
                for (int i = 7; i < cha.objClothes.Length && i <= 8; i++) // indoor and outdoor shoes
                    if (cha.objClothes[i] != null) shoes.Add(cha.objClothes[i].transform);
            var body = all.Where(r => MeshOf(r, out _) != null && (r.name == "o_body_a" || shoes.Any(s => r.transform.IsChildOf(s)))).ToArray();
            return body.Any(r => r.name == "o_body_a") ? body : all;
        }

        public static Shape ShapeOf(Transform t, int maxPoints = 400000)
        {
            var inv = Matrix4x4.TRS(t.position, t.rotation, Vector3.one).inverse;
            var pts = new List<Vector3>();
            foreach (var r in Solid(t))
            {
                var mesh = MeshOf(r, out bool skinned);
                if (mesh == null) continue;
                bool exact = mesh.isReadable && pts.Count + mesh.vertexCount <= maxPoints;
                if (exact && skinned)
                {
                    var baked = new Mesh();
                    try
                    {
                        ((SkinnedMeshRenderer)r).BakeMesh(baked);
                        var m = inv * Matrix4x4.TRS(r.transform.position, r.transform.rotation, Vector3.one); // (a baked model carries its scale already)
                        foreach (var v in baked.vertices) pts.Add(m.MultiplyPoint3x4(v));
                    }
                    catch { exact = false; }
                    finally { UnityEngine.Object.Destroy(baked); }
                }
                else if (exact)
                {
                    var m = inv * r.localToWorldMatrix;
                    foreach (var v in mesh.vertices) pts.Add(m.MultiplyPoint3x4(v));
                }
                if (!exact)
                {
                    var b = r.bounds;
                    for (int k = 0; k < 8; k++)
                        pts.Add(inv.MultiplyPoint3x4(new Vector3((k & 1) == 0 ? b.min.x : b.max.x, (k & 2) == 0 ? b.min.y : b.max.y, (k & 4) == 0 ? b.min.z : b.max.z)));
                }
            }
            if (pts.Count == 0) pts.Add(Vector3.zero);
            var s = new Shape { P = pts.ToArray() };
            var box = new Bounds(s.P[0], Vector3.zero);
            for (int i = 1; i < s.P.Length; i++) box.Encapsulate(s.P[i]);
            s.Box = box;
            return s;
        }

        /// <summary>
        /// Where the pivot goes for the shape (turned to `rot`) to rest on a surface at `point` facing `n`: its middle
        /// over the point, touching it.
        /// </summary>
        public static Vector3 RestOn(Shape shape, Quaternion rot, Vector3 point, Vector3 n)
        {
            float dmin = shape.Min(Quaternion.Inverse(rot) * n);
            var c = rot * shape.Box.center;
            return point - (c - n * Vector3.Dot(c, n)) - n * dmin;
        }

        // ================================================================== lining up

        /// <summary>Every object's box (each map part on its own, the big ones left out), except what `skip` names.</summary>
        public static List<Box> Boxes(Func<Renderer, bool> skip)
        {
            Begin();
            var byOwner = new Dictionary<Owner, Box>();
            var list = new List<Box>();
            foreach (var r in Scene)
            {
                if (MeshOf(r, out _) == null || skip != null && skip(r) || !Owners.TryGetValue(r, out var o)) continue;
                var b = r.bounds;
                if (o.Map)
                {
                    if (b.extents.magnitude < 25f) list.Add(new Box { B = b, Owner = o.Name });
                    continue;
                }
                if (byOwner.TryGetValue(o, out var x)) x.B.Encapsulate(b);
                else byOwner[o] = new Box { B = b, Owner = o.Name };
            }
            list.AddRange(byOwner.Values);
            return list;
        }

        /// <summary>
        /// The pivot moved so the box (`rel`, around the pivot) lines up with a nearby box on the given world axes:
        /// side by side, flush faces or centres, whichever is within `tol`. What it lined up with goes into `used`.
        /// </summary>
        public static Vector3 EdgeSnap(Bounds rel, Vector3 pivot, List<Box> others, bool[] axes, float tol, List<Box> used)
        {
            var b = new Bounds(pivot + rel.center, rel.size);
            float reach = rel.size.magnitude * 1.5f + tol;
            for (int k = 0; k < 3; k++)
            {
                if (!axes[k]) continue;
                float bestAbs = tol, off = 0f;
                Box who = null;
                foreach (var ob in others)
                {
                    var o = ob.B;
                    if (Gap(b, o) > reach) continue;
                    bool side = true;
                    for (int j = 0; j < 3; j++)
                        if (j != k && (b.min[j] > o.max[j] + tol || b.max[j] < o.min[j] - tol)) side = false;
                    float[] tries = side
                        ? new[] { o.max[k] - b.min[k], o.min[k] - b.max[k], o.min[k] - b.min[k], o.max[k] - b.max[k], o.center[k] - b.center[k] }
                        : new[] { o.min[k] - b.min[k], o.max[k] - b.max[k], o.center[k] - b.center[k] };
                    foreach (var d in tries)
                        if (Mathf.Abs(d) < bestAbs) { bestAbs = Mathf.Abs(d); off = d; who = ob; }
                }
                if (who == null) continue;
                var step = Axis(k) * off;
                pivot += step;
                b.center += step;
                if (!used.Contains(who)) used.Add(who);
            }
            return pivot;
        }

        private static float Gap(Bounds a, Bounds b)
        {
            float g = 0f;
            for (int k = 0; k < 3; k++) g = Mathf.Max(g, Mathf.Max(a.min[k] - b.max[k], b.min[k] - a.max[k]));
            return g;
        }

        // ================================================================== drop

        private static object Drop(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids");
            if (ids.Count == 0) ids = SceneApi.SelectedIds();
            var ocis = ids.Select(i => SceneApi.FindOci(Convert.ToInt32(i)))
                .Where(o => o != null && !(o is OCILight) && !(o is OCICamera) && !(o is OCIRoute) && !(o is OCIRoutePoint) && o.guideObject?.transformTarget != null && o.guideObject.enablePos)
                .Distinct().ToList();
            // what's attached to another dropped object comes down with it
            var roots = ocis.Select(o => o.guideObject.transformTarget).ToList();
            ocis = ocis.Where(o => !roots.Any(t => t != o.guideObject.transformTarget && o.guideObject.transformTarget.IsChildOf(t))).ToList();
            if (ocis.Count == 0) throw new BridgeException("Select an item or a character to drop");
            var undo = ObjectApi.CaptureUndo(ocis, "pos");
            var moved = new List<object>();
            var stayed = new List<object>();
            bool changed = false;
            Begin();
            try
            {
                // the lowest first, so what's above can land on it
                var shapes = ocis.ToDictionary(o => o, o => ShapeOf(o.guideObject.transformTarget));
                foreach (var o in ocis.OrderBy(o => o.guideObject.transformTarget.position.y + shapes[o].WorldBox(o.guideObject.transformTarget.rotation).min.y))
                {
                    var t = o.guideObject.transformTarget;
                    var box = shapes[o].WorldBox(t.rotation);
                    float lowest = t.position.y + box.min.y;
                    // from a little above its lowest point (one sunk into the floor comes up), over what it stands on:
                    // arms held out over a table, or a stool between a table's legs, don't count
                    float lift = Mathf.Max(box.size.y * 0.25f, 0.03f), from0 = lowest + lift;
                    var foot = shapes[o].Foot(t.rotation, box.min.y + Mathf.Max(box.size.y * 0.1f, 0.01f));
                    float top = float.NegativeInfinity;
                    string onto = null;
                    // straight down under its middle and the corners of its footprint, pulled in a little
                    for (int k = 0; k < 5; k++)
                    {
                        float fx = k == 0 ? 0f : (k & 1) == 0 ? -0.4f : 0.4f, fz = k == 0 ? 0f : k <= 2 ? -0.4f : 0.4f;
                        var from = new Vector3(t.position.x + foot.center.x + foot.size.x * fx, from0, t.position.z + foot.center.z + foot.size.z * fz);
                        if (Cast(new Ray(from, Vector3.down), r => r.transform.IsChildOf(t), double.MaxValue, out var h, out _) && h.Point.y > top)
                        {
                            top = h.Point.y;
                            onto = h.Owner;
                        }
                    }
                    string name = SceneApi.DisplayName(o);
                    if (float.IsNegativeInfinity(top)) { stayed.Add(name); continue; }
                    float dy = top - lowest;
                    if (Mathf.Abs(dy) > 1e-4f)
                    {
                        changed = true;
                        var world = t.position + Vector3.up * dy;
                        o.guideObject.changeAmount.pos = t.parent != null ? t.parent.InverseTransformPoint(world) : world;
                    }
                    moved.Add(new Dictionary<string, object> { { "id", o.objectInfo?.dicKey ?? -1 }, { "name", name }, { "onto", onto }, { "dy", (double)dy } });
                }
            }
            finally
            {
                End();
                if (changed) UndoStack.PushStep(undo);
            }
            return new Dictionary<string, object> { { "moved", moved }, { "nothingBelow", stayed } };
        }
    }
}
