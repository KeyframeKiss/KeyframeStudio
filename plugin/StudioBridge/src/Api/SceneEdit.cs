using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// What Studio's object list and Add menu do, from the app: duplicate, group into a folder, add a light or a
    /// camera where the view is, and routes (paths objects travel along). Each is one undo step; Studio's own undo
    /// can't take back an added or deleted object, so it's cleared when ours deletes one.
    /// </summary>
    internal static partial class SceneApi
    {
        private static void RegisterEdit(CommandRouter r)
        {
            r.Add("object.duplicate", Duplicate);
            r.Add("object.group", Group);
            r.Add("object.addLight", AddLight);
            r.Add("object.addCamera", AddCamera);
            r.Add("route.add", RouteAdd);
            r.Add("route.get", a => RouteWire(RouteOf(a)));
            r.Add("route.set", RouteSet);
            r.Add("route.addPoint", RouteAddPoint);
            r.Add("route.list", a => RouteList());
            r.Add("route.movePoint", RouteMovePoint);
            r.Add("route.deletePoint", RouteDeletePoint);
            r.Add("route.attach", RouteAttach);
            r.Add("route.detach", RouteDetach);
            r.Add("route.setPoint", RouteSetPoint);
            r.Add("studio.options", StudioOptions);
        }

        // ------------------------------------------------------------------ created objects and their undo

        /// <summary>Objects the app made: undo deletes them, redo makes them again the same way.</summary>
        private sealed class MadeUndo : IUndoEntry
        {
            private readonly List<ObjectCtrlInfo> _made;
            private readonly Func<List<ObjectCtrlInfo>> _again;
            public string Label { get; }
            private readonly HashSet<TreeNodeObject> _own; // what came with them (a copied folder's contents)
            public MadeUndo(List<ObjectCtrlInfo> made, Func<List<ObjectCtrlInfo>> again, string label)
            {
                _made = made;
                _again = again;
                Label = label;
                _own = new HashSet<TreeNodeObject>(made.Where(o => o?.treeNodeObject != null).SelectMany(o => Inside(o.treeNodeObject)));
            }
            public bool Absorbs(IUndoEntry newer) => false;

            /// <summary>What was put inside since comes out, next to it: only what this step made is deleted.</summary>
            private void KeepOthers(ObjectCtrlInfo made)
            {
                var node = made?.treeNodeObject;
                if (node == null || !Studio.dicInfo.ContainsKey(node)) return;
                foreach (var n in Inside(node).ToList())
                {
                    if (_own.Contains(n) || !Studio.dicInfo.TryGetValue(n, out var o) || o is OCIRoutePoint) continue;
                    // still inside? (what it was in may have come out already)
                    if (Ancestors(n).Contains(node)) Studio.treeNodeCtrl.SetParent(n, node.parent);
                }
                Studio.treeNodeCtrl.RefreshHierachy();
            }

            public IUndoEntry Restore()
            {
                foreach (var o in _made) KeepOthers(o);
                DeleteAll(_made);
                return new RemadeUndo(_again, Label);
            }
        }

        private static IEnumerable<TreeNodeObject> Inside(TreeNodeObject n) =>
            n.child.Where(c => c != null).SelectMany(c => new[] { c }.Concat(Inside(c)));

        private sealed class RemadeUndo : IUndoEntry
        {
            private readonly Func<List<ObjectCtrlInfo>> _again;
            public string Label { get; }
            public RemadeUndo(Func<List<ObjectCtrlInfo>> again, string label) { _again = again; Label = label; }
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore() => new MadeUndo(_again(), _again, Label);
        }

        /// <summary>Redo does it all again: the folder it was moved into is a new one then.</summary>
        private sealed class RunUndo : IUndoEntry
        {
            private readonly Action _run;
            private readonly IUndoEntry _done; // what it did (null: not done yet)
            public string Label { get; }
            public RunUndo(Action run, string label, IUndoEntry done = null) { _run = run; Label = label; _done = done; }
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                if (_done == null) return new RunUndo(_run, Label, UndoStack.Collect(_run, Label));
                _done.Restore();
                return new RunUndo(_run, Label);
            }
        }

        private static void DeleteAll(IEnumerable<ObjectCtrlInfo> ocis)
        {
            var studio = Studio;
            var ctrl = studio.treeNodeCtrl;
            bool any = false;
            foreach (var o in ocis)
            {
                if (o?.treeNodeObject == null || !studio.dicInfo.ContainsKey(o.treeNodeObject)) continue; // gone already
                // not left selected: Studio's next copy or edit would act on what's gone
                DeselectUnder(o.treeNodeObject);
                ctrl.DeleteNode(o.treeNodeObject);
                any = true;
            }
            if (any)
            {
                try { Singleton<UndoRedoManager>.Instance.Clear(); } catch { /* Studio's undo may point at them */ }
                Broadcast();
            }
        }

        /// <summary>The objects made since `before` (keys of the scene's objects), only the top ones of what was made.</summary>
        private static List<ObjectCtrlInfo> MadeSince(HashSet<int> before)
        {
            var studio = Studio;
            var made = studio.dicObjectCtrl.Where(kv => !before.Contains(kv.Key)).Select(kv => kv.Value).Where(o => o?.treeNodeObject != null).ToList();
            var nodes = new HashSet<TreeNodeObject>(made.Select(o => o.treeNodeObject));
            return made.Where(o => !Ancestors(o.treeNodeObject).Any(nodes.Contains)).ToList();
        }

        private static void SelectOnly(IEnumerable<ObjectCtrlInfo> ocis)
        {
            var ids = ocis.Where(o => o != null).Select(o => (object)o.objectInfo.dicKey).ToList();
            if (ids.Count > 0) Select(new Dictionary<string, object> { { "ids", ids } });
        }

        private static List<object> Ids(IEnumerable<ObjectCtrlInfo> ocis) => ocis.Select(o => (object)o.objectInfo.dicKey).ToList();

        // ------------------------------------------------------------------ duplicate

        /// <summary>{ids} → {ids: the copies}. Studio's own copy (with what's inside), in the same place; our projectors,
        /// fog banks and item sculpting come along (KKAPI's copy event).</summary>
        private static object Duplicate(Dictionary<string, object> a)
        {
            var src = Picked(a, "duplicated");
            List<ObjectCtrlInfo> Make()
            {
                var alive = src.Where(o => o?.treeNodeObject != null && Studio.dicInfo.ContainsKey(o.treeNodeObject)).ToList();
                if (alive.Count == 0) throw new BridgeException("What was copied is gone");
                SelectOnly(alive);
                // Studio copies what's selected: exactly these, or nothing happens
                var sel = new HashSet<TreeNodeObject>(Studio.treeNodeCtrl.selectNodes.Where(n => n != null));
                if (!alive.All(o => sel.Contains(o.treeNodeObject)) || sel.Count != alive.Count) throw new BridgeException("Studio didn't take the selection: try again");
                var before = new HashSet<int>(Studio.dicObjectCtrl.Keys);
                Studio.Duplicate();
                var made = MadeSince(before);
                SelectOnly(made);
                Broadcast();
                return made;
            }
            var copies = Make();
            if (copies.Count == 0) throw new BridgeException("Studio didn't copy anything");
            UndoStack.Push(new MadeUndo(copies, Make, copies.Count == 1 ? "Duplicate" : "Duplicate " + copies.Count));
            EventPump.RequestRebase();
            return new Dictionary<string, object> { { "ids", Ids(copies) } };
        }

        /// <summary>The objects named by "ids" that can be copied or grouped, without those inside another one picked.</summary>
        private static List<ObjectCtrlInfo> Picked(Dictionary<string, object> a, string what)
        {
            var studio = Studio;
            var ocis = a.GetList("ids").Select(x => FindOci(Convert.ToInt32(x, CultureInfo.InvariantCulture))).Where(o => o?.treeNodeObject != null).Distinct().ToList();
            if (ocis.Any(o => o is OCIRoutePoint)) throw new BridgeException("A route's points can't be " + what + " on their own");
            var nodes = new HashSet<TreeNodeObject>(ocis.Select(o => o.treeNodeObject));
            ocis = ocis.Where(o => !Ancestors(o.treeNodeObject).Any(nodes.Contains)).ToList();
            if (ocis.Count == 0) throw new BridgeException("Pick something first");
            return ocis;
        }

        // ------------------------------------------------------------------ group into a folder

        /// <summary>{ids?, name?} → {id}: a new folder where the first of them is, with them in it (an empty one at the end without ids).</summary>
        private static object Group(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids");
            var picked = ids.Count > 0 ? Picked(a, "grouped") : new List<ObjectCtrlInfo>();
            string name = (a.GetString("name") ?? "").Trim();
            if (name.Length == 0) name = "Folder";
            if (name.Length > 80) name = name.Substring(0, 80);
            OCIFolder folder = null;
            string label = picked.Count > 0 ? "Group into a folder" : "New folder";
            void Run()
            {
                picked.RemoveAll(o => o?.treeNodeObject == null || !Studio.dicInfo.ContainsKey(o.treeNodeObject)); // (redo: deleted since)
                List<ObjectCtrlInfo> Make()
                {
                    var f = AddObjectFolder.Add() ?? throw new BridgeException("Studio couldn't add a folder");
                    f.name = name;
                    folder = f;
                    return new List<ObjectCtrlInfo> { f };
                }
                var made = Make();
                UndoStack.Push(new MadeUndo(made, Make, "New folder"));
                if (picked.Count > 0)
                {
                    var flat = Flatten();
                    var first = picked.OrderBy(o => flat.IndexOf(o.treeNodeObject)).First();
                    int fid = folder.objectInfo.dicKey;
                    // the folder goes where the first of them is, then they go in it, in their order
                    Move(new Dictionary<string, object> { { "ids", new List<object> { fid } }, { "target", first.objectInfo.dicKey }, { "place", "before" } });
                    Move(new Dictionary<string, object> { { "ids", Ids(picked) }, { "target", fid }, { "place", "inside" } });
                }
            }
            UndoStack.PushStep(new RunUndo(Run, label).Restore());
            SelectOnly(new[] { folder });
            Broadcast();
            return new Dictionary<string, object> { { "id", folder.objectInfo.dicKey } };
        }

        // ------------------------------------------------------------------ add a light or a camera

        private static readonly string[] LightKinds = { "sun", "point", "spot" };

        private static LightType TypeOf(string kind) => kind == "sun" ? LightType.Directional : kind == "point" ? LightType.Point : LightType.Spot;

        /// <summary>
        /// {kind: spot | point | sun} → {id}. A spot or sun light where Studio's camera is, shining where it looks (light
        /// from where you're looking); a point light a little above what the camera looks at.
        /// </summary>
        private static object AddLight(Dictionary<string, object> a)
        {
            string kind = a.GetString("kind") ?? "spot";
            if (!LightKinds.Contains(kind)) throw new BridgeException("A light is a spot, point or sun light");
            var cam = Camera.main != null ? Camera.main.transform : null;
            Vector3 pos = cam != null ? cam.position : Vector3.up * 1.5f;
            Quaternion rot = cam != null ? cam.rotation : Quaternion.Euler(30f, 0f, 0f);
            if (kind == "point")
            {
                var target = Singleton<Studio.CameraControl>.Instance != null ? Singleton<Studio.CameraControl>.Instance.targetPos : Vector3.zero;
                pos = target + Vector3.up * 0.6f;
            }
            List<ObjectCtrlInfo> Make()
            {
                var l = MakeLight(TypeOf(kind)) ?? throw new BridgeException("Studio couldn't add that light");
                l.objectInfo.changeAmount.pos = pos;
                l.objectInfo.changeAmount.rot = rot.eulerAngles;
                SelectOnly(new[] { l });
                Broadcast();
                return new List<ObjectCtrlInfo> { l };
            }
            var made = Make();
            UndoStack.Push(new MadeUndo(made, Make, kind == "sun" ? "Add a sun light" : kind == "point" ? "Add a point light" : "Add a spot light"));
            EventPump.RequestRebase();
            return new Dictionary<string, object> { { "id", made[0].objectInfo.dicKey } };
        }

        /// <summary>Studio's light of that type (its list numbers them; which is which is checked, not assumed).</summary>
        private static OCILight MakeLight(LightType type)
        {
            var nos = Singleton<Info>.Instance.dicLightLoadInfo.Keys.OrderBy(k => k).ToList();
            if (_lightNo.TryGetValue(type, out int known)) return AddObjectLight.Add(known);
            foreach (var no in nos)
            {
                if (_lightNo.ContainsValue(no)) continue;
                var l = AddObjectLight.Add(no);
                if (l == null) continue;
                var t = l.light != null ? l.light.type : type;
                _lightNo[t] = no;
                if (t == type) return l;
                Studio.treeNodeCtrl.DeleteNode(l.treeNodeObject);
            }
            return null;
        }

        private static readonly Dictionary<LightType, int> _lightNo = new Dictionary<LightType, int>();

        /// <summary>{} → {id}: one of Studio's camera objects, where Studio's camera is and looking the same way.</summary>
        private static object AddCamera(Dictionary<string, object> a)
        {
            var cam = Camera.main != null ? Camera.main.transform : null;
            Vector3 pos = cam != null ? cam.position : Vector3.zero;
            Vector3 rot = cam != null ? cam.rotation.eulerAngles : Vector3.zero;
            List<ObjectCtrlInfo> Make()
            {
                var c = AddObjectCamera.Add() ?? throw new BridgeException("Studio couldn't add a camera");
                c.objectInfo.changeAmount.pos = pos;
                c.objectInfo.changeAmount.rot = rot;
                SelectOnly(new[] { c });
                Broadcast();
                return new List<ObjectCtrlInfo> { c };
            }
            var made = Make();
            UndoStack.Push(new MadeUndo(made, Make, "Add a camera"));
            EventPump.RequestRebase();
            return new Dictionary<string, object> { { "id", made[0].objectInfo.dicKey } };
        }

        // ------------------------------------------------------------------ routes

        /// <summary>The easing a route point offers, by the names Studio's tween uses.</summary>
        private static readonly string[] Eases = { "linear", "easeInQuad", "easeOutQuad", "easeInOutQuad" };

        /// <summary>A route's point by its id (points aren't in Studio's list of objects: they're found through their routes).</summary>
        private static OCIRoutePoint PointOf(int id) => FindOci(id) as OCIRoutePoint;

        private static OCIRoute RouteOf(Dictionary<string, object> a)
        {
            int id = a.GetInt("id", int.MinValue);
            var oci = FindOci(id);
            if (oci == null && PointOf(id) is OCIRoutePoint pt) return pt.route;
            if (oci is OCIRoutePoint p) return p.route;
            return oci as OCIRoute ?? throw new BridgeException("That isn't a route");
        }

        private static Dictionary<string, object> RouteWire(OCIRoute r)
        {
            var info = r.routeInfo;
            var c = info.color;
            return new Dictionary<string, object>
            {
                { "id", r.objectInfo.dicKey },
                { "name", r.name },
                { "play", info.active },
                { "playing", r.isPlay },
                { "loop", info.loop },
                { "orient", info.orient.ToString() },
                { "line", info.visibleLine },
                { "color", new List<object> { (double)c.r, (double)c.g, (double)c.b, (double)c.a } },
                { "children", r.childNodeRoot != null ? r.childNodeRoot.child.Count : 0 },
                { "travellers", Travellers(r).Select(o => (object)new Dictionary<string, object> { { "id", o.objectInfo.dicKey }, { "name", DisplayName(o) }, { "type", TypeName(o) } }).ToList() },
                { "points", r.listPoint.Select(p => (object)new Dictionary<string, object>
                    {
                        { "id", p.objectInfo.dicKey },
                        { "number", p.number },
                        { "name", p.name },
                        { "speed", (double)p.speed },
                        { "ease", Array.IndexOf(Eases, p.easeType.ToString()) >= 0 ? p.easeType.ToString() : "linear" },
                        { "curve", p.connection == OIRoutePointInfo.Connection.Curve },
                        { "link", p.link },
                        { "pos", V3(PointWorld(p)) },
                    }).ToList() },
            };
        }

        /// <summary>A route's settings and its points', for undo.</summary>
        private sealed class RouteUndo : IUndoEntry
        {
            private readonly OCIRoute _r;
            private readonly Dictionary<string, object> _state;
            private readonly string _key;
            public string Label { get; }
            private readonly float _at = Time.realtimeSinceStartup;
            public RouteUndo(OCIRoute r, string label, string key = null) { _r = r; _state = RouteWire(r); Label = label; _key = key; }
            public bool Absorbs(IUndoEntry newer) => newer is RouteUndo n && n._r == _r && _key != null && n._key == _key && n._at - _at < 1f;
            public IUndoEntry Restore()
            {
                if (_r?.treeNodeObject == null) return null;
                var now = new RouteUndo(_r, Label);
                ApplyRoute(_r, _state);
                // the points by their place in the route: as many as there were, each where it was with its settings
                var pts = (_state["points"] as List<object> ?? new List<object>()).OfType<Dictionary<string, object>>().ToList();
                while (_r.listPoint.Count < pts.Count) { if (AddObjectRoute.AddPoint(_r) == null) break; }
                while (_r.listPoint.Count > Math.Max(2, pts.Count)) RemovePoint(_r.listPoint[_r.listPoint.Count - 1]);
                for (int i = 0; i < pts.Count && i < _r.listPoint.Count; i++)
                {
                    if (pts[i].TryGetValue("pos", out var pv) && pv is IList<object> pl && pl.Count >= 3) SetPointWorld(_r.listPoint[i], ToV3(pl));
                    ApplyPoint(_r.listPoint[i], pts[i]);
                }
                Restart(_r);
                return now;
            }
        }

        private static void ApplyRoute(OCIRoute r, Dictionary<string, object> a)
        {
            var info = r.routeInfo;
            if (a.TryGetValue("name", out var n) && n != null)
            {
                string s = Convert.ToString(n, CultureInfo.InvariantCulture).Trim();
                if (s.Length > 0) r.name = s.Length > 80 ? s.Substring(0, 80) : s;
            }
            if (a.TryGetValue("loop", out var lo)) info.loop = Convert.ToBoolean(lo, CultureInfo.InvariantCulture);
            if (a.TryGetValue("orient", out var orv))
            {
                string s = Convert.ToString(orv, CultureInfo.InvariantCulture);
                if (s != "None" && s != "XY" && s != "Y") throw new BridgeException("Facing is None, XY or Y");
                info.orient = (OIRouteInfo.Orient)Enum.Parse(typeof(OIRouteInfo.Orient), s);
            }
            if (a.TryGetValue("line", out var li)) r.visibleLine = Convert.ToBoolean(li, CultureInfo.InvariantCulture);
            if (a.TryGetValue("color", out var cv) && cv is IList<object> cl && cl.Count >= 3)
            {
                float C(int i) => Mathf.Clamp01(Convert.ToSingle(cl[i], CultureInfo.InvariantCulture));
                var col = new Color(C(0), C(1), C(2), cl.Count > 3 ? C(3) : 1f);
                info.color = col;
                r.SetLineColor(col);
            }
            if (a.TryGetValue("play", out var pl)) info.active = Convert.ToBoolean(pl, CultureInfo.InvariantCulture);
        }

        private static void ApplyPoint(OCIRoutePoint p, Dictionary<string, object> a)
        {
            if (a.TryGetValue("speed", out var sp)) p.speed = Mathf.Clamp(Convert.ToSingle(sp, CultureInfo.InvariantCulture), 0.01f, 100f);
            if (a.TryGetValue("ease", out var ev))
            {
                string s = Convert.ToString(ev, CultureInfo.InvariantCulture);
                if (!Eases.Contains(s)) throw new BridgeException("Unknown easing: " + s);
                p.easeType = (StudioTween.EaseType)Enum.Parse(typeof(StudioTween.EaseType), s);
            }
            if (a.TryGetValue("curve", out var cu)) p.connection = Convert.ToBoolean(cu, CultureInfo.InvariantCulture) ? OIRoutePointInfo.Connection.Curve : OIRoutePointInfo.Connection.Line;
            if (a.TryGetValue("link", out var lk)) p.link = Convert.ToBoolean(lk, CultureInfo.InvariantCulture);
        }

        /// <summary>The line redrawn, and a playing route started again so its new settings take.</summary>
        private static void Restart(OCIRoute r)
        {
            try { r.ForceUpdateLine(); } catch { r.UpdateLine(); }
            if (r.routeInfo.active) { r.Stop(false); r.Play(); }
            else if (r.isPlay) r.Stop(false);
            Broadcast();
        }

        /// <summary>{} → the new route: Studio's route where its new objects go, with a second point so it goes somewhere.</summary>
        private static object RouteAdd(Dictionary<string, object> a)
        {
            List<ObjectCtrlInfo> Make()
            {
                var r = AddObjectRoute.Add() ?? throw new BridgeException("Studio couldn't add a route");
                if (r.listPoint.Count < 2) AddObjectRoute.AddPoint(r);
                // where you're looking: the first point at what the camera looks at, the next 2 m to the right on screen
                var cc = Singleton<Studio.CameraControl>.Instance;
                var cam = Camera.main != null ? Camera.main.transform : null;
                if (cc != null && r.listPoint.Count >= 2)
                {
                    var at = cc.targetPos;
                    var right = cam != null ? Vector3.ProjectOnPlane(cam.right, Vector3.up) : Vector3.right;
                    if (right.sqrMagnitude < 1e-4f) right = Vector3.right;
                    SetPointWorld(r.listPoint[0], at);
                    SetPointWorld(r.listPoint[1], at + right.normalized * 2f);
                }
                try { r.ForceUpdateLine(); } catch { /* drawn next frame */ }
                SelectOnly(new[] { r });
                Broadcast();
                return new List<ObjectCtrlInfo> { r };
            }
            var made = Make();
            UndoStack.Push(new MadeUndo(made, Make, "Add a route"));
            EventPump.RequestRebase();
            return RouteWire((OCIRoute)made[0]);
        }

        /// <summary>
        /// {id, pos?: [x, y, z], after?: index} → the route with a point added: after that point (the later ones move up)
        /// or at the end, where asked (else where Studio puts one). One undo step.
        /// </summary>
        private static object RouteAddPoint(Dictionary<string, object> a)
        {
            var r = RouteOf(a);
            if (r.listPoint.Count >= 1000) throw new BridgeException("That route has as many points as it can take");
            var undo = new RouteUndo(r, "Add a route point");
            var p = AddObjectRoute.AddPoint(r) ?? throw new BridgeException("Studio couldn't add a point");
            int last = r.listPoint.Count - 1;
            int after = a.Has("after") ? Mathf.Clamp(a.GetInt("after"), 0, last - 1) : last - 1;
            var pos = a.GetList("pos");
            Vector3 world = pos.Count >= 3 ? ToV3(pos) : PointWorld(p);
            // the new one goes after `after`: the later points each take the place of the one before them
            for (int i = last; i > after + 1; i--) CopyPoint(r.listPoint[i - 1], r.listPoint[i]);
            var at = r.listPoint[after + 1];
            if (after + 1 != last) CopyPoint(r.listPoint[after], at);
            SetPointWorld(at, world);
            Restart(r);
            UndoStack.Push(undo);
            var w = RouteWire(r);
            w["added"] = at.objectInfo.dicKey;
            return w;
        }

        /// <summary>{id, name?, play?, loop?, orient?, line?, color?} → the route. One undo step (a drag merges).</summary>
        private static object RouteSet(Dictionary<string, object> a)
        {
            var r = RouteOf(a);
            var keys = string.Join(",", a.Keys.Where(k => k != "id").OrderBy(k => k, StringComparer.Ordinal).ToArray());
            var undo = new RouteUndo(r, "Route", "route|" + r.objectInfo.dicKey + "|" + keys);
            ApplyRoute(r, a);
            Restart(r);
            UndoStack.Push(undo);
            return RouteWire(r);
        }

        /// <summary>{id (the point), speed?, ease?, curve?, link?} → its route. One undo step (a drag merges).</summary>
        private static object RouteSetPoint(Dictionary<string, object> a)
        {
            var p = PointOf(a.GetInt("id", int.MinValue)) ?? throw new BridgeException("That isn't a route point");
            var r = p.route;
            var keys = string.Join(",", a.Keys.Where(k => k != "id").OrderBy(k => k, StringComparer.Ordinal).ToArray());
            var undo = new RouteUndo(r, "Route point", "point|" + p.objectInfo.dicKey + "|" + keys);
            ApplyPoint(p, a);
            Restart(r);
            UndoStack.Push(undo);
            return RouteWire(r);
        }

        private static List<object> V3(Vector3 v) => new List<object> { Math.Round(v.x, 4), Math.Round(v.y, 4), Math.Round(v.z, 4) };

        private static Vector3 ToV3(IList<object> l)
        {
            float F(int i) => Convert.ToSingle(l[i], CultureInfo.InvariantCulture);
            var v = new Vector3(F(0), F(1), F(2));
            if (float.IsNaN(v.x) || float.IsNaN(v.y) || float.IsNaN(v.z) || float.IsInfinity(v.x) || float.IsInfinity(v.y) || float.IsInfinity(v.z)) throw new BridgeException("Not a place");
            return new Vector3(Mathf.Clamp(v.x, -10000f, 10000f), Mathf.Clamp(v.y, -10000f, 10000f), Mathf.Clamp(v.z, -10000f, 10000f));
        }

        private static Vector3 PointWorld(OCIRoutePoint p) => p.objectItem != null ? p.objectItem.transform.position : p.objectInfo.changeAmount.pos;

        /// <summary>A point put at a place in the world (its own position is kept relative to what it's in).</summary>
        private static void SetPointWorld(OCIRoutePoint p, Vector3 world)
        {
            var r = p.route;
            // Studio pins a route's start to the route itself: moving the start moves the route, the other points stay put
            if (r != null && r.listPoint.Count > 0 && r.listPoint[0] == p && r.objectItem != null)
            {
                var keep = r.listPoint.Skip(1).Select(x => new KeyValuePair<OCIRoutePoint, Vector3>(x, PointWorld(x))).ToList();
                var rt = r.objectItem.transform;
                r.objectInfo.changeAmount.pos = rt.parent != null ? rt.parent.InverseTransformPoint(world) : world;
                p.objectInfo.changeAmount.pos = Vector3.zero;
                foreach (var kv in keep) PlacePoint(kv.Key, kv.Value);
                return;
            }
            PlacePoint(p, world);
        }

        private static void PlacePoint(OCIRoutePoint p, Vector3 world)
        {
            var t = p.objectItem != null ? p.objectItem.transform : null;
            p.objectInfo.changeAmount.pos = t != null && t.parent != null ? t.parent.InverseTransformPoint(world) : world;
        }

        private static void RemovePoint(OCIRoutePoint p)
        {
            var ctrl = Studio.treeNodeCtrl;
            if (p.treeNodeObject != null && ctrl.selectNodes.Contains(p.treeNodeObject))
            {
                try { DeselectNode.Invoke(ctrl, new object[] { p.treeNodeObject }); } catch { }
            }
            if (p.treeNodeObject != null) ctrl.DeleteNode(p.treeNodeObject);
            else p.route?.DeletePoint(p);
        }

        /// <summary>What travels on a route: the objects in it (its points aside).</summary>
        private static List<ObjectCtrlInfo> Travellers(OCIRoute r)
        {
            var list = new List<ObjectCtrlInfo>();
            if (r.childNodeRoot == null) return list;
            foreach (var n in r.childNodeRoot.child)
                if (n != null && Studio.dicInfo.TryGetValue(n, out var o) && !(o is OCIRoutePoint)) list.Add(o);
            return list;
        }

        /// <summary>Every route, and what's around them for a map: the characters and the camera.</summary>
        private static object RouteList()
        {
            var studio = Studio;
            var routes = studio.dicObjectCtrl.Values.OfType<OCIRoute>().Where(r => r.treeNodeObject != null).Select(r => (object)RouteWire(r)).ToList();
            var chars = studio.dicObjectCtrl.Values.OfType<OCIChar>().Where(c => c.charInfo != null).Select(c => (object)new Dictionary<string, object>
            {
                { "id", c.objectInfo.dicKey }, { "name", DisplayName(c) }, { "pos", V3(c.charInfo.transform.position) },
            }).ToList();
            var cam = Camera.main != null ? Camera.main.transform : null;
            return new Dictionary<string, object>
            {
                { "routes", routes },
                { "chars", chars },
                { "camera", cam == null ? null : new Dictionary<string, object> { { "pos", V3(cam.position) }, { "forward", V3(cam.forward) } } },
            };
        }

        /// <summary>{id (a point), pos: [x, y, z] in the world} → its route. A drag merges into one undo step.</summary>
        private static object RouteMovePoint(Dictionary<string, object> a)
        {
            var p = PointOf(a.GetInt("id", int.MinValue)) ?? throw new BridgeException("That isn't a route point");
            var pos = a.GetList("pos");
            if (pos.Count < 3) throw new BridgeException("Where to? (x, y, z)");
            var r = p.route;
            var undo = new RouteUndo(r, "Move a route point", "move|" + p.objectInfo.dicKey);
            SetPointWorld(p, ToV3(pos));
            Restart(r);
            UndoStack.Push(undo);
            return RouteWire(r);
        }

        /// <summary>{id (a point)} → its route without it (a route keeps two at least).</summary>
        private static object RouteDeletePoint(Dictionary<string, object> a)
        {
            var p = PointOf(a.GetInt("id", int.MinValue)) ?? throw new BridgeException("That isn't a route point");
            var r = p.route;
            if (r.listPoint.Count <= 2) throw new BridgeException("A route needs two points");
            int at = r.listPoint.IndexOf(p);
            var undo = new RouteUndo(r, "Remove a route point");
            // the later points move up one, and the last goes: the route keeps its order
            for (int i = at; i < r.listPoint.Count - 1; i++) CopyPoint(r.listPoint[i + 1], r.listPoint[i]);
            RemovePoint(r.listPoint[r.listPoint.Count - 1]);
            Restart(r);
            UndoStack.Push(undo);
            return RouteWire(r);
        }

        private static void CopyPoint(OCIRoutePoint from, OCIRoutePoint to)
        {
            SetPointWorld(to, PointWorld(from));
            to.speed = from.speed;
            to.easeType = from.easeType;
            to.connection = from.connection;
            to.link = from.link;
        }

        /// <summary>{id, ids} → the route with those objects in it (they travel along it).</summary>
        private static object RouteAttach(Dictionary<string, object> a)
        {
            var r = RouteOf(a);
            var ids = a.GetList("ids").Where(x => FindOci(Convert.ToInt32(x, CultureInfo.InvariantCulture)) is ObjectCtrlInfo o && !(o is OCIRoutePoint) && o != r).ToList();
            if (ids.Count == 0) throw new BridgeException("Select what should travel on it first");
            Move(new Dictionary<string, object> { { "ids", ids }, { "target", r.objectInfo.dicKey }, { "place", "inside" } });
            return RouteWire(r);
        }

        /// <summary>{ids} → those objects off their route, next to it.</summary>
        private static object RouteDetach(Dictionary<string, object> a)
        {
            var ocis = a.GetList("ids").Select(x => FindOci(Convert.ToInt32(x, CultureInfo.InvariantCulture))).Where(o => o != null).ToList();
            var r = Studio.dicObjectCtrl.Values.OfType<OCIRoute>().FirstOrDefault(x => Travellers(x).Any(ocis.Contains)) ?? throw new BridgeException("That isn't on a route");
            Move(new Dictionary<string, object> { { "ids", ocis.Select(o => (object)o.objectInfo.dicKey).ToList() }, { "target", r.objectInfo.dicKey }, { "place", "after" } });
            return RouteWire(r);
        }

        // ------------------------------------------------------------------ Studio's view settings

        /// <summary>
        /// {cameraSpeed?, mouseX?, mouseY?, routeWidth?} → the settings. How fast Studio's camera moves with the keys,
        /// how far it turns for a mouse move, and how thick routes are drawn. Saved in Studio's own options file.
        /// </summary>
        private static object StudioOptions(Dictionary<string, object> a)
        {
            var o = global::Studio.Studio.optionSystem ?? throw new BridgeException("Studio is still starting");
            bool changed = false;
            float F(string k, float cur, float lo, float hi)
            {
                if (!a.Has(k)) return cur;
                changed = true;
                return Mathf.Clamp(a.GetFloat(k), lo, hi);
            }
            o.cameraSpeed = F("cameraSpeed", o.cameraSpeed, 0.01f, 10f);
            o.cameraSpeedX = F("mouseX", o.cameraSpeedX, 0.01f, 10f);
            o.cameraSpeedY = F("mouseY", o.cameraSpeedY, 0.01f, 10f);
            o.routeLineWidth = F("routeWidth", o.routeLineWidth, 1f, 50f);
            if (changed)
            {
                try { Studio.SaveOption(); } catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Studio's options weren't saved: " + e.Message); }
            }
            return new Dictionary<string, object>
            {
                { "cameraSpeed", (double)o.cameraSpeed }, { "mouseX", (double)o.cameraSpeedX }, { "mouseY", (double)o.cameraSpeedY }, { "routeWidth", (double)o.routeLineWidth },
            };
        }
    }
}
