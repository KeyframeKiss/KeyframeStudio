using System;
using System.Collections.Generic;
using System.Linq;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The shape editor's Select mode: pick points of one part (a click, a box), widen the pick with a soft falloff, then
    /// move it with handles in Studio's view or turn / scale / move it by numbers from the app; faces fully inside the
    /// pick can be hidden. Every change goes into the active layer like a brush stroke (mirror and clothes-follow too).
    /// </summary>
    internal sealed partial class ShapeApi
    {
        private Part _selPart;
        private readonly HashSet<int> _sel = new HashSet<int>();
        private readonly HashSet<int> _selFaces = new HashSet<int>(); // Faces pick: the faces (their points are in _sel)
        private float[] _selW;          // each vertex's share of a move (soft selection), worked out when needed
        private float _selWSoft = -1f;
        private bool _boxing;
        private Vector2 _boxFrom;
        private Aim _pressAim;
        private int _handleHot = -1;    // 0, 1, 2: an axis arrow · 3: the middle (free move)

        private sealed class Transforming
        {
            public Part Part;
            public Layer Layer;
            public float Scale;
            public CharaShape Before;
            public Dictionary<int, Vector3> From = new Dictionary<int, Vector3>();   // each moved vertex's offset before
            public Dictionary<int, Vector3> StartPos = new Dictionary<int, Vector3>(); // where it was (posed)
            public float[] W;
            public Vector3 Center;
            public int Axis = -1;
            public Plane Plane;
            public Vector3 Grab;
            public string Key;
        }

        private Transforming _tf;

        private bool SelectBlocks => Set.Mode == "select" && (_boxing || _tf != null || _handleHot >= 0 || _hover != null || (!_simMouse.HasValue && ShiftKey));

        /// <summary>The picked points' part is the one read now, of the one being sculpted (not read again since).</summary>
        private bool SelLive => Live(_selPart) && _selPart.Cha == _cha;

        /// <summary>
        /// The picked points' part, made sure of: still the one read for its renderer, of the one being sculpted (read
        /// again now if it's out of date — subdivided, reloaded — which drops the pick). Null: nothing picked.
        /// </summary>
        private Part SelPartNow()
        {
            var p = _selPart;
            if (p == null) return null;
            Part now = null;
            if (p.Cha == _cha && p.Renderer != null)
                try { now = PartOf(p.Cha, p.Renderer); }
                catch { /* unreadable now */ }
            if (now == p && _selPart == p) return p;
            if (_selPart != null) { ClearSelection(); SendSelection(); }
            return null;
        }

        /// <summary>Nothing picked (its part was read again, or another character is being sculpted).</summary>
        private void ClearSelection()
        {
            _sel.Clear();
            _selFaces.Clear();
            _selPart = null;
            _selW = null;
        }

        /// <summary>The one being sculpted: another one's pick (and a move of it) doesn't carry over.</summary>
        private void SetCha(Component cha)
        {
            if (_cha == cha) return;
            if (_tf != null) EndTransform(true);
            if (_selPart != null) { ClearSelection(); SendSelection(); }
            _cha = cha;
        }

        // ------------------------------------------------------------------ picking

        private void Pick(Part p, IEnumerable<int> vertices, int how /* 0 replace, 1 add, -1 remove */)
        {
            _selFaces.Clear();
            if (p != _selPart) { _sel.Clear(); _selPart = p; }
            else if (how == 0) _sel.Clear();
            Topology(p);
            foreach (int v in vertices)
                foreach (int j in p.Group[p.Weld[v]] ?? new List<int> { v })
                {
                    if (how < 0) _sel.Remove(j);
                    else _sel.Add(j);
                }
            _selW = null;
            SendSelection();
        }

        private void SendSelection() => StudioBridgePlugin.Instance?.Broadcast("shape.selection", SelectionOut());

        /// <summary>Faces picked (Faces mode): the faces, and their points for moving.</summary>
        private void PickFaces(Part p, IEnumerable<int> faces, int how)
        {
            if (p != _selPart) { _sel.Clear(); _selFaces.Clear(); _selPart = p; }
            else if (how == 0) _selFaces.Clear();
            foreach (int f in faces)
            {
                if (f < 0 || f * 3 + 2 >= p.Tris.Length) continue;
                if (how < 0) _selFaces.Remove(f);
                else _selFaces.Add(f);
            }
            PointsOfFaces(p);
            SendSelection();
        }

        /// <summary>The picked faces' points (with their seam twins) as the points a move takes.</summary>
        private void PointsOfFaces(Part p)
        {
            Topology(p);
            _sel.Clear();
            foreach (int f in _selFaces)
                for (int e = 0; e < 3; e++)
                {
                    int v = p.Tris[f * 3 + e];
                    foreach (int j in p.Group[p.Weld[v]] ?? new List<int> { v }) _sel.Add(j);
                }
            _selW = null;
        }

        /// <summary>Points to faces (switching to Faces): the faces whose three points are all picked.</summary>
        private void FacesOfPoints()
        {
            var p = _selPart;
            _selFaces.Clear();
            if (p == null) return;
            for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                if (_sel.Contains(p.Tris[t]) && _sel.Contains(p.Tris[t + 1]) && _sel.Contains(p.Tris[t + 2])) _selFaces.Add(t / 3);
            PointsOfFaces(p);
        }

        /// <summary>Faces: grow by every face touching the pick, or shrink by the faces on its edge.</summary>
        private void GrowFaces(bool grow)
        {
            var p = _selPart;
            if (p == null || _selFaces.Count == 0) return;
            Topology(p);
            if (grow)
            {
                var add = new HashSet<int>();
                foreach (int f in _selFaces)
                    for (int e = 0; e < 3; e++)
                        foreach (int t in p.TrisOf[p.Weld[p.Tris[f * 3 + e]]] ?? new List<int>()) add.Add(t / 3);
                foreach (int f in add) _selFaces.Add(f);
            }
            else
            {
                var drop = new List<int>();
                foreach (int f in _selFaces)
                {
                    bool edge = false;
                    for (int e = 0; e < 3 && !edge; e++)
                        foreach (int t in p.TrisOf[p.Weld[p.Tris[f * 3 + e]]] ?? new List<int>())
                            if (!_selFaces.Contains(t / 3)) { edge = true; break; }
                    if (edge) drop.Add(f);
                }
                foreach (int f in drop) _selFaces.Remove(f);
            }
            PointsOfFaces(p);
            SendSelection();
        }

        /// <summary>Each vertex's share of a move: 1 for the picked, fading to 0 at the soft distance from them.</summary>
        private float[] SoftWeights()
        {
            var p = _selPart;
            if (p == null) return null;
            if (_selW != null && _selWSoft == Set.Soft && _selW.Length == p.Base.Length) return _selW;
            Pose(p);
            var w = new float[p.Base.Length];
            foreach (int i in _sel) w[i] = 1f;
            float r = Set.Soft;
            if (r > 1e-4f && _sel.Count > 0)
            {
                var grid = new Dictionary<long, List<int>>();
                foreach (int i in _sel)
                {
                    long k = Key(p.Posed[i], r);
                    if (!grid.TryGetValue(k, out var l)) grid[k] = l = new List<int>();
                    l.Add(i);
                }
                for (int i = 0; i < w.Length; i++)
                {
                    if (w[i] >= 1f) continue;
                    float best = r * r;
                    var q = p.Posed[i];
                    for (int dx = -1; dx <= 1; dx++)
                        for (int dy = -1; dy <= 1; dy++)
                            for (int dz = -1; dz <= 1; dz++)
                            {
                                if (!grid.TryGetValue(Key(q + new Vector3(dx, dy, dz) * r, r), out var l)) continue;
                                foreach (int j in l) { float d = (p.Posed[j] - q).sqrMagnitude; if (d < best) best = d; }
                            }
                    if (best >= r * r) continue;
                    w[i] = Fall(Mathf.Sqrt(best) / r);
                }
            }
            _selWSoft = Set.Soft;
            return _selW = w;
        }

        private Vector3 SelCenter()
        {
            var p = _selPart;
            Pose(p);
            var c = Vector3.zero;
            foreach (int i in _sel) c += p.Posed[i];
            return _sel.Count > 0 ? c / _sel.Count : Vector3.zero;
        }

        private void Grow(bool grow)
        {
            var p = _selPart;
            if (p == null || _sel.Count == 0) return;
            Topology(p);
            var roots = new HashSet<int>(_sel.Select(i => p.Weld[i]));
            var next = new HashSet<int>(roots);
            if (grow) foreach (int r in roots) foreach (int j in p.Near[r]) next.Add(j);
            else foreach (int r in roots) if (p.Near[r].Any(j => !roots.Contains(j))) next.Remove(r);
            _sel.Clear();
            foreach (int r in next) foreach (int j in p.Group[r] ?? new List<int> { r }) _sel.Add(j);
            _selW = null;
            SendSelection();
        }

        // ------------------------------------------------------------------ in Studio's view

        private const float ArrowPx = 70f;

        private static Vector3 AxisDir(int k) => k == 0 ? Vector3.right : k == 1 ? Vector3.up : Vector3.forward;

        private void SelectStep(Camera cam, Ray ray, Vector2 m, bool overUi)
        {
            if (_tf != null && _tf.Axis >= 0)
            {
                if (!Held || !Live(_tf.Part)) { EndTransform(true); return; }
                Vector3 move;
                if (_tf.Axis >= 0 && _tf.Axis < 3)
                {
                    // the closest point on the axis line to the mouse ray
                    var a = AxisDir(_tf.Axis);
                    var w0 = _tf.Center - ray.origin;
                    float b = Vector3.Dot(a, ray.direction), d = Vector3.Dot(a, w0), e = Vector3.Dot(ray.direction, w0);
                    float den = 1f - b * b;
                    if (Mathf.Abs(den) < 1e-5f) return;
                    float s = (b * e - d) / den;
                    move = a * (s - Vector3.Dot(_tf.Grab - _tf.Center, a));
                }
                else
                {
                    if (!_tf.Plane.Raycast(ray, out float dd)) return;
                    move = ray.GetPoint(dd) - _tf.Grab;
                }
                ApplyTransform(_tf, p => p + move);
                return;
            }
            if (!_simMouse.HasValue && !Typing())
            {
                bool faces = Set.Pick == "faces";
                if (Repeat(KeyCode.Equals) || Repeat(KeyCode.KeypadPlus)) { if (faces) GrowFaces(true); else Grow(true); }
                if (Repeat(KeyCode.Minus) || Repeat(KeyCode.KeypadMinus)) { if (faces) GrowFaces(false); else Grow(false); }
            }
            bool moved = (m - _lastMouse).sqrMagnitude > 0.25f || cam.transform.position != _lastCamPos || cam.transform.rotation != _lastCamRot;
            if (overUi) { _hover = null; _handleHot = -1; }
            else if (!_boxing && (moved || Time.unscaledTime >= _nextHover || Pressed))
            {
                _lastMouse = m;
                _lastCamPos = cam.transform.position;
                _lastCamRot = cam.transform.rotation;
                _nextHover = Time.unscaledTime + 0.25f;
                _handleHot = HandleAt(cam, m);
                _hover = _handleHot >= 0 ? null : AimAtAny(ray);
            }
            if (Pressed && !overUi)
            {
                if (_handleHot >= 0) { BeginTransform(cam, ray, _handleHot); return; }
                if (_hover != null || (_simMouse.HasValue ? _simShift : ShiftKey))
                {
                    _boxing = true;
                    _boxFrom = m;
                    _pressAim = _hover;
                }
                return;
            }
            if (_boxing && !Held)
            {
                _boxing = false;
                bool shift = _simMouse.HasValue ? _simShift : ShiftKey, ctrl = _simMouse.HasValue ? _simCtrl : CtrlKey;
                int how = ctrl ? -1 : shift ? 1 : 0;
                if ((m - _boxFrom).magnitude < 4f)
                {
                    if (_pressAim != null && Set.Pick == "faces" && _pressAim.Face >= 0) { SetCha(_pressAim.Part.Cha); PickFaces(_pressAim.Part, new[] { _pressAim.Face }, how); }
                    else if (_pressAim != null && _pressAim.Vertex >= 0) { SetCha(_pressAim.Part.Cha); Pick(_pressAim.Part, new[] { _pressAim.Vertex }, how); }
                    else if (how == 0) { _sel.Clear(); _selFaces.Clear(); _selW = null; SendSelection(); }
                    return;
                }
                var p = _pressAim?.Part ?? (SelLive ? _selPart : null) ?? (Set.Part != null ? Parts.Values.FirstOrDefault(x => x.Cha == _cha && x.Renderer != null && PathOf(_cha, x.Renderer) == Set.Part) : null);
                if (p == null) return;
                Pose(p);
                var rect = Rect.MinMaxRect(Mathf.Min(_boxFrom.x, m.x), Mathf.Min(_boxFrom.y, m.y), Mathf.Max(_boxFrom.x, m.x), Mathf.Max(_boxFrom.y, m.y));
                var eye = cam.transform.position;
                if (Set.Pick == "faces")
                {
                    // faces whose middle is in the box, facing the camera
                    var fin = new List<int>();
                    for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                    {
                        Vector3 a = p.Posed[p.Tris[t]], b = p.Posed[p.Tris[t + 1]], c = p.Posed[p.Tris[t + 2]];
                        var mid = (a + b + c) / 3f;
                        var sp = cam.WorldToScreenPoint(mid);
                        if (sp.z <= 0f || !rect.Contains(new Vector2(sp.x, sp.y))) continue;
                        if (Vector3.Dot(Vector3.Cross(b - a, c - a), eye - mid) < 0f) continue;
                        fin.Add(t / 3);
                    }
                    PickFaces(p, fin, how);
                    return;
                }
                var inside = new List<int>();
                for (int i = 0; i < p.Posed.Length; i++)
                {
                    var sp = cam.WorldToScreenPoint(p.Posed[i]);
                    if (sp.z <= 0f || !rect.Contains(new Vector2(sp.x, sp.y))) continue;
                    // only the side facing the camera
                    if (p.BaseNormals != null && Vector3.Dot(p.Skinning[i].MultiplyVector(p.BaseNormals[i]), eye - p.Posed[i]) < 0f) continue;
                    inside.Add(i);
                }
                Pick(p, inside, how);
            }
        }

        /// <summary>Which handle is under the pointer (-1: none).</summary>
        private int HandleAt(Camera cam, Vector2 m)
        {
            if (_selPart == null || _sel.Count == 0 || _selPart.Renderer == null) return -1;
            var c = SelCenter();
            var sc = cam.WorldToScreenPoint(c);
            if (sc.z <= 0f) return -1;
            var c2 = new Vector2(sc.x, sc.y);
            if ((m - c2).magnitude < 9f) return 3;
            for (int k = 0; k < 3; k++)
            {
                var end = ArrowEnd(cam, c, k);
                if (DistToSeg(m, c2, end) < 7f) return k;
            }
            return -1;
        }

        private static Vector2 ArrowEnd(Camera cam, Vector3 c, int k)
        {
            var sc = cam.WorldToScreenPoint(c);
            var se = cam.WorldToScreenPoint(c + AxisDir(k) * 0.05f);
            var dir = new Vector2(se.x - sc.x, se.y - sc.y);
            if (dir.sqrMagnitude < 1e-4f) dir = Vector2.right;
            return new Vector2(sc.x, sc.y) + dir.normalized * ArrowPx;
        }

        private static float DistToSeg(Vector2 p, Vector2 a, Vector2 b)
        {
            var ab = b - a;
            float t = Mathf.Clamp01(Vector2.Dot(p - a, ab) / Mathf.Max(ab.sqrMagnitude, 1e-4f));
            return (p - (a + ab * t)).magnitude;
        }

        // ------------------------------------------------------------------ moving the picked points

        private Transforming StartMove(string key)
        {
            var p = SelPartNow();
            if (p == null || _sel.Count == 0) throw new BridgeException("Pick some points first");
            var before = Snap(_cha);
            var layer = Target(_cha, out float scale, out string why) ?? throw new BridgeException(why);
            if (Set.Follow && p.Kind == "body") FollowersOf(p);
            Pose(p);
            var t = new Transforming { Part = p, Layer = layer, Scale = scale, Before = before, W = SoftWeights(), Center = SelCenter(), Key = key };
            var delta = DeltaOf(p, layer.Id, false);
            for (int i = 0; i < t.W.Length; i++)
            {
                if (t.W[i] <= 0f) continue;
                t.From[i] = delta[i];
                t.StartPos[i] = p.Posed[i];
            }
            return t;
        }

        private void BeginTransform(Camera cam, Ray ray, int handle)
        {
            try { _tf = StartMove(null); }
            catch (BridgeException e) { Notice(e.Message); return; }
            _tf.Axis = handle;
            _tf.Plane = new Plane(-cam.transform.forward, _tf.Center);
            if (handle == 3) { _tf.Plane.Raycast(ray, out float d); _tf.Grab = ray.GetPoint(d); }
            else
            {
                var a = AxisDir(handle);
                var w0 = _tf.Center - ray.origin;
                float b = Vector3.Dot(a, ray.direction), dd = Vector3.Dot(a, w0), e = Vector3.Dot(ray.direction, w0);
                float den = 1f - b * b;
                float s = Mathf.Abs(den) < 1e-5f ? 0f : (b * e - dd) / den;
                _tf.Grab = _tf.Center + a * s;
            }
        }

        /// <summary>Each picked point to where f puts it (from where it was when the move began), by its share.</summary>
        private void ApplyTransform(Transforming t, Func<Vector3, Vector3> f)
        {
            var p = t.Part;
            Pose(p);
            var delta = DeltaOf(p, t.Layer.Id, false);
            var mask = MaskOf(p);
            var changed = new HashSet<int>();
            foreach (var kv in t.StartPos)
            {
                int i = kv.Key;
                var dw = (f(kv.Value) - kv.Value) * t.W[i] * (mask != null ? 1f - mask[i] : 1f);
                delta[i] = t.From[i] + p.Skinning[i].inverse.MultiplyVector(dw) * t.Scale;
                changed.Add(i);
            }
            if (Set.Mirror) MirrorChanged(p, delta, changed);
            Changed(p, t.Layer.Id, changed, Set.Follow);
        }

        private void EndTransform(bool keep)
        {
            var t = _tf;
            _tf = null;
            if (t == null) return;
            if (!keep) { Put(_cha, t.Before); return; }
            Push(_cha, t.Before, "Move points", t.Key);
            Changed(_cha);
        }

        // ------------------------------------------------------------------ commands

        /// <summary>
        /// {id, op: sphere {path, at, radius, add?, remove?} · all {path} · none · invert · grow · shrink} → {path, count}.
        /// </summary>
        private object SelectCommand(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            SetCha(cha);
            if (_selPart != null && !SelLive) ClearSelection(); // its part was read again
            string op = a.GetString("op") ?? "";
            Part PartArg()
            {
                string path = a.GetString("path") ?? (_selPart != null ? PathOf(cha, _selPart.Renderer) : null);
                var r = Renderers(cha).FirstOrDefault(x => PathOf(cha, x) == path) ?? throw new BridgeException("No such part");
                return PartOf(cha, r);
            }
            switch (op)
            {
                case "sphere":
                    {
                        var p = PartArg();
                        Pose(p);
                        var at = V3(a, "at");
                        float r2 = Mathf.Pow(a.GetFloat("radius", 0.03f), 2);
                        if (Set.Pick == "faces")
                        {
                            var fin = new List<int>();
                            for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                                if (((p.Posed[p.Tris[t]] + p.Posed[p.Tris[t + 1]] + p.Posed[p.Tris[t + 2]]) / 3f - at).sqrMagnitude < r2) fin.Add(t / 3);
                            PickFaces(p, fin, a.GetBool("remove") ? -1 : a.GetBool("add") ? 1 : 0);
                            break;
                        }
                        var inside = Enumerable.Range(0, p.Posed.Length).Where(i => (p.Posed[i] - at).sqrMagnitude < r2).ToList();
                        Pick(p, inside, a.GetBool("remove") ? -1 : a.GetBool("add") ? 1 : 0);
                        break;
                    }
                case "all":
                    {
                        var p = PartArg();
                        if (Set.Pick == "faces") PickFaces(p, Enumerable.Range(0, p.Tris.Length / 3), 0);
                        else Pick(p, Enumerable.Range(0, p.Base.Length), 0);
                        break;
                    }
                case "none": _sel.Clear(); _selFaces.Clear(); _selW = null; SendSelection(); break;
                case "invert":
                    {
                        var p = PartArg();
                        if (Set.Pick == "faces")
                        {
                            var keepF = new HashSet<int>(_selFaces);
                            PickFaces(p, Enumerable.Range(0, p.Tris.Length / 3).Where(f => !keepF.Contains(f)), 0);
                            break;
                        }
                        var keep = new HashSet<int>(_sel);
                        Pick(p, Enumerable.Range(0, p.Base.Length).Where(i => !keep.Contains(i)), 0);
                        break;
                    }
                case "grow": if (Set.Pick == "faces") GrowFaces(true); else Grow(true); break;
                case "shrink": if (Set.Pick == "faces") GrowFaces(false); else Grow(false); break;
                default: throw new BridgeException("Unknown selection action");
            }
            return SelectionOut();
        }

        private Dictionary<string, object> SelectionOut() => new Dictionary<string, object>
        {
            { "path", _selPart != null && _selPart.Renderer != null ? PathOf(_selPart.Cha, _selPart.Renderer) : null }, { "count", _sel.Count },
            { "faces", _selFaces.Count }, { "pick", Set.Pick },
        };

        /// <summary>
        /// The picked points moved by numbers: {id, move?:[x,y,z], turn?:{axis: 0|1|2, angle}, scale?, drag?, end?} — each
        /// from where they were when this drag began (so a slider's drag is one move); end: done (one undo step).
        /// </summary>
        private object TransformCommand(Dictionary<string, object> a)
        {
            ChaOf(a);
            string key = a.GetString("drag") ?? "cmd-" + Time.frameCount;
            if (_tf != null && (_tf.Key != key || !Live(_tf.Part))) EndTransform(true);
            if (_tf == null) _tf = StartMove(key);
            var t = _tf;
            var move = a.Has("move") ? V3(a, "move") : Vector3.zero;
            Quaternion turn = Quaternion.identity;
            if (a.Has("turn") && a["turn"] is Dictionary<string, object> tu) turn = Quaternion.AngleAxis(tu.GetFloat("angle"), AxisDir(Mathf.Clamp(tu.GetInt("axis"), 0, 2)));
            float scale = a.Has("scale") ? a.GetFloat("scale") : 1f;
            var c = t.Center;
            ApplyTransform(t, p => c + turn * ((p - c) * scale) + move);
            if (a.GetBool("end") || !a.Has("drag")) EndTransform(true);
            return SelectionOut();
        }

        /// <summary>{id, op: hide | show}: the faces wholly inside the picked points hidden, or the part's faces all shown again. One undo step.</summary>
        private object FacesCommand(Dictionary<string, object> a)
        {
            var cha = ChaOf(a);
            // (a pick of a part read again since, or of another character, isn't this part's)
            var p = (cha == _cha ? SelPartNow() : null) ?? throw new BridgeException("Pick some points first");
            var before = Snap(cha);
            var cs = ShapeOf(cha, true);
            if (!cs.Data.TryGetValue(p.Key, out var d) || d.Vertices != p.Base.Length) cs.Data[p.Key] = d = new PartData { Vertices = p.Base.Length };
            int n = 0;
            if (a.GetString("op") == "show") { n = d.Hidden.Count; d.Hidden.Clear(); }
            else if (Set.Pick == "faces")
            {
                if (_selFaces.Count == 0) throw new BridgeException("Pick some faces first");
                foreach (int f in _selFaces) if (d.Hidden.Add(f)) n++;
                _selFaces.Clear();
                _sel.Clear();
                _selW = null;
                SendSelection();
            }
            else
            {
                if (_sel.Count == 0) throw new BridgeException("Pick some points first");
                for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                    if (_sel.Contains(p.Tris[t]) && _sel.Contains(p.Tris[t + 1]) && _sel.Contains(p.Tris[t + 2]) && d.Hidden.Add(t / 3)) n++;
            }
            Push(cha, before, a.GetString("op") == "show" ? "Show faces" : "Hide faces");
            Build(p);
            Changed(cha);
            return n;
        }

        /// <summary>The part's faces as drawn: its hidden ones left out of each submesh.</summary>
        private static void ApplyFaces(Part p)
        {
            var d = p.Data;
            var m = p.Copy;
            if (m == null) return;
            var hidden = d?.Hidden;
            if ((hidden == null || hidden.Count == 0) && !p.FacesCut) return;
            int face = 0;
            for (int s = 0; s < p.Original.subMeshCount; s++)
            {
                var tris = p.Original.GetTriangles(s);
                var keep = new List<int>(tris.Length);
                for (int t = 0; t + 2 < tris.Length; t += 3, face++)
                    if (hidden == null || !hidden.Contains(face)) { keep.Add(tris[t]); keep.Add(tris[t + 1]); keep.Add(tris[t + 2]); }
                m.SetTriangles(keep, s);
            }
            p.FacesCut = hidden != null && hidden.Count > 0;
        }

        // ------------------------------------------------------------------ drawing: the box, the handles, the picked points

        private void DrawSelect(Camera cam)
        {
            if (_boxing && _pressAim == null || _boxing && (Mouse - _boxFrom).magnitude >= 4f)
            {
                var m = Mouse;
                var col = new Color(1f, 0.62f, 0.26f, 0.9f);
                Line(_boxFrom, new Vector2(m.x, _boxFrom.y), 1.5f, col);
                Line(new Vector2(m.x, _boxFrom.y), m, 1.5f, col);
                Line(m, new Vector2(_boxFrom.x, m.y), 1.5f, col);
                Line(new Vector2(_boxFrom.x, m.y), _boxFrom, 1.5f, col);
            }
            if (_selPart != null && _sel.Count > 0 && _selPart.Renderer != null)
            {
                var c = SelCenter();
                var sc = cam.WorldToScreenPoint(c);
                if (sc.z > 0f)
                {
                    var c2 = new Vector2(sc.x, sc.y);
                    var cols = new[] { new Color(0.95f, 0.35f, 0.35f), new Color(0.45f, 0.85f, 0.4f), new Color(0.4f, 0.6f, 1f) };
                    for (int k = 0; k < 3; k++)
                    {
                        var col = cols[k];
                        if (_handleHot == k || _tf?.Axis == k) col = Color.Lerp(col, Color.white, 0.5f);
                        Line(c2, ArrowEnd(cam, c, k), _handleHot == k ? 3f : 2f, col);
                    }
                    var cc = _handleHot == 3 || _tf?.Axis == 3 ? Color.white : new Color(1f, 0.62f, 0.26f, 0.95f);
                    Line(c2 + new Vector2(-6, -6), c2 + new Vector2(6, -6), 2f, cc);
                    Line(c2 + new Vector2(6, -6), c2 + new Vector2(6, 6), 2f, cc);
                    Line(c2 + new Vector2(6, 6), c2 + new Vector2(-6, 6), 2f, cc);
                    Line(c2 + new Vector2(-6, 6), c2 + new Vector2(-6, -6), 2f, cc);
                }
            }
            if (_hover != null && _hover.Vertex >= 0 && !_boxing)
            {
                var sp = cam.WorldToScreenPoint(_hover.Part.Posed[_hover.Vertex]);
                if (sp.z > 0f)
                {
                    var s2 = new Vector2(sp.x, sp.y);
                    var col = new Color(1f, 1f, 1f, 0.9f);
                    Line(s2 + new Vector2(-4, 0), s2 + new Vector2(4, 0), 2f, col);
                    Line(s2 + new Vector2(0, -4), s2 + new Vector2(0, 4), 2f, col);
                }
            }
        }
    }
}
