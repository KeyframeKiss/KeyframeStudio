using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The pose editor's side of the bridge: the character's joints as a rig (names, parts, where they are), turning
    /// joints by their angles, reaching a hand or foot to a point, and a live feed of the skeleton for the app's
    /// stand-in figure. Edits take a part over into joint posing (FK) from the pose on screen — exactly as grabbing a
    /// joint's rings in Studio does — and one drag is one undo step.
    /// </summary>
    internal sealed class PoseEditApi : MonoBehaviour
    {
        // the parts Studio's FK has (FKCtrl.parts order)
        private static readonly string[] PartNames = FKCtrl.parts.Select(PartName).ToArray();
        private static string PartName(OIBoneInfo.BoneGroup g) =>
            g == OIBoneInfo.BoneGroup.Body ? "body" : g == OIBoneInfo.BoneGroup.Neck ? "neck" : g == OIBoneInfo.BoneGroup.RightHand ? "handR"
            : g == OIBoneInfo.BoneGroup.LeftHand ? "handL" : g == OIBoneInfo.BoneGroup.Hair ? "hair" : g == OIBoneInfo.BoneGroup.Breast ? "bust"
            : g == OIBoneInfo.BoneGroup.Skirt ? "skirt" : g.ToString().ToLowerInvariant();
        // what the editor and the figure show: the body, neck and hands (hair, skirt and bust are physics' business)
        private static bool Shown(string part) => part == "neck" || part == "body" || part == "handR" || part == "handL";

        public static void Register(CommandRouter r)
        {
            r.Add("pose.rig", a => Rig(CharaOf(a)));
            r.Add("pose.rotate", Rotate);
            r.Add("pose.reach", Reach);
            r.Add("pose.target", MoveTarget);
            r.Add("pose.move", MoveBody);
            r.Add("pose.peek", Peek);
            // {id, on}: the stand-in figure's feed ("pose.frame" events) while the editor is open
            r.Add("pose.watch", a =>
            {
                _watch = a.GetBool("on", true) ? a.GetInt("id", -1) : -1;
                _lastSig = null;
                return _watch;
            });
        }

        private static OCIChar CharaOf(Dictionary<string, object> a)
        {
            var c = CharaApi.Chara(a.GetInt("id", -1));
            if (c?.charInfo == null) throw new BridgeException("Select a character to pose");
            return c;
        }

        // ------------------------------------------------------------------ the rig

        private sealed class Joint
        {
            public int Index; // in listBones
            public string Name, Part;
            public Transform T;
            public GuideObject G;
            public int Parent = -1; // position in the joint list
        }

        private static List<Joint> Joints(OCIChar c)
        {
            var list = new List<Joint>();
            for (int i = 0; i < c.listBones.Count; i++)
            {
                var b = c.listBones[i];
                var t = b?.guideObject?.transformTarget;
                if (t == null) continue;
                int part = ViewportGizmos.FkPart(b.boneGroup);
                string pn = part >= 0 && part < PartNames.Length ? PartNames[part] : "other";
                if (!Shown(pn) || t.name.StartsWith("cm_J_dan", StringComparison.OrdinalIgnoreCase)) continue;
                list.Add(new Joint { Index = i, Name = t.name, Part = pn, T = t, G = b.guideObject });
            }
            // each joint's nearest ancestor that is also a joint
            var at = new Dictionary<Transform, int>();
            for (int i = 0; i < list.Count; i++) at[list[i].T] = i;
            foreach (var j in list)
                for (var p = j.T.parent; p != null; p = p.parent)
                    if (at.TryGetValue(p, out int k)) { j.Parent = k; break; }
            return list;
        }

        private static List<object> V(Vector3 v) => new List<object> { R(v.x), R(v.y), R(v.z) };
        private static List<object> Q(Quaternion q) => new List<object> { R(q.x), R(q.y), R(q.z), R(q.w) };
        private static double R(float f) => Math.Round(f, 4);
        /// <summary>An angle as −180…180 (Studio keeps 0…360).</summary>
        private static double A(float d) => Math.Round(Mathf.DeltaAngle(0f, d), 2);

        private static object Rig(OCIChar c)
        {
            var js = Joints(c);
            var root = c.charInfo.transform;
            var hips = FindBone(c, "cf_j_hips");
            var head = FindBone(c, "cf_j_head");
            return new Dictionary<string, object>
            {
                { "id", c.objectInfo.dicKey },
                { "name", c.treeNodeObject != null ? c.treeNodeObject.textName : "" },
                { "root", new Dictionary<string, object> { { "pos", V(root.position) }, { "rot", Q(root.rotation) } } },
                { "hips", hips != null ? V(hips.position) : null },
                { "height", R(head != null ? head.position.y - root.position.y : 1.4f) },
                { "fk", c.oiCharInfo.enableFK },
                { "fkParts", PartNames.Select((n, i) => (object)new Dictionary<string, object> { { "part", n }, { "on", ViewportGizmos.FkOn(c, i) } }).ToList() },
                { "ik", new List<object> { "body", "legR", "legL", "armR", "armL" }.Select((n, i) => (object)new Dictionary<string, object> { { "limb", n }, { "on", ViewportGizmos.IkOn(c, i) } }).ToList() },
                { "targets", Targets(c).Select(t => (object)new Dictionary<string, object>
                    {
                        { "index", t.Key }, { "name", t.Value.name.Replace("(work)", "") }, { "label", ViewportGizmos.Pretty(t.Value.name) },
                        { "limb", LimbNames[Math.Max(0, ViewportGizmos.IkPart(c.listIKTarget[t.Key].boneGroup))] },
                        { "pos", V(t.Value.position) },
                    }).ToList() },
                {
                    "joints", js.Select(j => (object)new Dictionary<string, object>
                    {
                        { "name", j.Name }, { "index", j.Index }, { "label", ViewportGizmos.Pretty(j.Name) }, { "part", j.Part }, { "parent", j.Parent },
                        { "pos", V(j.T.position) }, { "rot", Q(j.T.rotation) },
                        { "local", new List<object> { A(j.T.localEulerAngles.x), A(j.T.localEulerAngles.y), A(j.T.localEulerAngles.z) } },
                        { "set", new List<object> { A(j.G.changeAmount.rot.x), A(j.G.changeAmount.rot.y), A(j.G.changeAmount.rot.z) } },
                    }).ToList()
                },
            };
        }

        private static readonly string[] LimbNames = { "body", "legR", "legL", "armR", "armL" };

        /// <summary>The character's IK targets (index in listIKTarget → its handle's transform).</summary>
        private static List<KeyValuePair<int, Transform>> Targets(OCIChar c)
        {
            var list = new List<KeyValuePair<int, Transform>>();
            for (int i = 0; i < c.listIKTarget.Count; i++)
            {
                var t = c.listIKTarget[i]?.guideObject?.transformTarget;
                if (t != null) list.Add(new KeyValuePair<int, Transform>(i, t));
            }
            return list;
        }

        private static Transform FindBone(OCIChar c, string name) =>
            c.charInfo.GetComponentsInChildren<Transform>(true).FirstOrDefault(t => t.name == name);

        // ------------------------------------------------------------------ turning joints

        /// <summary>
        /// args: {id, joints: {name: [x, y, z]} (any may be null: kept), drag?} → {joints: {name: [x, y, z]}}: joints'
        /// angles in their parent's frame (what joint posing stores and Timeline keys). Their part goes to joint
        /// posing first, starting from the pose on screen. Calls with the same drag key are one undo step.
        /// </summary>
        private static object Rotate(Dictionary<string, object> a)
        {
            var c = CharaOf(a);
            var want = a.GetObject("joints") ?? throw new BridgeException("Which joints?");
            var js = Joints(c).ToDictionary(j => j.Name);
            var picked = new List<KeyValuePair<Joint, List<object>>>();
            foreach (var kv in want)
            {
                if (!js.TryGetValue(kv.Key, out var j)) throw new BridgeException("No joint called " + kv.Key);
                picked.Add(new KeyValuePair<Joint, List<object>>(j, kv.Value as List<object> ?? new List<object>()));
            }
            var step = new PoseStep(c, a.GetString("label") ?? "Pose", a.GetString("drag"));
            foreach (var p in picked) ViewportGizmos.EnsureFk(c, p.Key.Index);
            var result = new Dictionary<string, object>();
            foreach (var p in picked)
            {
                var g = p.Key.G;
                var r = g.changeAmount.rot;
                float Pick(int i, float cur) => i < p.Value.Count && p.Value[i] != null ? Convert.ToSingle(p.Value[i], CultureInfo.InvariantCulture) : cur;
                var next = new Vector3(Pick(0, r.x), Pick(1, r.y), Pick(2, r.z));
                g.changeAmount.rot = next;
                result[p.Key.Name] = new List<object> { A(next.x), A(next.y), A(next.z) };
            }
            UndoStack.Push(step);
            return new Dictionary<string, object> { { "joints", result } };
        }

        // ------------------------------------------------------------------ reaching

        private sealed class ReachJob
        {
            public string Drag;
            public GuideObject Root, Mid, End;
            public Transform RootT, MidT, EndT;
            public Quaternion Root0, Mid0, End0, MidParent0, EndParent0;
            public Vector3 R0, M0, E0, Fwd;
            public float La, Lb;
            public bool Leg;
        }

        private static ReachJob _job;
        private static readonly Dictionary<string, string[]> LimbChains = new Dictionary<string, string[]>
        {
            { "legR", new[] { "cf_j_thigh00_R", "cf_j_leg01_R", "cf_j_leg03_R" } },
            { "legL", new[] { "cf_j_thigh00_L", "cf_j_leg01_L", "cf_j_leg03_L" } },
            { "armR", new[] { "cf_j_arm00_R", "cf_j_forearm01_R", "cf_j_hand_R" } },
            { "armL", new[] { "cf_j_arm00_L", "cf_j_forearm01_L", "cf_j_hand_L" } },
        };

        /// <summary>
        /// args: {id, limb: armL|armR|legL|legR, to: [x, y, z] (world), drag?} → {end: [x, y, z]}: the hand or foot to
        /// a point, the shoulder / thigh and elbow / knee turned to reach it the way the limb bends now (a straight
        /// one: knees forward, elbows back); the hand or foot keeps its angle in the world. One drag is one undo step.
        /// </summary>
        private static object Reach(Dictionary<string, object> a)
        {
            var c = CharaOf(a);
            string limb = a.GetString("limb") ?? "";
            if (!LimbChains.TryGetValue(limb, out var names)) throw new BridgeException("Reach with armL, armR, legL or legR");
            var to = a.GetList("to");
            if (to.Count < 3) throw new BridgeException("Reach where?");
            var goal = new Vector3(Convert.ToSingle(to[0], CultureInfo.InvariantCulture), Convert.ToSingle(to[1], CultureInfo.InvariantCulture), Convert.ToSingle(to[2], CultureInfo.InvariantCulture));
            string drag = a.GetString("drag");
            var js = Joints(c).ToDictionary(j => j.Name);
            if (!names.All(js.ContainsKey)) throw new BridgeException("This character's " + limb + " can't be posed by its joints");
            var r = _job;
            if (r == null || drag == null || r.Drag != drag || r.RootT == null)
            {
                var step = new PoseStep(c, "Reach", drag);
                UndoStack.Push(step);
                foreach (var n in names) ViewportGizmos.EnsureFk(c, js[n].Index);
                Joint R0 = js[names[0]], M0 = js[names[1]], E0 = js[names[2]];
                r = _job = new ReachJob
                {
                    Drag = drag,
                    Root = R0.G, Mid = M0.G, End = E0.G, RootT = R0.T, MidT = M0.T, EndT = E0.T,
                    Root0 = R0.T.rotation, Mid0 = M0.T.rotation, End0 = E0.T.rotation, MidParent0 = M0.T.parent.rotation, EndParent0 = E0.T.parent.rotation,
                    R0 = R0.T.position, M0 = M0.T.position, E0 = E0.T.position,
                    La = (M0.T.position - R0.T.position).magnitude, Lb = (E0.T.position - M0.T.position).magnitude,
                    Leg = limb.StartsWith("leg"), Fwd = c.charInfo.transform.forward,
                };
            }
            var toGoal = goal - r.R0;
            float dist = toGoal.magnitude;
            if (dist < 1e-5f) return new Dictionary<string, object> { { "end", V(r.EndT.position) } };
            float reach = Mathf.Clamp(dist, Mathf.Abs(r.La - r.Lb) + 1e-4f, r.La + r.Lb - 1e-4f);
            var u = toGoal / dist;
            var side = Vector3.ProjectOnPlane(r.M0 - r.R0, u);
            if (side.sqrMagnitude < r.La * r.La * 4e-4f) side = Vector3.ProjectOnPlane(r.Leg ? r.Fwd : -r.Fwd, u);
            if (side.sqrMagnitude < 1e-10f) side = Vector3.ProjectOnPlane(r.Root0 * Vector3.forward, u);
            var perp = side.normalized;
            float ca = Mathf.Clamp((r.La * r.La + reach * reach - r.Lb * r.Lb) / (2f * r.La * reach), -1f, 1f);
            var newM = r.R0 + u * (r.La * ca) + perp * (r.La * Mathf.Sqrt(Mathf.Max(0f, 1f - ca * ca)));
            var newE = r.R0 + u * reach;
            var t1 = Quaternion.FromToRotation(r.M0 - r.R0, newM - r.R0);
            var t2 = Quaternion.FromToRotation(t1 * (r.E0 - r.M0), newE - newM);
            var qMid = t2 * t1;
            r.Root.changeAmount.rot = (Quaternion.Inverse(r.RootT.parent.rotation) * (t1 * r.Root0)).eulerAngles;
            r.Mid.changeAmount.rot = (Quaternion.Inverse(t1 * r.MidParent0) * (qMid * r.Mid0)).eulerAngles;
            r.End.changeAmount.rot = (Quaternion.Inverse(qMid * r.EndParent0) * r.End0).eulerAngles;
            return new Dictionary<string, object> { { "end", V(newE) }, { "reached", dist <= r.La + r.Lb } };
        }

        // ------------------------------------------------------------------ a saved pose's angles, for mixing

        /// <summary>
        /// args: {id, path} → {joints: {name: [x, y, z]}}: the joint angles a saved pose would give this character,
        /// without changing it (loaded and put back within this one call, before anything is drawn).
        /// </summary>
        private static object Peek(Dictionary<string, object> a)
        {
            var c = CharaOf(a);
            string path = a.GetString("path");
            if (!Net.SafePaths.IsLocal(path) || !System.IO.File.Exists(path)) throw new BridgeException("Pose file not found");
            var before = new PauseCtrl.FileInfo(c);
            var joints = new Dictionary<string, object>();
            try
            {
                if (!PauseCtrl.Load(c, path)) throw new BridgeException("That pose couldn't be read");
                foreach (var j in Joints(c))
                {
                    var r = j.G.changeAmount.rot;
                    joints[j.Name] = new List<object> { A(r.x), A(r.y), A(r.z) };
                }
            }
            finally { before.Apply(c); }
            return new Dictionary<string, object> { { "joints", joints } };
        }

        // ------------------------------------------------------------------ targets and the whole body

        private static Vector3 Point(Dictionary<string, object> a, string key)
        {
            var l = a.GetList(key);
            if (l.Count < 3) throw new BridgeException("Where to?");
            return new Vector3(Convert.ToSingle(l[0], CultureInfo.InvariantCulture), Convert.ToSingle(l[1], CultureInfo.InvariantCulture), Convert.ToSingle(l[2], CultureInfo.InvariantCulture));
        }

        /// <summary>
        /// args: {id, index (in the character's targets), to: [x, y, z] (world), drag?} → {pos}: an IK target to a point.
        /// Its limb is posed by its target from then on (from the pose on screen, as grabbing it in Studio does).
        /// </summary>
        private static object MoveTarget(Dictionary<string, object> a)
        {
            var c = CharaOf(a);
            int i = a.GetInt("index", -1);
            if (i < 0 || i >= c.listIKTarget.Count || c.listIKTarget[i]?.guideObject?.transformTarget == null) throw new BridgeException("No such target");
            var to = Point(a, "to");
            UndoStack.Push(new PoseStep(c, "Move a target", a.GetString("drag")));
            ViewportGizmos.EnsureIk(c, i);
            var g = c.listIKTarget[i].guideObject;
            var parent = g.transformTarget.parent;
            g.changeAmount.pos = parent != null ? parent.InverseTransformPoint(to) : to;
            return new Dictionary<string, object> { { "pos", V(to) } };
        }

        /// <summary>
        /// args: {id, by: [x, y, z] (world), drag?} → {pos}: the whole character moved (where it stands). One drag is one
        /// undo step: send the full offset from where the drag began each time.
        /// </summary>
        private static object MoveBody(Dictionary<string, object> a)
        {
            var c = CharaOf(a);
            var by = Point(a, "by");
            var g = c.guideObject ?? throw new BridgeException("This character can't be moved");
            string drag = a.GetString("drag");
            if (_moveDrag == null || drag == null || _moveDrag != drag || _moveOf != c)
            {
                UndoStack.Push(new PoseStep(c, "Move the character", drag));
                _moveDrag = drag;
                _moveOf = c;
                _moveFrom = g.changeAmount.pos;
            }
            var parent = g.transformTarget != null ? g.transformTarget.parent : null;
            g.changeAmount.pos = _moveFrom + (parent != null ? parent.InverseTransformVector(by) : by);
            return new Dictionary<string, object> { { "pos", V(g.transformTarget != null ? g.transformTarget.position : g.changeAmount.pos) } };
        }

        private static string _moveDrag;
        private static OCIChar _moveOf;
        private static Vector3 _moveFrom;

        // ------------------------------------------------------------------ undo

        /// <summary>
        /// The character's posing as it was: FK / IK switches and every joint's and target's values. Undo puts it back
        /// (and makes the redo from the pose then); steps with the same drag key are one.
        /// </summary>
        private sealed class PoseStep : IUndoEntry
        {
            private readonly OCIChar _c;
            private readonly Action _modes;
            private readonly List<KeyValuePair<GuideObject, Vector3[]>> _values = new List<KeyValuePair<GuideObject, Vector3[]>>();
            private readonly string _drag;
            public string Label { get; }

            public PoseStep(OCIChar c, string label, string drag)
            {
                _c = c;
                Label = label;
                _drag = drag;
                _modes = ViewportGizmos.KinematicsRestorer(c);
                foreach (var b in c.listBones) if (b?.guideObject != null) Keep(b.guideObject);
                foreach (var k in c.listIKTarget) if (k?.guideObject != null) Keep(k.guideObject);
                if (c.guideObject != null) Keep(c.guideObject); // where it stands (moving the whole body)
            }

            private void Keep(GuideObject g) => _values.Add(new KeyValuePair<GuideObject, Vector3[]>(g, new[] { g.changeAmount.pos, g.changeAmount.rot, g.changeAmount.scale }));

            public bool Absorbs(IUndoEntry newer) => _drag != null && newer is PoseStep n && n._drag == _drag && n._c == _c;

            public IUndoEntry Restore()
            {
                if (_c?.charInfo == null) throw new InvalidOperationException("character deleted");
                var redo = new PoseStep(_c, Label, null);
                _modes();
                foreach (var kv in _values)
                {
                    if (kv.Key == null) continue;
                    kv.Key.changeAmount.pos = kv.Value[0];
                    kv.Key.changeAmount.rot = kv.Value[1];
                    kv.Key.changeAmount.scale = kv.Value[2];
                }
                return redo;
            }
        }

        // ------------------------------------------------------------------ the live feed

        private static int _watch = -1;
        private static string _lastSig;
        private float _next;

        private void Start() => StartCoroutine(Feed());

        /// <summary>
        /// After the frame is drawn (animation, FK and IK all applied): the watched character's joints, at most 30
        /// times a second and only when something moved. Flat per joint: position xyz, rotation xyzw, local angles xyz.
        /// </summary>
        private IEnumerator Feed()
        {
            var wait = new WaitForEndOfFrame();
            while (true)
            {
                yield return wait;
                if (_watch < 0 || Time.unscaledTime < _next) continue;
                _next = Time.unscaledTime + 1f / 30f;
                try
                {
                    if (!(SceneApi.FindOci(_watch) is OCIChar c) || c.charInfo == null) continue;
                    var js = Joints(c);
                    var flat = new List<object>(js.Count * 10 + 7);
                    var root = c.charInfo.transform;
                    foreach (var f in new[] { root.position.x, root.position.y, root.position.z, root.rotation.x, root.rotation.y, root.rotation.z, root.rotation.w }) flat.Add(R(f));
                    foreach (var j in js)
                    {
                        Vector3 p = j.T.position, l = j.T.localEulerAngles;
                        Quaternion q = j.T.rotation;
                        flat.Add(R(p.x)); flat.Add(R(p.y)); flat.Add(R(p.z));
                        flat.Add(R(q.x)); flat.Add(R(q.y)); flat.Add(R(q.z)); flat.Add(R(q.w));
                        flat.Add(A(l.x)); flat.Add(A(l.y)); flat.Add(A(l.z));
                    }
                    var ts = Targets(c);
                    foreach (var t in ts)
                    {
                        var p = t.Value.position;
                        flat.Add(R(p.x)); flat.Add(R(p.y)); flat.Add(R(p.z));
                    }
                    string sig = js.Count + "|" + ts.Count + "|" + string.Join(",", flat.Select(x => Convert.ToString(x, CultureInfo.InvariantCulture)).ToArray());
                    if (sig == _lastSig) continue;
                    _lastSig = sig;
                    StudioBridgePlugin.Instance?.Broadcast("pose.frame", new Dictionary<string, object> { { "id", _watch }, { "n", js.Count }, { "t", ts.Count }, { "f", flat } });
                }
                catch (Exception e)
                {
                    StudioBridgePlugin.Logger.LogDebug("pose feed: " + e.Message);
                }
            }
        }
    }
}
