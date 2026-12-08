using System;
using System.Collections.Generic;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Arranging several objects: line them up with the first one selected, space them out, and copy one object's
    /// place, turn or size onto others. Everything is worked out in the world, so objects in different folders (moved,
    /// turned or scaled) end up where they look right. Each command is one undo step.
    /// </summary>
    internal static class Arrange
    {
        public static void Register(CommandRouter r)
        {
            // line the objects (the selection) up with the first: {ids?, axis: 0-2, to: "min" | "mid" | "max"}
            r.Add("arrange.align", Align);
            // space them along the line they stand on: {ids?} evenly between the outer two, or {ids?, gap} metres
            // between one and the next (the first stays; a pile is laid out along X)
            r.Add("arrange.space", Space);
            // an object's place, turn (both in the world) and size: {id} → {name, pos?, rot?, scale?}
            r.Add("arrange.copy", Copy);
            // put them on the objects (the selection): {ids?, pos?, rot?, scale?}
            r.Add("arrange.paste", Paste);
        }

        /// <summary>One object being arranged. Lights, cameras and routes count as a point.</summary>
        private sealed class Thing
        {
            public ObjectCtrlInfo O;
            public Transform T;
            public Snapping.Shape Shape; // null: a point
            public Vector3 Mid; // its middle; a character's is where they stand, so a raised arm doesn't count

            public Thing(ObjectCtrlInfo o)
            {
                O = o;
                T = o.guideObject.transformTarget;
                if (o is OCIItem || o is OCIFolder || o is OCIChar) Shape = Snapping.ShapeOf(T);
                var box = Shape?.WorldBox(T.rotation) ?? new Bounds();
                Mid = T.position + box.center;
                if (o is OCIChar) Mid = new Vector3(T.position.x, Mid.y, T.position.z);
            }

            /// <summary>Where it starts and ends along a world direction.</summary>
            public void Extent(Vector3 dir, out float lo, out float hi)
            {
                lo = hi = Vector3.Dot(T.position, dir);
                if (Shape == null) return;
                var own = Quaternion.Inverse(T.rotation) * dir;
                lo += Shape.Min(own);
                hi -= Shape.Min(-own);
            }

            /// <summary>Moves it; false when it was there already.</summary>
            public bool Move(Vector3 by)
            {
                if (by.magnitude < 1e-5f) return false;
                MoveTo(O, T.position + by);
                return true;
            }
        }

        private static void MoveTo(ObjectCtrlInfo o, Vector3 world)
        {
            var t = o.guideObject.transformTarget;
            o.guideObject.changeAmount.pos = t.parent != null ? t.parent.InverseTransformPoint(world) : world;
        }

        private static List<ObjectCtrlInfo> Chosen(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids");
            if (ids.Count == 0) ids = SceneApi.SelectedIds();
            return ids.Select(i => SceneApi.FindOci(Convert.ToInt32(i)))
                .Where(o => o != null && !(o is OCIRoutePoint) && o.guideObject?.transformTarget != null)
                .Distinct().ToList();
        }

        /// <summary>The objects that can move, in the order selected; what's inside another one moves with it.</summary>
        private static List<ObjectCtrlInfo> Movable(Dictionary<string, object> a, int least)
        {
            var all = Chosen(a).Where(o => o.guideObject.enablePos).ToList();
            var roots = all.Select(o => o.guideObject.transformTarget).ToList();
            var list = all.Where(o => !roots.Any(t => t != o.guideObject.transformTarget && o.guideObject.transformTarget.IsChildOf(t))).ToList();
            if (list.Count < least) throw new BridgeException($"Select {least} or more objects");
            return list;
        }

        /// <summary>Runs an edit as one undo step (none when nothing changed, kept when it fails halfway).</summary>
        private static int Edit(List<ObjectCtrlInfo> ocis, string keys, Func<ObjectCtrlInfo, bool> change)
        {
            var undo = ObjectApi.CaptureUndo(ocis, keys);
            int n = 0;
            try
            {
                foreach (var o in ocis)
                    if (change(o)) n++;
            }
            finally
            {
                if (n > 0) UndoStack.PushStep(undo);
            }
            return n;
        }

        private static object Align(Dictionary<string, object> a)
        {
            int axis = a.GetInt("axis", -1);
            string to = a.GetString("to");
            if (axis < 0 || axis > 2 || to != "min" && to != "mid" && to != "max") throw new BridgeException("Nothing to line up by");
            var ocis = Movable(a, 2);
            var things = ocis.ToDictionary(o => o, o => new Thing(o));
            var dir = Vector3.zero;
            dir[axis] = 1f;
            Func<Thing, float> at = x =>
            {
                if (to == "mid") return x.Mid[axis];
                x.Extent(dir, out float lo, out float hi);
                return to == "min" ? lo : hi;
            };
            float goal = at(things[ocis[0]]);
            int n = Edit(ocis, "pos", o => things[o].Move(dir * (goal - at(things[o]))));
            return new Dictionary<string, object> { { "moved", n }, { "with", SceneApi.DisplayName(ocis[0]) } };
        }

        private static object Space(Dictionary<string, object> a)
        {
            bool even = !a.Has("gap");
            var ocis = Movable(a, even ? 3 : 2);
            var things = ocis.Select(o => new Thing(o)).ToList();
            var dir = LineOf(things);
            if (dir == Vector3.zero)
            {
                if (even) throw new BridgeException("They're all in one place");
                dir = Vector3.right;
            }
            else things = things.OrderBy(x => Vector3.Dot(x.Mid, dir)).ToList(); // (a stable sort: ties keep the order selected)

            int count = things.Count;
            float[] lo = new float[count], hi = new float[count], by = new float[count];
            for (int i = 0; i < count; i++) things[i].Extent(dir, out lo[i], out hi[i]);
            if (!even)
            {
                float gap = Mathf.Clamp(a.GetFloat("gap"), -100f, 100f);
                int first = things.FindIndex(x => x.O == ocis[0]);
                for (int i = first + 1; i < count; i++) by[i] = hi[i - 1] + by[i - 1] + gap - lo[i];
                for (int i = first - 1; i >= 0; i--) by[i] = lo[i + 1] + by[i + 1] - gap - hi[i];
            }
            else if (things.All(x => x.Shape != null && !(x.O is OCIChar)))
            {
                // the same gap between each
                float sizes = 0f;
                for (int i = 1; i < count - 1; i++) sizes += hi[i] - lo[i];
                float gap = (lo[count - 1] - hi[0] - sizes) / (count - 1);
                for (int i = 1; i < count - 1; i++) by[i] = hi[i - 1] + by[i - 1] + gap - lo[i];
            }
            else
            {
                // people, lights and cameras: the same distance from one middle to the next
                float from = Vector3.Dot(things[0].Mid, dir), to = Vector3.Dot(things[count - 1].Mid, dir);
                for (int i = 1; i < count - 1; i++) by[i] = Mathf.Lerp(from, to, i / (float)(count - 1)) - Vector3.Dot(things[i].Mid, dir);
            }
            int n = Edit(things.Select(x => x.O).ToList(), "pos", o =>
            {
                int i = things.FindIndex(x => x.O == o);
                return things[i].Move(dir * by[i]);
            });
            return new Dictionary<string, object> { { "moved", n } };
        }

        /// <summary>
        /// The way a row runs: level, between the two furthest apart, so nothing leaves the floor; straight up for a
        /// stack. Zero when they're all in one place.
        /// </summary>
        private static Vector3 LineOf(List<Thing> things)
        {
            float far = 0f, low = float.MaxValue, high = float.MinValue;
            var dir = Vector3.zero;
            for (int i = 0; i < things.Count; i++)
            {
                low = Mathf.Min(low, things[i].Mid.y);
                high = Mathf.Max(high, things[i].Mid.y);
                for (int j = i + 1; j < things.Count; j++)
                {
                    var d = things[j].Mid - things[i].Mid;
                    d.y = 0f;
                    if (d.magnitude <= far) continue;
                    far = d.magnitude;
                    dir = d;
                }
            }
            if (Mathf.Max(far, high - low) < 0.01f) return Vector3.zero;
            return far < (high - low) * 0.25f ? Vector3.up : dir.normalized;
        }

        private static List<object> V(Vector3 v) => new List<object> { (double)v.x, (double)v.y, (double)v.z };

        private static Vector3? Read(Dictionary<string, object> a, string key)
        {
            var l = a.GetList(key);
            return l.Count < 3 ? (Vector3?)null : new Vector3(Convert.ToSingle(l[0]), Convert.ToSingle(l[1]), Convert.ToSingle(l[2]));
        }

        private static object Copy(Dictionary<string, object> a)
        {
            var o = SceneApi.FindOci(a.GetInt("id", -1)) ?? throw new BridgeException("Select an object first");
            var g = o.guideObject;
            var t = g?.transformTarget ?? throw new BridgeException("That object has no place");
            return new Dictionary<string, object>
            {
                { "name", SceneApi.DisplayName(o) },
                { "pos", g.enablePos ? V(t.position) : null },
                { "rot", g.enableRot ? V(t.rotation.eulerAngles) : null },
                { "scale", g.enableScale ? V(g.changeAmount.scale) : null },
            };
        }

        private static object Paste(Dictionary<string, object> a)
        {
            Vector3? pos = Read(a, "pos"), rot = Read(a, "rot"), scale = Read(a, "scale");
            var keys = new List<string>();
            if (pos != null) keys.Add("pos");
            if (rot != null) keys.Add("rot");
            if (scale != null) keys.Add("scale");
            if (keys.Count == 0) throw new BridgeException("Copy an object first");
            // a folder before what's in it, so both end up in the copied place
            var ocis = Chosen(a).OrderBy(o => Depth(o.guideObject.transformTarget)).ToList();
            if (ocis.Count == 0) throw new BridgeException("Select an object first");
            int n = Edit(ocis, string.Join(",", keys.ToArray()), o =>
            {
                var g = o.guideObject;
                var t = g.transformTarget;
                bool did = false;
                if (scale != null && g.enableScale) { g.changeAmount.scale = scale.Value; did = true; }
                if (rot != null && g.enableRot)
                {
                    var world = Quaternion.Euler(rot.Value);
                    g.changeAmount.rot = (t.parent != null ? Quaternion.Inverse(t.parent.rotation) * world : world).eulerAngles;
                    did = true;
                }
                if (pos != null && g.enablePos) { MoveTo(o, pos.Value); did = true; }
                return did;
            });
            return new Dictionary<string, object> { { "changed", n } };
        }

        private static int Depth(Transform t)
        {
            int n = 0;
            for (; t != null; t = t.parent) n++;
            return n;
        }
    }
}
