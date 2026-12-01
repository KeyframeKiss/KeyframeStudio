using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using Studio;
using StudioEX.Bridge.Net;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The outliner's drag and drop: objects moved before or after another, or into it (Studio's own parenting). The
    /// order is Studio's tree order, kept in the scene's object lists too so it's saved and comes back on load.
    /// </summary>
    internal static partial class SceneApi
    {
        /// <summary>
        /// {ids, target, place: "before" | "after" | "inside"} → {moved, failed}. Objects inside one of the others move
        /// with it. One undo step.
        /// </summary>
        private static object Move(Dictionary<string, object> a)
        {
            var studio = Studio;
            var ctrl = studio.treeNodeCtrl;
            var target = FindNode(a.GetInt("target", int.MinValue)) ?? throw new BridgeException("No such object to move to");
            string place = a.GetString("place") ?? "after";
            if (place != "before" && place != "after" && place != "inside") throw new BridgeException("Move before, after or inside");
            var picked = a.GetList("ids").Select(x => FindNode(Convert.ToInt32(x))).Where(n => n != null).Distinct().ToList();
            // what's inside another picked one goes along with it
            var set = new HashSet<TreeNodeObject>(picked);
            var nodes = picked.Where(n => !Ancestors(n).Any(set.Contains)).ToList();
            if (nodes.Count == 0) throw new BridgeException("Nothing to move");
            foreach (var n in nodes)
            {
                if (!studio.dicInfo.TryGetValue(n, out var oci) || oci is OCIRoutePoint) throw new BridgeException("“" + n.textName + "” can't be moved");
                if (n == target || Ancestors(target).Contains(n)) throw new BridgeException("Can't move something into itself");
            }
            if (studio.dicInfo.TryGetValue(target, out var toci) && toci is OCIRoutePoint) throw new BridgeException("Route points keep their order");
            var parent = place == "inside" ? target : target.parent;
            var effective = parent != null && parent.childRoot != null ? parent.childRoot : parent;
            if (effective != null && studio.dicInfo.TryGetValue(effective, out var poci) && (poci is OCIRoute || poci is OCIRoutePoint)) throw new BridgeException("Only route points go in a route");

            // keep their order as it is in the tree
            var flat = Flatten();
            nodes = nodes.OrderBy(n => flat.IndexOf(n)).ToList();

            var before = new TreeState();
            int moved = 0;
            var failed = new List<object>();
            var oldParents = new HashSet<TreeNodeObject>();
            foreach (var n in nodes)
            {
                if (n.parent == effective) continue;
                var from = n.parent;
                ctrl.SetParent(n, parent);
                if (n.parent != effective) { failed.Add(n.textName); continue; }
                if (from != null) oldParents.Add(from);
            }
            var placed = nodes.Where(n => n.parent == effective).ToList();
            if (placed.Count > 0)
            {
                var list = effective == null ? AllNodes() : effective.child;
                foreach (var n in placed) list.Remove(n);
                int at = place == "inside" ? list.Count : list.IndexOf(target) + (place == "after" ? 1 : 0);
                if (at < 0) at = list.Count;
                list.InsertRange(Math.Min(at, list.Count), placed);
                moved = placed.Count;
            }
            ctrl.RefreshHierachy();
            KeepOrder(effective);
            foreach (var p in oldParents) KeepOrder(p);
            if (moved > 0) UndoStack.Push(new MoveUndo(before, place == "inside" ? "Move into" : "Reorder"));
            Broadcast();
            return new Dictionary<string, object> { { "moved", moved }, { "failed", failed } };
        }

        private static IEnumerable<TreeNodeObject> Ancestors(TreeNodeObject n)
        {
            for (var p = n.parent; p != null; p = p.parent) yield return p;
        }

        private static List<TreeNodeObject> Flatten()
        {
            var o = new List<TreeNodeObject>();
            void Walk(TreeNodeObject n)
            {
                if (n == null) return;
                o.Add(n);
                foreach (var c in n.child) Walk(c);
            }
            foreach (var r in AllNodes()) Walk(r);
            return o;
        }

        private static void Broadcast() => StudioBridgePlugin.Instance?.Broadcast("scene.changed", new Dictionary<string, object>());

        // ---- the order kept in the scene's objects (what's saved)

        /// <summary>The scene's object lists under a node put in the tree's order: the scene's top level, or the lists of the object it belongs to.</summary>
        private static void KeepOrder(TreeNodeObject parent)
        {
            var studio = Studio;
            var list = parent == null ? AllNodes() : parent.child;
            var order = new Dictionary<ObjectInfo, int>();
            foreach (var n in list)
                if (n != null && studio.dicInfo.TryGetValue(n, out var oci) && oci.objectInfo != null && !order.ContainsKey(oci.objectInfo)) order[oci.objectInfo] = order.Count;
            int Rank(ObjectInfo i) => i != null && order.TryGetValue(i, out int k) ? k : int.MaxValue;
            if (parent == null)
            {
                var dic = studio.sceneInfo.dicObject;
                var sorted = dic.OrderBy(kv => Rank(kv.Value)).ToList(); // stable: the rest keep theirs
                dic.Clear();
                foreach (var kv in sorted) dic.Add(kv.Key, kv.Value);
                return;
            }
            // the object the node belongs to (a character's attach points have none of their own)
            ObjectCtrlInfo owner = null;
            for (var p = parent; p != null && owner == null; p = p.parent) studio.dicInfo.TryGetValue(p, out owner);
            if (owner?.objectInfo == null) return;
            foreach (var l in ChildLists(owner.objectInfo))
            {
                if (!l.Cast<ObjectInfo>().Any(order.ContainsKey)) continue;
                var sorted = l.Cast<ObjectInfo>().OrderBy(Rank).ToList();
                l.Clear();
                foreach (var x in sorted) l.Add(x);
            }
        }

        /// <summary>An object's lists of child objects (a folder's or item's list, a character's per attach point).</summary>
        private static IEnumerable<IList> ChildLists(ObjectInfo info)
        {
            for (var t = info.GetType(); t != null && t != typeof(object); t = t.BaseType)
                foreach (var f in t.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
                {
                    var v = f.GetValue(info);
                    if (v is List<ObjectInfo> l) yield return l;
                    else if (v is IDictionary d)
                        foreach (var x in d.Values)
                            if (x is List<ObjectInfo> dl) yield return dl;
                }
        }

        // ---- undo: the whole tree's shape as it was

        private sealed class TreeState
        {
            public readonly List<TreeNodeObject> Roots;
            public readonly Dictionary<TreeNodeObject, TreeNodeObject> Parent = new Dictionary<TreeNodeObject, TreeNodeObject>();
            public readonly Dictionary<TreeNodeObject, List<TreeNodeObject>> Children = new Dictionary<TreeNodeObject, List<TreeNodeObject>>();

            public TreeState()
            {
                Roots = new List<TreeNodeObject>(AllNodes());
                foreach (var n in Flatten())
                {
                    Parent[n] = n.parent;
                    if (n.childCount > 0) Children[n] = new List<TreeNodeObject>(n.child);
                }
            }

            /// <summary>Puts the tree back like this (objects deleted since are left out).</summary>
            public void Apply()
            {
                var ctrl = Studio.treeNodeCtrl;
                foreach (var kv in Parent)
                    if (kv.Key != null && kv.Key.parent != kv.Value)
                        ctrl.SetParent(kv.Key, kv.Value);
                var touched = new HashSet<TreeNodeObject>();
                Reorder(AllNodes(), Roots);
                foreach (var kv in Children)
                    if (kv.Key != null) { Reorder(kv.Key.child, kv.Value); touched.Add(kv.Key); }
                ctrl.RefreshHierachy();
                KeepOrder(null);
                foreach (var t in touched) KeepOrder(t);
            }

            private static void Reorder(List<TreeNodeObject> list, List<TreeNodeObject> want)
            {
                var rank = new Dictionary<TreeNodeObject, int>();
                foreach (var n in want) if (n != null && !rank.ContainsKey(n)) rank[n] = rank.Count;
                var sorted = list.OrderBy(n => n != null && rank.TryGetValue(n, out int k) ? k : int.MaxValue).ToList();
                list.Clear();
                list.AddRange(sorted);
            }
        }

        private sealed class MoveUndo : IUndoEntry
        {
            private readonly TreeState _state;
            public MoveUndo(TreeState s, string label) { _state = s; Label = label; }
            public string Label { get; }
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var now = new TreeState();
                _state.Apply();
                Broadcast();
                return new MoveUndo(now, Label);
            }
        }
    }
}
