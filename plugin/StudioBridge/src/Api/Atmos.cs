using System;
using System.Collections.Generic;
using System.Linq;
using Studio;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The air (Look › Atmosphere), for the effect passes in FxApi: the noise its wisps and clouds are made of, the wind,
    /// how characters have disturbed the ground fog, the lights it's lit by (with their shadows in it), and the fog banks /
    /// clouds / steam placed in the scene (AtmosObjects). Everything here is worked out once a frame before Studio's
    /// camera renders.
    /// </summary>
    internal static class Atmos
    {
        // ------------------------------------------------------------------ noise

        private static Texture3D _noise;

        /// <summary>A 64³ tiling noise: r, g, b finer and finer smooth noise, a cell noise (billows: 1 - a).</summary>
        internal static Texture3D Noise()
        {
            if (_noise != null) return _noise;
            const int N = 64;
            var px = new Color32[N * N * N];
            var rnd = new System.Random(4242);
            float[] Lattice(int f) { var l = new float[f * f * f]; for (int i = 0; i < l.Length; i++) l[i] = (float)rnd.NextDouble(); return l; }
            var l4 = Lattice(4); var l8 = Lattice(8); var l16 = Lattice(16);
            // cell points: one per cell of a 4³ grid
            var pts = new Vector3[64];
            for (int i = 0; i < 64; i++) pts[i] = new Vector3((float)rnd.NextDouble(), (float)rnd.NextDouble(), (float)rnd.NextDouble());
            float Smooth(float t) => t * t * (3 - 2 * t);
            float Value(float[] l, int f, float x, float y, float z)
            {
                x *= f; y *= f; z *= f;
                int x0 = (int)Math.Floor(x), y0 = (int)Math.Floor(y), z0 = (int)Math.Floor(z);
                float tx = Smooth(x - x0), ty = Smooth(y - y0), tz = Smooth(z - z0);
                float L(int a, int b, int c) => l[((a % f + f) % f) + ((b % f + f) % f) * f + ((c % f + f) % f) * f * f];
                float c00 = Mathf.Lerp(L(x0, y0, z0), L(x0 + 1, y0, z0), tx), c10 = Mathf.Lerp(L(x0, y0 + 1, z0), L(x0 + 1, y0 + 1, z0), tx);
                float c01 = Mathf.Lerp(L(x0, y0, z0 + 1), L(x0 + 1, y0, z0 + 1), tx), c11 = Mathf.Lerp(L(x0, y0 + 1, z0 + 1), L(x0 + 1, y0 + 1, z0 + 1), tx);
                return Mathf.Lerp(Mathf.Lerp(c00, c10, ty), Mathf.Lerp(c01, c11, ty), tz);
            }
            float Cell(float x, float y, float z)
            {
                x *= 4; y *= 4; z *= 4;
                int cx = (int)Math.Floor(x), cy = (int)Math.Floor(y), cz = (int)Math.Floor(z);
                float best = 9;
                for (int a = -1; a <= 1; a++)
                    for (int b = -1; b <= 1; b++)
                        for (int c = -1; c <= 1; c++)
                        {
                            int gx = cx + a, gy = cy + b, gz = cz + c;
                            var p = pts[((gx % 4 + 4) % 4) + ((gy % 4 + 4) % 4) * 4 + ((gz % 4 + 4) % 4) * 16];
                            float dx = gx + p.x - x, dy = gy + p.y - y, dz = gz + p.z - z;
                            best = Mathf.Min(best, dx * dx + dy * dy + dz * dz);
                        }
                return Mathf.Clamp01(Mathf.Sqrt(best));
            }
            for (int z = 0; z < N; z++)
                for (int y = 0; y < N; y++)
                    for (int x = 0; x < N; x++)
                    {
                        float u = x / (float)N, v = y / (float)N, w = z / (float)N;
                        px[x + y * N + z * N * N] = new Color32(
                            (byte)(Value(l4, 4, u, v, w) * 255), (byte)(Value(l8, 8, u, v, w) * 255),
                            (byte)(Value(l16, 16, u, v, w) * 255), (byte)(Cell(u, v, w) * 255));
                    }
            _noise = new Texture3D(N, N, N, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Repeat, filterMode = FilterMode.Bilinear, hideFlags = HideFlags.HideAndDontSave };
            _noise.SetPixels32(px);
            _noise.Apply(false);
            return _noise;
        }

        // ------------------------------------------------------------------ the wind

        private static float _idle, _lastTl = float.NaN;

        /// <summary>
        /// The clock the air moves by: the timeline's time (so renders and scrubbing match), plus how long it's been
        /// paused (so the air keeps drifting while you edit).
        /// </summary>
        internal static float Clock()
        {
            float tl = TimelineApi.PlaybackTime();
            if (StillsApi.Capturing && tl == _lastTl) return tl + _idle; // a still shows the air as it was framed
            bool running = TimelineApi.Playing() || Time.captureFramerate > 0;
            if (running || tl != _lastTl) _idle = 0; // playing, or moved on the timeline: the timeline's own time
            else _idle += Time.unscaledDeltaTime;
            _lastTl = tl;
            return tl + _idle;
        }

        private static float _clockFrame = -1, _clockNow;
        internal static float ClockNow()
        {
            if (Time.frameCount != _clockFrame) { _clockFrame = Time.frameCount; _clockNow = Clock(); }
            return _clockNow;
        }

        /// <summary>The wind now (m/s): its direction and speed, with gusts.</summary>
        internal static Vector3 WindNow()
        {
            if (!FxApi.On("wind")) return Vector3.zero;
            float a = FxApi.Val("wind", "direction") * Mathf.Deg2Rad;
            float speed = Mathf.Max(0f, FxApi.Val("wind", "speed"));
            float t = ClockNow();
            float gust = 1f + FxApi.Val("wind", "gusts") * (Mathf.PerlinNoise(t * 0.35f, 0.5f) * 2f - 1f) * 1.2f;
            return new Vector3(Mathf.Sin(a), 0f, Mathf.Cos(a)) * speed * Mathf.Max(0f, gust);
        }

        /// <summary>How far the air has travelled with the wind (m), a function of the clock (the same at any frame).</summary>
        internal static Vector3 WindOffset()
        {
            if (!FxApi.On("wind")) return Vector3.zero;
            float a = FxApi.Val("wind", "direction") * Mathf.Deg2Rad;
            float speed = Mathf.Max(0f, FxApi.Val("wind", "speed"));
            float t = ClockNow();
            // gusts: an extra push that comes and goes (its integral is smooth)
            float extra = FxApi.Val("wind", "gusts") * (Mathf.PerlinNoise(t * 0.12f, 3.7f) - 0.5f) * 6f;
            return new Vector3(Mathf.Sin(a), 0.03f, Mathf.Cos(a)) * (speed * t + speed * extra);
        }

        // ------------------------------------------------------------------ characters moving through the ground fog

        private const int FieldRes = 256;
        private static RenderTexture _fieldA, _fieldB;
        private static Vector2 _fieldCorner;
        private static bool _fieldValid;
        private static float _fieldTl = float.NaN;
        private static int _fieldFrame = -1;
        private static readonly Dictionary<Transform, Vector3> _prevPos = new Dictionary<Transform, Vector3>();
        private static readonly Vector4[] _push = new Vector4[16], _pushV = new Vector4[16];

        private static readonly string[] PushBones = { "cf_j_foot_L", "cf_j_foot_R", "cf_j_leg01_L", "cf_j_leg01_R", "cf_j_hips", "cf_j_hand_L", "cf_j_hand_R" };
        private static readonly float[] PushRadius = { 0.22f, 0.22f, 0.25f, 0.25f, 0.42f, 0.18f, 0.18f };
        private static readonly Dictionary<ChaControl, Transform[]> _bones = new Dictionary<ChaControl, Transform[]>();

        private static Transform[] BonesOf(ChaControl c)
        {
            if (_bones.TryGetValue(c, out var b) && b.Any(x => x != null)) return b;
            if (_bones.Count > 32) foreach (var dead in _bones.Keys.Where(k => k == null).ToList()) _bones.Remove(dead);
            var all = c.GetComponentsInChildren<Transform>(true); // the first of each name is the animated skeleton
            b = PushBones.Select(n => all.FirstOrDefault(t => t.name == n)).ToArray();
            _bones[c] = b;
            return b;
        }

        /// <summary>A part of a body moving through the air: where, how fast, how big.</summary>
        internal struct Pusher
        {
            public Vector3 Pos, Vel;
            public float Radius;
        }

        private static readonly List<Pusher> _pushers = new List<Pusher>();
        private static int _pushFrame = -1;

        /// <summary>Every shown character's feet, legs, hips and hands this frame, with how fast they're moving (for the fog and the smoke).</summary>
        internal static List<Pusher> Pushers()
        {
            if (_pushFrame == Time.frameCount) return _pushers;
            _pushFrame = Time.frameCount;
            _pushers.Clear();
            if (_prevPos.Count > 256) foreach (var dead in _prevPos.Keys.Where(k => k == null).ToList()) _prevPos.Remove(dead);
            var s = Singleton<Studio.Studio>.Instance;
            if (s == null) return _pushers;
            float dt = Mathf.Clamp(Time.deltaTime, 0f, 0.1f);
            foreach (var oci in s.dicObjectCtrl.Values.OfType<OCIChar>())
            {
                var cha = oci.charInfo;
                if (cha == null || !cha.gameObject.activeInHierarchy || (oci.treeNodeObject != null && !oci.treeNodeObject.visible)) continue;
                var bones = BonesOf(cha);
                for (int i = 0; i < bones.Length; i++)
                {
                    var t = bones[i];
                    if (t == null) continue;
                    var p = t.position;
                    var v = _prevPos.TryGetValue(t, out var was) && dt > 1e-4f ? (p - was) / dt : Vector3.zero;
                    _prevPos[t] = p;
                    if (v.magnitude > 6f) v = v.normalized * 6f; // a pose snapped into place, not a real move
                    _pushers.Add(new Pusher { Pos = p, Vel = v, Radius = PushRadius[i] });
                }
            }
            return _pushers;
        }

        /// <summary>The field's square (m): centred near what the view looks at, moving in steps (so it doesn't swim).</summary>
        private static float FieldSize => Mathf.Clamp(FxApi.Val("mist", "reactArea"), 4f, 40f);

        /// <summary>Step the disturbance field once a frame (when the ground fog is on and reacts).</summary>
        private static void StepField(Material react, float baseY, float thickness)
        {
            if (Time.frameCount == _fieldFrame) return;
            _fieldFrame = Time.frameCount;
            if (_fieldA == null || !_fieldA.IsCreated())
            {
                if (_fieldA != null) UnityEngine.Object.Destroy(_fieldA);
                if (_fieldB != null) UnityEngine.Object.Destroy(_fieldB);
                _fieldA = new RenderTexture(FieldRes, FieldRes, 0, RenderTextureFormat.ARGBHalf) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp, hideFlags = HideFlags.HideAndDontSave };
                _fieldB = new RenderTexture(FieldRes, FieldRes, 0, RenderTextureFormat.ARGBHalf) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp, hideFlags = HideFlags.HideAndDontSave };
                _fieldValid = false;
            }
            float size = FieldSize;
            var s = Singleton<Studio.Studio>.Instance;
            Vector3 centre = s?.cameraCtrl != null ? s.cameraCtrl.targetPos : Vector3.zero;
            float snap = size / 16f;
            var corner = new Vector2(Mathf.Round(centre.x / snap) * snap - size * 0.5f, Mathf.Round(centre.z / snap) * snap - size * 0.5f);

            // a jump on the timeline (not playing): what was stirred before doesn't belong to this moment (a small scrub,
            // under a second, keeps it)
            float tl = TimelineApi.PlaybackTime();
            bool running = TimelineApi.Playing() || Time.captureFramerate > 0;
            bool jumped = !running && !float.IsNaN(_fieldTl) && Mathf.Abs(tl - _fieldTl) > 1f;
            _fieldTl = tl;
            float dt = Mathf.Clamp(Time.deltaTime, 0f, 0.1f);
            if (!_fieldValid || jumped)
            {
                var keep = RenderTexture.active;
                RenderTexture.active = _fieldA; GL.Clear(false, true, Color.clear);
                RenderTexture.active = _fieldB; GL.Clear(false, true, Color.clear);
                RenderTexture.active = keep;
                _fieldValid = true;
                _fieldCorner = corner;
            }

            // the bodies in the fog
            int n = 0;
            foreach (var pu in Pushers())
            {
                if (n >= 16) break;
                float deep = Mathf.Clamp01(1f - (pu.Pos.y - baseY) / Mathf.Max(0.2f, thickness + 0.2f));
                if (deep <= 0.01f) continue;
                _push[n] = new Vector4(pu.Pos.x, pu.Radius, pu.Pos.z, deep);
                _pushV[n] = new Vector4(pu.Vel.x, 0f, pu.Vel.z, 0f);
                n++;
            }
            for (int i = n; i < 16; i++) { _push[i] = Vector4.zero; _pushV[i] = Vector4.zero; }

            react.SetVectorArray("_KfPush", _push);
            react.SetVectorArray("_KfPushV", _pushV);
            react.SetFloat("_KfPushN", n);
            var shift = (corner - _fieldCorner) / size;
            _fieldCorner = corner;
            react.SetVector("_KfRField", new Vector4(corner.x, corner.y, size, dt));
            react.SetVector("_KfRShift", new Vector4(shift.x, shift.y, 0f, 0f));
            react.SetVector("_KfRSettle", new Vector4(Mathf.Max(0.2f, FxApi.Val("mist", "wake")), 1f, 0f, 0f));
            Graphics.Blit(_fieldA, _fieldB, react);
            var tmp = _fieldA; _fieldA = _fieldB; _fieldB = tmp;
        }

        /// <summary>Tests: how cleared the field is at its middle and at its strongest (0..1).</summary>
        internal static object FieldProbe()
        {
            if (_fieldA == null || !_fieldA.IsCreated()) return null;
            var keep = RenderTexture.active;
            RenderTexture.active = _fieldA;
            var tex = new Texture2D(FieldRes, FieldRes, TextureFormat.RGBAFloat, false);
            tex.ReadPixels(new Rect(0, 0, FieldRes, FieldRes), 0, 0);
            RenderTexture.active = keep;
            var px = tex.GetPixels();
            UnityEngine.Object.Destroy(tex);
            float max = 0, push = 0;
            foreach (var c in px) { max = Mathf.Max(max, c.b); push = Mathf.Max(push, Mathf.Abs(c.r) + Mathf.Abs(c.g)); }
            return new Dictionary<string, object> { { "cleared", (double)max }, { "pushed", (double)push }, { "corner", new List<object> { (double)_fieldCorner.x, (double)_fieldCorner.y } }, { "size", (double)FieldSize } };
        }

        // ------------------------------------------------------------------ lights, and their shadows in the air

        private static readonly Vector4[] _lPos = new Vector4[8], _lDir = new Vector4[8], _lCol = new Vector4[8], _lInfo = new Vector4[8];
        private static readonly Matrix4x4[] _sMat = new Matrix4x4[3];
        private static readonly Vector4[] _sInfo = new Vector4[3], _sFwd = new Vector4[3];
        private static readonly RenderTexture[] _shadow = new RenderTexture[3];
        private static readonly Light[] _shadowOf = new Light[3];
        private static Camera _shadowCam;

        /// <summary>Before Studio's camera renders: each shadowed light's view of the scene, as depth (when shadows are on).</summary>
        internal static void PreRender(Camera main)
        {
            for (int i = 0; i < 3; i++) _shadowOf[i] = null;
            bool wantFog = FxApi.On("mist") || FxApi.On("beams") || AtmosObjects.AnyVolume();
            if (!wantFog || !FxApi.BoolVal("mist", "shadows"))
            {
                for (int i = 0; i < 3; i++)
                    if (_shadow[i] != null) { _shadow[i].Release(); UnityEngine.Object.Destroy(_shadow[i]); _shadow[i] = null; }
                return;
            }
            Shader depth;
            try { depth = FxApi.GetShader("ShadowDepth"); } catch { return; }
            if (_shadowCam == null)
            {
                var go = new GameObject("KF Fog Shadows") { hideFlags = HideFlags.HideAndDontSave };
                UnityEngine.Object.DontDestroyOnLoad(go);
                _shadowCam = go.AddComponent<Camera>();
                _shadowCam.enabled = false;
                _shadowCam.clearFlags = CameraClearFlags.SolidColor;
                _shadowCam.backgroundColor = Color.white;
                _shadowCam.renderingPath = RenderingPath.Forward;
                _shadowCam.allowHDR = false;
                _shadowCam.allowMSAA = false;
            }
            int res = Mathf.RoundToInt(FxApi.Val("mist", "quality")) >= 2 || Rendering ? 1024 : 512;
            var lights = LightsApi.LightsOn();
            var keepActive = RenderTexture.active;
            // smoke and weather are see-through puffs: drawn into a shadow map they'd be solid squares
            var hidden = new List<Renderer>();
            foreach (var r in AtmosObjects.ParticleRenderers()) if (r.enabled) { r.enabled = false; hidden.Add(r); }
            var wr = _weather != null ? _weather.GetComponent<Renderer>() : null;
            if (wr != null && wr.enabled) { wr.enabled = false; hidden.Add(wr); }
            try { DrawShadows(main, depth, res, lights); }
            finally
            {
                foreach (var r in hidden) if (r != null) r.enabled = true;
                RenderTexture.active = keepActive;
            }
        }

        private static void DrawShadows(Camera main, Shader depth, int res, List<OCILight> lights)
        {
            var picks = new List<Light>();
            var sun = lights.Select(l => l.light).FirstOrDefault(l => l.type == LightType.Directional);
            if (sun != null) picks.Add(sun);
            foreach (var l in lights.Select(x => x.light).Where(l => l.type == LightType.Spot).Take(2)) picks.Add(l);
            var s = Singleton<Studio.Studio>.Instance;
            Vector3 focus = s?.cameraCtrl != null ? s.cameraCtrl.targetPos : main.transform.position;
            for (int i = 0; i < picks.Count && i < 3; i++)
            {
                var lt = picks[i];
                if (_shadow[i] == null || _shadow[i].width != res)
                {
                    if (_shadow[i] != null) { _shadow[i].Release(); UnityEngine.Object.Destroy(_shadow[i]); }
                    var fmt = SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.RFloat) ? RenderTextureFormat.RFloat : RenderTextureFormat.RHalf;
                    _shadow[i] = new RenderTexture(res, res, 16, fmt) { filterMode = FilterMode.Point, wrapMode = TextureWrapMode.Clamp, hideFlags = HideFlags.HideAndDontSave };
                }
                var cam = _shadowCam;
                cam.cullingMask = main.cullingMask;
                cam.targetTexture = _shadow[i];
                if (lt.type == LightType.Directional)
                {
                    float half = Mathf.Clamp(FxApi.Val("mist", "distance") * 0.6f, 6f, 40f);
                    cam.orthographic = true;
                    cam.orthographicSize = half;
                    cam.nearClipPlane = 0.1f;
                    cam.farClipPlane = 200f;
                    cam.transform.position = focus - lt.transform.forward * 100f;
                    cam.transform.rotation = lt.transform.rotation;
                }
                else
                {
                    cam.orthographic = false;
                    cam.fieldOfView = Mathf.Clamp(lt.spotAngle + 4f, 5f, 170f);
                    cam.aspect = 1f;
                    cam.nearClipPlane = 0.05f;
                    cam.farClipPlane = Mathf.Clamp(lt.range * Mathf.Max(0.05f, FxApi.Val("beams", "reach")), 0.5f, 1000f);
                    cam.transform.position = lt.transform.position;
                    cam.transform.rotation = lt.transform.rotation;
                }
                var fwd = cam.transform.forward;
                Shader.SetGlobalVector("_KfSFwdNow", new Vector4(fwd.x, fwd.y, fwd.z, -Vector3.Dot(fwd, cam.transform.position)));
                Shader.SetGlobalFloat("_KfSScaleNow", 1f / cam.farClipPlane);
                try { cam.RenderWithShader(depth, ""); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("fog shadow: " + e.Message); continue; }
                _sMat[i] = cam.projectionMatrix * cam.worldToCameraMatrix;
                _sInfo[i] = new Vector4(cam.orthographic ? 1f : 0f, 1f / cam.farClipPlane, 0.004f, 1f);
                _sFwd[i] = new Vector4(fwd.x, fwd.y, fwd.z, -Vector3.Dot(fwd, cam.transform.position));
                _shadowOf[i] = lt;
            }
        }

        /// <summary>A still or a video is being made: the best quality where it's set to switch on by itself.</summary>
        internal static bool Rendering => Time.captureFramerate > 0 || StillsApi.Capturing || DirectRender.Recording;

        /// <summary>Quality 0 fast / 1 normal / 2 best, with "best for renders".</summary>
        internal static int Quality(string effect)
        {
            int q = Mathf.Clamp(Mathf.RoundToInt(FxApi.Val(effect, "quality")), 0, 2);
            return Rendering && FxApi.BoolVal(effect, "renderBest") ? 2 : q;
        }

        // ------------------------------------------------------------------ the volume pass's values

        /// <summary>Everything the volume shader needs for this frame. False when there's nothing to draw.</summary>
        internal static bool SetupVolume(Material m, Material react, Camera cam)
        {
            bool mist = FxApi.On("mist"), beams = FxApi.On("beams");
            int nv = AtmosObjects.FillVolumes(m);
            if (!mist && !beams && nv == 0) return false;
            int q = Quality("mist");
            m.SetTexture("_KfNoise", Noise());
            m.SetMatrix("_KfInvProj", cam.projectionMatrix.inverse);
            m.SetMatrix("_KfCamToWorld", cam.cameraToWorldMatrix);
            m.SetVector("_KfVol", new Vector4(q == 0 ? 24 : q == 1 ? 40 : 72, Mathf.Clamp(FxApi.Val("mist", "distance"), 5f, 200f), ClockNow(), Rendering ? 0 : Time.frameCount % 16));
            // light beams' haze
            m.SetVector("_KfHaze", new Vector4(beams ? Mathf.Max(0f, FxApi.Val("beams", "haze")) * 0.6f : 0f, Mathf.Clamp01(FxApi.Val("beams", "dust")), Mathf.Max(0f, FxApi.Val("beams", "intensity")), 0f));
            // the ground fog
            float baseY = FxApi.Val("mist", "height"), thick = Mathf.Max(0.05f, FxApi.Val("mist", "thickness"));
            m.SetVector("_KfMist", new Vector4(Mathf.Max(0f, FxApi.Val("mist", "density")), baseY, thick, Mathf.Max(0.2f, FxApi.Val("mist", "falloff"))));
            m.SetVector("_KfMist2", new Vector4(Mathf.Clamp01(FxApi.Val("mist", "wisps")), Mathf.Max(0.05f, FxApi.Val("mist", "wispSize")), Mathf.Clamp01(FxApi.Val("mist", "detail")), Mathf.Max(0f, FxApi.Val("mist", "ambient"))));
            var col = FxApi.ColorVal("mist", "color");
            m.SetVector("_KfMistColor", new Vector4(col.x, col.y, col.z, Mathf.Clamp(FxApi.Val("mist", "forward"), 0f, 0.9f)));
            bool reacts = mist && FxApi.BoolVal("mist", "react");
            m.SetVector("_KfMist3", new Vector4(Mathf.Max(0f, FxApi.Val("mist", "lights")), Mathf.Max(0f, FxApi.Val("mist", "parting")), Mathf.Max(0f, FxApi.Val("mist", "brightness")), mist ? 1f : 0f));
            var w = WindOffset();
            m.SetVector("_KfWind", new Vector4(w.x, w.y, w.z, FxApi.On("wind") ? Mathf.Clamp01(FxApi.Val("wind", "turbulence")) : 0f));
            if (reacts && react != null)
            {
                StepField(react, baseY, thick);
                m.SetTexture("_KfReactTex", _fieldA);
                m.SetVector("_KfReact", new Vector4(_fieldCorner.x, _fieldCorner.y, FieldSize, 1f));
            }
            else m.SetVector("_KfReact", Vector4.zero);
            // the fog shows in the colour that was picked (Koikatsu's ambient light is dim and meant for shaded models,
            // not its bright characters): the scene's ambient light only tints it
            var amb = RenderSettings.ambientLight;
            Color hue = amb.maxColorComponent > 0.05f ? amb / amb.maxColorComponent : Color.white;
            var tint = Color.Lerp(Color.white, hue, 0.3f);
            m.SetVector("_KfAmbient", new Vector4(tint.r, tint.g, tint.b, 1f));

            // the lights (up to 8), with their shadow maps where there are some
            int n = 0;
            float reach = Mathf.Max(0.05f, FxApi.Val("beams", "reach"));
            float points = Mathf.Clamp01(FxApi.Val("beams", "points"));
            foreach (var l in LightsApi.LightsOn())
            {
                if (n >= 8) break;
                var lt = l.light;
                var c = lt.color * lt.intensity;
                var p = lt.transform.position;
                var f = lt.transform.forward;
                float type = lt.type == LightType.Spot ? 0f : lt.type == LightType.Point ? 1f : 2f;
                // the beams' haze: spotlights with their beam on; point lights only with Point lights above 0
                float inHaze = LightsApi.BeamOf(l) && (type == 0f || (type == 1f && points > 0f)) ? (type == 1f ? points * 0.3f : 1f) : 0f;
                int shadow = Array.IndexOf(_shadowOf, lt);
                _lPos[n] = new Vector4(p.x, p.y, p.z, Mathf.Max(0.1f, lt.range * (type == 2f ? 1f : reach)));
                _lDir[n] = new Vector4(f.x, f.y, f.z, Mathf.Cos(lt.spotAngle * 0.5f * Mathf.Deg2Rad));
                _lCol[n] = new Vector4(c.r, c.g, c.b, 0f);
                _lInfo[n] = new Vector4(type, inHaze, shadow, 1f);
                n++;
            }
            for (int i = n; i < 8; i++) { _lPos[i] = _lDir[i] = _lCol[i] = Vector4.zero; _lInfo[i] = new Vector4(0, 0, -1, 0); }
            m.SetVectorArray("_KfLPos", _lPos);
            m.SetVectorArray("_KfLDir", _lDir);
            m.SetVectorArray("_KfLCol", _lCol);
            m.SetVectorArray("_KfLInfo", _lInfo);
            int ns = 0;
            for (int i = 0; i < 3; i++)
            {
                if (_shadowOf[i] == null) { _sInfo[i] = Vector4.zero; continue; }
                ns++;
                m.SetTexture("_KfShadow" + i, _shadow[i]);
            }
            m.SetMatrixArray("_KfSMat", _sMat);
            m.SetVectorArray("_KfSInfo", _sInfo);
            m.SetVectorArray("_KfSFwd", _sFwd);
            m.SetVector("_KfCounts", new Vector4(n, nv, ns, 0));
            return true;
        }

        /// <summary>How much smaller than the picture the volume pass runs (1, 2 or 4).</summary>
        internal static int VolumeDivisor() { int q = Quality("mist"); return q == 0 ? 4 : q == 1 ? 2 : Rendering ? 1 : 2; }

        // ------------------------------------------------------------------ sky clouds

        internal static void SetupClouds(Material m, Camera cam)
        {
            m.SetTexture("_KfNoise", Noise());
            m.SetMatrix("_KfInvProj", cam.projectionMatrix.inverse);
            m.SetMatrix("_KfCamToWorld", cam.cameraToWorldMatrix);
            int q = Quality("clouds");
            m.SetVector("_KfCloud", new Vector4(Mathf.Clamp01(FxApi.Val("clouds", "coverage")), FxApi.Val("clouds", "height"), Mathf.Max(10f, FxApi.Val("clouds", "thickness")), Mathf.Clamp(FxApi.Val("clouds", "softness"), 0.02f, 1f)));
            m.SetVector("_KfCloud2", new Vector4(Mathf.Max(0.05f, FxApi.Val("clouds", "size")), Mathf.Max(0f, FxApi.Val("clouds", "density")), q == 0 ? 32 : q == 1 ? 56 : 96, Mathf.Max(1f, FxApi.Val("clouds", "skyDistance"))));
            var w = WindOffset() * 12f; // high up, the same wind moves them faster across the sky
            m.SetVector("_KfCloudWind", new Vector4(w.x, 0f, w.z, ClockNow()));
            // the sun: the scene's first sun light, else a high afternoon one
            var sun = LightsApi.LightsOn().Select(l => l.light).FirstOrDefault(l => l.type == LightType.Directional);
            Vector3 toSun = sun != null ? -sun.transform.forward : new Vector3(0.3f, 0.75f, 0.4f).normalized;
            if (toSun.y < 0.05f) toSun = new Vector3(toSun.x, 0.05f, toSun.z).normalized;
            var sc = sun != null ? sun.color * Mathf.Clamp(sun.intensity, 0f, 2f) : new Color(1f, 0.96f, 0.88f);
            m.SetVector("_KfSunDir", new Vector4(toSun.x, toSun.y, toSun.z, 0f));
            m.SetVector("_KfSunCol", new Vector4(sc.r, sc.g, sc.b, 1f));
            var sky = FxApi.ColorVal("clouds", "sky");
            m.SetVector("_KfSkyCol", new Vector4(sky.x, sky.y, sky.z, 6f));
            var tint = FxApi.ColorVal("clouds", "color");
            m.SetVector("_KfCloudTint", tint);
        }

        internal static int CloudDivisor() { int q = Quality("clouds"); return q == 0 ? 4 : q == 1 ? 2 : Rendering ? 1 : 2; }

        private static int _resimFrame = -1, _resims;

        /// <summary>Whether a plume may be made again this frame (a few a frame; the rest wait their turn).</summary>
        internal static bool TakeResim()
        {
            if (_resimFrame != Time.frameCount) { _resimFrame = Time.frameCount; _resims = 0; }
            if (Rendering) return true; // a render frame waits for all of them
            return _resims++ < 4;
        }

        // ------------------------------------------------------------------ settling before a render

        /// <summary>Whether a video should play a moment before its first frame (stirred fog, smoke and weather settled).</summary>
        internal static bool WantsSettle() =>
            (FxApi.On("mist") && FxApi.BoolVal("mist", "react")) || AtmosObjects.AnyEmitter() || FxApi.On("weather");

        // ------------------------------------------------------------------ weather: rain, snow, dust, petals

        private static KfWeather _weather;

        /// <summary>After the effects change: the weather made, changed or put away.</summary>
        internal static void SyncWeather()
        {
            bool on = FxApi.On("weather");
            if (!on) { if (_weather != null) _weather.gameObject.SetActive(false); return; }
            if (_weather == null)
            {
                var go = new GameObject("KF Weather") { hideFlags = HideFlags.HideAndDontSave };
                UnityEngine.Object.DontDestroyOnLoad(go);
                _weather = go.AddComponent<KfWeather>();
            }
            _weather.gameObject.SetActive(true);
            _weather.Changed();
        }

        /// <summary>Tests: the weather's particles now (-1: none).</summary>
        internal static int WeatherParticles() => _weather != null && _weather.isActiveAndEnabled ? _weather.Count : -1;

        /// <summary>Tests: where the weather's particles are on average, from the camera (m), and their layer.</summary>
        internal static object WeatherProbe()
        {
            if (_weather == null || !_weather.isActiveAndEnabled) return null;
            return _weather.Probe();
        }

        internal sealed class KfWeather : MonoBehaviour
        {
            private ParticleSystem _ps;
            private Material _mat;
            private Texture2D _rainTex, _snowTex, _dustTex, _petalTex;
            private string _built;
            private bool _resettle = true;
            private float _lastTl = float.NaN, _nextResim;
            private bool _jumped;

            private bool _check = true;
            public int Count => _ps != null ? _ps.particleCount : 0;

            public object Probe()
            {
                var cam = Camera.main;
                var ps = new ParticleSystem.Particle[Mathf.Max(1, Count)];
                int n = _ps != null ? _ps.GetParticles(ps) : 0;
                var sum = Vector3.zero;
                for (int i = 0; i < n; i++) sum += ps[i].position;
                var mean = n > 0 ? sum / n - (cam != null ? cam.transform.position : Vector3.zero) : Vector3.zero;
                var v = n > 0 ? ps[0].velocity : Vector3.zero;
                return new Dictionary<string, object>
                {
                    { "count", n }, { "fromCamera", new List<object> { (double)mean.x, (double)mean.y, (double)mean.z } },
                    { "layer", gameObject.layer }, { "camSees", cam != null && (cam.cullingMask & (1 << gameObject.layer)) != 0 },
                    { "velocity", new List<object> { (double)v.x, (double)v.y, (double)v.z } },
                };
            }

            public void Changed() => _check = true;

            // what needs the weather made again (how much of it and its colour change on the fly)
            private static string Key() =>
                Mathf.RoundToInt(FxApi.Val("weather", "kind")) + "|" + FxApi.Val("weather", "size") + "|" + FxApi.Val("weather", "speed") + "|" + FxApi.Val("weather", "area");
            private int _kind;
            private float _fall;
            private float _rate, _areaScale;

            private static Texture2D Tex(int w, int h, Func<float, float, float> alpha)
            {
                var px = new Color32[w * h];
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++)
                        px[x + y * w] = new Color32(255, 255, 255, (byte)(Mathf.Clamp01(alpha((x + 0.5f) / w - 0.5f, (y + 0.5f) / h - 0.5f)) * 255));
                var t = new Texture2D(w, h, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp, hideFlags = HideFlags.HideAndDontSave };
                t.SetPixels32(px);
                t.Apply(true);
                return t;
            }

            private void Build()
            {
                if (_ps == null)
                {
                    _mat = new Material(FxApi.GetShader("Smoke")) { hideFlags = HideFlags.HideAndDontSave };
                    _ps = gameObject.AddComponent<ParticleSystem>();
                    var r = GetComponent<ParticleSystemRenderer>();
                    r.material = _mat;
                    r.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
                    r.receiveShadows = false;
                    r.sortMode = ParticleSystemSortMode.Distance;
                    // a layer Studio's camera draws
                    var cam = Camera.main;
                    foreach (int l in new[] { 0, 11, 10 })
                        if (cam == null || (cam.cullingMask & (1 << l)) != 0) { gameObject.layer = l; break; }
                }
                if (_rainTex == null)
                {
                    _rainTex = Tex(8, 64, (x, y) => Mathf.Exp(-x * x * 90f) * (1f - Mathf.Abs(y) * 1.8f));
                    _snowTex = Tex(32, 32, (x, y) => Mathf.Exp(-(x * x + y * y) * 40f) * 1.3f);
                    _dustTex = Tex(16, 16, (x, y) => Mathf.Exp(-(x * x + y * y) * 70f));
                    // a petal: a rounded teardrop with a notch
                    _petalTex = Tex(32, 32, (x, y) =>
                    {
                        float u = x * 2.2f, v = (y + 0.08f) * 1.9f;
                        float d = u * u / Mathf.Max(0.05f, 0.35f * (1f - v)) + v * v;
                        float notch = Mathf.Exp(-(x * x) * 300f) * Mathf.Clamp01((y - 0.33f) * 8f);
                        return Mathf.Clamp01((1f - d) * 6f) - notch;
                    });
                }
                int kind = Mathf.Clamp(Mathf.RoundToInt(FxApi.Val("weather", "kind")), 0, 3);
                float size = Mathf.Max(0.1f, FxApi.Val("weather", "size"));
                float speed = Mathf.Max(0.05f, FxApi.Val("weather", "speed"));
                float area = Mathf.Clamp(FxApi.Val("weather", "area"), 4f, 60f);
                var ps = _ps;
                ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                ps.useAutoRandomSeed = false;
                ps.randomSeed = 977u + (uint)kind;
                var r2 = GetComponent<ParticleSystemRenderer>();
                var main = ps.main;
                main.loop = true;
                main.duration = 10f;
                main.simulationSpace = ParticleSystemSimulationSpace.World;
                main.maxParticles = 30000;
                main.startSpeed = 0f;
                _areaScale = area * area / 144f;
                _kind = kind;
                var vel = ps.velocityOverLifetime;
                vel.enabled = true;
                vel.space = ParticleSystemSimulationSpace.World;
                // all three in the same mode (two constants), or Unity ignores them
                vel.x = new ParticleSystem.MinMaxCurve(0f, 0f);
                vel.z = new ParticleSystem.MinMaxCurve(0f, 0f);
                var nz = ps.noise;
                var rot = ps.rotationOverLifetime;
                var colLife = ps.colorOverLifetime;
                colLife.enabled = true;
                var g = new Gradient();
                float alpha;
                switch (kind)
                {
                    case 1: // snow
                        _mat.mainTexture = _snowTex;
                        r2.renderMode = ParticleSystemRenderMode.Billboard;
                        main.startLifetime = 9f / speed;
                        main.startSize = new ParticleSystem.MinMaxCurve(0.02f * size, 0.045f * size);
                        vel.y = new ParticleSystem.MinMaxCurve(-0.9f * speed, -0.6f * speed);
                        nz.enabled = true; nz.strength = 0.35f; nz.frequency = 0.5f; nz.scrollSpeed = 0.2f;
                        rot.enabled = false;
                        _rate = 1400f;
                        alpha = 0.95f;
                        break;
                    case 2: // drifting dust in the light
                        _mat.mainTexture = _dustTex;
                        r2.renderMode = ParticleSystemRenderMode.Billboard;
                        main.startLifetime = 14f;
                        main.startSize = new ParticleSystem.MinMaxCurve(0.004f * size, 0.01f * size);
                        vel.y = new ParticleSystem.MinMaxCurve(-0.03f * speed, 0.03f * speed);
                        nz.enabled = true; nz.strength = 0.12f; nz.frequency = 0.4f; nz.scrollSpeed = 0.1f;
                        rot.enabled = false;
                        _rate = 260f;
                        alpha = 0.6f;
                        break;
                    case 3: // falling petals, tumbling
                        _mat.mainTexture = _petalTex;
                        r2.renderMode = ParticleSystemRenderMode.Billboard;
                        main.startLifetime = 12f / speed;
                        main.startSize = new ParticleSystem.MinMaxCurve(0.025f * size, 0.045f * size);
                        main.startRotation = new ParticleSystem.MinMaxCurve(0f, Mathf.PI * 2f);
                        vel.y = new ParticleSystem.MinMaxCurve(-0.7f * speed, -0.45f * speed);
                        nz.enabled = true; nz.strength = 0.5f; nz.frequency = 0.6f; nz.scrollSpeed = 0.3f;
                        rot.enabled = true; rot.z = new ParticleSystem.MinMaxCurve(-3f, 3f);
                        _rate = 160f;
                        alpha = 1f;
                        break;
                    default: // rain: thin streaks along their fall
                        _mat.mainTexture = _rainTex;
                        r2.renderMode = ParticleSystemRenderMode.Stretch;
                        r2.lengthScale = 1f;
                        r2.velocityScale = 0.035f;
                        main.startLifetime = 1.6f / Mathf.Max(0.5f, speed);
                        main.startSize = new ParticleSystem.MinMaxCurve(0.009f * size, 0.016f * size);
                        vel.y = new ParticleSystem.MinMaxCurve(-10f * speed, -8f * speed);
                        nz.enabled = false;
                        rot.enabled = false;
                        _rate = 4000f;
                        alpha = 0.7f;
                        break;
                }
                g.SetKeys(new[] { new GradientColorKey(Color.white, 0f), new GradientColorKey(Color.white, 1f) },
                          new[] { new GradientAlphaKey(0f, 0f), new GradientAlphaKey(alpha, 0.08f), new GradientAlphaKey(alpha, 0.85f), new GradientAlphaKey(0f, 1f) });
                colLife.color = g;
                var sh = ps.shape;
                sh.enabled = true;
                sh.shapeType = ParticleSystemShapeType.Box;
                sh.box = new Vector3(area, kind == 2 ? 3f : 0.2f, area);
                var force = ps.forceOverLifetime;
                force.enabled = false;
                // how long one takes to fall from the box to the view (for starting it upwind)
                _fall = kind == 2 ? 14f : (kind == 0 ? 7f / (9f * speed) : 5f / ((kind == 1 ? 0.75f : 0.57f) * speed));
                _built = Key();
                _resettle = true;
            }

            private void LateUpdate()
            {
                if (!FxApi.On("weather")) return;
                if (_check || _built == null)
                {
                    _check = false;
                    string key = Key();
                    if (_built != key)
                    {
                        try { Build(); }
                        catch (Exception e)
                        {
                            _built = key; // not tried again until something changes
                            StudioBridgePlugin.Logger.LogWarning("Weather unavailable: " + e.Message);
                            return;
                        }
                    }
                }
                var cam = Camera.main;
                if (cam == null || _ps == null) return;
                int kind = _kind;
                var em = _ps.emission;
                em.rateOverTime = _rate * Mathf.Max(0f, FxApi.Val("weather", "amount")) * _areaScale;
                var col = FxApi.ColorVal("weather", "color");
                var main = _ps.main;
                var c0 = new Color(col.x, col.y, col.z, 1f);
                // petals: the colour picked, tinted from pale to deeper pink one by one; the rest a little uneven
                main.startColor = kind == 3
                    ? new ParticleSystem.MinMaxGradient(c0 * new Color(1f, 0.7f, 0.8f, 1f), c0 * new Color(1f, 0.9f, 0.93f, 1f))
                    : new ParticleSystem.MinMaxGradient(c0 * new Color(0.88f, 0.88f, 0.88f, 1f), c0);
                // above the view (dust: around it), the box moving with the camera
                // blown sideways at the wind's speed (rain a little less: it's heavy), starting upwind so it lands around the view
                var w = WindNow() * Mathf.Max(0f, FxApi.Val("weather", "wind")) * (kind == 0 ? 0.8f : 1f);
                var c = cam.transform.position;
                var drift = new Vector3(w.x, 0f, w.z) * _fall * 0.5f;
                transform.position = (kind == 2 ? c : c + Vector3.up * (kind == 0 ? 7f : 5f)) - drift;
                transform.rotation = Quaternion.identity; // a flat box (dust: a deeper one) the weather starts in
                var vel = _ps.velocityOverLifetime;
                vel.x = new ParticleSystem.MinMaxCurve(w.x * 0.85f, w.x * 1.15f);
                vel.z = new ParticleSystem.MinMaxCurve(w.z * 0.85f, w.z * 1.15f);
                _mat.SetColor("_KfSmokeAmb", new Color(1f, 1f, 1f, 0f));
                _mat.SetColor("_KfSmokeKey", new Color(1f, 1f, 1f, 0f));
                _mat.SetFloat("_KfSmokeGlow", 0f);
                // the same weather at any moment of the timeline
                float tl = TimelineApi.PlaybackTime();
                bool running = TimelineApi.Playing() || Time.captureFramerate > 0;
                if (!running && !float.IsNaN(_lastTl) && Mathf.Abs(tl - _lastTl) > 1e-4f) _jumped = true;
                if ((_resettle || _jumped) && Time.unscaledTime >= _nextResim)
                {
                    _resettle = _jumped = false;
                    _nextResim = Time.unscaledTime + (running ? 0f : 0.15f);
                    _ps.Simulate(Mathf.Min(_ps.main.startLifetime.constantMax, 14f), true, true);
                    _ps.Play(true);
                }
                else if (!_ps.isPlaying) _ps.Play(true);
                _lastTl = tl;
                // rain soaks: every Rain liquid (Soak in rain) follows how long it's been raining on the timeline
                if (kind == 0 && FxApi.BoolVal("weather", "wets"))
                    ShapeApi.RainAmount(Mathf.Clamp01(tl / Mathf.Max(0.5f, FxApi.Val("weather", "wetTime"))) * Mathf.Clamp01(FxApi.Val("weather", "amount")));
            }

            private void OnDisable()
            {
                if (_ps != null) _ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
                _resettle = true; // switched on again: already falling everywhere, not starting from the top
            }
        }
    }
}
