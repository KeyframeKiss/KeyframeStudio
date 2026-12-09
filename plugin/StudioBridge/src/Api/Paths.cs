using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using ExtensibleSaveFormat;
using KKAPI.Studio.SaveLoad;
using KKAPI.Utilities;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;
using Interpolable = Timeline.Interpolable;
using TL = Timeline.Timeline;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Paths: Keyframe Studio's own routes. A path is a smooth curve through a few points (centripetal Catmull–Rom, so
    /// it never loops or overshoots). Whatever rides it is put on the timeline: an object glides from a start time for
    /// a duration with an easing, turning gradually to face the way it goes — as ordinary position and rotation keys
    /// in a "Path:" folder, so scrubbing, playing and renders always agree. A character can walk it instead: the
    /// Motion builder's walk, feet planted, carried along the path rather than straight ahead.
    /// Saved with the scene; every change is one undo step.
    /// </summary>
    internal static partial class TimelineImpl
    {
        internal sealed class Rider
        {
            public int Obj;
            public ObjectCtrlInfo Owner; // a deleted object's number can go to another one
            public ObjectCtrlInfo Oci { get { var o = SceneApi.FindOci(Obj); return Owner == null || Owner == o ? o : null; } }
            /// <summary>"glide": along it by the timeline; "walk": a character's Motion builder walk carries it.</summary>
            public string Mode = "glide";
            public float Start, Duration = 4f;
            public string Ease = "inOut";
            public bool Face = true;
            /// <summary>Seconds a turn takes to settle (0: snaps to the way it goes).</summary>
            public float Turn = 0.4f;
            /// <summary>Degrees added to its heading (an item whose front isn't its forward).</summary>
            public float Yaw;
            public bool Reverse;
            /// <summary>Walk: metres along the path where the walk starts.</summary>
            public float From;

            public Rider Copy() => (Rider)MemberwiseClone();

            public Dictionary<string, object> Wire() => new Dictionary<string, object>
            {
                { "obj", Obj }, { "mode", Mode }, { "start", (double)Start }, { "duration", (double)Duration }, { "ease", Ease }, { "face", Face },
                { "turn", (double)Turn }, { "yaw", (double)Yaw }, { "reverse", Reverse }, { "from", (double)From },
            };

            public void Read(Dictionary<string, object> a)
            {
                float F(string k, float cur, float lo, float hi)
                {
                    if (!a.TryGetValue(k, out var v) || v == null) return cur;
                    float x;
                    try { x = Convert.ToSingle(v, CultureInfo.InvariantCulture); } catch { return cur; }
                    return float.IsNaN(x) || float.IsInfinity(x) ? cur : Mathf.Clamp(x, lo, hi);
                }
                bool B(string k, bool cur) => a.TryGetValue(k, out var v) && v != null ? Convert.ToBoolean(v, CultureInfo.InvariantCulture) : cur;
                if (a.TryGetValue("mode", out var m) && m != null)
                {
                    string s = Convert.ToString(m, CultureInfo.InvariantCulture);
                    if (s != "glide" && s != "walk") throw new BridgeException("A rider glides or walks");
                    Mode = s;
                }
                if (a.TryGetValue("ease", out var e) && e != null)
                {
                    string s = Convert.ToString(e, CultureInfo.InvariantCulture);
                    if (!Eases.Contains(s)) throw new BridgeException("Unknown easing: " + s);
                    Ease = s;
                }
                Start = F("start", Start, 0f, 36000f);
                Duration = F("duration", Duration, 0.05f, 36000f);
                Turn = F("turn", Turn, 0f, 5f);
                Yaw = F("yaw", Yaw, -360f, 360f);
                From = F("from", From, 0f, 100000f);
                Face = B("face", Face);
                Reverse = B("reverse", Reverse);
            }
        }

        private static readonly string[] Eases = { "linear", "in", "out", "inOut" };

        internal sealed class PathData
        {
            public string Id = Guid.NewGuid().ToString("N").Substring(0, 12);
            public string Name = "Path";
            public List<Vector3> Points = new List<Vector3>();
            public bool Closed;
            public bool Shown = true;
            public float[] Color = { 1f, 0.6f, 0.15f, 1f };
            public List<Rider> Riders = new List<Rider>();

            public PathData Copy()
            {
                var p = (PathData)MemberwiseClone();
                p.Points = new List<Vector3>(Points);
                p.Color = (float[])Color.Clone();
                p.Riders = Riders.Select(r => r.Copy()).ToList();
                return p;
            }

            public Dictionary<string, object> Wire()
            {
                var curve = Sample(this);
                return new Dictionary<string, object>
                {
                    { "id", Id }, { "name", Name }, { "closed", Closed }, { "shown", Shown },
                    { "color", Color.Select(c => (object)(double)c).ToList() },
                    { "points", Points.Select(V).ToList() },
                    { "length", Math.Round(curve.Length, 3) },
                    // the curve as drawn, for the map
                    { "curve", curve.P.Where((_, i) => i % 2 == 0 || i == curve.P.Length - 1).Select(V).ToList() },
                    { "riders", Riders.Select(r => { var w = r.Wire(); var o = r.Oci; w["name"] = o != null ? SceneApi.DisplayName(o) : "(gone)"; w["type"] = SceneApi.TypeName(o); return (object)w; }).ToList() },
                };
            }

            private static object V(Vector3 v) => new List<object> { Math.Round(v.x, 4), Math.Round(v.y, 4), Math.Round(v.z, 4) };

            public void Read(Dictionary<string, object> a)
            {
                if (a.TryGetValue("name", out var n) && n != null)
                {
                    string s = Convert.ToString(n, CultureInfo.InvariantCulture).Trim();
                    if (s.Length > 0) Name = s.Length > 60 ? s.Substring(0, 60) : s;
                }
                if (a.TryGetValue("closed", out var c) && c != null) Closed = Convert.ToBoolean(c, CultureInfo.InvariantCulture);
                if (a.TryGetValue("shown", out var sh) && sh != null) Shown = Convert.ToBoolean(sh, CultureInfo.InvariantCulture);
                if (a.TryGetValue("color", out var cv) && cv is IList<object> cl && cl.Count >= 3)
                    Color = Enumerable.Range(0, 4).Select(i => i < cl.Count ? Mathf.Clamp01(Convert.ToSingle(cl[i], CultureInfo.InvariantCulture)) : 1f).ToArray();
                if (a.TryGetValue("points", out var pv) && pv is IList<object> pl)
                {
                    var pts = new List<Vector3>();
                    foreach (var o in pl.Take(500))
                    {
                        if (!(o is IList<object> p) || p.Count < 3) continue;
                        float F(int i) => Convert.ToSingle(p[i], CultureInfo.InvariantCulture);
                        var v = new Vector3(F(0), F(1), F(2));
                        if (float.IsNaN(v.x + v.y + v.z) || float.IsInfinity(v.x + v.y + v.z)) continue;
                        pts.Add(new Vector3(Mathf.Clamp(v.x, -10000f, 10000f), Mathf.Clamp(v.y, -10000f, 10000f), Mathf.Clamp(v.z, -10000f, 10000f)));
                    }
                    if (pts.Count < 2) throw new BridgeException("A path needs two points");
                    Points = pts;
                }
            }
        }

        private static readonly List<PathData> AllPaths = new List<PathData>();

        // ------------------------------------------------------------------ the curve

        /// <summary>A path's curve, sampled finely, with the distance along it at each sample.</summary>
        internal sealed class Curve
        {
            public Vector3[] P;
            public float[] S;
            public float Length;
            public bool Closed;

            /// <summary>Where it is `s` metres along (a closed path goes round again).</summary>
            public Vector3 At(float s, out Vector3 dir)
            {
                if (P.Length == 1) { dir = Vector3.forward; return P[0]; }
                s = Closed && Length > 1e-5f ? Mathf.Repeat(s, Length) : Mathf.Clamp(s, 0f, Length);
                int lo = 0, hi = S.Length - 1;
                while (hi - lo > 1) { int m = (lo + hi) / 2; if (S[m] <= s) lo = m; else hi = m; }
                float span = S[hi] - S[lo];
                float u = span > 1e-6f ? (s - S[lo]) / span : 0f;
                dir = P[hi] - P[lo];
                dir = dir.sqrMagnitude > 1e-10f ? dir.normalized : Vector3.forward;
                return Vector3.Lerp(P[lo], P[hi], u);
            }
        }

        /// <summary>The curve through the points: centripetal Catmull–Rom (smooth, no loops or overshoot), 16 samples a span.</summary>
        internal static Curve Sample(PathData d)
        {
            var pts = d.Points;
            int n = pts.Count;
            var outp = new List<Vector3>();
            if (n == 1) outp.Add(pts[0]);
            else if (n >= 2)
            {
                bool closed = d.Closed && n >= 3;
                int spans = closed ? n : n - 1;
                Vector3 At(int i)
                {
                    if (closed) return pts[((i % n) + n) % n];
                    if (i < 0) return pts[0] * 2f - pts[1]; // a point mirrored past each end: the ends stay straight
                    if (i >= n) return pts[n - 1] * 2f - pts[n - 2];
                    return pts[i];
                }
                for (int i = 0; i < spans; i++)
                {
                    Vector3 p0 = At(i - 1), p1 = At(i), p2 = At(i + 1), p3 = At(i + 2);
                    for (int k = 0; k < 16; k++) outp.Add(CentripetalCR(p0, p1, p2, p3, k / 16f));
                }
                outp.Add(closed ? pts[0] : pts[n - 1]);
            }
            var s = new float[outp.Count];
            for (int i = 1; i < outp.Count; i++) s[i] = s[i - 1] + Vector3.Distance(outp[i - 1], outp[i]);
            return new Curve { P = outp.ToArray(), S = s, Length = s.Length > 0 ? s[s.Length - 1] : 0f, Closed = d.Closed && n >= 3 };
        }

        private static Vector3 CentripetalCR(Vector3 p0, Vector3 p1, Vector3 p2, Vector3 p3, float t)
        {
            float K(Vector3 a, Vector3 b) => Mathf.Max(1e-4f, Mathf.Pow((b - a).sqrMagnitude, 0.25f));
            float t0 = 0f, t1 = t0 + K(p0, p1), t2 = t1 + K(p1, p2), t3 = t2 + K(p2, p3);
            float u = Mathf.Lerp(t1, t2, t);
            Vector3 A1 = (t1 - u) / (t1 - t0) * p0 + (u - t0) / (t1 - t0) * p1;
            Vector3 A2 = (t2 - u) / (t2 - t1) * p1 + (u - t1) / (t2 - t1) * p2;
            Vector3 A3 = (t3 - u) / (t3 - t2) * p2 + (u - t2) / (t3 - t2) * p3;
            Vector3 B1 = (t2 - u) / (t2 - t0) * A1 + (u - t0) / (t2 - t0) * A2;
            Vector3 B2 = (t3 - u) / (t3 - t1) * A2 + (u - t1) / (t3 - t1) * A3;
            return (t2 - u) / (t2 - t1) * B1 + (u - t1) / (t2 - t1) * B2;
        }

        private static float EaseOf(string e, float u)
        {
            u = Mathf.Clamp01(u);
            switch (e)
            {
                case "in": return u * u;
                case "out": return 1f - (1f - u) * (1f - u);
                case "inOut": return u * u * (3f - 2f * u);
                default: return u;
            }
        }

        /// <summary>Headings (degrees) eased so a turn takes about `settle` seconds; angles unwrapped so it never spins the long way.</summary>
        private static float[] SmoothYaw(float[] target, List<float> times, float settle)
        {
            var y = new float[target.Length];
            if (target.Length == 0) return y;
            y[0] = target[0];
            for (int k = 1; k < target.Length; k++)
            {
                float want = y[k - 1] + Mathf.DeltaAngle(y[k - 1], target[k]);
                float dt = Mathf.Max(1e-4f, times[k] - times[k - 1]);
                float a = settle <= 1e-3f ? 1f : 1f - Mathf.Exp(-dt / (settle * 0.35f));
                y[k] = Mathf.Lerp(y[k - 1], want, a);
            }
            return y;
        }

        // ------------------------------------------------------------------ commands

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterPathSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<PathSceneData>(StudioBridgePlugin.GUID + ".paths");

        private static void RegisterPaths(CommandRouter r)
        {
            try { RegisterPathSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Paths won't be saved with scenes (KKAPI): " + e.Message); }
            r.Add("path.list", a => PathList());
            r.Add("path.add", PathAdd);
            r.Add("path.remove", a => PathEdit("Remove a path", () =>
            {
                var p = PathOf(a);
                foreach (var rd in p.Riders.ToList()) Unride(p, rd);
                AllPaths.Remove(p);
                return null;
            }));
            r.Add("path.set", PathSet);
            r.Add("path.ride", PathRide);
            r.Add("path.unride", a => PathEdit("Take off a path", () =>
            {
                var p = PathOf(a);
                int obj = a.GetInt("obj", int.MinValue);
                var rd = p.Riders.FirstOrDefault(x => x.Obj == obj) ?? throw new BridgeException("That isn't on this path");
                Unride(p, rd);
                return p;
            }));
            r.Add("path.fromRoute", a => PathEdit("Path from a route", () =>
            {
                var route = SceneApi.FindOci(a.GetInt("route", int.MinValue)) as OCIRoute ?? throw new BridgeException("That isn't a route");
                var pts = route.listPoint.Select(pt => pt.objectItem != null ? pt.objectItem.transform.position : pt.objectInfo.changeAmount.pos).ToList();
                if (pts.Count < 2) throw new BridgeException("That route has fewer than two points");
                var p = new PathData { Name = SceneApi.DisplayName(route), Points = pts, Closed = route.routeInfo.loop && pts.Count >= 3 };
                AllPaths.Add(p);
                return p;
            }));
            var go = new GameObject("KF Paths");
            UnityEngine.Object.DontDestroyOnLoad(go);
            go.AddComponent<PathDrawer>();
        }

        private static PathData PathOf(Dictionary<string, object> a)
        {
            string id = a.GetString("id");
            return AllPaths.FirstOrDefault(p => p.Id == id) ?? throw new BridgeException("That path is gone");
        }

        private static object PathList() { DropGone(); return new Dictionary<string, object> { { "paths", AllPaths.Select(p => (object)p.Wire()).ToList() } }; }

        /// <summary>Riders deleted since go.</summary>
        private static void DropGone() { foreach (var p in AllPaths) p.Riders.RemoveAll(r => r.Oci == null); }

        private static PathsUndo _pathStep; // the change being made (its walks are undone with it)
        private static PathData _dragFrom;  // a drag going on: the path as it was before

        /// <summary>A change to the paths as one undo step (the paths as they were, and the keys rebaked from them).</summary>
        private static object PathEdit(string label, Func<PathData> edit)
        {
            var _ = Ready;
            object result;
            DropGone();
            UndoStack.BeginGroup();
            try
            {
                UndoStack.Push(_pathStep = new PathsUndo(label));
                var p = edit();
                result = p != null ? (object)p.Wire() : PathList();
            }
            catch
            {
                UndoStack.AbortGroup();
                throw;
            }
            finally { UndoStack.EndGroup(label); }
            AfterEdit();
            PathsChanged();
            return result;
        }

        /// <summary>Another scene: no paths (a loaded one brings its own).</summary>
        internal static void PathsReset()
        {
            AllPaths.Clear();
            _dragFrom = null;
            PathsChanged();
        }

        private static void PathsChanged() => StudioBridgePlugin.Instance?.Broadcast("path.changed", null);

        /// <summary>{at?: [x, y, z]} → the new path: from the selected character (or what the camera looks at) to 3 m ahead.</summary>
        private static object PathAdd(Dictionary<string, object> a) => PathEdit("Add a path", () =>
        {
            Vector3 start, ahead;
            var sel = SceneApi.Studio.treeNodeCtrl.selectNodes.Select(n => SceneApi.Studio.dicInfo.TryGetValue(n, out var o) ? o : null).OfType<OCIChar>().FirstOrDefault();
            if (sel?.charInfo != null)
            {
                start = sel.charInfo.transform.position;
                ahead = Vector3.ProjectOnPlane(sel.charInfo.transform.forward, Vector3.up).normalized;
            }
            else
            {
                var cc = Singleton<Studio.CameraControl>.Instance;
                var cam = Camera.main != null ? Camera.main.transform : null;
                start = cc != null ? new Vector3(cc.targetPos.x, 0f, cc.targetPos.z) : Vector3.zero;
                ahead = cam != null ? Vector3.ProjectOnPlane(cam.right, Vector3.up).normalized : Vector3.forward;
            }
            if (ahead.sqrMagnitude < 0.5f) ahead = Vector3.forward;
            var side = Vector3.Cross(Vector3.up, ahead);
            var p = new PathData
            {
                Name = "Path " + (AllPaths.Count + 1),
                Points = new List<Vector3> { start, start + ahead * 1.5f + side * 0.6f, start + ahead * 3f },
            };
            AllPaths.Add(p);
            return p;
        });

        /// <summary>{id, name?, points?, closed?, shown?, color?, preview?} → the path. A preview (a drag going on) only moves the line.</summary>
        private static object PathSet(Dictionary<string, object> a)
        {
            var p = PathOf(a);
            if (a.GetBool("preview"))
            {
                // the line follows the drag; nothing is rebaked or put on undo until it's let go
                if (_dragFrom?.Id != p.Id) _dragFrom = p.Copy();
                p.Read(a);
                return p.Wire();
            }
            // undo goes back to where the drag began
            var dragged = _dragFrom?.Id == p.Id ? p.Copy() : null;
            if (dragged != null) { p.Points = _dragFrom.Points; p.Closed = _dragFrom.Closed; p.Color = _dragFrom.Color; }
            _dragFrom = null;
            bool geometry = a.ContainsKey("points") || a.ContainsKey("closed");
            return PathEdit(geometry ? "Move a path" : "Path", () =>
            {
                if (dragged != null) { p.Points = dragged.Points; p.Closed = dragged.Closed; p.Color = dragged.Color; }
                p.Read(a);
                if (geometry) Rebake(p);
                return p;
            });
        }

        /// <summary>{id, obj, …rider fields} → the path: the object on it (or its settings changed), its keys made again.</summary>
        private static object PathRide(Dictionary<string, object> a) => PathEdit("Ride a path", () =>
        {
            var p = PathOf(a);
            int obj = a.GetInt("obj", int.MinValue);
            var oci = SceneApi.FindOci(obj) ?? throw new BridgeException("That object is gone");
            if (oci is OCIRoutePoint || oci.guideObject == null) throw new BridgeException("That can't ride a path");
            // on one path at a time
            foreach (var other in AllPaths.Where(x => x != p))
            {
                var was = other.Riders.FirstOrDefault(x => x.Obj == obj);
                if (was != null) Unride(other, was);
            }
            var rd = p.Riders.FirstOrDefault(x => x.Obj == obj);
            bool isNew = rd == null;
            if (isNew)
            {
                rd = new Rider { Obj = obj, Owner = oci, Start = Mathf.Max(0f, TimelineApi.PlaybackTime()) };
                // a walking pace to start from
                rd.Duration = Mathf.Max(1f, Sample(p).Length / 1.3f);
                p.Riders.Add(rd);
            }
            rd.Read(a);
            if (rd.Mode == "walk" && !(oci is OCIChar)) throw new BridgeException("Only a character can walk a path");
            if (rd.Mode == "walk" && !HasSeq((OCIChar)oci))
                throw new BridgeException("Give " + SceneApi.DisplayName(oci) + " a walk in the Motion builder first (Animate › Motion builder), then they can walk the path");
            Bake(p, rd);
            return p;
        });

        // ------------------------------------------------------------------ keys

        private static string PathFolderName(ObjectCtrlInfo o) => "Path: " + SceneApi.DisplayName(o);

        private static Interpolable TrackOf(ObjectCtrlInfo o, string model)
        {
            var m = Models.FirstOrDefault(x => x.owner == "Timeline" && x.id == model);
            if (m == null || o?.guideObject == null) return null;
            return Interpolables.TryGetValue(new Interpolable(o, o.guideObject, m).GetHashCode(), out var ip) ? ip : null;
        }

        /// <summary>The object's path keys gone (its position and rotation tracks in its Path folder).</summary>
        private static void Unride(PathData p, Rider rd)
        {
            p.Riders.Remove(rd);
            var o = rd.Oci;
            if (o == null) return;
            if (rd.Mode == "walk" && o is OCIChar c) { RebuildWalk(c); return; }
            var s = Ready;
            var tracks = new[] { TrackOf(o, "guideObjectPos"), TrackOf(o, "guideObjectRot") }.Where(ip => ip != null && FolderNameOf(ip) == PathFolderName(o)).ToList();
            if (tracks.Count == 0) return;
            History.Record(tracks);
            foreach (var ip in tracks) M_removeInterpolable.Invoke(s, new object[] { ip });
        }

        private static void Rebake(PathData p)
        {
            foreach (var rd in p.Riders.ToList()) Bake(p, rd);
        }

        /// <summary>A rider's keys made from the path: a glide's position (and heading) keys, or its character's walk rebuilt.</summary>
        private static void Bake(PathData p, Rider rd)
        {
            var o = rd.Oci;
            if (o == null) { p.Riders.Remove(rd); return; }
            if (rd.Mode == "walk")
            {
                // the glide keys go (the walk writes the character's own)
                var old = new[] { TrackOf(o, "guideObjectPos"), TrackOf(o, "guideObjectRot") }.Where(ip => ip != null && FolderNameOf(ip) == PathFolderName(o)).ToList();
                if (old.Count > 0) { History.Record(old); foreach (var ip in old) M_removeInterpolable.Invoke(Ready, new object[] { ip }); }
                RebuildWalk((OCIChar)o);
                return;
            }
            var curve = Sample(p);
            var g = o.guideObject;
            var posModel = Models.FirstOrDefault(m => m.owner == "Timeline" && m.id == "guideObjectPos") ?? throw new BridgeException("Timeline's position track type wasn't found");
            var rotModel = Models.FirstOrDefault(m => m.owner == "Timeline" && m.id == "guideObjectRot") ?? throw new BridgeException("Timeline's rotation track type wasn't found");
            const float rate = 30f;
            int n = Mathf.Max(2, Mathf.CeilToInt(rd.Duration * rate) + 1);
            var times = new List<float>(n);
            for (int k = 0; k < n; k++) times.Add(rd.Start + rd.Duration * k / (n - 1));
            var world = new Vector3[n];
            var yawWant = new float[n];
            for (int k = 0; k < n; k++)
            {
                float u = EaseOf(rd.Ease, k / (float)(n - 1));
                float s = (rd.Reverse ? 1f - u : u) * curve.Length;
                world[k] = curve.At(s, out var dir);
                if (rd.Reverse) dir = -dir;
                yawWant[k] = Mathf.Atan2(dir.x, dir.z) * Mathf.Rad2Deg + rd.Yaw;
            }
            var yaw = SmoothYaw(yawWant, times, rd.Turn);
            var parent = g.transformTarget != null ? g.transformTarget.parent : null;
            var local = world.Select(w => parent != null ? parent.InverseTransformPoint(w) : w).ToArray();
            var parentRot = parent != null ? Quaternion.Inverse(parent.rotation) : Quaternion.identity;
            var rot = yaw.Select(y => parentRot * Quaternion.Euler(0f, y, 0f)).ToArray();

            // the object's tracks are the path's: what they had goes
            var owned = new[] { TrackOf(o, "guideObjectPos"), rd.Face ? TrackOf(o, "guideObjectRot") : null }.Where(ip => ip != null).ToList();
            if (owned.Count > 0) { History.Record(owned); foreach (var ip in owned) ip.keyframes.Clear(); }
            if (!rd.Face)
            {
                var r0 = TrackOf(o, "guideObjectRot");
                if (r0 != null && FolderNameOf(r0) == PathFolderName(o)) { History.Record(new[] { r0 }); M_removeInterpolable.Invoke(Ready, new object[] { r0 }); }
            }
            var edges = new List<int> { 0, n - 1 };
            var keepPos = g.changeAmount.pos;
            var keepRot = g.changeAmount.rot;
            try
            {
                var pk = Simplify(edges, 0, n - 1, (k, x, y, f) => Vector3.Distance(Vector3.LerpUnclamped(local[x], local[y], f), local[k]), 0.002f, times);
                WriteGuideKeys(o, g, posModel, pk, times, 0, n - 1, false, k => g.changeAmount.pos = local[k]);
                if (rd.Face)
                {
                    var rk = Simplify(edges, 0, n - 1, (k, x, y, f) => Quaternion.Angle(Quaternion.SlerpUnclamped(rot[x], rot[y], f), rot[k]), 0.5f, times);
                    WriteGuideKeys(o, g, rotModel, rk, times, 0, n - 1, false, k => g.changeAmount.rot = rot[k].eulerAngles);
                }
            }
            finally
            {
                g.changeAmount.pos = keepPos;
                g.changeAmount.rot = keepRot;
            }
            var made = new[] { TrackOf(o, "guideObjectPos"), rd.Face ? TrackOf(o, "guideObjectRot") : null }.Where(ip => ip != null).ToList();
            foreach (var ip in made) ip.enabled = true;
            FileInFolder(o, PathFolderName(o), made);
            MakeRoom(rd.Start + rd.Duration);
            RefreshView();
        }

        /// <summary>Tracks of an object put in its folder of that name (made if needed).</summary>
        private static void FileInFolder(ObjectCtrlInfo o, string folderName, List<Interpolable> tracks)
        {
            var move = tracks.Where(ip => FolderNameOf(ip) != folderName).ToList();
            if (move.Count == 0) return;
            var inFolder = Interpolables.Values.FirstOrDefault(ip => ip.oci == o && FolderNameOf(ip) == folderName && !move.Contains(ip));
            if (inFolder != null) ParentTo(move.Select(LeafNode).Where(x => x != null).ToList(), (LeafNode(inFolder) as Timeline.INode)?.parent);
            else GroupCreate(new Dictionary<string, object> { { "name", folderName }, { "tracks", move.Select(ip => (object)ip.GetHashCode()).ToList() } });
        }

        // ------------------------------------------------------------------ walking (the Motion builder carries it)

        /// <summary>The path a character walks, if any.</summary>
        internal static KeyValuePair<PathData, Rider>? WalkOf(int charId)
        {
            foreach (var p in AllPaths)
                foreach (var rd in p.Riders)
                    if (rd.Obj == charId && rd.Mode == "walk" && rd.Oci != null) return new KeyValuePair<PathData, Rider>(p, rd);
            return null;
        }

        private static bool HasSeq(OCIChar c) => Seqs.TryGetValue(c.objectInfo.dicKey, out var seq) && seq.GetList("blocks").Count > 0;

        /// <summary>The character's Motion builder walk built again (now along its path, or straight again).</summary>
        private static void RebuildWalk(OCIChar c)
        {
            int id = c.objectInfo.dicKey;
            if (!HasSeq(c)) return; // its motion was cleared: nothing to carry
            BuildQueue[id] = new Job { Seq = Seqs[id], Label = "Walk a path", Joins = _pathStep };
            if (!_building) StudioBridgePlugin.Instance.StartCoroutine(BuildLoop());
        }

        /// <summary>
        /// A walk carried along a path: each frame's travel ahead (the hips' forward offset, metres) becomes distance along
        /// the path, its sideways sway stays sideways, and the character turns to face the way the path goes, gradually.
        /// `travel` is in the character's own space (as the builder computes it); returns positions and rotations in the
        /// root's parent space.
        /// </summary>
        internal static void WalkAlong(PathData p, Rider rd, Vector3[] travel, List<float> times, float scale, Transform parent, out Vector3[] pos, out Quaternion[] rot)
        {
            var curve = Sample(p);
            int n = travel.Length;
            pos = new Vector3[n];
            rot = new Quaternion[n];
            var yawWant = new float[n];
            var world = new Vector3[n];
            for (int k = 0; k < n; k++)
            {
                var d = travel[k] * scale;
                float s = rd.Reverse ? rd.From - d.z : rd.From + d.z;
                var at = curve.At(s, out var dir);
                if (rd.Reverse) dir = -dir;
                var flat = Vector3.ProjectOnPlane(dir, Vector3.up);
                if (flat.sqrMagnitude < 1e-6f) flat = Vector3.forward;
                flat.Normalize();
                var right = Vector3.Cross(Vector3.up, flat);
                world[k] = at + right * d.x + Vector3.up * d.y;
                yawWant[k] = Mathf.Atan2(flat.x, flat.z) * Mathf.Rad2Deg + rd.Yaw;
            }
            var yaw = SmoothYaw(yawWant, times, rd.Turn);
            var inv = parent != null ? Quaternion.Inverse(parent.rotation) : Quaternion.identity;
            for (int k = 0; k < n; k++)
            {
                pos[k] = parent != null ? parent.InverseTransformPoint(world[k]) : world[k];
                rot[k] = inv * Quaternion.Euler(0f, yaw[k], 0f);
            }
        }

        // ------------------------------------------------------------------ undo

        private sealed class PathsUndo : IUndoEntry
        {
            private readonly List<PathData> _was;
            public string Label { get; }
            public PathsUndo(string label) { Label = label; _was = AllPaths.Select(p => p.Copy()).ToList(); }
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var now = new PathsUndo(Label);
                AllPaths.Clear();
                AllPaths.AddRange(_was.Select(p => p.Copy()));
                PathsChanged();
                return now;
            }
        }

        // ------------------------------------------------------------------ saved with the scene

        private sealed class PathSceneData : SceneCustomFunctionController
        {
            protected override void OnSceneSave()
            {
                var live = AllPaths.Select(p =>
                {
                    var w = p.Wire();
                    w.Remove("curve");
                    w.Remove("length");
                    w["riders"] = p.Riders.Select(r => (object)r.Wire()).ToList();
                    return (object)w;
                }).ToList();
                SetExtendedData(live.Count == 0 ? null : new PluginData { version = 1, data = new Dictionary<string, object> { { "json", Json.Serialize(live) } } });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                if (operation != SceneOperationKind.Import) AllPaths.Clear();
                var d = GetExtendedData();
                if (d?.data != null && d.data.TryGetValue("json", out var j) && j is string json)
                {
                    try
                    {
                        if (Json.Parse(json) is List<object> list)
                            foreach (var o in list.OfType<Dictionary<string, object>>().Take(200))
                            {
                                try
                                {
                                    var p = new PathData();
                                    if (o.TryGetValue("id", out var id) && id is string sid && sid.Length > 0 && sid.Length <= 40) p.Id = sid;
                                    p.Read(o);
                                    if (operation == SceneOperationKind.Import && AllPaths.Any(x => x.Id == p.Id)) p.Id = Guid.NewGuid().ToString("N").Substring(0, 12);
                                    foreach (var ro in o.GetList("riders").OfType<Dictionary<string, object>>().Take(100))
                                    {
                                        var rd = new Rider();
                                        rd.Read(ro);
                                        // an object from the saved scene has a new id once loaded
                                        if (!loadedItems.TryGetValue(ro.GetInt("obj", int.MinValue), out var oci) || oci == null) continue;
                                        rd.Obj = oci.objectInfo.dicKey;
                                        rd.Owner = oci;
                                        p.Riders.Add(rd);
                                    }
                                    AllPaths.Add(p);
                                }
                                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("A path wasn't loaded: " + e.Message); }
                            }
                    }
                    catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("The scene's paths weren't loaded: " + e.Message); }
                }
                PathsChanged();
            }
        }

        // ------------------------------------------------------------------ in Studio's view

        /// <summary>Each shown path drawn in Studio's view as a line with its points (never in renders).</summary>
        private sealed class PathDrawer : MonoBehaviour
        {
            private Material _mat;

            private void OnRenderObject()
            {
                var cam = Camera.current;
                if (AllPaths.Count == 0 || cam == null || cam != Camera.main || cam.targetTexture != null || Atmos.Rendering) return; // (a render's or still's frame)
                if (_mat == null)
                {
                    var sh = Shader.Find("Hidden/Internal-Colored");
                    if (sh == null) return;
                    _mat = new Material(sh) { hideFlags = HideFlags.HideAndDontSave };
                    _mat.SetInt("_ZTest", (int)UnityEngine.Rendering.CompareFunction.Always);
                    _mat.SetInt("_Cull", (int)UnityEngine.Rendering.CullMode.Off);
                    _mat.SetInt("_ZWrite", 0);
                }
                _mat.SetPass(0);
                GL.PushMatrix();
                GL.Begin(GL.LINES);
                foreach (var p in AllPaths)
                {
                    if (!p.Shown || p.Points.Count < 2) continue;
                    var c = new Color(p.Color[0], p.Color[1], p.Color[2], 0.9f);
                    GL.Color(c);
                    var curve = Sample(p);
                    for (int i = 1; i < curve.P.Length; i++) { GL.Vertex(curve.P[i - 1]); GL.Vertex(curve.P[i]); }
                    // each point: a small cross on the ground
                    foreach (var q in p.Points)
                    {
                        const float r = 0.06f;
                        GL.Vertex(q + new Vector3(-r, 0, 0)); GL.Vertex(q + new Vector3(r, 0, 0));
                        GL.Vertex(q + new Vector3(0, 0, -r)); GL.Vertex(q + new Vector3(0, 0, r));
                        GL.Vertex(q); GL.Vertex(q + new Vector3(0, r * 1.5f, 0));
                    }
                }
                GL.End();
                GL.PopMatrix();
            }
        }
    }
}
