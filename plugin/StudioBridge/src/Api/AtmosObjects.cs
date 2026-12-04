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

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Things in the air you place in the scene (Look › Atmosphere), each a folder in the scene list so it's moved and
    /// turned with Studio's handles: fog banks, clouds and steam pockets (drawn by the volume pass, lit like the ground
    /// fog), and smoke / steam emitters (Unity particles: a cigarette, incense, a cup of tea, a chimney, a campfire,
    /// breath, a fog machine) that can follow a character's mouth or hand. Saved with the scene; adding, changing and
    /// removing are undoable. Smoke shows the same plume at any moment of the timeline (and in renders).
    /// </summary>
    internal static class AtmosObjects
    {
        /// <summary>The most fog banks and plumes a scene can have (each plume costs time when the timeline jumps).</summary>
        internal const int MaxObjects = 48;

        internal static readonly string[] VolumeKinds = { "fog", "cloud", "steam" };
        internal static readonly string[] SmokeKinds = { "cigarette", "incense", "steam", "chimney", "campfire", "breath", "fogMachine", "bubbles" };
        internal static readonly string[] Bones = { "mouth", "head", "handR", "handL", "fingerR", "fingerL", "hips" };

        /// <summary>
        /// A character's part (mouth, head, hands, fingertips, hips: <see cref="Bones"/>), or any other object itself
        /// (an item, a folder…). Null when there's nothing to follow. Looks through the whole skeleton: cache it.
        /// </summary>
        internal static Transform PartOf(ObjectCtrlInfo oci, string bone)
        {
            if (oci is OCIChar ch && ch.charInfo != null)
            {
                var all = ch.charInfo.GetComponentsInChildren<Transform>(true); // the first of each name is the animated skeleton
                string[] names;
                switch (bone)
                {
                    case "mouth": names = new[] { "cf_J_MouthBase_s", "cf_J_MouthBase_tr", "cf_J_Mouth_root", "cf_j_head" }; break;
                    case "handR": names = new[] { "cf_j_hand_R" }; break;
                    case "handL": names = new[] { "cf_j_hand_L" }; break;
                    case "fingerR": names = new[] { "cf_j_index03_R", "cf_j_hand_R" }; break;
                    case "fingerL": names = new[] { "cf_j_index03_L", "cf_j_hand_L" }; break;
                    case "head": names = new[] { "cf_j_head" }; break;
                    default: names = new[] { "cf_j_hips" }; break;
                }
                foreach (var n in names)
                {
                    var t = all.FirstOrDefault(x => x.name == n);
                    if (t != null) return t;
                }
                return ch.charInfo.transform;
            }
            if (oci is OCIItem it) return it.objectItem != null ? it.objectItem.transform : null;
            if (oci is OCIFolder f) return f.objectItem != null ? f.objectItem.transform : null;
            return oci?.guideObject?.transformTarget;
        }

        /// <summary>For the atmosphere's sounds: each switched-on, shown smoke source — its kind, where it is and how much.</summary>
        internal static List<KeyValuePair<string, Vector4>> Sounding()
        {
            var list = new List<KeyValuePair<string, Vector4>>();
            foreach (var kv in All())
            {
                var x = kv.Value;
                if (x == null || x.Folder == null || x.D.Type != "smoke" || !x.D.On) continue;
                if (x.Folder.treeNodeObject != null && !x.Folder.treeNodeObject.visible) continue;
                var p = x.Where(out _);
                list.Add(new KeyValuePair<string, Vector4>(x.D.Kind, new Vector4(p.x, p.y, p.z, x.D.Amount)));
            }
            return list;
        }

        internal sealed class Data
        {
            public string Type = "volume", Kind = "fog", Shape = "box", Bone = "";
            public float[] Size = { 4f, 1.2f, 4f };
            public float[] Color = { 0.9f, 0.92f, 0.95f, 1f };
            public float[] Offset = { 0f, 0f, 0f };
            public float Density = 1f, Softness = 0.5f, Wisps = 0.7f, Rise = 0f;
            public float Amount = 1f, PuffSize = 1f, Speed = 1f, Opacity = 1f, Life = 1f, Turbulence = 1f, Wind = 1f;
            public float Light; // a campfire's firelight (0 = none)
            public bool On = true;
            public int AttachTo = -1;
            /// <summary>The look that placed it ("": the user's own). The next look replaces these; changing one makes it the user's.</summary>
            public string Look = "";

            public Data Copy()
            {
                var d = (Data)MemberwiseClone();
                d.Size = (float[])Size.Clone();
                d.Color = (float[])Color.Clone();
                d.Offset = (float[])Offset.Clone();
                return d;
            }

            public static Data Preset(string type, string kind)
            {
                var d = new Data { Type = type, Kind = kind };
                if (type == "volume")
                {
                    switch (kind)
                    {
                        case "cloud": d.Shape = "sphere"; d.Size = new[] { 3f, 1.6f, 3f }; d.Density = 1.6f; d.Softness = 0.6f; d.Wisps = 0.9f; d.Rise = 0.04f; d.Color = new[] { 0.97f, 0.97f, 1f, 1f }; break;
                        case "steam": d.Shape = "sphere"; d.Size = new[] { 0.8f, 1.4f, 0.8f }; d.Density = 1.2f; d.Softness = 0.7f; d.Wisps = 1f; d.Rise = 0.35f; d.Color = new[] { 1f, 1f, 1f, 1f }; break;
                        default: d.Shape = "box"; d.Size = new[] { 4f, 1.2f, 4f }; d.Density = 0.8f; d.Softness = 0.5f; d.Wisps = 0.7f; d.Rise = 0f; break;
                    }
                }
                else
                {
                    d.Color = kind == "chimney" ? new[] { 0.42f, 0.42f, 0.44f, 1f } : kind == "campfire" ? new[] { 0.38f, 0.36f, 0.35f, 1f } : kind == "cigarette" || kind == "incense" ? new[] { 0.86f, 0.87f, 0.9f, 1f } : new[] { 1f, 1f, 1f, 1f };
                    d.Bone = kind == "breath" || kind == "bubbles" ? "mouth" : "";
                    d.Light = kind == "campfire" ? 1f : 0f;
                    if (kind == "bubbles") { d.Color = new[] { 0.9f, 0.97f, 1f, 1f }; d.Wind = 0f; } // under water: no wind
                }
                return d;
            }

            private static List<object> L(float[] a) => a.Select(x => (object)(double)x).ToList();

            public Dictionary<string, object> Wire() => new Dictionary<string, object>
            {
                { "type", Type }, { "kind", Kind }, { "shape", Shape }, { "size", L(Size) }, { "color", L(Color) }, { "offset", L(Offset) },
                { "density", (double)Density }, { "softness", (double)Softness }, { "wisps", (double)Wisps }, { "rise", (double)Rise },
                { "amount", (double)Amount }, { "puffSize", (double)PuffSize }, { "speed", (double)Speed }, { "opacity", (double)Opacity },
                { "life", (double)Life }, { "turbulence", (double)Turbulence }, { "wind", (double)Wind }, { "light", (double)Light },
                { "on", On }, { "attachTo", AttachTo }, { "bone", Bone }, { "look", Look },
            };

            public void Read(Dictionary<string, object> v)
            {
                float F(string k, float cur, float lo, float hi) => v.ContainsKey(k) ? Mathf.Clamp(Convert.ToSingle(v[k], CultureInfo.InvariantCulture), lo, hi) : cur;
                float[] A(string k, float[] cur, float lo, float hi)
                {
                    if (!(v.ContainsKey(k) && v[k] is List<object> l) || l.Count < 3) return cur;
                    return Enumerable.Range(0, cur.Length).Select(i => i < l.Count ? Mathf.Clamp(Convert.ToSingle(l[i], CultureInfo.InvariantCulture), lo, hi) : cur[i]).ToArray();
                }
                if (v.ContainsKey("kind"))
                {
                    string k = Convert.ToString(v["kind"]);
                    if (!(Type == "volume" ? VolumeKinds : SmokeKinds).Contains(k)) throw new BridgeException("Unknown kind: " + k);
                    Kind = k;
                }
                if (v.ContainsKey("shape")) Shape = Convert.ToString(v["shape"]) == "sphere" ? "sphere" : "box";
                if (v.ContainsKey("bone"))
                {
                    string b = Convert.ToString(v["bone"]) ?? "";
                    if (b != "" && !Bones.Contains(b)) throw new BridgeException("Unknown part: " + b);
                    Bone = b;
                }
                if (v.ContainsKey("attachTo")) AttachTo = Convert.ToInt32(v["attachTo"], CultureInfo.InvariantCulture);
                if (v.ContainsKey("on")) On = Convert.ToBoolean(v["on"]);
                if (v.ContainsKey("look")) { string lk = Convert.ToString(v["look"]) ?? ""; Look = lk.Length > 200 ? lk.Substring(0, 200) : lk; }
                Size = A("size", Size, 0.05f, 500f);
                Color = A("color", Color, 0f, 4f);
                Offset = A("offset", Offset, -2f, 2f);
                Density = F("density", Density, 0f, 20f);
                Softness = F("softness", Softness, 0.02f, 1f);
                Wisps = F("wisps", Wisps, 0f, 1f);
                Rise = F("rise", Rise, -2f, 5f);
                Amount = F("amount", Amount, 0f, 5f);
                PuffSize = F("puffSize", PuffSize, 0.1f, 5f);
                Speed = F("speed", Speed, 0f, 5f);
                Opacity = F("opacity", Opacity, 0f, 3f);
                Life = F("life", Life, 0.2f, 4f);
                Turbulence = F("turbulence", Turbulence, 0f, 5f);
                Wind = F("wind", Wind, 0f, 5f);
                Light = F("light", Light, 0f, 5f);
            }
        }

        // ------------------------------------------------------------------ the thing on a folder

        internal sealed class KfAtmos : MonoBehaviour
        {
            public OCIFolder Folder;
            public string Id = Guid.NewGuid().ToString("N");
            public Data D = new Data();
            private ParticleSystem _ps, _embers;
            private Material _mat, _emberMat;
            private Light _fire;
            private Transform _follow;
            private int _followOf = -2;
            private string _followKey;
            private float _lastTl = float.NaN, _nextResim;
            private bool _jumped;
            private bool _resettle = true, _reconfigure;
            private string _builtKind;

            public bool Visible => Folder?.objectItem != null && Folder.objectItem.activeInHierarchy && (Folder.treeNodeObject == null || Folder.treeNodeObject.visible);

            /// <summary>New settings: made again as they'd be by now (the plume settled).</summary>
            public void Apply()
            {
                if (D.Type == "smoke") { Build(); Configure(true); }
                else ClearSmoke();
                _resettle = true;
                FxApi.Refresh();
            }

            /// <summary>A value changed by a timeline key: taken over as it plays, without starting the plume again.</summary>
            private bool _wasOn = true;
            public void Keyed()
            {
                _reconfigure = true;
                if (D.On != _wasOn) { _wasOn = D.On; FxApi.Refresh(); }
            }

            /// <summary>Its particles' renderers (hidden while the fog's shadows are drawn).</summary>
            internal IEnumerable<Renderer> Renderers()
            {
                if (_ps != null) yield return _ps.GetComponent<Renderer>();
                if (_embers != null) yield return _embers.GetComponent<Renderer>();
            }

            private void ClearSmoke()
            {
                if (_ps != null) { Destroy(_ps.gameObject); _ps = null; }
                if (_embers != null) { Destroy(_embers.gameObject); _embers = null; }
                if (_fire != null) { Destroy(_fire.gameObject); _fire = null; }
                _builtKind = null;
            }

            private void OnDestroy()
            {
                if (_mat != null) Destroy(_mat);
                if (_emberMat != null) Destroy(_emberMat);
                FxApi.Refresh();
            }

            /// <summary>
            /// What it follows: a character's part (mouth, head, hand, fingertip), or any other object (an item, a folder),
            /// or nothing (its own folder). Null: it stays with its folder.
            /// </summary>
            internal Transform Follow()
            {
                if (D.AttachTo < 0 || (Folder != null && Folder.objectInfo.dicKey == D.AttachTo)) return null;
                if (_follow != null && _followOf == D.AttachTo && _followKey == D.Bone) return _follow;
                _followOf = D.AttachTo;
                _followKey = D.Bone;
                _follow = PartOf(SceneApi.FindOci(D.AttachTo), D.Bone);
                return _follow;
            }

            /// <summary>Where it is now: where it follows (with its nudge), or its folder.</summary>
            internal Vector3 Where(out Quaternion rot)
            {
                var f = Follow();
                var t = Folder.objectItem.transform;
                if (f == null) { rot = t.rotation; return t.position; }
                rot = f.rotation;
                return f.position + f.rotation * new Vector3(D.Offset[0], D.Offset[1], D.Offset[2]);
            }

            private bool Forward => D.Kind == "breath" || D.Kind == "fogMachine" || D.Kind == "bubbles";

            private int Layer()
            {
                var cam = Camera.main;
                int layer = Folder?.objectItem != null ? Folder.objectItem.layer : 0;
                if (cam != null && (cam.cullingMask & (1 << layer)) == 0)
                    foreach (int l in new[] { 11, 10, 0 })
                        if ((cam.cullingMask & (1 << l)) != 0) { layer = l; break; }
                return layer;
            }

            private ParticleSystem NewSystem(string name, Material mat)
            {
                var go = new GameObject(name);
                go.transform.SetParent(transform, false);
                go.layer = Layer(); // on a layer Studio's camera draws
                var ps = go.AddComponent<ParticleSystem>();
                ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                var r = go.GetComponent<ParticleSystemRenderer>();
                r.material = mat;
                r.renderMode = ParticleSystemRenderMode.Billboard;
                r.sortMode = ParticleSystemSortMode.Distance;
                r.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                r.receiveShadows = false;
                return ps;
            }

            private void Build()
            {
                if (_ps == null)
                {
                    _mat = new Material(FxApi.GetShader("Smoke")) { hideFlags = HideFlags.HideAndDontSave };
                    _ps = NewSystem("KF Smoke", _mat);
                }
                _mat.mainTexture = D.Kind == "bubbles" ? Bubble() : Puff();
                bool fire = D.Kind == "campfire";
                if (fire && _embers == null)
                {
                    _emberMat = new Material(FxApi.GetShader("Smoke")) { hideFlags = HideFlags.HideAndDontSave };
                    _emberMat.mainTexture = Spark();
                    _embers = NewSystem("KF Embers", _emberMat);
                }
                if (!fire && _embers != null) { Destroy(_embers.gameObject); _embers = null; }
                if (fire && _fire == null)
                {
                    var go = new GameObject("KF Firelight");
                    go.transform.SetParent(transform, false);
                    _fire = go.AddComponent<Light>();
                    _fire.type = LightType.Point;
                    _fire.shadows = LightShadows.None;
                    _fire.color = new Color(1f, 0.58f, 0.24f);
                }
                if (!fire && _fire != null) { Destroy(_fire.gameObject); _fire = null; }
            }

            /// <summary>The preset's numbers, scaled by the settings, onto the particles. restart: from nothing (new settings).</summary>
            private void Configure(bool restart)
            {
                var ps = _ps;
                if (ps == null) return;
                if (restart || _builtKind != D.Kind)
                {
                    ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                    ps.useAutoRandomSeed = false;
                    ps.randomSeed = (uint)(Id.GetHashCode() & 0x7fffffff);
                    _builtKind = D.Kind;
                    _resettle = true;
                }
                float rate, life, speed, size0, size1, rise, noise, opacity, radius, angle;
                switch (D.Kind)
                {
                    case "incense": rate = 10; life = 5; speed = 0.01f; size0 = 0.01f; size1 = 0.18f; rise = 0.1f; noise = 0.05f; opacity = 0.3f; radius = 0.002f; angle = 4; break;
                    case "steam": rate = 22; life = 2.5f; speed = 0.05f; size0 = 0.04f; size1 = 0.35f; rise = 0.25f; noise = 0.12f; opacity = 0.22f; radius = 0.05f; angle = 10; break;
                    case "chimney": rate = 18; life = 7; speed = 0.6f; size0 = 0.4f; size1 = 3f; rise = 0.6f; noise = 0.4f; opacity = 0.45f; radius = 0.25f; angle = 8; break;
                    case "campfire": rate = 26; life = 5; speed = 0.5f; size0 = 0.25f; size1 = 2f; rise = 0.9f; noise = 0.35f; opacity = 0.4f; radius = 0.35f; angle = 12; break;
                    case "breath": rate = 45; life = 1.6f; speed = 0.45f; size0 = 0.03f; size1 = 0.35f; rise = 0.05f; noise = 0.08f; opacity = 0.22f; radius = 0.01f; angle = 14; break;
                    case "fogMachine": rate = 20; life = 9; speed = 1.4f; size0 = 0.3f; size1 = 1.8f; rise = -0.08f; noise = 0.25f; opacity = 0.18f; radius = 0.08f; angle = 18; break;
                    case "bubbles": rate = 26; life = 3.2f; speed = 0.22f; size0 = 0.014f; size1 = 0.024f; rise = 0.42f; noise = 0.06f; opacity = 0.9f; radius = 0.012f; angle = 28; break;
                    default: rate = 14; life = 4.5f; speed = 0.02f; size0 = 0.012f; size1 = 0.22f; rise = 0.12f; noise = 0.06f; opacity = 0.35f; radius = 0.003f; angle = 5; break;
                }
                life *= D.Life;
                var main = ps.main;
                bool bubbles = D.Kind == "bubbles";
                main.duration = D.Kind == "breath" || bubbles ? 3.6f : 5f;
                main.loop = true;
                main.startLifetime = new ParticleSystem.MinMaxCurve(life * 0.75f, life);
                main.startSpeed = new ParticleSystem.MinMaxCurve(speed * D.Speed * 0.7f, speed * D.Speed * 1.3f);
                // bubbles: some small, a few big
                main.startSize = new ParticleSystem.MinMaxCurve(size0 * D.PuffSize * (bubbles ? 0.45f : 0.8f), size0 * D.PuffSize * (bubbles ? 1.8f : 1.2f));
                // a bubble's light catches on its top left: it doesn't turn
                main.startRotation = bubbles ? new ParticleSystem.MinMaxCurve(0f) : new ParticleSystem.MinMaxCurve(0f, Mathf.PI * 2f);
                var c = D.Color;
                main.startColor = new Color(c[0], c[1], c[2], 1f);
                main.simulationSpace = ParticleSystemSimulationSpace.World;
                main.maxParticles = 4000;
                var em = ps.emission;
                em.enabled = true;
                if (D.Kind == "breath" || bubbles)
                {
                    // a breath every 3.6 s: out for about 0.7 s (under water, a burst of bubbles)
                    var curve = new AnimationCurve(new Keyframe(0f, 0f), new Keyframe(0.03f, 1f), new Keyframe(0.17f, 1f), new Keyframe(0.22f, 0f), new Keyframe(1f, 0f));
                    em.rateOverTime = new ParticleSystem.MinMaxCurve(rate * D.Amount, curve);
                }
                else em.rateOverTime = rate * D.Amount;
                var sh = ps.shape;
                sh.enabled = true;
                sh.shapeType = ParticleSystemShapeType.Cone;
                sh.angle = angle;
                sh.radius = Mathf.Max(0.001f, radius * D.PuffSize);
                var vel = ps.velocityOverLifetime;
                vel.enabled = true;
                vel.space = ParticleSystemSimulationSpace.World;
                vel.x = new ParticleSystem.MinMaxCurve(0f);
                vel.z = new ParticleSystem.MinMaxCurve(0f);
                vel.y = new ParticleSystem.MinMaxCurve(rise * D.Speed);
                var nz = ps.noise;
                nz.enabled = true;
                nz.strength = noise * D.Turbulence;
                nz.frequency = D.Kind == "chimney" || D.Kind == "campfire" ? 0.6f : 2.5f;
                nz.scrollSpeed = 0.3f;
                nz.octaveCount = 2;
                nz.damping = true;
                var sz = ps.sizeOverLifetime;
                sz.enabled = true;
                sz.size = new ParticleSystem.MinMaxCurve(size1 / size0, new AnimationCurve(new Keyframe(0f, size0 / size1), new Keyframe(1f, 1f, 0.6f, 0.6f)));
                var col = ps.colorOverLifetime;
                col.enabled = true;
                var g = new Gradient();
                float a = Mathf.Clamp01(opacity * D.Opacity);
                g.SetKeys(new[] { new GradientColorKey(Color.white, 0f), new GradientColorKey(Color.white, 1f) },
                          new[] { new GradientAlphaKey(0f, 0f), new GradientAlphaKey(a, 0.08f), new GradientAlphaKey(a * 0.6f, 0.5f), new GradientAlphaKey(0f, 1f) });
                col.color = g;
                var rot = ps.rotationOverLifetime;
                rot.enabled = !bubbles;
                rot.z = new ParticleSystem.MinMaxCurve(-0.6f, 0.6f);
                var force = ps.forceOverLifetime;
                force.enabled = true;
                force.space = ParticleSystemSimulationSpace.World;
                if (_embers != null) ConfigureEmbers(restart);
            }

            /// <summary>A campfire's sparks: small, bright, rising fast and flickering out.</summary>
            private void ConfigureEmbers(bool restart)
            {
                var ps = _embers;
                if (restart)
                {
                    ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                    ps.useAutoRandomSeed = false;
                    ps.randomSeed = (uint)((Id.GetHashCode() * 31 + 7) & 0x7fffffff);
                }
                var main = ps.main;
                main.duration = 5f;
                main.loop = true;
                main.startLifetime = new ParticleSystem.MinMaxCurve(0.8f, 2.2f);
                main.startSpeed = new ParticleSystem.MinMaxCurve(0.4f * D.Speed, 1.4f * D.Speed);
                main.startSize = new ParticleSystem.MinMaxCurve(0.008f * D.PuffSize, 0.02f * D.PuffSize);
                main.startColor = new ParticleSystem.MinMaxGradient(new Color(1f, 0.75f, 0.35f), new Color(1f, 0.45f, 0.12f));
                main.simulationSpace = ParticleSystemSimulationSpace.World;
                main.maxParticles = 600;
                var em = ps.emission;
                em.rateOverTime = 14f * D.Amount * Mathf.Max(0f, D.Light);
                var sh = ps.shape;
                sh.shapeType = ParticleSystemShapeType.Cone;
                sh.angle = 18;
                sh.radius = 0.25f * D.PuffSize;
                var vel = ps.velocityOverLifetime;
                vel.enabled = true;
                vel.space = ParticleSystemSimulationSpace.World;
                vel.x = new ParticleSystem.MinMaxCurve(0f);
                vel.z = new ParticleSystem.MinMaxCurve(0f);
                vel.y = new ParticleSystem.MinMaxCurve(0.6f * D.Speed);
                var nz = ps.noise;
                nz.enabled = true;
                nz.strength = 0.5f;
                nz.frequency = 3f;
                nz.scrollSpeed = 1f;
                var col = ps.colorOverLifetime;
                col.enabled = true;
                var g = new Gradient();
                g.SetKeys(new[] { new GradientColorKey(Color.white, 0f), new GradientColorKey(new Color(1f, 0.5f, 0.3f), 1f) },
                          new[] { new GradientAlphaKey(1f, 0f), new GradientAlphaKey(0.9f, 0.6f), new GradientAlphaKey(0f, 1f) });
                col.color = g;
                var force = ps.forceOverLifetime;
                force.enabled = true;
                force.space = ParticleSystemSimulationSpace.World;
            }

            private void LateUpdate()
            {
                if (_ps == null) return;
                if (_reconfigure) { _reconfigure = false; Configure(false); }
                // where it is: what it follows (with its nudge), or its folder
                var f = Follow();
                var t = _ps.transform;
                var pos = Where(out var rot);
                t.position = pos;
                // a mouth breathes the way the head faces; smoke and steam go up
                t.rotation = Forward ? rot * Quaternion.Euler(D.Bone == "mouth" && f != null ? 10f : 0f, 0f, 0f) : Quaternion.LookRotation(Vector3.up);
                if (_embers != null) { _embers.transform.position = pos; _embers.transform.rotation = Quaternion.LookRotation(Vector3.up); }
                // the wind pushes it
                var w = Atmos.WindNow() * D.Wind * 0.6f;
                foreach (var ps in new[] { _ps, _embers })
                {
                    if (ps == null) continue;
                    var force = ps.forceOverLifetime;
                    force.x = new ParticleSystem.MinMaxCurve(w.x);
                    force.y = new ParticleSystem.MinMaxCurve(0f);
                    force.z = new ParticleSystem.MinMaxCurve(w.z);
                }
                Shade(pos);
                Firelight(pos);

                // switched off, or hidden in the scene list (Studio hides a folder without switching off what's in it)
                if (!D.On || !Visible)
                {
                    if (!Visible) _resettle = true; // shown again: as it would be by now, not from nothing
                    if (_ps != null && (_ps.isEmitting || _ps.particleCount > 0)) _ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                    if (_embers != null && (_embers.isEmitting || _embers.particleCount > 0)) _embers.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                    return;
                }
                // the same plume at any moment: a jump on the timeline (or new settings) makes it again, as it would be by now
                float tl = TimelineApi.PlaybackTime();
                bool running = TimelineApi.Playing() || Time.captureFramerate > 0;
                if (!running && !float.IsNaN(_lastTl) && Mathf.Abs(tl - _lastTl) > 1e-4f) _jumped = true;
                // made again at most a few times a second while scrubbing, and only a few plumes a frame
                if ((_resettle || _jumped) && Time.unscaledTime >= _nextResim && Atmos.TakeResim())
                {
                    _resettle = _jumped = false;
                    _nextResim = Time.unscaledTime + (running ? 0f : 0.15f);
                    float window = Mathf.Min(_ps.main.startLifetime.constantMax * 1.1f + 0.5f, 12f);
                    _ps.Simulate(window, true, true);
                    _ps.Play(true);
                    if (_embers != null) { _embers.Simulate(2.5f, true, true); _embers.Play(true); }
                }
                else
                {
                    if (!_ps.isPlaying) _ps.Play(true);
                    if (_embers != null && !_embers.isPlaying) _embers.Play(true);
                }
                _lastTl = tl;
                Stir();
            }

            private ParticleSystem.Particle[] _buf;

            /// <summary>Characters moving through the smoke push it along and curl it around them.</summary>
            private void Stir()
            {
                var pushers = Atmos.Pushers();
                if (pushers.Count == 0 || _ps.particleCount == 0) return;
                var at = _ps.transform.position;
                float reach = 1.5f + _ps.main.startLifetime.constantMax * 0.6f;
                if (!pushers.Any(p => (p.Pos - at).sqrMagnitude < reach * reach * 4f && p.Vel.sqrMagnitude > 0.01f)) return;
                if (_buf == null || _buf.Length < _ps.main.maxParticles) _buf = new ParticleSystem.Particle[_ps.main.maxParticles];
                int n = _ps.GetParticles(_buf);
                float dt = Mathf.Clamp(Time.deltaTime, 0f, 0.1f);
                bool any = false;
                for (int i = 0; i < n; i++)
                {
                    var pp = _buf[i].position;
                    Vector3 add = Vector3.zero;
                    foreach (var pu in pushers)
                    {
                        var d = pp - pu.Pos;
                        float r = pu.Radius * 1.6f;
                        float f = Mathf.Exp(-d.sqrMagnitude / (r * r));
                        if (f < 0.02f) continue;
                        // along the move, and swirling around the body
                        var swirl = Vector3.Cross(pu.Vel, d.normalized) * 0.5f;
                        add += (pu.Vel * 0.9f + swirl) * f;
                    }
                    if (add.sqrMagnitude < 1e-6f) continue;
                    _buf[i].velocity += add * dt * 6f;
                    any = true;
                }
                if (any) _ps.SetParticles(_buf, n);
            }

            /// <summary>A campfire's own light: warm and flickering, on the map and (with Lights on characters) on characters.</summary>
            private void Firelight(Vector3 at)
            {
                if (_fire == null) return;
                bool on = D.On && D.Light > 0f && Visible;
                _fire.enabled = on;
                if (!on) return;
                float t = Atmos.ClockNow();
                float flicker = 0.75f + 0.35f * Mathf.PerlinNoise(t * 7.3f, 0.3f) + 0.15f * Mathf.PerlinNoise(t * 19f, 4.1f);
                _fire.transform.position = at + Vector3.up * 0.35f * D.PuffSize;
                _fire.intensity = Mathf.Clamp(D.Light * flicker * 1.4f, 0f, 8f);
                _fire.range = 4f * Mathf.Max(0.3f, D.PuffSize) * Mathf.Max(0.5f, D.Light);
            }

            internal Light Fire => _fire != null && _fire.enabled ? _fire : null;

            /// <summary>
            /// The scene's light on it, as tints of the colour that was picked (never darker than a light shade of it):
            /// the ambient light's hue, the strongest light that reaches it (its hue, and a glow looking towards it).
            /// </summary>
            private void Shade(Vector3 at)
            {
                if (_mat == null) return;
                var amb = RenderSettings.ambientLight;
                Color ambHue = amb.maxColorComponent > 0.05f ? amb / amb.maxColorComponent : Color.white;
                Color key = Color.white;
                Vector3 dir = Vector3.up;
                float best = 0f;
                foreach (var l in LightsApi.LightsOn())
                {
                    var lt = l.light;
                    float s;
                    Vector3 d;
                    if (lt.type == LightType.Directional) { s = lt.intensity; d = -lt.transform.forward; }
                    else
                    {
                        var v = lt.transform.position - at;
                        float dist = v.magnitude;
                        if (dist > lt.range) continue;
                        s = lt.intensity * Mathf.Pow(1f - dist / lt.range, 2f);
                        d = v / Mathf.Max(1e-4f, dist);
                    }
                    if (s > best) { best = s; key = lt.color.maxColorComponent > 0.01f ? lt.color / lt.color.maxColorComponent : Color.white; dir = d; }
                }
                // a campfire lights its own smoke from below
                if (_fire != null && _fire.enabled && _fire.intensity > best) { best = _fire.intensity * 0.5f; key = _fire.color; dir = Vector3.down; }
                _mat.SetColor("_KfSmokeAmb", new Color(ambHue.r, ambHue.g, ambHue.b, 0.2f));
                _mat.SetColor("_KfSmokeKey", new Color(key.r, key.g, key.b, 0.3f * Mathf.Clamp01(best)));
                _mat.SetVector("_KfSmokeKeyDir", dir);
                _mat.SetFloat("_KfSmokeGlow", 0.6f * Mathf.Clamp(best, 0f, 1.5f));
                if (_emberMat != null)
                {
                    _emberMat.SetColor("_KfSmokeAmb", new Color(1f, 1f, 1f, 0f));
                    _emberMat.SetColor("_KfSmokeKey", new Color(1f, 1f, 1f, 0f));
                    _emberMat.SetFloat("_KfSmokeGlow", 0f);
                }
            }

            public int Particles => _ps != null ? _ps.particleCount : 0;

            // ---- its outline in Studio's view while it's selected (not in pictures or renders)
            private static Material _lineMat;

            private bool Selected()
            {
                var ctrl = Singleton<Studio.Studio>.Instance?.treeNodeCtrl;
                return ctrl != null && Folder?.treeNodeObject != null && ctrl.selectNodes.Contains(Folder.treeNodeObject);
            }

            private void OnRenderObject()
            {
                var cam = Camera.current;
                if (cam == null || cam != Camera.main || cam.targetTexture != null || Atmos.Rendering || !Visible || !Selected()) return;
                if (_lineMat == null)
                {
                    var sh = Shader.Find("Hidden/Internal-Colored");
                    if (sh == null) return;
                    _lineMat = new Material(sh) { hideFlags = HideFlags.HideAndDontSave };
                    _lineMat.SetInt("_ZTest", (int)UnityEngine.Rendering.CompareFunction.Always);
                    _lineMat.SetInt("_Cull", (int)UnityEngine.Rendering.CullMode.Off);
                    _lineMat.SetInt("_ZWrite", 0);
                }
                _lineMat.SetPass(0);
                GL.PushMatrix();
                var pos = Where(out var rot);
                if (D.Type == "volume")
                {
                    var folderRot = Folder.objectItem.transform.rotation;
                    GL.MultMatrix(Matrix4x4.TRS(pos, folderRot, new Vector3(D.Size[0], D.Size[1], D.Size[2]) * 0.5f));
                    GL.Begin(GL.LINES);
                    GL.Color(new Color(0.55f, 0.8f, 1f, 0.7f));
                    if (D.Kind == "fog" && D.Shape == "box")
                    {
                        var c = new[] { new Vector3(-1, -1, -1), new Vector3(1, -1, -1), new Vector3(1, -1, 1), new Vector3(-1, -1, 1), new Vector3(-1, 1, -1), new Vector3(1, 1, -1), new Vector3(1, 1, 1), new Vector3(-1, 1, 1) };
                        int[] e = { 0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7 };
                        for (int k = 0; k < e.Length; k++) GL.Vertex(c[e[k]]);
                    }
                    else
                    {
                        // three rings: an ellipsoid's outline
                        for (int ax = 0; ax < 3; ax++)
                            for (int k = 0; k < 48; k++)
                            {
                                float a0 = k / 48f * Mathf.PI * 2f, a1 = (k + 1) / 48f * Mathf.PI * 2f;
                                Vector3 P(float a) => ax == 0 ? new Vector3(Mathf.Cos(a), Mathf.Sin(a), 0) : ax == 1 ? new Vector3(Mathf.Cos(a), 0, Mathf.Sin(a)) : new Vector3(0, Mathf.Cos(a), Mathf.Sin(a));
                                GL.Vertex(P(a0));
                                GL.Vertex(P(a1));
                            }
                    }
                    GL.End();
                }
                else
                {
                    // a small cross where the smoke comes from
                    GL.MultMatrix(Matrix4x4.TRS(pos, Quaternion.identity, Vector3.one * 0.06f));
                    GL.Begin(GL.LINES);
                    GL.Color(new Color(1f, 0.7f, 0.35f, 0.9f));
                    GL.Vertex3(-1, 0, 0); GL.Vertex3(1, 0, 0);
                    GL.Vertex3(0, -1, 0); GL.Vertex3(0, 1, 0);
                    GL.Vertex3(0, 0, -1); GL.Vertex3(0, 0, 1);
                    GL.End();
                }
                GL.PopMatrix();
            }
        }

        private static Texture2D _spark;

        /// <summary>A small hot spark: a bright core with a soft edge.</summary>
        private static Texture2D Spark()
        {
            if (_spark != null) return _spark;
            const int N = 32;
            var px = new Color32[N * N];
            for (int y = 0; y < N; y++)
                for (int x = 0; x < N; x++)
                {
                    float dx = (x + 0.5f) / N - 0.5f, dy = (y + 0.5f) / N - 0.5f;
                    float a = Mathf.Exp(-(dx * dx + dy * dy) * 60f);
                    px[x + y * N] = new Color32(255, 255, 255, (byte)(Mathf.Clamp01(a) * 255));
                }
            _spark = new Texture2D(N, N, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp, hideFlags = HideFlags.HideAndDontSave };
            _spark.SetPixels32(px);
            _spark.Apply(true);
            return _spark;
        }

        private static Texture2D _bubble;

        /// <summary>A bubble: clear in the middle, a bright rim, a highlight up on the left (red: brightness, alpha: how much).</summary>
        private static Texture2D Bubble()
        {
            if (_bubble != null) return _bubble;
            const int N = 64;
            var px = new Color32[N * N];
            for (int y = 0; y < N; y++)
                for (int x = 0; x < N; x++)
                {
                    float u = (x + 0.5f) / N * 2f - 1f, v = (y + 0.5f) / N * 2f - 1f;
                    float r = Mathf.Sqrt(u * u + v * v);
                    float edge = Mathf.Clamp01((1f - r) / 0.08f);                        // soft outside edge
                    float rim = Mathf.Clamp01((r - 0.55f) / 0.4f);                       // stronger towards the rim
                    float hx = u + 0.38f, hy = v - 0.38f;
                    float glint = Mathf.Exp(-(hx * hx + hy * hy) / 0.025f);              // the light on its top left
                    float a = Mathf.Clamp01((0.07f + rim * rim * 0.85f + glint) * edge);
                    byte b = (byte)(Mathf.Clamp01(0.7f + 0.3f * rim + glint) * 255);
                    px[x + y * N] = new Color32(b, b, b, (byte)(a * 255));
                }
            _bubble = new Texture2D(N, N, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear, hideFlags = HideFlags.HideAndDontSave };
            _bubble.SetPixels32(px);
            _bubble.Apply(true);
            return _bubble;
        }

        private static Texture2D _puff;

        /// <summary>A soft, lumpy puff (alpha), lighter on top (red, for a little shading).</summary>
        private static Texture2D Puff()
        {
            if (_puff != null) return _puff;
            const int N = 128;
            var px = new Color32[N * N];
            var rnd = new System.Random(77);
            var blobs = Enumerable.Range(0, 9).Select(_ => new Vector3((float)rnd.NextDouble() * 0.5f + 0.25f, (float)rnd.NextDouble() * 0.5f + 0.25f, (float)rnd.NextDouble() * 0.18f + 0.14f)).ToArray();
            for (int y = 0; y < N; y++)
                for (int x = 0; x < N; x++)
                {
                    float u = (x + 0.5f) / N, v = (y + 0.5f) / N;
                    float a = 0f;
                    foreach (var bl in blobs)
                    {
                        float dx = u - bl.x, dy = v - bl.y;
                        a = Mathf.Max(a, Mathf.Exp(-(dx * dx + dy * dy) / (bl.z * bl.z)));
                    }
                    float r = Mathf.Sqrt((u - 0.5f) * (u - 0.5f) + (v - 0.5f) * (v - 0.5f));
                    a *= Mathf.Clamp01((0.5f - r) * 4f);
                    a *= 0.75f + 0.25f * Mathf.PerlinNoise(u * 9f, v * 9f);
                    byte shade = (byte)(Mathf.Clamp01(0.5f + (v - 0.5f) * 0.9f) * 255);
                    px[x + y * N] = new Color32(shade, shade, shade, (byte)(Mathf.Clamp01(a) * 255));
                }
            _puff = new Texture2D(N, N, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear, hideFlags = HideFlags.HideAndDontSave };
            _puff.SetPixels32(px);
            _puff.Apply(true);
            return _puff;
        }

        // ------------------------------------------------------------------ the scene's ones

        private static Studio.Studio S => Singleton<Studio.Studio>.Instance;

        private static KfAtmos Of(OCIFolder f)
        {
            if (f?.objectItem == null) return null;
            var t = f.objectItem.transform;
            for (int i = 0; i < t.childCount; i++)
            {
                var a = t.GetChild(i).GetComponent<KfAtmos>();
                if (a != null) return a;
            }
            return null;
        }

        private static readonly List<KeyValuePair<int, KfAtmos>> _all = new List<KeyValuePair<int, KfAtmos>>();
        private static int _allFrame = -1, _seenCount = -1;

        /// <summary>The scene's fog banks and plumes (looked up once a frame; adding one looks again).</summary>
        private static List<KeyValuePair<int, KfAtmos>> All()
        {
            // looked again when one went (removed, undone, deleted in Studio) or was added this frame
            if (_allFrame != Time.frameCount || S == null || _all.Any(kv => kv.Value == null || !S.dicObjectCtrl.ContainsKey(kv.Key)) || _seenCount != S.dicObjectCtrl.Count)
            {
                _allFrame = Time.frameCount;
                _seenCount = S != null ? S.dicObjectCtrl.Count : -1;
                _all.Clear();
                if (S != null)
                    foreach (var kv in S.dicObjectCtrl)
                        if (kv.Value is OCIFolder f && Of(f) is KfAtmos a) _all.Add(new KeyValuePair<int, KfAtmos>(kv.Key, a));
            }
            return _all;
        }

        internal static IEnumerable<Renderer> ParticleRenderers() => All().SelectMany(kv => kv.Value.Renderers()).Where(r => r != null);

        private static KfAtmos ById(string id) => All().Select(kv => kv.Value).FirstOrDefault(a => a.Id == id);

        internal static bool AnyVolume() => All().Any(kv => kv.Value.D.Type == "volume" && kv.Value.D.On && kv.Value.Visible);
        internal static bool AnyEmitter() => All().Any(kv => kv.Value.D.Type == "smoke" && kv.Value.D.On && kv.Value.Visible);

        private static readonly Matrix4x4[] _vm = new Matrix4x4[8];
        private static readonly Vector4[] _va = new Vector4[8], _vc = new Vector4[8];

        /// <summary>The fog banks, clouds and steam pockets that show (up to 8), set on the volume shader; their number.</summary>
        internal static int FillVolumes(Material m)
        {
            int n = 0;
            foreach (var kv in All())
            {
                if (n >= 8) break;
                var a = kv.Value;
                if (a.D.Type != "volume" || !a.D.On || !a.Visible) continue;
                var t = a.Folder.objectItem.transform;
                var half = new Vector3(a.D.Size[0], a.D.Size[1], a.D.Size[2]) * 0.5f;
                // where it follows (a fog bank around a character, steam over a cup), turned as its folder is
                var at = a.Where(out _);
                _vm[n] = Matrix4x4.TRS(at, t.rotation, half).inverse;
                float shape = a.D.Kind == "cloud" ? 2f : a.D.Kind == "steam" ? 3f : a.D.Shape == "sphere" ? 1f : 0f;
                _va[n] = new Vector4(shape, a.D.Density, a.D.Softness, a.D.Wisps);
                _vc[n] = new Vector4(a.D.Color[0], a.D.Color[1], a.D.Color[2], a.D.Rise);
                n++;
            }
            for (int i = n; i < 8; i++) { _vm[i] = Matrix4x4.identity; _va[i] = Vector4.zero; _vc[i] = Vector4.zero; }
            m.SetMatrixArray("_KfVMat", _vm);
            m.SetVectorArray("_KfVA", _va);
            m.SetVectorArray("_KfVCol", _vc);
            return n;
        }

        /// <summary>Campfires' own lights that are on (drawn onto characters with Lights on characters).</summary>
        internal static List<Light> FireLights() => All().Select(kv => kv.Value.Fire).Where(l => l != null).ToList();

        public static void Register(CommandRouter r)
        {
            r.Add("atmos.list", a => List());
            // args: {id} — the height of a character's lowest foot or toe (m): where its ground is, for the ground fog
            r.Add("atmos.feet", a =>
            {
                var c = (SceneApi.FindOci(a.GetInt("id", -1)) as OCIChar)?.charInfo ?? throw new BridgeException("Pick a character");
                // the body's own feet: the first bone of each name (the animated skeleton; a character carries other
                // copies of these names further in, which don't follow the pose)
                var all = c.GetComponentsInChildren<Transform>(true);
                var ys = new[] { "cf_j_foot_L", "cf_j_foot_R", "cf_j_toes_L", "cf_j_toes_R" }
                    .Select(n => all.FirstOrDefault(t => t.name == n)).Where(t => t != null).Select(t => t.position.y).ToList();
                if (ys.Count == 0) throw new BridgeException("That character has no feet to find");
                return (double)(ys.Min() - 0.06f); // the sole is a little below the ankle and toe joints
            });
            r.Add("atmos.add", Add);
            r.Add("atmos.set", Set);
            r.Add("atmos.remove", a =>
            {
                var f = SceneApi.FindOci(a.GetInt("id", -1)) as OCIFolder;
                var x = Of(f) ?? throw new BridgeException("That isn't in the scene any more");
                UndoStack.Push(new AddUndo(f, x.D.Copy(), "Remove " + Title(x.D).ToLowerInvariant()).Restore());
                FxApi.Refresh();
                return true;
            });
            // tests: how many smoke puffs each emitter has, and the ground fog's disturbance
            r.Add("atmos.probe", a => new Dictionary<string, object>
            {
                { "particles", All().ToDictionary(kv => kv.Key.ToString(CultureInfo.InvariantCulture), kv => (object)kv.Value.Particles) },
                { "field", Atmos.FieldProbe() },
                // where each one is now (following something, or its folder)
                { "where", All().ToDictionary(kv => kv.Key.ToString(CultureInfo.InvariantCulture), kv => { var p = kv.Value.Where(out _); return (object)new List<object> { (double)p.x, (double)p.y, (double)p.z }; }) },
                { "fireLights", FireLights().Where(l => l.enabled && l.intensity > 0f).Select(l => (object)(double)l.intensity).ToList() },
                { "weather", Atmos.WeatherParticles() },
                { "weatherAt", Atmos.WeatherProbe() },
                { "rain", (double)ShapeApi.RainNow() },
            });
            r.Add("atmos.soak", a =>
            {
                var ids = a.GetList("ids").Select(o => Convert.ToInt32(o, CultureInfo.InvariantCulture)).ToList();
                if (ids.Count == 0) ids = S.dicObjectCtrl.Where(kv => kv.Value is OCIChar).Select(kv => kv.Key).ToList();
                if (ids.Count == 0) throw new BridgeException("There's no character to soak");
                UndoStack.BeginGroup();
                try { foreach (int id in ids) ShapeApi.SoakInRain(id); }
                finally { UndoStack.EndGroup("Soak in rain"); }
                return ids.Count;
            });
            try { RegisterSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Atmosphere objects won't be saved with scenes (KKAPI): " + e.Message); }
            if (TimelineApi.Available)
            {
                try { RegisterTracks(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Atmosphere objects can't be animated (Timeline): " + e.Message); }
            }
        }

        private static string Title(Data d)
        {
            if (d.Type == "volume") return d.Kind == "cloud" ? "Cloud" : d.Kind == "steam" ? "Steam" : "Fog bank";
            string k;
            switch (d.Kind)
            {
                case "fogMachine": k = "Fog machine"; break;
                case "bubbles": k = "Bubbles"; break;
                case "steam": k = "Steam"; break;
                default: k = char.ToUpperInvariant(d.Kind[0]) + d.Kind.Substring(1); break;
            }
            return "Smoke · " + k;
        }

        private static object List() => new Dictionary<string, object>
        {
            { "items", All().Select(kv => (object)new Dictionary<string, object>
                {
                    { "id", kv.Key }, { "name", kv.Value.Folder.name },
                    { "visible", kv.Value.Folder.treeNodeObject == null || kv.Value.Folder.treeNodeObject.visible },
                    { "values", kv.Value.D.Wire() },
                }).ToList() },
            { "volumeKinds", VolumeKinds.Cast<object>().ToList() },
            { "smokeKinds", SmokeKinds.Cast<object>().ToList() },
            { "bones", Bones.Cast<object>().ToList() },
        };

        private static KfAtmos Attach(OCIFolder f, Data d, string id = null)
        {
            _allFrame = -1; // a new one: the list looks again
            var x = Of(f);
            if (x == null)
            {
                var go = new GameObject("KF Atmosphere");
                go.transform.SetParent(f.objectItem.transform, false);
                x = go.AddComponent<KfAtmos>();
                x.Folder = f;
                if (id != null) x.Id = id;
            }
            x.D = d.Copy();
            x.Apply();
            return x;
        }

        /// <summary>args: {type: volume | smoke, kind, values?} — a new one where the view looks (smoke at chest height). → its id</summary>
        private static object Add(Dictionary<string, object> a)
        {
            string type = a.GetString("type") == "smoke" ? "smoke" : "volume";
            string kind = a.GetString("kind") ?? (type == "smoke" ? "cigarette" : "fog");
            if (!(type == "volume" ? VolumeKinds : SmokeKinds).Contains(kind)) throw new BridgeException("Unknown kind: " + kind);
            var d = Data.Preset(type, kind);
            if (a.ContainsKey("values") && a["values"] is Dictionary<string, object> v) d.Read(v);
            if (S == null) throw new BridgeException("Studio is still starting");
            if (All().Count() >= MaxObjects) throw new BridgeException("That's the most fog banks and plumes a scene can have (" + MaxObjects + ")");
            FxApi.GetShader(type == "smoke" ? "Smoke" : "Volume"); // fail before adding anything
            var f = AddObjectFolder.Add() ?? throw new BridgeException("Studio couldn't add a folder");
            f.name = Title(d);
            Vector3 target = S.cameraCtrl != null ? S.cameraCtrl.targetPos : Vector3.zero;
            Vector3 pos = target;
            if (type == "volume") pos.y = target.y - 0.6f + d.Size[1] * 0.5f;
            else pos.y = target.y + (kind == "chimney" || kind == "campfire" ? -0.5f : 0.1f);
            f.objectInfo.changeAmount.pos = pos;
            Attach(f, d);
            UndoStack.Push(new AddUndo(f, d));
            FxApi.Refresh();
            return f.objectInfo.dicKey;
        }

        /// <summary>args: {id, values}</summary>
        private static object Set(Dictionary<string, object> a)
        {
            var f = SceneApi.FindOci(a.GetInt("id", -1)) as OCIFolder;
            var x = Of(f) ?? throw new BridgeException("That isn't in the scene any more");
            if (!(a.ContainsKey("values") && a["values"] is Dictionary<string, object> v)) throw new BridgeException("No values");
            var prev = x.D.Copy();
            var next = x.D.Copy();
            next.Read(v); // all or nothing
            // changed by hand (more than switched on or off): the user's own now, kept when another look is applied
            if (v.Keys.Any(k => k != "on" && k != "look")) next.Look = "";
            string oldTitle = Title(prev);
            x.D = next;
            x.Apply();
            if (f.name == oldTitle) f.name = Title(next);
            UndoStack.Push(new SetUndo(x.Id, prev, x.Id + "|" + string.Join(",", v.Keys.OrderBy(k => k).ToArray())));
            return x.D.Wire();
        }

        private sealed class SetUndo : IUndoEntry
        {
            private readonly string _id, _key;
            private readonly Data _d;
            public SetUndo(string id, Data d, string key) { _id = id; _d = d; _key = key; }
            public string Label => "Atmosphere";
            public bool Absorbs(IUndoEntry newer) => newer is SetUndo n && n._key == _key;
            public IUndoEntry Restore()
            {
                var x = ById(_id);
                if (x == null) return new SetUndo(_id, _d, _key);
                var now = x.D.Copy();
                if (x.Folder != null && x.Folder.name == Title(now)) x.Folder.name = Title(_d);
                x.D = _d.Copy();
                x.Apply();
                return new SetUndo(_id, now, _key + "|undo");
            }
        }

        private sealed class AddUndo : IUndoEntry
        {
            private readonly OCIFolder _f;
            private readonly Data _d;
            private readonly string _label;
            public AddUndo(OCIFolder f, Data d, string label = null) { _f = f; _d = d; _label = label ?? "Add " + Title(d).ToLowerInvariant(); }
            public string Label => _label;
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var t = _f.objectItem != null ? _f.objectItem.transform : null;
                var pos = t != null ? t.position : _f.objectInfo.changeAmount.pos;
                var rot = t != null ? t.rotation : Quaternion.Euler(_f.objectInfo.changeAmount.rot);
                var x = Of(_f);
                var d = x?.D.Copy() ?? _d;
                string id = x?.Id, name = _f.name;
                if (_f.treeNodeObject != null && _f.treeNodeObject.child.Count > 0)
                {
                    // the folder holds other things now: keep it, take only this off it
                    if (x != null) UnityEngine.Object.DestroyImmediate(x.gameObject);
                    return new ReattachUndo(_f, d, id, _label);
                }
                if (_f.treeNodeObject != null) S.treeNodeCtrl.DeleteNode(_f.treeNodeObject);
                return new ReAddUndo(d, pos, rot, name, id, _label);
            }
        }

        private sealed class ReattachUndo : IUndoEntry
        {
            private readonly OCIFolder _f;
            private readonly Data _d;
            private readonly string _id, _label;
            public ReattachUndo(OCIFolder f, Data d, string id, string label) { _f = f; _d = d; _id = id; _label = label; }
            public string Label => _label;
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                if (_f?.objectItem == null) return null;
                Attach(_f, _d, _id);
                return new AddUndo(_f, _d, _label);
            }
        }

        private sealed class ReAddUndo : IUndoEntry
        {
            private readonly Data _d;
            private readonly Vector3 _pos;
            private readonly Quaternion _rot;
            private readonly string _name, _id, _label;
            public ReAddUndo(Data d, Vector3 pos, Quaternion rot, string name, string id, string label) { _d = d; _pos = pos; _rot = rot; _name = name; _id = id; _label = label; }
            public string Label => _label;
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var f = AddObjectFolder.Add();
                if (f == null) return null;
                f.name = string.IsNullOrEmpty(_name) ? Title(_d) : _name;
                f.objectInfo.changeAmount.pos = _pos;
                f.objectInfo.changeAmount.rot = _rot.eulerAngles;
                Attach(f, _d, _id);
                FxApi.Refresh();
                return new AddUndo(f, _d, _label);
            }
        }

        // ------------------------------------------------------------------ Timeline tracks: each one's values, keyed

        private static KfAtmos OfOci(ObjectCtrlInfo oci) => oci is OCIFolder f ? Of(f) : null;

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterTracks()
        {
            // value, title, for (volume / smoke / both), get, set
            void F(string key, string title, string type, Func<Data, float> get, Action<Data, float> set)
            {
                TimelineImpl.AddObjectFloatModel(FxApi.Owner, "atmos." + key, "Atmosphere · " + title,
                    oci => OfOci(oci) is KfAtmos x && (type == null || x.D.Type == type),
                    oci => get(OfOci(oci).D),
                    (oci, v) =>
                    {
                        var x = OfOci(oci);
                        if (x == null || Mathf.Abs(get(x.D) - v) < 1e-5f) return;
                        set(x.D, v);
                        x.Keyed();
                    });
            }
            F("on", "on (0 / 1)", null, d => d.On ? 1f : 0f, (d, v) => d.On = v >= 0.5f);
            F("density", "density", "volume", d => d.Density, (d, v) => d.Density = Mathf.Max(0f, v));
            F("softness", "soft edge", "volume", d => d.Softness, (d, v) => d.Softness = Mathf.Clamp(v, 0.02f, 1f));
            F("wisps", "wisps", "volume", d => d.Wisps, (d, v) => d.Wisps = Mathf.Clamp01(v));
            F("rise", "rise", "volume", d => d.Rise, (d, v) => d.Rise = v);
            F("width", "width", "volume", d => d.Size[0], (d, v) => d.Size[0] = Mathf.Max(0.05f, v));
            F("height", "height", "volume", d => d.Size[1], (d, v) => d.Size[1] = Mathf.Max(0.05f, v));
            F("depth", "depth", "volume", d => d.Size[2], (d, v) => d.Size[2] = Mathf.Max(0.05f, v));
            F("amount", "amount", "smoke", d => d.Amount, (d, v) => d.Amount = Mathf.Max(0f, v));
            F("opacity", "opacity", "smoke", d => d.Opacity, (d, v) => d.Opacity = Mathf.Max(0f, v));
            F("puffSize", "puff size", "smoke", d => d.PuffSize, (d, v) => d.PuffSize = Mathf.Max(0.1f, v));
            F("speed", "speed", "smoke", d => d.Speed, (d, v) => d.Speed = Mathf.Max(0f, v));
            F("turbulence", "curl", "smoke", d => d.Turbulence, (d, v) => d.Turbulence = Mathf.Max(0f, v));
            F("wind", "wind", "smoke", d => d.Wind, (d, v) => d.Wind = Mathf.Max(0f, v));
            F("light", "firelight", "smoke", d => d.Light, (d, v) => d.Light = Mathf.Max(0f, v));
            TimelineImpl.AddObjectColorModel(FxApi.Owner, "atmos.color", "Atmosphere · colour",
                oci => OfOci(oci) != null,
                oci => { var c = OfOci(oci).D.Color; return new Vector4(c[0], c[1], c[2], c[3]); },
                (oci, c) =>
                {
                    var x = OfOci(oci);
                    if (x == null) return;
                    var d = x.D.Color;
                    if (Mathf.Abs(d[0] - c.x) + Mathf.Abs(d[1] - c.y) + Mathf.Abs(d[2] - c.z) < 1e-4f) return;
                    x.D.Color = new[] { c.x, c.y, c.z, c.w };
                    x.Keyed();
                });
        }

        // ------------------------------------------------------------------ looks: relative to a character

        private static Quaternion Yaw(Transform t) => Quaternion.Euler(0, t.eulerAngles.y, 0);

        /// <summary>For a look: each one's values and place (relative to <paramref name="anchor"/> when there is one).</summary>
        public static List<object> CaptureForLook(Transform anchor)
        {
            var list = new List<object>();
            foreach (var kv in All())
            {
                var x = kv.Value;
                var t = x.Folder.objectItem.transform;
                var pos = anchor != null ? Quaternion.Inverse(Yaw(anchor)) * (t.position - anchor.position) : t.position;
                var rot = anchor != null ? Quaternion.Inverse(Yaw(anchor)) * t.rotation : t.rotation;
                var v = x.D.Wire();
                // following a character: the look's own character when it's applied; anything else stays put
                bool followsChara = SceneApi.FindOci(x.D.AttachTo) is OCIChar;
                v["attachTo"] = -1;
                v["look"] = ""; // set to the look's own name when it's applied
                if (!followsChara) v["bone"] = "";
                list.Add(new Dictionary<string, object>
                {
                    { "values", v }, { "followsChara", followsChara }, { "visible", x.Folder.treeNodeObject == null || x.Folder.treeNodeObject.visible },
                    { "pos", new List<object> { (double)pos.x, (double)pos.y, (double)pos.z } },
                    { "rot", new List<object> { (double)rot.eulerAngles.x, (double)rot.eulerAngles.y, (double)rot.eulerAngles.z } },
                    { "relative", anchor != null },
                });
            }
            return list;
        }

        /// <summary>
        /// A look's fog banks, clouds, steam and smoke, in place of the ones an earlier look placed (the user's own, and
        /// ones changed by hand, stay). Applying the same look again keeps what's already there. Undoable.
        /// </summary>
        public static int ReplaceFromLook(List<object> list, Transform anchor, string look)
        {
            look = string.IsNullOrEmpty(look) ? "look" : look;
            int charaId = anchor == null ? -1 : S.dicObjectCtrl.Where(kv => kv.Value is OCIChar c && c.charInfo != null && c.charInfo.transform == anchor).Select(kv => kv.Key).DefaultIfEmpty(-1).First();
            // what the look wants, as it would be placed
            var wanted = new List<KeyValuePair<Data, Dictionary<string, object>>>();
            foreach (var o in (list ?? new List<object>()).OfType<Dictionary<string, object>>().Take(64))
            {
                if (!(o.GetObject("values") is Dictionary<string, object> v)) continue;
                string type = v.TryGetValue("type", out var tv) && Convert.ToString(tv) == "smoke" ? "smoke" : "volume";
                string kind = v.TryGetValue("kind", out var kvv) ? Convert.ToString(kvv) : null;
                if (!(type == "volume" ? VolumeKinds : SmokeKinds).Contains(kind)) continue;
                var d = Data.Preset(type, kind);
                try { d.Read(v); } catch { continue; }
                d.AttachTo = o.GetBool("followsChara") ? charaId : -1;
                d.Look = look;
                wanted.Add(new KeyValuePair<Data, Dictionary<string, object>>(d, o));
            }
            // the earlier looks' ones: kept when this look places the same, otherwise taken away
            var placed = All().Where(kv => kv.Value.D.Look != "").Select(kv => kv.Value).ToList();
            var keep = new HashSet<KfAtmos>();
            var skip = new HashSet<Data>();
            foreach (var w in wanted)
            {
                string key = Json.Serialize(w.Key.Wire());
                var same = placed.FirstOrDefault(x => !keep.Contains(x) && Json.Serialize(x.D.Wire()) == key);
                if (same != null) { keep.Add(same); skip.Add(w.Key); }
            }
            foreach (var x in placed)
            {
                if (keep.Contains(x) || x.Folder == null) continue;
                UndoStack.Push(new AddUndo(x.Folder, x.D.Copy(), "Remove " + Title(x.D).ToLowerInvariant()).Restore());
            }
            // scenes from before looks were remembered: their look items have no name, so an untouched copy isn't doubled
            var untagged = All().Where(kv => kv.Value.D.Look == "").Select(kv => { var c = kv.Value.D.Copy(); c.Look = look; return Json.Serialize(c.Wire()); }).ToList();
            int n = 0;
            foreach (var w in wanted)
            {
                var d = w.Key;
                var o = w.Value;
                if (skip.Contains(d) || untagged.Contains(Json.Serialize(d.Wire()))) continue;
                if (All().Count() >= MaxObjects) break;
                // a look is a shared file: odd numbers (text, huge) mean "here" rather than an error or an endless place
                float[] Nums(string k, float lim)
                {
                    var l = o.GetList(k);
                    var res = new float[3];
                    for (int i = 0; i < 3 && i < l.Count; i++)
                    {
                        float x;
                        try { x = Convert.ToSingle(l[i], CultureInfo.InvariantCulture); } catch { x = 0f; }
                        res[i] = float.IsNaN(x) || float.IsInfinity(x) ? 0f : Mathf.Clamp(x, -lim, lim);
                    }
                    return res;
                }
                var p = Nums("pos", 10000f);
                var r = Nums("rot", 360f);
                var pos = new Vector3(p[0], p[1], p[2]);
                var rot = Quaternion.Euler(r[0], r[1], r[2]);
                if (o.GetBool("relative") && anchor != null) { pos = anchor.position + Yaw(anchor) * pos; rot = Yaw(anchor) * rot; }
                var f = AddObjectFolder.Add();
                if (f == null) continue;
                f.name = Title(d);
                f.objectInfo.changeAmount.pos = pos;
                f.objectInfo.changeAmount.rot = rot.eulerAngles;
                Attach(f, d);
                if (!o.GetBool("visible", true) && f.treeNodeObject != null) f.treeNodeObject.SetVisible(false);
                UndoStack.Push(new AddUndo(f, d));
                n++;
            }
            FxApi.Refresh();
            return n;
        }

        // ------------------------------------------------------------------ saved with the scene

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<AtmosSceneData>(StudioBridgePlugin.GUID + ".atmos");

        private sealed class AtmosSceneData : SceneCustomFunctionController
        {
            /// <summary>Studio copied objects: a copied fog bank or plume folder keeps its atmosphere.</summary>
            protected override void OnObjectsCopied(ReadOnlyDictionary<int, ObjectCtrlInfo> copiedItems)
            {
                foreach (var kv in copiedItems)
                {
                    try
                    {
                        if (SceneApi.FindOci(kv.Key) is OCIFolder of && kv.Value is OCIFolder nf && Of(of) is KfAtmos x && All().Count() < MaxObjects)
                        {
                            var d = x.D.Copy();
                            d.Look = "";
                            Attach(nf, d);
                        }
                    }
                    catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("A copied atmosphere object lost its settings: " + e.Message); }
                }
                FxApi.Refresh();
            }

            protected override void OnSceneSave()
            {
                var list = All().Select(kv => (object)new Dictionary<string, object> { { "id", kv.Key }, { "values", kv.Value.D.Wire() } }).ToList();
                if (list.Count == 0) { SetExtendedData(null); return; }
                SetExtendedData(new PluginData { version = 1, data = new Dictionary<string, object> { { "json", Json.Serialize(list) } } });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                var d = GetExtendedData();
                if (d?.data == null || !d.data.TryGetValue("json", out var raw) || !(raw is string json)) return;
                try
                {
                    if (!(Json.Parse(json) is List<object> list)) return;
                    foreach (var o in list.OfType<Dictionary<string, object>>().Take(MaxObjects))
                    {
                        try
                        {
                            if (!o.TryGetValue("id", out var idv) || !loadedItems.TryGetValue(Convert.ToInt32(idv, CultureInfo.InvariantCulture), out var oci) || !(oci is OCIFolder f)) continue;
                            if (!(o.TryGetValue("values", out var vv) && vv is Dictionary<string, object> v)) continue;
                            string type = v.TryGetValue("type", out var tv) && Convert.ToString(tv) == "smoke" ? "smoke" : "volume";
                            string kind = v.TryGetValue("kind", out var kvv) ? Convert.ToString(kvv) : null;
                            if (!(type == "volume" ? VolumeKinds : SmokeKinds).Contains(kind)) continue;
                            var data = Data.Preset(type, kind);
                            data.Read(v);
                            // a character from the saved scene has a new id once loaded
                            if (data.AttachTo >= 0) data.AttachTo = loadedItems.TryGetValue(data.AttachTo, out var c) && c != null ? c.objectInfo.dicKey : -1;
                            Attach(f, data);
                        }
                        catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't restore an atmosphere object: " + e.Message); }
                    }
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't read the scene's atmosphere objects: " + e.Message); }
                FxApi.Refresh();
            }
        }
    }
}
