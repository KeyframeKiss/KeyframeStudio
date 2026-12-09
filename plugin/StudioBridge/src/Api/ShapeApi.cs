using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;
using UnityEngine.EventSystems;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Shape editor: sculpt a character's body, hair or clothes with a brush in Studio's view, in named layers.
    ///
    /// Each edited mesh gets a private copy (other characters sharing it are untouched). A brush hit in the posed view is
    /// turned back into the mesh's rest space through each vertex's own skinning, so the change stays put in every pose.
    /// Each layer is kept as per-vertex offsets (and the normal change they make) and shown as one blend shape on the
    /// copy, so its weight — set by hand, by a joint (pose-driven) or by Timeline keys — costs nothing to change.
    /// Clothes worn over an edited spot of the body follow it, layer by layer.
    ///
    /// While the brush is on: drag on the character to sculpt (Shift: the opposite, Ctrl: smooth), [ and ] change the
    /// size; dragging anywhere else moves Studio's camera as always.
    ///
    /// ShapeLayers.cs: layers, joint drivers, Timeline tracks, commands. ShapeSave.cs: saved on the card and outfit card.
    /// </summary>
    internal sealed partial class ShapeApi : MonoBehaviour
    {
        public static ShapeApi Instance;

        // ------------------------------------------------------------------ what's saved: a character's layers and offsets

        internal sealed class Driver
        {
            /// <summary>turn: a joint's angle · move: a joint's place · clothes: a piece's state · mouth / eyes: how open (%)</summary>
            public string Kind = "turn";
            public int Slot;              // clothes: which piece (top, bottom…)
            public int States = 1;        // clothes: the states that show the layer (bit 0 on, 1 and 2 half off, 3 off)
            public int OutfitOnly = -1;   // clothes: only in this outfit (-1: any)
            public string Joint;     // the joint's transform name (cf_j_forearm01_L)
            public int Axis;         // 0, 1, 2: the stored angle it reads (Unity's local euler)
            public float Sign = 1f;  // so "more" reads the same on both sides (the pose editor's axes)
            public float Rest;       // the angle at rest
            public float From, To = 90f; // the joint's reading at weight 0 and 1
            public bool Smooth = true;
            public Driver Clone() => (Driver)MemberwiseClone();
        }

        internal sealed class Layer
        {
            public int Id;
            public string Name;
            public float Weight = 1f;
            public bool Mute, Solo;
            public Driver Driver;
            [NonSerialized] public float DriverValue = 1f; // this frame
            public Layer Clone() => new Layer { Id = Id, Name = Name, Weight = Weight, Mute = Mute, Solo = Solo, Driver = Driver?.Clone(), DriverValue = DriverValue };
        }

        /// <summary>
        /// A mask: areas kept from sculpting, painted per part. Several can be kept (each with its colour in Studio's
        /// view); the ones on protect together, each point as much as its strongest mask there.
        /// </summary>
        internal sealed class MaskLayer
        {
            public int Id;
            public string Name;
            public Color32 Color = new Color32(90, 140, 255, 255);
            public float Strength = 1f; // how firmly it protects (1: fully)
            public bool On = true;      // protects
            public bool Shown = true;   // tinted in Studio's view
            public MaskLayer Clone() => (MaskLayer)MemberwiseClone();
        }

        /// <summary>The colours new masks take, in turn.</summary>
        internal static readonly Color32[] MaskColors =
        {
            new Color32(90, 140, 255, 255), new Color32(80, 210, 140, 255), new Color32(225, 92, 255, 255),
            new Color32(255, 216, 74, 255), new Color32(63, 214, 224, 255), new Color32(255, 90, 110, 255),
        };

        private static int _maskStamps;
        private static int NewMaskStamp() => ++_maskStamps;

        /// <summary>One mesh's offsets, per layer (rest space). Normals' changes are worked out, not saved.</summary>
        internal sealed class PartData
        {
            public int Vertices;
            public Dictionary<int, Vector3[]> Delta = new Dictionary<int, Vector3[]>();
            public Dictionary<int, Vector3[]> Follow = new Dictionary<int, Vector3[]>();
            public Dictionary<int, Vector3[]> NormalD = new Dictionary<int, Vector3[]>();
            public HashSet<int> Hidden = new HashSet<int>(); // faces left out (by their order in the mesh)
            public int Subdiv;            // levels of subdivision (0: the game's own points)
            public Dictionary<int, float[]> Masks = new Dictionary<int, float[]>(); // per mask: how protected each point is (1: not touched)
            public bool SubSmooth = true; // new points follow the surface's curve
            public Dictionary<int, WetMap> Wets = new Dictionary<int, WetMap>(); // per liquid: how wet, a texture over the part
            public Dictionary<int, float[]> WetsOld = new Dictionary<int, float[]>(); // loaded from before textures: per point, made a texture when the part is read
            [NonSerialized] public long WetKey = -1;
            [NonSerialized] public double WetPct;
            // worked out from Masks (see MaskOf / TintOf), not saved
            [NonSerialized] public float[] Mask;
            [NonSerialized] public float[] TintA;
            [NonSerialized] public Color[] TintC;
            [NonSerialized] public int MaskStamp = -1, TintStamp = -1;
            public PartData Clone()
            {
                var o = new PartData { Vertices = Vertices };
                foreach (var kv in Delta) o.Delta[kv.Key] = (Vector3[])kv.Value.Clone();
                foreach (var kv in Follow) o.Follow[kv.Key] = (Vector3[])kv.Value.Clone();
                foreach (var kv in NormalD) o.NormalD[kv.Key] = (Vector3[])kv.Value.Clone();
                o.Hidden = new HashSet<int>(Hidden);
                o.Subdiv = Subdiv;
                o.SubSmooth = SubSmooth;
                foreach (var kv in Masks) o.Masks[kv.Key] = (float[])kv.Value.Clone();
                // the textures are shared until either side changes one (see WetMapOf)
                foreach (var kv in Wets) { if (kv.Value == null) continue; kv.Value.Frozen = true; o.Wets[kv.Key] = kv.Value; }
                foreach (var kv in WetsOld) o.WetsOld[kv.Key] = (float[])kv.Value.Clone();
                return o;
            }
            public bool Any() => Delta.Values.Any(NonZero) || Follow.Values.Any(NonZero) || Hidden.Count > 0 || Subdiv > 0;
            public bool AnyMask() => Masks.Values.Any(m => m != null && m.Any(x => x > 0f));
            public bool AnyWet() => Wets.Values.Any(w => w != null && w.Any()) || WetsOld.Values.Any(w => w != null && w.Any(x => x > 0f));
            /// <summary>Points masked by any mask (more than a trace).</summary>
            public int MaskedCount() => Masks.Count == 0 ? 0 : Enumerable.Range(0, Vertices).Count(i => Masks.Values.Any(m => m != null && i < m.Length && m[i] > 0.01f));
        }

        private static bool NonZero(Vector3[] a) => a != null && a.Any(v => v.sqrMagnitude > 1e-14f);

        /// <summary>A character's sculpting: its layers and each mesh's offsets (by the mesh's key, see KeyOf).</summary>
        internal sealed class CharaShape
        {
            public Component Cha; // the owner: a character (ChaControl), a studio item's root, or the map's root
            public List<Layer> Layers = new List<Layer>();
            public int Active = -1, NextId = 1;
            public List<MaskLayer> Masks = new List<MaskLayer>();
            public int MaskActive = -1, NextMask = 1;
            public List<WetLayer> WetLayers = new List<WetLayer>();
            public int WetActive = -1, NextWet = 1;
            public List<Drip> Drips = new List<Drip>();
            public int NextDrip = 1;
            public float DripRun = 1f;      // how far the drips have run (keyable)
            public bool DripFlow = true;    // each drip runs down over the timeline from when it was placed
            public float DripLength = 0.08f, DripWidth = 0.005f; // the next drips' size (each varied a little)
            public int MaskStamp = NewMaskStamp(); // changes whenever a mask does (its worked-out sums go stale)
            public Dictionary<string, PartData> Data = new Dictionary<string, PartData>();
            public bool Bind = true; // offsets waiting to go on the meshes (loaded, or a mesh was replaced)
            public Dictionary<string, Transform> Joints; // found by name (null: not there, see JointOf)
            public float JointsRetry;
            public Layer LayerOf(int id) => Layers.FirstOrDefault(l => l.Id == id);
            public MaskLayer MaskLayerOf(int id) => Masks.FirstOrDefault(m => m.Id == id);
            public void MasksChanged() => MaskStamp = NewMaskStamp();
            public CharaShape CloneState()
            {
                var o = new CharaShape { Cha = Cha, Active = Active, NextId = NextId, MaskActive = MaskActive, NextMask = NextMask, WetActive = WetActive, NextWet = NextWet, NextDrip = NextDrip, DripRun = DripRun, DripFlow = DripFlow, DripLength = DripLength, DripWidth = DripWidth };
                o.WetLayers = WetLayers.Select(l => l.Clone()).ToList();
                o.Drips = Drips.Select(d => d.Clone()).ToList();
                o.Masks = Masks.Select(m => m.Clone()).ToList();
                o.Layers = Layers.Select(l => l.Clone()).ToList();
                foreach (var kv in Data) o.Data[kv.Key] = kv.Value.Clone();
                return o;
            }
        }

        internal static readonly Dictionary<Component, CharaShape> Shapes = new Dictionary<Component, CharaShape>();

        internal static CharaShape ShapeOf(Component cha, bool make)
        {
            if (cha == null) return null;
            if (Shapes.TryGetValue(cha, out var s)) return s;
            if (!make) return null;
            return Shapes[cha] = new CharaShape { Cha = cha };
        }

        // ------------------------------------------------------------------ the parts (meshes) as they are now

        private sealed class Part
        {
            public ObjectCtrlInfo Chara;
            public Component Cha; // the owner: a character (ChaControl), a studio item's root, or the map's root
            public Renderer Renderer;
            public SkinnedMeshRenderer Skin; // null: a plain mesh (its offsets go straight into the vertices)
            public string Kind, Key;
            public Mesh Original, Copy;
            public Vector3[] Base, BaseNormals, Work;
            public BoneWeight[] Weights;
            public Matrix4x4[] Bind;
            public int[] Tris;
            // the mesh's own blend shapes (kept when ours are rebuilt)
            public List<KeyValuePair<string, List<KeyValuePair<float, Vector3[][]>>>> OwnShapes;
            public Dictionary<int, int> ShapeIndex = new Dictionary<int, int>(); // layer → blend shape
            public float[] PlainWeights; // a plain mesh: the layer weights its vertices were last written with
            public bool FacesCut;        // some of its faces are left out on the copy
            public Mesh Game;            // subdivided: the game's own mesh (Original is the finer one)
            public int Level;            // its subdivision level
            // topology, built on first use: the same point split for texture seams counts as one
            public int[] Weld;
            public List<int>[] Group;
            public List<int>[] TrisOf;
            public List<int>[] Near;
            public Vector3[] BaseCalc;
            public int[] Mirror;
            public int[] Edges; // the wireframe: each edge once, as vertex pairs
            // posed, refreshed per stroke step
            public Vector3[] Posed;
            public Matrix4x4[] Skinning;
            public int PosedFrame = -1;
            public PartData Data => Shapes.TryGetValue(Cha, out var s) && s.Data.TryGetValue(Key, out var d) && d.Vertices == Base.Length ? d : null;
            public CharaShape Shape => ShapeOf(Cha, false);
        }

        private static readonly Dictionary<Renderer, Part> Parts = new Dictionary<Renderer, Part>();

        private static string Kind(Component owner, Transform t)
        {
            if (!(owner is ChaControl cha)) return owner is Transform && owner == MapRoot ? "map" : "item";
            bool Under(GameObject g) => g != null && t.IsChildOf(g.transform);
            bool UnderAny(GameObject[] gs) => gs != null && gs.Any(Under);
            if (UnderAny(cha.objHair)) return "hair";
            if (UnderAny(cha.objClothes)) return "clothes";
            if (UnderAny(cha.objAccessory)) return "accessory";
            if (Under(cha.objHead)) return "head";
            if (Under(cha.objBody)) return "body";
            return "other";
        }

        private static string PathOf(Component cha, Renderer r)
        {
            var root = cha.transform;
            var parts = new List<string>();
            for (var t = r.transform; t != null && t != root; t = t.parent) parts.Add(t.name);
            parts.Reverse();
            return string.Join("/", parts.ToArray());
        }

        /// <summary>
        /// How a mesh's offsets are filed: by its path under the character; clothes also by the outfit worn (each of a
        /// character's outfits has its own clothes, and their own sculpting).
        /// </summary>
        private static string KeyOf(Component owner, Renderer r, string kind) =>
            (kind == "clothes" || kind == "accessory") && owner is ChaControl cha ? "outfit" + cha.fileStatus.coordinateType + ":" + PathOf(owner, r) : PathOf(owner, r);

        private static Mesh MeshOf(Renderer r) => r is SkinnedMeshRenderer s ? s.sharedMesh : r.GetComponent<MeshFilter>()?.sharedMesh;

        private static bool Readable(Mesh m)
        {
            try { return m != null && m.vertexCount > 0 && m.vertices.Length == m.vertexCount; }
            catch { return false; }
        }

        private static bool Shown(Renderer r) => r != null && r.enabled && r.gameObject.activeInHierarchy;

        /// <summary>
        /// What the brush works on: the body's own skin mesh (not its shadow caster, silhouette and the like), hair and
        /// clothes. The face has its own editor; accessories later.
        /// </summary>
        private static bool Sculptable(Renderer r, string kind) =>
            kind == "hair" || kind == "clothes" || kind == "accessory" || kind == "item" || kind == "map" || kind == "body" && r.name.StartsWith("o_body", StringComparison.OrdinalIgnoreCase);

        // (meshes Unity merged for drawing — a map's static batches — can't be told apart, so they're left out)
        private static IEnumerable<Renderer> Renderers(Component owner) =>
            owner == null ? Enumerable.Empty<Renderer>() : owner.GetComponentsInChildren<Renderer>(true).Where(r => (r is SkinnedMeshRenderer || r is MeshRenderer) && !r.isPartOfStaticBatch);

        /// <summary>The scene object an owner belongs to (a character, an item); null for the map.</summary>
        internal static ObjectCtrlInfo OciOf(Component owner)
        {
            if (owner == null) return null;
            var all = Singleton<Studio.Studio>.Instance?.dicObjectCtrl.Values;
            if (all == null) return null;
            if (owner is ChaControl cha) return all.OfType<OCIChar>().FirstOrDefault(o => o.charInfo == cha);
            return all.OfType<OCIItem>().FirstOrDefault(o => o.objectItem != null && o.objectItem.transform == owner);
        }

        /// <summary>The map's root (null: no map loaded).</summary>
        internal static Transform MapRoot
        {
            get
            {
                try { return Singleton<Map>.Instance?.mapRoot?.transform; }
                catch { return null; }
            }
        }

        /// <summary>An owner by its scene id: a character, a studio item (its root), or -2: the map.</summary>
        internal static Component OwnerOf(int id)
        {
            if (id == -2) return MapRoot;
            var oci = SceneApi.FindOci(id);
            if (oci is OCIChar c) return c.charInfo;
            if (oci is OCIItem it && it.objectItem != null) return it.objectItem.transform;
            return null;
        }

        internal static int IdOf(Component owner) => owner != null && owner == MapRoot ? -2 : OciOf(owner)?.objectInfo.dicKey ?? -1;

        /// <summary>The part for a renderer: read once; a mesh the game put on since (reload, outfit change) is read again.</summary>
        private static Part PartOf(Component cha, Renderer r)
        {
            var mesh = MeshOf(r);
            if (Parts.TryGetValue(r, out var p))
            {
                string key = KeyOf(cha, r, p.Kind);
                if ((mesh == p.Original || mesh == p.Game || (p.Copy != null && mesh == p.Copy)) && key == p.Key && p.Level == LevelOf(cha, key)) return p;
                // the game's own mesh back on before reading again
                Drop(p);
                Forget(p);
                mesh = MeshOf(r);
            }
            return Read(cha, r, mesh);
        }

        /// <summary>The subdivision level a mesh's sculpting asks for.</summary>
        private static int LevelOf(Component cha, string key) => ShapeOf(cha, false) is CharaShape cs && cs.Data.TryGetValue(key, out var d) ? d.Subdiv : 0;

        private static Part Read(Component cha, Renderer r, Mesh mesh)
        {
            if (!Readable(mesh)) throw new BridgeException("This part's mesh can't be read, so it can't be sculpted");
            string kind = Kind(cha, r.transform);
            string key = KeyOf(cha, r, kind);
            // subdivided: sculpted on the finer mesh made from the game's
            Mesh game = null;
            int level = 0;
            if (ShapeOf(cha, false) is CharaShape cs0 && cs0.Data.TryGetValue(key, out var d0) && d0.Subdiv > 0)
            {
                try
                {
                    var sd = SubdividedOf(mesh, d0.Subdiv, d0.SubSmooth);
                    game = mesh;
                    mesh = sd.Levels[d0.Subdiv];
                    level = d0.Subdiv;
                }
                catch (Exception e)
                {
                    // (it never will be: asked for no more, or it's read again and again)
                    StudioBridgePlugin.Logger.LogWarning("Couldn't subdivide " + r.name + ": " + e.Message);
                    d0.Subdiv = 0;
                }
            }
            var p = new Part
            {
                Cha = cha, Chara = OciOf(cha), Renderer = r, Skin = r as SkinnedMeshRenderer, Kind = kind, Key = key, Original = mesh, Game = game, Level = level,
                Base = mesh.vertices, BaseNormals = mesh.normals, Weights = mesh.boneWeights, Bind = mesh.bindposes, Tris = mesh.triangles,
            };
            int n = p.Base.Length;
            p.Work = new Vector3[n];
            p.Posed = new Vector3[n];
            p.Skinning = new Matrix4x4[n];
            if (p.BaseNormals == null || p.BaseNormals.Length != n) p.BaseNormals = null;
            Parts[r] = p;
            return p;
        }

        /// <summary>The part's offsets for a layer (made when first written).</summary>
        private static Vector3[] DeltaOf(Part p, int layer, bool follow)
        {
            var cs = ShapeOf(p.Cha, true);
            if (!cs.Data.TryGetValue(p.Key, out var d) || d.Vertices != p.Base.Length) cs.Data[p.Key] = d = new PartData { Vertices = p.Base.Length };
            var map = follow ? d.Follow : d.Delta;
            if (!map.TryGetValue(layer, out var a)) map[layer] = a = new Vector3[p.Base.Length];
            return a;
        }

        /// <summary>The part's own copy of its mesh, on the renderer (made on its first edit).</summary>
        private static void Own(Part p)
        {
            if (p.Copy != null)
            {
                // the game may have put its own mesh back (a reload): ours again
                if (p.Skin != null) { if (p.Skin.sharedMesh != p.Copy) p.Skin.sharedMesh = p.Copy; }
                else { var f = p.Renderer.GetComponent<MeshFilter>(); if (f != null && f.sharedMesh != p.Copy) f.sharedMesh = p.Copy; }
                return;
            }
            p.Copy = Instantiate(p.Original);
            p.Copy.name = p.Original.name + " (sculpted)";
            p.Copy.MarkDynamic();
            if (p.Skin != null) p.Skin.sharedMesh = p.Copy;
            else p.Renderer.GetComponent<MeshFilter>().sharedMesh = p.Copy;
        }

        /// <summary>Back to the game's own mesh.</summary>
        private static void Drop(Part p)
        {
            if (p.Renderer != null && p.Copy != null)
            {
                var own = p.Game ?? p.Original;
                if (p.Skin != null) { if (p.Skin.sharedMesh == p.Copy) p.Skin.sharedMesh = own; }
                else { var f = p.Renderer.GetComponent<MeshFilter>(); if (f != null && f.sharedMesh == p.Copy) f.sharedMesh = own; }
            }
            if (p.Copy != null) Destroy(p.Copy);
            p.Copy = null;
            p.ShapeIndex.Clear();
            p.PlainWeights = null;
            p.FacesCut = false;
        }

        /// <summary>
        /// Whether a part is the one read for its renderer now, at the level its sculpting asks for (not one read again
        /// since, about to be, or gone).
        /// </summary>
        private static bool Live(Part p) => p != null && p.Renderer != null && p.Cha != null && Parts.TryGetValue(p.Renderer, out var q) && q == p && p.Level == LevelOf(p.Cha, p.Key);

        /// <summary>
        /// A part no longer read (read again, its character reloaded, gone): out of Parts, with what's worked out from it
        /// and a pick of its points. (Its copy is the caller's: see Drop.)
        /// </summary>
        private static void Forget(Part p)
        {
            if (p == null) return;
            if ((object)p.Renderer != null && Parts.TryGetValue(p.Renderer, out var q) && q == p) Parts.Remove(p.Renderer);
            _edgeFaces.Remove(p);
            _layouts.Remove(p);
            Followers.Remove(p);
            var me = Instance;
            if (me == null) return;
            if (me._selPart == p) { me.ClearSelection(); me.SendSelection(); }
            if (me._wireLast == p) me._wireLast = null;
            if (me._hover != null && me._hover.Part == p) me._hover = null;
        }

        /// <summary>What's kept about parts that aren't read any more (see Forget), and finer meshes of gone ones.</summary>
        private static void PruneParts()
        {
            foreach (var k in _edgeFaces.Keys.Where(k => !Live(k)).ToList()) _edgeFaces.Remove(k);
            foreach (var k in _layouts.Keys.Where(k => !Live(k)).ToList()) _layouts.Remove(k);
            foreach (var k in Followers.Keys.Where(k => !Live(k)).ToList()) Followers.Remove(k);
            PruneSubCache();
        }

        /// <summary>A new or loaded scene: the copies go with the old characters (a loaded scene's characters bring theirs).</summary>
        public static void Clear()
        {
            foreach (var p in Parts.Values.ToList()) if (p.Copy != null) Destroy(p.Copy);
            Parts.Clear();
            ClearWet();
            ClearFluid();
            Followers.Clear();
            _edgeFaces.Clear();
            _layouts.Clear();
            PruneSubCache();
            _mapPending = null;
            foreach (var cs in Shapes.Keys.ToList()) if (cs == null) Shapes.Remove(cs);
            if (Instance != null)
            {
                Instance._stroke = null;
                Instance._on = false;
                Instance._tf = null;
                Instance.ClearSelection();
                Instance._boxing = false;
                Instance._hover = null;
                Instance._wireLast = null;
            }
        }

        /// <summary>The game's own mesh of an owner's part by its key, and the part's kind (false: that part isn't on now).</summary>
        private static bool GameMeshFor(Component owner, string key, out Mesh game, out string kind)
        {
            foreach (var r in Renderers(owner))
            {
                string k = Kind(owner, r.transform);
                if (!Sculptable(r, k) || KeyOf(owner, r, k) != key) continue;
                game = GameMeshOf(r);
                kind = k;
                if (game != null) return true;
            }
            game = null;
            kind = null;
            return false;
        }

        /// <summary>The game's own mesh on a renderer (our copy, or a finer one made from it, may be on it).</summary>
        private static Mesh GameMeshOf(Renderer r)
        {
            var m = MeshOf(r);
            return Parts.TryGetValue(r, out var p) && m != null && (m == p.Copy || m == p.Original || m == p.Game) ? p.Game ?? p.Original : m;
        }

        // ------------------------------------------------------------------ skinning

        private static Matrix4x4[] BoneMatrices(Part p)
        {
            var bones = p.Skin.bones;
            var B = new Matrix4x4[p.Bind.Length];
            for (int b = 0; b < B.Length; b++) B[b] = b < bones.Length && bones[b] != null ? bones[b].localToWorldMatrix * p.Bind[b] : Matrix4x4.identity;
            return B;
        }

        private static bool Skinned(Part p) => p.Skin != null && p.Weights != null && p.Weights.Length == p.Base.Length && p.Bind != null && p.Bind.Length > 0;

        private static Matrix4x4 SkinAt(Part p, Matrix4x4[] B, int i)
        {
            var w = p.Weights[i];
            var M = Scaled(B[w.boneIndex0], w.weight0);
            if (w.weight1 > 0f) Add(ref M, B[w.boneIndex1], w.weight1);
            if (w.weight2 > 0f) Add(ref M, B[w.boneIndex2], w.weight2);
            if (w.weight3 > 0f) Add(ref M, B[w.boneIndex3], w.weight3);
            return M;
        }

        /// <summary>Every layer's offsets as they show now (each at its weight), per vertex.</summary>
        private static void Offsets(Part p, Vector3[] into)
        {
            Array.Clear(into, 0, into.Length);
            var d = p.Data;
            var cs = p.Shape;
            if (d == null || cs == null) return;
            foreach (var l in cs.Layers)
            {
                float w = Effective(cs, l);
                if (w <= 0f) continue;
                if (d.Delta.TryGetValue(l.Id, out var a)) for (int i = 0; i < into.Length; i++) into[i] += a[i] * w;
                if (d.Follow.TryGetValue(l.Id, out var f)) for (int i = 0; i < into.Length; i++) into[i] += f[i] * w;
            }
        }

        /// <summary>Each vertex's skinning now (rest → world), and where it shows (once a frame at most).</summary>
        private static void Pose(Part p)
        {
            if (p.PosedFrame == Time.frameCount) return;
            p.PosedFrame = Time.frameCount;
            int n = p.Base.Length;
            Offsets(p, p.Work);
            if (!Skinned(p))
            {
                var m = p.Renderer.transform.localToWorldMatrix;
                for (int i = 0; i < n; i++) { p.Skinning[i] = m; p.Posed[i] = m.MultiplyPoint3x4(p.Base[i] + p.Work[i]); }
                return;
            }
            var B = BoneMatrices(p);
            for (int i = 0; i < n; i++)
            {
                var M = SkinAt(p, B, i);
                p.Skinning[i] = M;
                p.Posed[i] = M.MultiplyPoint3x4(p.Base[i] + p.Work[i]);
            }
        }

        private static Matrix4x4 Scaled(Matrix4x4 m, float k)
        {
            var o = new Matrix4x4();
            o.m00 = m.m00 * k; o.m01 = m.m01 * k; o.m02 = m.m02 * k; o.m03 = m.m03 * k;
            o.m10 = m.m10 * k; o.m11 = m.m11 * k; o.m12 = m.m12 * k; o.m13 = m.m13 * k;
            o.m20 = m.m20 * k; o.m21 = m.m21 * k; o.m22 = m.m22 * k; o.m23 = m.m23 * k;
            o.m33 = 1f;
            return o;
        }

        private static void Add(ref Matrix4x4 o, Matrix4x4 m, float k)
        {
            o.m00 += m.m00 * k; o.m01 += m.m01 * k; o.m02 += m.m02 * k; o.m03 += m.m03 * k;
            o.m10 += m.m10 * k; o.m11 += m.m11 * k; o.m12 += m.m12 * k; o.m13 += m.m13 * k;
            o.m20 += m.m20 * k; o.m21 += m.m21 * k; o.m22 += m.m22 * k; o.m23 += m.m23 * k;
        }

        // ------------------------------------------------------------------ topology

        private static long Key(Vector3 p, float cell)
        {
            long x = (long)Mathf.Floor(p.x / cell), y = (long)Mathf.Floor(p.y / cell), z = (long)Mathf.Floor(p.z / cell);
            return (x * 73856093L) ^ (y * 19349663L) ^ (z * 83492791L);
        }

        private static void Topology(Part p)
        {
            if (p.Weld != null) return;
            int n = p.Base.Length;
            var at = new Dictionary<long, int>();
            p.Weld = new int[n];
            for (int i = 0; i < n; i++)
            {
                var v = p.Base[i];
                long k = ((long)Mathf.Round(v.x * 50000f) * 73856093L) ^ ((long)Mathf.Round(v.y * 50000f) * 19349663L) ^ ((long)Mathf.Round(v.z * 50000f) * 83492791L);
                if (!at.TryGetValue(k, out int j)) at[k] = j = i;
                p.Weld[i] = j;
            }
            p.Group = new List<int>[n];
            p.TrisOf = new List<int>[n];
            var near = new HashSet<int>[n];
            for (int i = 0; i < n; i++)
            {
                int r = p.Weld[i];
                (p.Group[r] ?? (p.Group[r] = new List<int>())).Add(i);
            }
            for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                for (int e = 0; e < 3; e++)
                {
                    int a = p.Weld[p.Tris[t + e]], b = p.Weld[p.Tris[t + (e + 1) % 3]];
                    (p.TrisOf[a] ?? (p.TrisOf[a] = new List<int>())).Add(t);
                    (near[a] ?? (near[a] = new HashSet<int>())).Add(b);
                    (near[b] ?? (near[b] = new HashSet<int>())).Add(a);
                }
            p.Near = new List<int>[n];
            for (int i = 0; i < n; i++) p.Near[i] = near[p.Weld[i]]?.ToList() ?? new List<int>();
            p.BaseCalc = new Vector3[n];
            for (int r = 0; r < n; r++) if (p.Group[r] != null) p.BaseCalc[r] = Calc(p, r, p.Base, null);
        }

        /// <summary>A point's normal from its triangles (area-weighted), from the given vertices (plus offsets).</summary>
        private static Vector3 Calc(Part p, int root, Vector3[] v, Vector3[] add)
        {
            var list = p.TrisOf[root];
            if (list == null) return Vector3.zero;
            var sum = Vector3.zero;
            foreach (int t in list)
            {
                int i0 = p.Tris[t], i1 = p.Tris[t + 1], i2 = p.Tris[t + 2];
                Vector3 a = v[i0], b = v[i1], c = v[i2];
                if (add != null) { a += add[i0]; b += add[i1]; c += add[i2]; }
                sum += Vector3.Cross(b - a, c - a);
            }
            return sum.normalized;
        }

        private static int[] MirrorMap(Part p)
        {
            if (p.Mirror != null) return p.Mirror;
            const float cell = 0.001f, tol = 0.0006f;
            var grid = new Dictionary<long, List<int>>();
            for (int i = 0; i < p.Base.Length; i++)
            {
                long k = Key(p.Base[i], cell);
                if (!grid.TryGetValue(k, out var l)) grid[k] = l = new List<int>();
                l.Add(i);
            }
            p.Mirror = new int[p.Base.Length];
            for (int i = 0; i < p.Base.Length; i++)
            {
                var m = p.Base[i];
                m.x = -m.x;
                int best = -1;
                float bd = tol * tol;
                for (int dx = -1; dx <= 1; dx++)
                    for (int dy = -1; dy <= 1; dy++)
                        for (int dz = -1; dz <= 1; dz++)
                        {
                            if (!grid.TryGetValue(Key(m + new Vector3(dx, dy, dz) * cell, cell), out var l)) continue;
                            foreach (int j in l)
                            {
                                float d = (p.Base[j] - m).sqrMagnitude;
                                if (d < bd) { bd = d; best = j; }
                            }
                        }
                p.Mirror[i] = best;
            }
            return p.Mirror;
        }

        // ------------------------------------------------------------------ writing the mesh

        /// <summary>A layer's normal changes around the given vertices (null: all of them), from its offsets.</summary>
        private static void LayerNormals(Part p, int layer, ICollection<int> changed)
        {
            if (p.BaseNormals == null) return;
            var d = p.Data;
            if (d == null) return;
            Topology(p);
            d.Delta.TryGetValue(layer, out var a);
            d.Follow.TryGetValue(layer, out var f);
            if (!d.NormalD.TryGetValue(layer, out var dn)) d.NormalD[layer] = dn = new Vector3[p.Base.Length];
            var sum = p.Work;
            for (int i = 0; i < sum.Length; i++) sum[i] = p.Base[i] + (a != null ? a[i] : Vector3.zero) + (f != null ? f[i] : Vector3.zero);
            var roots = new HashSet<int>();
            IEnumerable<int> from = changed ?? Enumerable.Range(0, p.Base.Length);
            foreach (int i in from)
            {
                if (!roots.Add(p.Weld[i])) continue;
                foreach (int j in p.Near[i]) roots.Add(j);
            }
            foreach (int r in roots)
            {
                var g = p.Group[r];
                if (g == null) continue;
                var diff = Calc(p, r, sum, null) - p.BaseCalc[r];
                foreach (int v in g) dn[v] = (p.BaseNormals[v] + diff).normalized - p.BaseNormals[v];
            }
            p.PosedFrame = -1;
        }

        /// <summary>
        /// The part's mesh from its layers: a blend shape per layer on the copy (the mesh's own shapes kept), or for a
        /// plain mesh the offsets written into its vertices. Nothing left: back to the game's own mesh.
        /// </summary>
        private static void Build(Part p)
        {
            var d = p.Data;
            var cs = p.Shape;
            p.PosedFrame = -1;
            if (d == null || cs == null || !d.Any()) { Drop(p); return; }
            Own(p);
            ApplyFaces(p);
            if (p.Skin == null) { WritePlain(p); return; }
            var m = p.Copy;
            int n = p.Base.Length;
            if (p.OwnShapes == null)
            {
                p.OwnShapes = new List<KeyValuePair<string, List<KeyValuePair<float, Vector3[][]>>>>();
                var o = p.Original;
                for (int k = 0; k < o.blendShapeCount; k++)
                {
                    var frames = new List<KeyValuePair<float, Vector3[][]>>();
                    for (int f = 0; f < o.GetBlendShapeFrameCount(k); f++)
                    {
                        Vector3[] dv = new Vector3[n], dnn = new Vector3[n], dt = new Vector3[n];
                        o.GetBlendShapeFrameVertices(k, f, dv, dnn, dt);
                        frames.Add(new KeyValuePair<float, Vector3[][]>(o.GetBlendShapeFrameWeight(k, f), new[] { dv, dnn, dt }));
                    }
                    p.OwnShapes.Add(new KeyValuePair<string, List<KeyValuePair<float, Vector3[][]>>>(o.GetBlendShapeName(k), frames));
                }
            }
            int own = p.OwnShapes.Count;
            var keep = new float[own];
            for (int k = 0; k < own && k < m.blendShapeCount; k++) keep[k] = p.Skin.GetBlendShapeWeight(k);
            m.ClearBlendShapes();
            foreach (var sh in p.OwnShapes)
                foreach (var fr in sh.Value) m.AddBlendShapeFrame(sh.Key, fr.Key, fr.Value[0], fr.Value[1], fr.Value[2]);
            p.ShapeIndex.Clear();
            var dv2 = new Vector3[n];
            foreach (var l in cs.Layers)
            {
                d.Delta.TryGetValue(l.Id, out var a);
                d.Follow.TryGetValue(l.Id, out var f);
                if (!NonZero(a) && !NonZero(f)) continue;
                for (int i = 0; i < n; i++) dv2[i] = (a != null ? a[i] : Vector3.zero) + (f != null ? f[i] : Vector3.zero);
                if (p.BaseNormals != null && !d.NormalD.ContainsKey(l.Id)) LayerNormals(p, l.Id, null);
                d.NormalD.TryGetValue(l.Id, out var nd);
                m.AddBlendShapeFrame("kf.sculpt." + l.Id, 100f, dv2, nd, null);
                p.ShapeIndex[l.Id] = m.blendShapeCount - 1;
            }
            m.RecalculateBounds();
            // the renderer learns a mesh's blend shapes when it's given the mesh: given it again, so the new ones show
            p.Skin.sharedMesh = null;
            p.Skin.sharedMesh = m;
            for (int k = 0; k < own; k++) p.Skin.SetBlendShapeWeight(k, keep[k]);
            Weigh(p, true);
        }

        /// <summary>A plain mesh (no bones, no blend shapes): the layers at their weights, into its vertices and normals.</summary>
        private static void WritePlain(Part p)
        {
            var cs = p.Shape;
            var d = p.Data;
            int n = p.Base.Length;
            var w = cs.Layers.Select(l => Effective(cs, l)).ToArray();
            p.PlainWeights = w;
            var v = new Vector3[n];
            var nn = p.BaseNormals != null ? (Vector3[])p.BaseNormals.Clone() : null;
            for (int k = 0; k < cs.Layers.Count; k++)
            {
                if (w[k] <= 0f) continue;
                int id = cs.Layers[k].Id;
                if (d.Delta.TryGetValue(id, out var a)) for (int i = 0; i < n; i++) v[i] += a[i] * w[k];
                if (d.Follow.TryGetValue(id, out var f)) for (int i = 0; i < n; i++) v[i] += f[i] * w[k];
                if (nn != null)
                {
                    if (!d.NormalD.ContainsKey(id)) LayerNormals(p, id, null);
                    if (d.NormalD.TryGetValue(id, out var nd)) for (int i = 0; i < n; i++) nn[i] += nd[i] * w[k];
                }
            }
            for (int i = 0; i < n; i++) v[i] += p.Base[i];
            p.Copy.vertices = v;
            if (nn != null) { for (int i = 0; i < n; i++) nn[i] = nn[i].normalized; p.Copy.normals = nn; }
            p.Copy.RecalculateBounds();
        }

        /// <summary>Each layer's blend shape at the layer's weight now (by hand × its joint driver; muted or not soloed: 0).</summary>
        private static void Weigh(Part p, bool force)
        {
            var cs = p.Shape;
            if (cs == null || p.Copy == null) return;
            if (p.Skin == null)
            {
                if (force || p.PlainWeights == null || p.PlainWeights.Length != cs.Layers.Count || cs.Layers.Select((l, k) => Mathf.Abs(Effective(cs, l) - p.PlainWeights[k]) > 1e-4f).Any(x => x))
                    WritePlain(p);
                return;
            }
            foreach (var kv in p.ShapeIndex)
            {
                var l = cs.LayerOf(kv.Key);
                if (kv.Value < p.Copy.blendShapeCount) p.Skin.SetBlendShapeWeight(kv.Value, l == null ? 0f : Effective(cs, l) * 100f);
            }
        }

        // ------------------------------------------------------------------ the ray

        private static bool Hit(Part p, Ray ray, out float dist, out Vector3 point, out Vector3 normal, out int vertex, out int face)
        {
            dist = float.MaxValue; point = normal = Vector3.zero; vertex = -1; face = -1;
            var P = p.Posed;
            var T = p.Tris;
            bool any = false;
            int tri = -1;
            var hidden = p.Data?.Hidden;
            if (hidden != null && hidden.Count == 0) hidden = null;
            for (int t = 0; t + 2 < T.Length; t += 3)
            {
                if (hidden != null && hidden.Contains(t / 3)) continue;
                Vector3 a = P[T[t]], b = P[T[t + 1]], c = P[T[t + 2]];
                Vector3 e1 = b - a, e2 = c - a;
                var q0 = Vector3.Cross(ray.direction, e2);
                float det = Vector3.Dot(e1, q0);
                if (det > -1e-10f && det < 1e-10f) continue;
                float inv = 1f / det;
                var tv = ray.origin - a;
                float u = Vector3.Dot(tv, q0) * inv;
                if (u < 0f || u > 1f) continue;
                var q = Vector3.Cross(tv, e1);
                float v = Vector3.Dot(ray.direction, q) * inv;
                if (v < 0f || u + v > 1f) continue;
                float d = Vector3.Dot(e2, q) * inv;
                if (d <= 0f || d >= dist) continue;
                dist = d;
                point = ray.origin + ray.direction * d;
                normal = Vector3.Cross(e1, e2).normalized;
                tri = t;
                any = true;
            }
            if (!any) return false;
            if (Vector3.Dot(normal, ray.direction) > 0f) normal = -normal;
            face = tri / 3;
            float best = float.MaxValue;
            for (int e = 0; e < 3; e++)
            {
                float d = (P[T[tri + e]] - point).sqrMagnitude;
                if (d < best) { best = d; vertex = T[tri + e]; }
            }
            return true;
        }

        private sealed class Aim
        {
            public Part Part;
            public Vector3 Point, Normal;
            public int Vertex;
            public int Face = -1; // the triangle hit (its place in the mesh's face order)
        }

        /// <summary>The nearest sculptable part under a ray (only: one part by its path).</summary>
        private static Aim AimAt(Component cha, Ray ray, string only, Part keep = null)
        {
            Aim best = null;
            float bd = float.MaxValue;
            IEnumerable<Renderer> rs = keep != null ? new[] { keep.Renderer } : Renderers(cha);
            foreach (var r in rs)
            {
                if (keep == null)
                {
                    if (!Shown(r) || !r.bounds.IntersectRay(ray)) continue;
                    if (only != null && PathOf(cha, r) != only) continue;
                }
                Part p;
                try
                {
                    if (keep == null && !Sculptable(r, Kind(cha, r.transform))) continue;
                    p = keep ?? PartOf(cha, r);
                }
                catch { continue; }
                Pose(p);
                if (Hit(p, ray, out float d, out Vector3 pt, out Vector3 n, out int v, out int fc) && d < bd)
                {
                    bd = d;
                    best = new Aim { Part = p, Point = pt, Normal = n, Vertex = v, Face = fc };
                }
            }
            return best;
        }

        // ------------------------------------------------------------------ brushes

        internal sealed class Settings
        {
            public string Brush = "inflate";
            public float Radius = 0.05f, Strength = 0.5f;
            public bool Mirror = true, Follow = true, Wire = true, KeepOnReplace;
            public string Mode = "brush"; // brush · select
            public float Soft;            // select: how far a move fades out around the picked points
            public string Pick = "points"; // select: points or faces
            public string Falloff = "smooth"; // how a brush (and soft selection) fades to its edge
            public bool Pen;              // pen pressure (experimental)
            public float WireAlpha = 0.16f;
            public string Tool = "sculpt"; // sculpt · wet (Character › Wet paints wetness with the same brush)
            public string WetBrush = "wet"; // wet · dry · soften · drip
            public bool MaskTint = true;  // masked areas tinted in their masks' colours (Studio's view only)
            public float MaskAlpha = 0.35f;
            public string Part; // only this part (null: whatever's under the brush)
        }

        private static readonly Settings Set = new Settings();

        /// <summary>A brush's share at a distance from its middle (t: 0 in the middle, 1 at the rim), by the chosen falloff.</summary>
        private static float Fall(float t)
        {
            t = Mathf.Clamp01(t);
            switch (Set.Falloff)
            {
                case "sphere": return Mathf.Sqrt(1f - t * t);
                case "linear": return 1f - t;
                case "sharp": { float u = 1f - t; return u * u * u; }
                case "constant": return 1f;
                default: { float k = 1f - t * t; return k * k; } // smooth
            }
        }

        /// <summary>Where the falloff is at half (for the inner ring).</summary>
        private static float HalfAt()
        {
            if (Set.Falloff == "constant") return 1f;
            float lo = 0f, hi = 1f;
            for (int k = 0; k < 20; k++) { float m = (lo + hi) * 0.5f; if (Fall(m) > 0.5f) lo = m; else hi = m; }
            return (lo + hi) * 0.5f;
        }

        /// <summary>
        /// How protected each point of a part is now: every mask that's on, each at its strength, the strongest wins.
        /// null: nothing masked. Worked out again only after a mask changed.
        /// </summary>
        private static float[] MaskOf(Part p)
        {
            var d = p.Data;
            var cs = p.Shape;
            if (d == null || cs == null || d.Masks.Count == 0) return null;
            if (d.MaskStamp == cs.MaskStamp) return d.Mask;
            float[] o = null;
            foreach (var ml in cs.Masks)
            {
                if (!ml.On || ml.Strength <= 0f || !d.Masks.TryGetValue(ml.Id, out var m) || m == null || m.Length != d.Vertices) continue;
                if (o == null) o = new float[d.Vertices];
                float k = Mathf.Clamp01(ml.Strength);
                for (int i = 0; i < o.Length; i++) { float v = m[i] * k; if (v > o[i]) o[i] = v; }
            }
            d.Mask = o;
            d.MaskStamp = cs.MaskStamp;
            return o;
        }

        /// <summary>
        /// The masks' tint for Studio's view: per point, how much (0..1) and in which colour (the strongest shown mask's).
        /// False: nothing to tint.
        /// </summary>
        private static bool TintOf(Part p, out float[] amount, out Color[] color)
        {
            amount = null;
            color = null;
            var d = p.Data;
            var cs = p.Shape;
            if (d == null || cs == null || d.Masks.Count == 0) return false;
            if (d.TintStamp != cs.MaskStamp)
            {
                float[] a = null;
                Color[] c = null;
                foreach (var ml in cs.Masks)
                {
                    if (!ml.Shown || !d.Masks.TryGetValue(ml.Id, out var m) || m == null || m.Length != d.Vertices) continue;
                    if (a == null) { a = new float[d.Vertices]; c = new Color[d.Vertices]; }
                    Color col = ml.Color;
                    // a mask that's off shows faintly: it's there, but not protecting
                    float k = ml.On ? Mathf.Lerp(0.35f, 1f, Mathf.Clamp01(ml.Strength)) : 0.3f;
                    for (int i = 0; i < a.Length; i++) { float v = m[i] * k; if (v > a[i]) { a[i] = v; c[i] = col; } }
                }
                d.TintA = a;
                d.TintC = c;
                d.TintStamp = cs.MaskStamp;
            }
            amount = d.TintA;
            color = d.TintC;
            return amount != null;
        }

        /// <summary>The mask being painted (made, and made the active one, when there's none).</summary>
        private static MaskLayer ActiveMask(CharaShape cs, bool make)
        {
            var ml = cs.MaskLayerOf(cs.MaskActive);
            if (ml != null || !make) return ml;
            ml = cs.Masks.FirstOrDefault();
            if (ml == null) ml = NewMask(cs, null);
            cs.MaskActive = ml.Id;
            return ml;
        }

        private static MaskLayer NewMask(CharaShape cs, string name)
        {
            name = (name ?? "").Trim();
            if (name.Length == 0) { int k = cs.Masks.Count + 1; while (cs.Masks.Any(x => x.Name == "Mask " + k)) k++; name = "Mask " + k; }
            var used = new HashSet<string>(cs.Masks.Select(x => x.Color.ToString()));
            var col = MaskColors.FirstOrDefault(c => !used.Contains(c.ToString()));
            if (used.Contains(col.ToString())) col = MaskColors[cs.Masks.Count % MaskColors.Length];
            var ml = new MaskLayer { Id = cs.NextMask++, Name = name, Color = col };
            cs.Masks.Add(ml);
            cs.MasksChanged();
            return ml;
        }

        /// <summary>One mask's values on a part, made (all clear) when first painted.</summary>
        private static float[] MaskValues(Part p, int mask, bool make)
        {
            var d = p.Data;
            if (d == null)
            {
                if (!make) return null;
                var cs = ShapeOf(p.Cha, true);
                if (!cs.Data.TryGetValue(p.Key, out d) || d.Vertices != p.Base.Length) cs.Data[p.Key] = d = new PartData { Vertices = p.Base.Length };
            }
            if (d.Masks.TryGetValue(mask, out var m) && m != null && m.Length == d.Vertices) return m;
            if (!make) return null;
            return d.Masks[mask] = new float[d.Vertices];
        }

        /// <summary>The Mask brush: painting the active mask on (amount below 0: off), mirrored when Mirror is on.</summary>
        private static void PaintMask(Part p, Vector3 hit, float radius, float amount, bool mirror)
        {
            var cs = ShapeOf(p.Cha, true);
            var ml = ActiveMask(cs, true);
            var m = MaskValues(p, ml.Id, true);
            float r2 = radius * radius;
            var changed = new List<int>();
            for (int i = 0; i < p.Posed.Length; i++)
            {
                float d2 = (p.Posed[i] - hit).sqrMagnitude;
                if (d2 >= r2) continue;
                m[i] = Mathf.Clamp01(m[i] + amount * 3f * Fall(Mathf.Sqrt(d2) / radius));
                changed.Add(i);
            }
            if (mirror)
            {
                var map = MirrorMap(p);
                foreach (int i in changed) { int j = map[i]; if (j >= 0 && j != i) m[j] = m[i]; }
            }
            cs.MasksChanged();
        }

        /// <summary>
        /// One application of a brush at a point, into one layer's offsets; amount is this step's strength, scale makes up
        /// for the layer's weight (what's painted shows as painted). → the vertices changed.
        /// </summary>
        private static HashSet<int> Brush(Part p, Vector3[] delta, string brush, Vector3 hit, Vector3 hn, float radius, float amount, Vector3 planePt, Vector3 planeN, float scale)
        {
            var changed = new HashSet<int>();
            float r2 = radius * radius;
            if (brush == "smooth" || brush == "relax") Topology(p);
            var mask = MaskOf(p);
            for (int i = 0; i < p.Posed.Length; i++)
            {
                var pp = p.Posed[i];
                float d2 = (pp - hit).sqrMagnitude;
                if (d2 >= r2) continue;
                float f = Fall(Mathf.Sqrt(d2) / radius);
                if (mask != null) f *= 1f - mask[i];
                if (f <= 0f) continue;
                var M = p.Skinning[i];
                Vector3 dw;
                switch (brush)
                {
                    case "smooth":
                        {
                            var near = p.Near[i];
                            if (near.Count == 0) continue;
                            var avg = Vector3.zero;
                            foreach (int j in near) avg += p.Posed[j];
                            avg /= near.Count;
                            dw = (avg - pp) * Mathf.Clamp01(Mathf.Abs(amount) * 3f) * f;
                            break;
                        }
                    case "flatten":
                        dw = -Vector3.Dot(pp - planePt, planeN) * planeN * Mathf.Clamp01(Mathf.Abs(amount) * 2f) * f;
                        break;
                    case "pinch":
                        {
                            var to = hit - pp;
                            to -= Vector3.Dot(to, hn) * hn;
                            dw = to * Mathf.Clamp(amount, -1f, 1f) * 0.5f * f;
                            break;
                        }
                    case "relax":
                        {
                            // evens out how the points are spread, keeping the shape: only along the surface
                            var near = p.Near[i];
                            if (near.Count == 0) continue;
                            var avg = Vector3.zero;
                            foreach (int j in near) avg += p.Posed[j];
                            avg /= near.Count;
                            var n = p.BaseNormals != null ? M.MultiplyVector(p.BaseNormals[i]).normalized : hn;
                            var to = avg - pp;
                            to -= Vector3.Dot(to, n) * n;
                            dw = to * Mathf.Clamp01(Mathf.Abs(amount) * 3f) * f;
                            break;
                        }
                    case "crease":
                        {
                            // a sharp fold: drawn in toward the middle line and pressed in (Shift: a ridge)
                            var n = p.BaseNormals != null ? M.MultiplyVector(p.BaseNormals[i]).normalized : hn;
                            var to = hit - pp;
                            to -= Vector3.Dot(to, hn) * hn;
                            float sharp = f * f;
                            dw = to * Mathf.Clamp(Mathf.Abs(amount), 0f, 1f) * 0.35f * f - n * (radius * 0.15f * amount * sharp);
                            break;
                        }
                    default: // inflate (negative: deflate)
                        {
                            var n = p.BaseNormals != null ? M.MultiplyVector(p.BaseNormals[i]).normalized : hn;
                            dw = n * (radius * 0.2f * amount * f);
                            break;
                        }
                }
                if (dw.sqrMagnitude < 1e-16f) continue;
                delta[i] += M.inverse.MultiplyVector(dw) * scale;
                changed.Add(i);
            }
            return changed;
        }

        /// <summary>What was just changed, mirrored onto its twins across the middle.</summary>
        private static void MirrorChanged(Part p, Vector3[] delta, HashSet<int> changed)
        {
            var map = MirrorMap(p);
            var mask = MaskOf(p);
            foreach (int i in changed.ToList())
            {
                int j = map[i];
                if (j < 0) continue;
                if (j == i) { delta[i].x = 0f; continue; }
                if (changed.Contains(j) && j < i) continue;
                var mirrored = new Vector3(-delta[i].x, delta[i].y, delta[i].z);
                delta[j] = mask == null ? mirrored : delta[j] + (mirrored - delta[j]) * (1f - mask[j]);
                changed.Add(j);
            }
        }

        // ---- clothes follow the body

        /// <summary>
        /// Each clothes vertex sits over one spot of the body (the closest point on the body's surface, as three body
        /// vertices and their shares) at some gap. When the body changes, the vertex goes where that spot went, kept at
        /// the same gap along the body's surface direction there — so layers of clothes keep their order and the body
        /// never comes through.
        /// </summary>
        private sealed class Follower
        {
            public Part Clothes;
            public int[][] Body;
            public float[][] Share;
            public float[] Gap;
            public float[] Fade;
            public Dictionary<int, List<int>> Of;
        }

        private static readonly Dictionary<Part, List<Follower>> Followers = new Dictionary<Part, List<Follower>>();

        /// <summary>The closest point of a triangle to p, as barycentric shares of a, b, c (Ericson, Real-Time Collision Detection 5.1.5).</summary>
        private static Vector3 Closest(Vector3 p, Vector3 a, Vector3 b, Vector3 c)
        {
            Vector3 ab = b - a, ac = c - a, ap = p - a;
            float d1 = Vector3.Dot(ab, ap), d2 = Vector3.Dot(ac, ap);
            if (d1 <= 0f && d2 <= 0f) return new Vector3(1, 0, 0);
            var bp = p - b;
            float d3 = Vector3.Dot(ab, bp), d4 = Vector3.Dot(ac, bp);
            if (d3 >= 0f && d4 <= d3) return new Vector3(0, 1, 0);
            float vc = d1 * d4 - d3 * d2;
            if (vc <= 0f && d1 >= 0f && d3 <= 0f) { float v = d1 / (d1 - d3); return new Vector3(1 - v, v, 0); }
            var cp = p - c;
            float d5 = Vector3.Dot(ab, cp), d6 = Vector3.Dot(ac, cp);
            if (d6 >= 0f && d5 <= d6) return new Vector3(0, 0, 1);
            float vb = d5 * d2 - d1 * d6;
            if (vb <= 0f && d2 >= 0f && d6 <= 0f) { float w = d2 / (d2 - d6); return new Vector3(1 - w, 0, w); }
            float va = d3 * d6 - d5 * d4;
            if (va <= 0f && d4 - d3 >= 0f && d5 - d6 >= 0f) { float w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return new Vector3(0, 1 - w, w); }
            float den = 1f / (va + vb + vc);
            float vv = vb * den, ww = vc * den;
            return new Vector3(1 - vv - ww, vv, ww);
        }

        /// <summary>The body's surface direction (posed) at a spot: as made, or with one layer's change.</summary>
        private static Vector3 BodyNormal(Part body, int[] bs, float[] sh, Vector3[] layerNd)
        {
            if (body.BaseNormals == null) return Vector3.zero;
            var n = Vector3.zero;
            for (int k = 0; k < 3; k++)
            {
                var bn = body.BaseNormals[bs[k]];
                if (layerNd != null) bn += layerNd[bs[k]];
                n += body.Skinning[bs[k]].MultiplyVector(bn) * sh[k];
            }
            return n.normalized;
        }

        private static List<Follower> FollowersOf(Part body)
        {
            if (Followers.TryGetValue(body, out var list) && list.All(f => f.Clothes.Renderer != null && Parts.ContainsKey(f.Clothes.Renderer) && Parts[f.Clothes.Renderer] == f.Clothes && Shown(f.Clothes.Renderer) && f.Clothes.Key == KeyOf(f.Clothes.Cha, f.Clothes.Renderer, "clothes")))
                return list;
            list = new List<Follower>();
            Topology(body);
            body.PosedFrame = -1;
            Pose(body);
            const float cell = 0.07f, reach = 0.07f, firm = 0.04f;
            var grid = new Dictionary<long, List<int>>();
            for (int i = 0; i < body.Posed.Length; i++)
            {
                if (body.TrisOf[body.Weld[i]] == null) continue;
                long k = Key(body.Posed[i], cell);
                if (!grid.TryGetValue(k, out var l)) grid[k] = l = new List<int>();
                l.Add(i);
            }
            foreach (var r in Renderers(body.Cha))
            {
                if (!(r is SkinnedMeshRenderer) || !Shown(r) || Kind(body.Cha, r.transform) != "clothes") continue;
                Part c;
                try { c = PartOf(body.Cha, r); }
                catch { continue; }
                if (!Skinned(c)) continue;
                c.PosedFrame = -1;
                Pose(c);
                int n = c.Base.Length;
                var f = new Follower { Clothes = c, Body = new int[n][], Share = new float[n][], Gap = new float[n], Fade = new float[n], Of = new Dictionary<int, List<int>>() };
                for (int i = 0; i < n; i++)
                {
                    var q = c.Posed[i];
                    int near = -1;
                    float nd = reach * reach;
                    for (int dx = -1; dx <= 1; dx++)
                        for (int dy = -1; dy <= 1; dy++)
                            for (int dz = -1; dz <= 1; dz++)
                            {
                                if (!grid.TryGetValue(Key(q + new Vector3(dx, dy, dz) * cell, cell), out var l)) continue;
                                foreach (int j in l)
                                {
                                    float d = (body.Posed[j] - q).sqrMagnitude;
                                    if (d < nd) { nd = d; near = j; }
                                }
                            }
                    if (near < 0) continue;
                    int[] bestT = null;
                    Vector3 bestS = Vector3.zero;
                    float bd = float.MaxValue;
                    foreach (int t in body.TrisOf[body.Weld[near]])
                    {
                        int i0 = body.Tris[t], i1 = body.Tris[t + 1], i2 = body.Tris[t + 2];
                        Vector3 A = body.Posed[i0], B = body.Posed[i1], C = body.Posed[i2];
                        var sh = Closest(q, A, B, C);
                        float d = (A * sh.x + B * sh.y + C * sh.z - q).sqrMagnitude;
                        if (d < bd) { bd = d; bestT = new[] { i0, i1, i2 }; bestS = sh; }
                    }
                    if (bestT == null) continue;
                    var shares = new[] { bestS.x, bestS.y, bestS.z };
                    var spot = body.Posed[bestT[0]] * shares[0] + body.Posed[bestT[1]] * shares[1] + body.Posed[bestT[2]] * shares[2];
                    float dist = Mathf.Sqrt(bd);
                    f.Body[i] = bestT;
                    f.Share[i] = shares;
                    f.Gap[i] = Vector3.Dot(q - spot, BodyNormal(body, bestT, shares, null));
                    f.Fade[i] = dist <= firm ? 1f : Mathf.Clamp01(1f - (dist - firm) / (reach - firm));
                    foreach (int b in bestT)
                    {
                        if (!f.Of.TryGetValue(b, out var ol)) f.Of[b] = ol = new List<int>();
                        ol.Add(i);
                    }
                }
                list.Add(f);
            }
            Followers[body] = list;
            return list;
        }

        /// <summary>A body layer's change, carried onto the clothes over the changed spots (into the clothes' same layer).</summary>
        private static void Carry(Part body, int layer, ICollection<int> changed, Dictionary<Part, HashSet<int>> touched)
        {
            if (!Skinned(body)) return;
            body.PosedFrame = -1;
            Pose(body);
            var bd = body.Data;
            if (bd == null || !bd.Delta.TryGetValue(layer, out var delta)) return;
            bd.NormalD.TryGetValue(layer, out var nd);
            foreach (var f in FollowersOf(body))
            {
                var c = f.Clothes;
                var redo = new HashSet<int>();
                foreach (int b in changed)
                    if (f.Of.TryGetValue(b, out var cl)) foreach (int i in cl) redo.Add(i);
                if (redo.Count == 0) continue;
                var B = BoneMatrices(c);
                var follow = DeltaOf(c, layer, true);
                var cmask = MaskOf(c);
                if (!touched.TryGetValue(c, out var mine)) touched[c] = mine = new HashSet<int>();
                foreach (int i in redo)
                {
                    var bs = f.Body[i];
                    var sh = f.Share[i];
                    var moved = Vector3.zero;
                    for (int k = 0; k < 3; k++) moved += body.Skinning[bs[k]].MultiplyVector(delta[bs[k]]) * sh[k];
                    // the same gap above the surface, where the surface now faces
                    moved += (BodyNormal(body, bs, sh, nd) - BodyNormal(body, bs, sh, null)) * f.Gap[i];
                    follow[i] = SkinAt(c, B, i).inverse.MultiplyVector(moved * f.Fade[i] * (cmask != null ? 1f - cmask[i] : 1f));
                    mine.Add(i);
                }
            }
        }

        // ------------------------------------------------------------------ undo: a character's whole sculpting before/after

        private sealed class ShapeUndo : IUndoEntry
        {
            private readonly Component _cha;
            private readonly CharaShape _before;
            private readonly string _key;
            public string Label { get; }
            public ShapeUndo(Component cha, CharaShape before, string label, string key) { _cha = cha; _before = before; Label = label; _key = key; }
            public bool Absorbs(IUndoEntry newer) => _key != null && newer is ShapeUndo u && u._key == _key && u._cha == _cha;
            public IUndoEntry Restore()
            {
                if (_cha == null) return new ShapeUndo(_cha, _before, Label, null);
                var now = ShapeOf(_cha, true).CloneState();
                Put(_cha, _before.CloneState());
                return new ShapeUndo(_cha, now, Label, null);
            }
        }

        /// <summary>A character's sculpting replaced (undo, a load, a copy): every mesh rebuilt.</summary>
        internal static void Put(Component cha, CharaShape state)
        {
            if (cha == null) return;
            state.Cha = cha;
            state.Bind = true;
            Shapes[cha] = state;
            foreach (var p in Parts.Values.Where(x => x.Cha == cha).ToList()) Build(p);
            BindAll(state);
            Changed(cha);
            WetChanged();
        }

        private static CharaShape Snap(Component cha) => ShapeOf(cha, true).CloneState();

        private static void Push(Component cha, CharaShape before, string label, string key = null) => UndoStack.Push(new ShapeUndo(cha, before, label, key));

        internal static void Changed(Component cha)
        {
            int id = IdOf(cha);
            if (id == -1) return;
            StudioBridgePlugin.Instance?.Broadcast("shape.changed", new Dictionary<string, object> { { "id", id } });
        }

        private static void Notice(string text) => StudioBridgePlugin.Instance?.Broadcast("shape.notice", text);

        // ------------------------------------------------------------------ one step of a stroke (brush or command)

        /// <summary>The layer strokes go into: the active one (made when there's none). Null: it's off and can't show a stroke.</summary>
        private static Layer Target(Component cha, out float scale, out string why)
        {
            var cs = ShapeOf(cha, true);
            var l = cs.LayerOf(cs.Active);
            if (l == null)
            {
                l = cs.Layers.LastOrDefault();
                if (l == null) { l = new Layer { Id = cs.NextId++, Name = "Layer 1" }; cs.Layers.Add(l); }
                cs.Active = l.Id;
            }
            Drive(cs);
            float w = Effective(cs, l);
            scale = 1f / Mathf.Max(w, 0.1f);
            why = l.Mute ? "The layer “" + l.Name + "” is muted: unmute it to sculpt" :
                  w <= 0.001f ? (l.Driver != null ? "The layer “" + l.Name + "” is off in this pose (its joint): pose the joint so it shows, then sculpt" : "The layer “" + l.Name + "” is at 0%: turn it up to sculpt") :
                  null;
            return why == null ? l : null;
        }

        private static void Apply(Part p, Layer layer, float scale, string brush, Vector3 hit, Vector3 hn, float radius, float amount, Vector3 planePt, Vector3 planeN, bool mirror, bool follow)
        {
            Pose(p);
            if (brush == "mask") { PaintMask(p, hit, radius, amount, mirror); return; }
            var delta = DeltaOf(p, layer.Id, false);
            var changed = Brush(p, delta, brush, hit, hn, radius, amount, planePt, planeN, scale);
            if (changed.Count == 0) return;
            if (mirror) MirrorChanged(p, delta, changed);
            Changed(p, layer.Id, changed, follow);
        }

        /// <summary>A layer of a part changed at these vertices: its normals, what follows it, the meshes.</summary>
        private static void Changed(Part p, int layer, ICollection<int> changed, bool follow)
        {
            LayerNormals(p, layer, changed);
            Build(p);
            var touched = new Dictionary<Part, HashSet<int>>();
            if (follow && p.Kind == "body") Carry(p, layer, changed, touched);
            foreach (var kv in touched) { LayerNormals(kv.Key, layer, kv.Value); Build(kv.Key); }
        }

        // ------------------------------------------------------------------ the brush in Studio's view

        private bool _on;
        private Component _cha;
        /// <summary>Everything the brush works on (the selected characters / items): it paints whichever is under it.</summary>
        private readonly List<Component> _targets = new List<Component>();
        private Aim _hover;
        private Vector3 _hoverMirror, _hoverMirrorN;
        private bool _hoverHasMirror;
        private Vector2 _lastMouse = new Vector2(-1, -1);
        private Vector3 _lastCamPos;
        private Quaternion _lastCamRot;
        private float _nextHover;

        private sealed class Stroke
        {
            public Part Part;
            public Layer Layer;
            public float Scale;
            public string Brush;
            public CharaShape Before;
            public Vector3 PlanePt, PlaneN;
            public Dictionary<int, float> Grab;
            public Dictionary<int, Vector3> GrabFrom;
            public Vector3 GrabAt;
            public Plane DragPlane;
        }

        private Stroke _stroke;

        // simulated mouse (tests)
        private Vector2? _simMouse;
        private bool _simDown, _simHeld;
        private Vector2 Mouse => _simMouse ?? (Vector2)Input.mousePosition;
        private bool Pressed => _simMouse.HasValue ? _simDown : Input.GetMouseButtonDown(0);
        private bool Held => _simMouse.HasValue ? _simHeld : Input.GetMouseButton(0);
        private static bool ShiftKey => Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift);
        private static bool CtrlKey => Input.GetKey(KeyCode.LeftControl) || Input.GetKey(KeyCode.RightControl);
        private bool _simShift, _simCtrl;

        /// <summary>The brush is on: Studio's handles leave the mouse to it.</summary>
        public static bool On => Instance != null && Instance._on;

        /// <summary>Studio's camera keeps off while the pointer is on the character (or a stroke is under way).</summary>
        public static bool BlocksCamera => Instance != null && Instance._on && (Set.Mode == "select" ? Instance.SelectBlocks : Instance._stroke != null || Instance._hover != null);

        private void Awake()
        {
            Instance = this;
            Camera.onPreCull += PreCull;
            Camera.onPostRender += PostRender;
        }

        private void OnDestroy()
        {
            PenHook(false);
            Camera.onPreCull -= PreCull;
            Camera.onPostRender -= PostRender;
        }

        // ------------------------------------------------------------------ the wireframe

        private Part _wireLast;
        private static Material _wireMat;
        private static Material WireMat
        {
            get
            {
                if (_wireMat != null) return _wireMat;
                _wireMat = new Material(Shader.Find("Hidden/Internal-Colored")) { hideFlags = HideFlags.HideAndDontSave };
                _wireMat.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.SrcAlpha);
                _wireMat.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
                _wireMat.SetInt("_Cull", (int)UnityEngine.Rendering.CullMode.Off);
                _wireMat.SetInt("_ZWrite", 0);
                // only the side that faces the camera (the surface hides the rest)
                _wireMat.SetInt("_ZTest", (int)UnityEngine.Rendering.CompareFunction.LessEqual);
                return _wireMat;
            }
        }

        private static int[] EdgesOf(Part p)
        {
            if (p.Edges != null) return p.Edges;
            var seen = new HashSet<long>();
            var list = new List<int>();
            for (int t = 0; t + 2 < p.Tris.Length; t += 3)
                for (int e = 0; e < 3; e++)
                {
                    int a = p.Tris[t + e], b = p.Tris[t + (e + 1) % 3];
                    long k = a < b ? ((long)a << 32) | (uint)b : ((long)b << 32) | (uint)a;
                    if (!seen.Add(k)) continue;
                    list.Add(a);
                    list.Add(b);
                }
            return p.Edges = list.ToArray();
        }

        /// <summary>
        /// While sculpting: every masked area of the one being sculpted, tinted in its mask's colour over the surface
        /// (Studio's own view only). A tinted triangle takes its most-masked corner's colour, fading to clear.
        /// </summary>
        private void DrawMaskTint(Camera cam)
        {
            if (!Set.MaskTint || _cha == null) return;
            var eye = cam.transform.position;
            const float lift = 0.0012f;
            float alpha = Mathf.Clamp01(Set.MaskAlpha);
            bool begun = false;
            foreach (var p in Parts.Values)
            {
                if (p.Renderer == null || p.Cha != _cha && !_targets.Contains(p.Cha) || !Shown(p.Renderer)) continue;
                if (!TintOf(p, out var amt, out var col)) continue;
                Pose(p);
                var P = p.Posed;
                var T = p.Tris;
                if (P == null || T == null || P.Length != amt.Length) continue;
                if (!begun)
                {
                    WireMat.SetPass(0);
                    GL.PushMatrix();
                    GL.MultMatrix(Matrix4x4.identity);
                    GL.Begin(GL.TRIANGLES);
                    begun = true;
                }
                for (int t = 0; t + 2 < T.Length; t += 3)
                {
                    int i0 = T[t], i1 = T[t + 1], i2 = T[t + 2];
                    float a0 = amt[i0], a1 = amt[i1], a2 = amt[i2];
                    if (a0 < 0.01f && a1 < 0.01f && a2 < 0.01f) continue;
                    var c = col[a0 >= a1 && a0 >= a2 ? i0 : a1 >= a2 ? i1 : i2];
                    c.a = a0 * alpha; GL.Color(c); GL.Vertex(P[i0] + (eye - P[i0]).normalized * lift);
                    c.a = a1 * alpha; GL.Color(c); GL.Vertex(P[i1] + (eye - P[i1]).normalized * lift);
                    c.a = a2 * alpha; GL.Color(c); GL.Vertex(P[i2] + (eye - P[i2]).normalized * lift);
                }
            }
            if (begun)
            {
                GL.End();
                GL.PopMatrix();
            }
        }

        /// <summary>
        /// While the brush is on: the mesh it works on as a wireframe over the character (only Studio's own view, never a
        /// render or still), the edges inside the brush brighter — the points the next dab moves.
        /// </summary>
        private void PostRender(Camera cam)
        {
            bool select = Set.Mode == "select";
            if (cam != Camera.main || cam.targetTexture != null || Time.captureFramerate > 0 || StillsApi.Capturing) return;
            try { DrawDripMarks(cam); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("drip marks: " + e.Message); }
            if (!_on) return;
            try { if (Set.Tool != "wet") DrawMaskTint(cam); } // the wet tint is drawn with the wetness (see WetDraws)
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("sculpt mask tint: " + e.Message); }
            if (!Set.Wire && !select) return;
            var p = select && _selPart != null && _selPart.Renderer != null ? _selPart : _stroke?.Part ?? _hover?.Part;
            if (p == null && Set.Part != null && _cha != null)
                p = Parts.Values.FirstOrDefault(x => x.Cha == _cha && x.Renderer != null && PathOf(_cha, x.Renderer) == Set.Part);
            if (p == null) p = _wireLast != null && _wireLast.Cha == _cha && Shown(_wireLast.Renderer) ? _wireLast : null;
            if (p == null || p.Renderer == null || !Shown(p.Renderer)) return;
            _wireLast = p;
            try
            {
                Pose(p);
                var edges = EdgesOf(p);
                var P = p.Posed;
                // pulled a little toward the camera so the lines sit on the surface, not in it
                var eye = cam.transform.position;
                const float lift = 0.0015f;
                bool brush = _hover != null && _hover.Part == p;
                var c0 = new Color(1f, 1f, 1f, Mathf.Clamp01(Set.WireAlpha));
                var c1 = new Color(1f, 0.62f, 0.26f, 0.85f);
                float r2 = Set.Radius * Set.Radius;
                var sw = select && p == _selPart && _sel.Count > 0 ? SoftWeights() : null;
                TintOf(p, out var mk, out var mc);
                // a masked edge in its mask's colour
                Color Masked(Color from, int i, int j)
                {
                    int v = mk[i] >= mk[j] ? i : j;
                    var c = mc[v];
                    c.a = 0.85f;
                    return Color.Lerp(from, c, mk[v]);
                }
                if (select) brush = false;
                WireMat.SetPass(0);
                GL.PushMatrix();
                GL.MultMatrix(Matrix4x4.identity);
                GL.Begin(GL.LINES);
                for (int k = 0; k + 1 < edges.Length; k += 2)
                {
                    var a = P[edges[k]];
                    var b = P[edges[k + 1]];
                    bool hot = brush && ((a - _hover.Point).sqrMagnitude < r2 || (b - _hover.Point).sqrMagnitude < r2);
                    float mw = mk != null ? Mathf.Max(mk[edges[k]], mk[edges[k + 1]]) : 0f;
                    if (sw != null)
                    {
                        float w = Mathf.Max(sw[edges[k]], sw[edges[k + 1]]);
                        GL.Color(w > 0f ? Color.Lerp(c0, c1, 0.35f + 0.65f * w) : mw > 0.01f ? Masked(c0, edges[k], edges[k + 1]) : c0);
                    }
                    else GL.Color(hot ? c1 : mw > 0.01f ? Masked(c0, edges[k], edges[k + 1]) : c0);
                    GL.Vertex(a + (eye - a).normalized * lift);
                    GL.Vertex(b + (eye - b).normalized * lift);
                }
                GL.End();
                if (select && Set.Pick == "faces")
                {
                    // the picked faces, tinted; the one under the pointer, outlined
                    var T = p.Tris;
                    Vector3 L(int i) => P[i] + (eye - P[i]).normalized * lift;
                    if (p == _selPart && _selFaces.Count > 0)
                    {
                        GL.Begin(GL.TRIANGLES);
                        GL.Color(new Color(1f, 0.62f, 0.26f, 0.28f));
                        foreach (int f in _selFaces)
                        {
                            int t = f * 3;
                            if (t + 2 >= T.Length) continue;
                            GL.Vertex(L(T[t])); GL.Vertex(L(T[t + 1])); GL.Vertex(L(T[t + 2]));
                        }
                        GL.End();
                    }
                    if (_hover != null && _hover.Part == p && _hover.Face >= 0 && _hover.Face * 3 + 2 < T.Length)
                    {
                        int t = _hover.Face * 3;
                        GL.Begin(GL.LINES);
                        GL.Color(new Color(1f, 1f, 1f, 0.95f));
                        GL.Vertex(L(T[t])); GL.Vertex(L(T[t + 1]));
                        GL.Vertex(L(T[t + 1])); GL.Vertex(L(T[t + 2]));
                        GL.Vertex(L(T[t + 2])); GL.Vertex(L(T[t]));
                        GL.End();
                    }
                }
                GL.PopMatrix();
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("sculpt wireframe: " + e.Message); }
        }

        private void Update()
        {
            try { Step(); }
            catch (Exception e)
            {
                StudioBridgePlugin.Logger.LogWarning("Sculpt brush: " + e.Message);
                EndStroke(false);
            }
            if (_simMouse.HasValue) { _simDown = false; }
            try { FluidTick(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Flowing liquid: " + e.Message); }
            try { KeepUp(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("sculpt upkeep: " + e.Message); }
        }

        private float _nextKeep;

        /// <summary>
        /// Now and then: sculpting waiting for its meshes (a loaded card, a reload, an outfit change) goes on; gone
        /// characters are forgotten.
        /// </summary>
        private void KeepUp()
        {
            if (Time.unscaledTime < _nextKeep) return;
            _nextKeep = Time.unscaledTime + 0.5f;
            if (_on && !_simMouse.HasValue && StudioBridgePlugin.Instance?.ClientCount == 0) _on = false; // the app is gone: so is the brush
            if (_on && _cha == null) { _on = false; SendSettings(); } // who was sculpted is deleted
            BindMap();
            foreach (var p in Parts.Values.ToList())
                if (p.Renderer == null || p.Cha == null) { if (p.Copy != null) Destroy(p.Copy); p.Copy = null; Forget(p); }
            PruneParts();
            foreach (var kv in Shapes.ToList())
            {
                if (kv.Key == null) { Shapes.Remove(kv.Key); continue; }
                if (!kv.Value.Data.Values.Any(d => d.Any())) continue;
                BindAll(kv.Value);
            }
        }

        /// <summary>Every mesh of the character that has sculpting, on its copy (the game may have put its own back).</summary>
        private static void BindAll(CharaShape cs)
        {
            var cha = cs.Cha;
            if (cha == null) return;
            foreach (var r in Renderers(cha))
            {
                string kind = Kind(cha, r.transform);
                if (!Sculptable(r, kind)) continue;
                if (!cs.Data.TryGetValue(KeyOf(cha, r, kind), out var d) || !d.Any())
                {
                    // nothing (any more) for this mesh: the game's own
                    if (Parts.TryGetValue(r, out var gone) && gone.Copy != null && MeshOf(r) == gone.Copy) Build(gone);
                    continue;
                }
                Parts.TryGetValue(r, out var had);
                if (had != null && had.Copy != null && MeshOf(r) == had.Copy && had.Key == KeyOf(cha, r, kind) && had.Level == d.Subdiv) continue;
                Part p;
                try { p = PartOf(cha, r); }
                catch { continue; }
                if (p.Data == null) continue; // a different mesh now (vertex count): left alone
                Build(p);
            }
            cs.Bind = false;
        }

        private int _weighedFrame = -1;

        /// <summary>Just before a camera draws: joint drivers read, every layer's blend shape at its weight.</summary>
        private void PreCull(Camera cam)
        {
            if (_weighedFrame == Time.frameCount || Shapes.Count == 0) return;
            _weighedFrame = Time.frameCount;
            // each on its own: one character's broken sculpting doesn't stop everyone else's
            foreach (var cs in Shapes.Values)
            {
                try { Drive(cs); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("sculpt drivers: " + e.Message); }
            }
            foreach (var p in Parts.Values)
            {
                if (p.Copy == null) continue;
                try { Weigh(p, false); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("sculpt weights: " + e.Message); }
            }
        }

        private void Step()
        {
            var cam = Camera.main;
            if (!_on || cam == null || _cha == null || Time.captureFramerate > 0)
            {
                if (_stroke != null) EndStroke(true);
                if (_tf != null && _tf.Axis >= 0) EndTransform(true); // a handle's drag (the app's own end themselves)
                _boxing = false;
                _hover = null;
                return;
            }
            if (!_simMouse.HasValue && !Typing())
            {
                bool shift = ShiftKey;
                if (Repeat(KeyCode.LeftBracket))
                {
                    if (shift) Set.Strength = Mathf.Max(0.01f, Set.Strength - 0.05f);
                    else Set.Radius = Mathf.Max(0.005f, Set.Radius / 1.1f);
                    SendSettings();
                }
                if (Repeat(KeyCode.RightBracket))
                {
                    if (shift) Set.Strength = Mathf.Min(1f, Set.Strength + 0.05f);
                    else Set.Radius = Mathf.Min(0.5f, Set.Radius * 1.1f);
                    SendSettings();
                }
                if (_stroke != null && Input.GetKeyDown(KeyCode.Escape)) { EndStroke(false); return; }
                // undo / redo while sculpting: Z and Y (Studio keeps Ctrl+Z for its own)
                if (_stroke == null && !CtrlKey && Repeat(KeyCode.Z)) { UndoStack.Undo(); Changed(_cha); }
                if (_stroke == null && !CtrlKey && Repeat(KeyCode.Y)) { UndoStack.Redo(); Changed(_cha); }
            }
            var m = Mouse;
            bool overUi = !_simMouse.HasValue && (StudioPointer.Elsewhere || EventSystem.current != null && EventSystem.current.IsPointerOverGameObject());
            var ray = cam.ScreenPointToRay(new Vector3(m.x, m.y, 0f));

            if (Set.Mode == "select" && Set.Tool != "wet")
            {
                if (_stroke != null) EndStroke(true);
                SelectStep(cam, ray, m, overUi);
                return;
            }
            if (_tf != null && _tf.Axis >= 0) EndTransform(true);

            if (_stroke != null)
            {
                if (!Held) { EndStroke(true); return; }
                Continue(cam, ray);
                return;
            }
            bool moved = (m - _lastMouse).sqrMagnitude > 0.25f || cam.transform.position != _lastCamPos || cam.transform.rotation != _lastCamRot;
            if (overUi) _hover = null;
            else if (moved || Time.unscaledTime >= _nextHover || Pressed)
            {
                _lastMouse = m;
                _lastCamPos = cam.transform.position;
                _lastCamRot = cam.transform.rotation;
                _nextHover = Time.unscaledTime + 0.25f;
                _hover = AimAtAny(ray);
                MirrorHover();
            }
            if (Pressed && _hover != null) Begin(cam, ray);
        }

        private readonly Dictionary<KeyCode, float> _held = new Dictionary<KeyCode, float>();

        /// <summary>A key pressed now, or held: again and again after a short wait.</summary>
        private bool Repeat(KeyCode k)
        {
            if (Input.GetKeyDown(k)) { _held[k] = Time.unscaledTime + 0.35f; return true; }
            if (!Input.GetKey(k)) { _held.Remove(k); return false; }
            if (_held.TryGetValue(k, out float at) && Time.unscaledTime >= at) { _held[k] = Time.unscaledTime + 0.06f; return true; }
            return false;
        }

        /// <summary>A text field in Studio has the keys (a name being typed): the brush's keys keep out of it.</summary>
        private static bool Typing()
        {
            var go = EventSystem.current?.currentSelectedGameObject;
            return go != null && go.GetComponent<UnityEngine.UI.InputField>() != null;
        }

        /// <summary>The nearest part under the ray of everything the brush works on (only: the picked part of the main one).</summary>
        private Aim AimAtAny(Ray ray)
        {
            if (Set.Part != null || _targets.Count <= 1) return AimAt(_cha, ray, Set.Part);
            Aim best = null;
            float bd = float.MaxValue;
            foreach (var t in _targets)
            {
                if (t == null) continue;
                var a = AimAt(t, ray, null);
                if (a == null) continue;
                float d = (a.Point - ray.origin).sqrMagnitude;
                if (d < bd) { bd = d; best = a; }
            }
            return best;
        }

        private void MirrorHover()
        {
            _hoverHasMirror = false;
            if (_hover == null || !Set.Mirror || _hover.Vertex < 0) return;
            var map = MirrorMap(_hover.Part);
            int j = map[_hover.Vertex];
            if (j < 0 || j == _hover.Vertex) return;
            var p = _hover.Part;
            _hoverMirror = p.Posed[j];
            _hoverMirrorN = p.BaseNormals != null ? p.Skinning[j].MultiplyVector(p.BaseNormals[j]).normalized : _hover.Normal;
            _hoverHasMirror = true;
        }

        private string CurrentBrush(out float sign)
        {
            sign = 1f;
            bool shift = _simMouse.HasValue ? _simShift : ShiftKey, ctrl = _simMouse.HasValue ? _simCtrl : CtrlKey;
            if (Set.Tool == "wet")
            {
                // wet paints it on, dry takes it off (Shift: the other), soften (Ctrl too) evens it out
                if (ctrl || Set.WetBrush == "soften") return "soften";
                if (Set.WetBrush == "drip") { sign = shift ? -1f : 1f; return "drip"; }
                if (Set.WetBrush == "pour") return "pour";
                sign = Set.WetBrush == "dry" ? -1f : 1f;
                if (shift) sign = -sign;
                return "wet";
            }
            if (ctrl) return "smooth";
            string b = Set.Brush;
            if (b == "deflate") { b = "inflate"; sign = -1f; }
            if (shift) sign = -sign;
            return b;
        }

        private void Begin(Camera cam, Ray ray)
        {
            var aim = _hover;
            // another of the selected: the stroke is that one's (its layers, its undo)
            if (aim.Part.Cha != _cha) { _cha = aim.Part.Cha; Changed(_cha); }
            string brush = CurrentBrush(out float sign);
            var before = Snap(_cha);
            if (Set.Tool == "wet" && brush == "pour")
            {
                // a click pours the picked liquid onto that spot (not an edit; what it wets is, see Trail)
                Push(_cha, before, "Pour");
                StartPour(_cha, aim.Point, aim.Normal);
                return;
            }
            if (Set.Tool == "wet" && brush == "drip")
            {
                // a click adds a drip there; Shift-click takes away the drips inside the brush
                if (sign < 0) RemoveDripsNear(_cha, aim.Point, Set.Radius);
                else AddDrip(_cha, aim);
                Push(_cha, before, sign < 0 ? "Remove drips" : "Add a drip");
                Changed(_cha);
                WetChanged();
                return;
            }
            if (Set.Tool == "wet")
            {
                _stroke = new Stroke { Part = aim.Part, Brush = brush, Before = before, PlanePt = aim.Point, PlaneN = aim.Normal };
                Dab(_stroke, aim, sign);
                return;
            }
            float scale = 1f;
            string why = null;
            var layer = brush == "mask" ? null : Target(_cha, out scale, out why);
            if (layer == null && brush != "mask") { Notice(why); return; }
            if (Set.Follow && aim.Part.Kind == "body") FollowersOf(aim.Part);
            var s = new Stroke { Part = aim.Part, Layer = layer, Scale = scale, Brush = brush, Before = before, PlanePt = aim.Point, PlaneN = aim.Normal };
            if (brush == "grab")
            {
                var p = aim.Part;
                Pose(p);
                var delta = DeltaOf(p, layer.Id, false);
                s.Grab = new Dictionary<int, float>();
                s.GrabFrom = new Dictionary<int, Vector3>();
                var gm = MaskOf(p);
                float r2 = Set.Radius * Set.Radius;
                for (int i = 0; i < p.Posed.Length; i++)
                {
                    float d2 = (p.Posed[i] - aim.Point).sqrMagnitude;
                    if (d2 >= r2) continue;
                    float g = Fall(Mathf.Sqrt(d2) / Set.Radius) * (gm != null ? 1f - gm[i] : 1f);
                    if (g <= 0f) continue;
                    s.Grab[i] = g;
                    s.GrabFrom[i] = delta[i];
                }
                s.GrabAt = aim.Point;
                s.DragPlane = new Plane(-cam.transform.forward, aim.Point);
            }
            _stroke = s;
            if (brush != "grab") Dab(s, aim, sign);
        }

        private void Continue(Camera cam, Ray ray)
        {
            var s = _stroke;
            var p = s.Part;
            if (p.Renderer == null) { EndStroke(false); return; }
            if (!Live(p)) { EndStroke(true); return; } // the part was read again meanwhile: the stroke so far stays
            if (s.Brush == "grab")
            {
                if (!s.DragPlane.Raycast(ray, out float d)) return;
                var move = ray.GetPoint(d) - s.GrabAt;
                Pose(p);
                var delta = DeltaOf(p, s.Layer.Id, false);
                var changed = new HashSet<int>();
                foreach (var kv in s.Grab)
                {
                    int i = kv.Key;
                    delta[i] = s.GrabFrom[i] + p.Skinning[i].inverse.MultiplyVector(move * kv.Value) * s.Scale;
                    changed.Add(i);
                }
                if (Set.Mirror) MirrorChanged(p, delta, changed);
                Changed(p, s.Layer.Id, changed, Set.Follow);
                _hover = new Aim { Part = p, Point = s.GrabAt + move, Normal = s.PlaneN, Vertex = -1 };
                return;
            }
            var aim = AimAt(_cha, ray, null, p);
            if (aim == null) return; // off the part: wait until the brush is back on it
            _hover = aim;
            MirrorHover();
            CurrentBrush(out float sign);
            Dab(s, aim, sign);
        }

        private void Dab(Stroke s, Aim aim, float sign)
        {
            // strength per second (a dab every frame): about one full-strength dab every tenth of a second
            float amount = Set.Strength * Mathf.Min(0.35f, Time.unscaledDeltaTime * 10f) * sign * PenPressure();
            if (s.Brush == "wet" || s.Brush == "soften") { PaintWet(s.Part, aim.Point, Set.Radius, amount, s.Brush == "soften", Set.Mirror); return; }
            Apply(s.Part, s.Layer, s.Scale, s.Brush, aim.Point, aim.Normal, Set.Radius, amount, s.PlanePt, s.PlaneN, Set.Mirror, Set.Follow);
        }

        private void EndStroke(bool keep)
        {
            var s = _stroke;
            if (s == null) return;
            _stroke = null;
            if (!keep) { Put(_cha, s.Before); return; }
            Push(_cha, s.Before, s.Brush == "wet" || s.Brush == "soften" ? "Wetness" : "Sculpt");
            Changed(_cha);
        }

        private void SendSettings() => StudioBridgePlugin.Instance?.Broadcast("shape.settings", SettingsOut());

        private static readonly string[] BrushArgs = { "id", "ids" };

        // ------------------------------------------------------------------ the brush ring

        private static Material _mat;
        private static Material Mat
        {
            get
            {
                if (_mat != null) return _mat;
                _mat = new Material(Shader.Find("Hidden/Internal-Colored")) { hideFlags = HideFlags.HideAndDontSave };
                _mat.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.SrcAlpha);
                _mat.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
                _mat.SetInt("_Cull", (int)UnityEngine.Rendering.CullMode.Off);
                _mat.SetInt("_ZWrite", 0);
                _mat.SetInt("_ZTest", (int)UnityEngine.Rendering.CompareFunction.Always);
                return _mat;
            }
        }

        private void OnGUI()
        {
            if (Event.current.type != EventType.Repaint || !_on || Time.captureFramerate > 0 || StillsApi.Capturing) return;
            var cam = Camera.main;
            if (cam == null || cam.targetTexture != null) return;
            if (Set.Mode == "select")
            {
                Mat.SetPass(0);
                GL.PushMatrix();
                GL.LoadPixelMatrix(0, Screen.width, 0, Screen.height);
                try { DrawSelect(cam); }
                finally { GL.PopMatrix(); }
                return;
            }
            if (_hover == null) return;
            string b = _stroke?.Brush ?? CurrentBrush(out _);
            CurrentBrush(out float sign);
            var col = b == "drip" ? (sign < 0 ? new Color(0.95f, 0.8f, 0.5f, 0.95f) : new Color(0.35f, 0.8f, 1f, 0.95f)) : b == "wet" ? (sign < 0 ? new Color(0.95f, 0.8f, 0.5f, 0.95f) : new Color(0.35f, 0.8f, 1f, 0.95f)) : b == "soften" ? new Color(0.95f, 0.95f, 0.95f, 0.9f) : b == "mask" ? new Color(0.35f, 0.55f, 1f, 0.95f) : b == "smooth" ? new Color(0.95f, 0.95f, 0.95f, 0.9f) : sign < 0 ? new Color(0.45f, 0.7f, 1f, 0.95f) : new Color(1f, 0.62f, 0.26f, 0.95f);
            Mat.SetPass(0);
            GL.PushMatrix();
            GL.LoadPixelMatrix(0, Screen.width, 0, Screen.height);
            Ring(cam, _hover.Point, _hover.Normal, Set.Radius, col, 2f);
            Ring(cam, _hover.Point, _hover.Normal, Set.Radius * 0.08f, col, 2f);
            // where the brush is at half strength (its falloff)
            Ring(cam, _hover.Point, _hover.Normal, Set.Radius * HalfAt(), new Color(col.r, col.g, col.b, 0.35f), 1f);
            if (_hoverHasMirror && Set.Mirror && _stroke?.Brush != "grab") Ring(cam, _hoverMirror, _hoverMirrorN, Set.Radius, new Color(col.r, col.g, col.b, 0.45f), 1.5f);
            GL.PopMatrix();
        }

        private static void Ring(Camera cam, Vector3 c, Vector3 n, float r, Color col, float w)
        {
            var a = Vector3.Cross(n, Mathf.Abs(n.y) < 0.9f ? Vector3.up : Vector3.right).normalized;
            var b = Vector3.Cross(n, a);
            const int N = 40;
            Vector3 prev = Vector3.zero;
            for (int k = 0; k <= N; k++)
            {
                float t = k * Mathf.PI * 2f / N;
                var s = cam.WorldToScreenPoint(c + (a * Mathf.Cos(t) + b * Mathf.Sin(t)) * r);
                if (k > 0 && s.z > 0 && prev.z > 0) Line(prev, s, w, col);
                prev = s;
            }
        }

        private static void Line(Vector2 a, Vector2 b, float w, Color c)
        {
            var d = b - a;
            if (d.sqrMagnitude < 0.01f) return;
            var n = new Vector2(-d.y, d.x).normalized * (w * 0.5f);
            GL.Begin(GL.QUADS);
            GL.Color(c);
            GL.Vertex3(a.x - n.x, a.y - n.y, 0); GL.Vertex3(a.x + n.x, a.y + n.y, 0);
            GL.Vertex3(b.x + n.x, b.y + n.y, 0); GL.Vertex3(b.x - n.x, b.y - n.y, 0);
            GL.End();
        }

        /// <summary>A command's point or direction: {key: [x, y, z]}.</summary>
        private static Vector3 V3(Dictionary<string, object> a, string key)
        {
            var l = a.GetList(key);
            if (l.Count < 3 || l[0] == null || l[1] == null || l[2] == null) throw new BridgeException("'" + key + "' needs x, y, z");
            try { return new Vector3(Convert.ToSingle(l[0], CultureInfo.InvariantCulture), Convert.ToSingle(l[1], CultureInfo.InvariantCulture), Convert.ToSingle(l[2], CultureInfo.InvariantCulture)); }
            catch (Exception) { throw new BridgeException("'" + key + "' needs x, y, z as numbers"); }
        }
        private static List<object> L(Vector3 v) => new List<object> { (double)v.x, (double)v.y, (double)v.z };
    }
}
