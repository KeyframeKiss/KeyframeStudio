using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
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
    /// Keyframe Studio's own image effects on Studio's camera (shaders compiled with Unity 5.6.2f1, embedded as
    /// res/kfeffects.bundle): two-tone fog, colour grade, sharpening, vignette, chromatic aberration, film grain.
    /// They run after Studio's own effects, are saved with the scene, undoable, and every value can be a Timeline
    /// track ("Keyframe Studio" tracks, scene-wide).
    /// </summary>
    internal static class FxApi
    {
        // effect → value → default. Floats, bools ("on") and colours (float[4]).
        private static readonly Dictionary<string, Dictionary<string, object>> Defaults = new Dictionary<string, Dictionary<string, object>>
        {
            { "fog", new Dictionary<string, object> {
                { "on", false }, { "near", new[] { 0.91f, 0.62f, 0.45f, 0.6f } }, { "far", new[] { 0.25f, 0.4f, 0.65f, 0.75f } },
                { "density", 0.08f }, { "start", 0.5f }, { "split", 0.45f }, { "softness", 0.3f },
                { "height", 0f }, { "heightFalloff", 0f }, { "sky", true }, { "skyDistance", 60f } } },
            { "grade", new Dictionary<string, object> {
                { "on", false }, { "exposure", 0f }, { "contrast", 1f }, { "saturation", 1f }, { "vibrance", 0f },
                { "temperature", 0f }, { "tint", 0f }, { "brightness", 0f }, { "amount", 1f }, { "kelvin", 6500f },
                { "filter", new[] { 1f, 1f, 1f, 1f } }, { "lift", new[] { 0f, 0f, 0f, 1f } }, { "gamma", new[] { 1f, 1f, 1f, 1f } }, { "gain", new[] { 1f, 1f, 1f, 1f } } } },
            { "sharpen", new Dictionary<string, object> { { "on", false }, { "amount", 0.5f } } },
            { "vignette", new Dictionary<string, object> { { "on", false }, { "intensity", 0.35f }, { "smoothness", 0.45f }, { "roundness", 1f }, { "color", new[] { 0f, 0f, 0f, 1f } }, { "natural", 0f } } },
            // LUT files (UserData/StudioEX/luts): mode 0 everything, 1 light only, 2 colour only; combine 0 chain, 1 mix
            { "lut", new Dictionary<string, object> {
                { "on", false }, { "a", "" }, { "aAmount", 1f }, { "aMode", 0f }, { "b", "" }, { "bAmount", 1f }, { "bMode", 0f }, { "combine", 0f } } },
            // curves, colour by colour, split toning, bleach bypass, density: baked into a colour table (GradingBake)
            { "grading", GradingBake.Defaults() },
            // bloom: threshold with a soft knee, spread = how many levels (wider glow), wide = weight of the wider ones
            // streaks: anamorphic (horizontal) lines from bright lights, with their own length and tint
            { "bloom", new Dictionary<string, object> {
                { "on", false }, { "intensity", 0.6f }, { "threshold", 0.8f }, { "softness", 0.5f }, { "spread", 0.6f }, { "wide", 0.8f },
                { "saturation", 1f }, { "tint", new[] { 1f, 1f, 1f, 1f } },
                { "streaks", 0f }, { "streakLength", 0.6f }, { "streakTint", new[] { 0.55f, 0.72f, 1f, 1f } } } },
            // lens flare from the picture's bright parts: ghosts mirrored through the centre, a halo, colour fringes
            { "flare", new Dictionary<string, object> {
                { "on", false }, { "intensity", 1f }, { "threshold", 0.9f }, { "ghosts", 4f }, { "spacing", 0.35f },
                { "halo", 0.35f }, { "haloSize", 0.45f }, { "chroma", 0.5f }, { "tint", new[] { 1f, 1f, 1f, 1f } } } },
            // a flare at each light that's on (each light can be left out on Look › Lighting); hidden lights' fade
            { "lightFlare", new Dictionary<string, object> {
                { "on", false }, { "intensity", 1f }, { "size", 1f }, { "rays", 0.6f }, { "streak", 0.4f }, { "ghosts", 0.5f } } },
            // lens dirt lit by bloom and flares: kind 0 dust, 1 smudges, 2 both, 3 a picture from UserData/StudioEX/lensdirt
            { "dirt", new Dictionary<string, object> { { "on", false }, { "amount", 0.6f }, { "kind", 2f }, { "file", "" } } },
            // motion blur while the timeline plays and in renders: shutter 0.5 = a half-frame exposure (180°); quality 0 / 1 / 2
            { "motionBlur", new Dictionary<string, object> { { "on", false }, { "shutter", 0.5f }, { "quality", 1f } } },
            // the ground fog (Look › Atmosphere): a layer from the floor up, wispy, drifting with the wind, parted where
            // characters move through it (react / parting / wake), lit by the lights (and their shadows) and ambient light
            { "mist", new Dictionary<string, object> {
                { "on", false }, { "density", 0.6f }, { "height", 0f }, { "thickness", 0.7f }, { "falloff", 1.5f },
                { "wisps", 0.7f }, { "wispSize", 1.2f }, { "detail", 0.5f }, { "color", new[] { 0.86f, 0.88f, 0.92f, 1f } },
                { "ambient", 1f }, { "lights", 1f }, { "forward", 0.55f }, { "brightness", 1f },
                { "react", true }, { "parting", 1f }, { "wake", 3f }, { "reactArea", 16f },
                { "distance", 40f }, { "shadows", false }, { "quality", 1f }, { "renderBest", true } } },
            // the wind: moves the fog, the clouds and the smoke (off = still air)
            { "wind", new Dictionary<string, object> { { "on", false }, { "direction", 30f }, { "speed", 0.6f }, { "gusts", 0.4f }, { "turbulence", 0.4f } } },
            // sky clouds over the map: height and thickness in metres, size of the shapes in km, sky = the light from the sky
            { "clouds", new Dictionary<string, object> {
                { "on", false }, { "coverage", 0.45f }, { "height", 600f }, { "thickness", 500f }, { "softness", 0.35f }, { "size", 3f },
                { "density", 1f }, { "color", new[] { 1f, 1f, 1f, 1f } }, { "sky", new[] { 0.55f, 0.62f, 0.75f, 1f } },
                { "skyDistance", 150f }, { "quality", 1f }, { "renderBest", true } } },
            // weather around the view, in the same wind: kind 0 rain, 1 snow, 2 drifting dust, 3 falling petals; area = metres
            // around the camera; wets = rain soaks characters given "Soak in rain" (Wet page), fully after wetTime seconds
            { "weather", new Dictionary<string, object> {
                { "on", false }, { "kind", 0f }, { "amount", 0.6f }, { "size", 1f }, { "speed", 1f }, { "wind", 1f }, { "area", 14f },
                { "color", new[] { 0.85f, 0.88f, 0.95f, 1f } }, { "wets", true }, { "wetTime", 20f } } },
            // under water: clearness = metres until things are mostly lost in the water's colour (reds go first); surface =
            // the water's height (world y); deeper = how much darker per metre below it; wobble = the picture moving with the
            // water; shafts = light coming down from the surface (shaftSize: how wide)
            { "underwater", new Dictionary<string, object> {
                { "on", false }, { "color", new[] { 0.06f, 0.42f, 0.5f, 1f } }, { "clearness", 5f }, { "cast", 0.55f }, { "brightness", 1f }, { "surface", 3f },
                { "deeper", 0.06f }, { "wobble", 0.4f }, { "shafts", 0.8f }, { "shaftSize", 1f } } },
            // beams in the haze of spotlights (and, with points above 0, around point lights); reach scales each light's own
            { "beams", new Dictionary<string, object> {
                { "on", false }, { "intensity", 1.5f }, { "haze", 0.5f }, { "dust", 0.3f }, { "reach", 1f }, { "points", 0f }, { "quality", 1f } } },
            // ambient occlusion: radius in metres, fade = distance (m) it fades out by (0 = never), colour of the shade
            { "ao", new Dictionary<string, object> {
                { "on", false }, { "intensity", 1f }, { "radius", 0.3f }, { "contrast", 1f }, { "fade", 0f }, { "color", new[] { 0f, 0f, 0f, 1f } } } },
            // character lights: scene lights switched to light characters, drawn onto them by us (any shader)
            { "charaLight", new Dictionary<string, object> { { "on", false }, { "strength", 1f }, { "toon", false }, { "softness", 0.08f }, { "base", 1f } } },
            // barrel (+) / pincushion (-), refitted to fill the frame
            { "distortion", new Dictionary<string, object> { { "on", false }, { "amount", 0.15f }, { "fit", true } } },
            { "aberration", new Dictionary<string, object> { { "on", false }, { "amount", 0.3f } } },
            { "grain", new Dictionary<string, object> { { "on", false }, { "amount", 0.2f }, { "size", 1.5f } } },
            // focus: metres from the camera; blur: how quickly things leave focus; maxBlur: biggest blur, in screen heights;
            // autoFocus: 0 manual, 1 the view's centre (Studio's camera target), 2 a character's eyes (chara = its id)
            { "dof", new Dictionary<string, object> { { "on", false }, { "focus", 3f }, { "blur", 0.6f }, { "maxBlur", 0.018f }, { "near", true }, { "autoFocus", 1f }, { "chara", -1f } } },
        };

        private static Dictionary<string, Dictionary<string, object>> _fx = Clone(Defaults);
        private static string _bundleError;
        private static Material _fog, _grade, _sharpen, _lens, _dof, _lut, _bloom, _ao, _accum, _charaLight, _flare, _motion, _volume, _react, _clouds, _water;
        /// <summary>A quality still with a real lens makes its own blur: our depth of field steps aside while it renders.</summary>
        internal static bool HoldDof;

        // values that are choices, not amounts: no Timeline tracks for them
        private static readonly HashSet<string> NotAnimated = new HashSet<string> { "dof.autoFocus", "dof.chara", "lut.aMode", "lut.bMode", "lut.combine", "dirt.kind", "motionBlur.quality", "beams.quality", "flare.ghosts", "mist.quality", "mist.reactArea", "clouds.quality", "weather.kind", "weather.area", "weather.size", "weather.speed" };

        private static Dictionary<string, Dictionary<string, object>> Clone(Dictionary<string, Dictionary<string, object>> src) =>
            src.ToDictionary(kv => kv.Key, kv => CloneOne(kv.Value));

        private static Dictionary<string, object> CloneOne(Dictionary<string, object> src) =>
            src.ToDictionary(kv => kv.Key, kv => kv.Value is float[] a ? (object)(float[])a.Clone() : kv.Value);

        public static void Register(CommandRouter r)
        {
            r.Add("fx.get", a => State());
            r.Add("fx.luts", a => new Dictionary<string, object> { { "folder", LutFiles.Folder }, { "files", LutFiles.List() } });
            r.Add("fx.dirts", a => new Dictionary<string, object> { { "folder", LensDirt.Folder }, { "files", LensDirt.List() } });
            // tests / diagnosis: motion blur shows even with the timeline stopped (one frame's move)
            r.Add("fx.motionDebug", a => { KfEffects.MotionDebug = a.GetBool("on"); return KfEffects.MotionDebug; });
            r.Add("fx.set", Set);
            // tests / diagnosis: what the character-lights step saw last frame (its surface and colour pictures)
            r.Add("fx.charaLightDebug", a => Camera.main?.GetComponent<KfEffects>()?.CharaDebug(a.GetInt("width", 320)));
            r.Add("fx.reset", a =>
            {
                string e = a.GetString("effect");
                var keys = e == null ? Defaults.Keys.ToList() : new List<string> { Known(e) };
                UndoStack.BeginGroup();
                try { foreach (var k in keys) Change(k, CloneOne(Defaults[k]), "reset|" + k); }
                finally { UndoStack.EndGroup(e == null ? "Reset effects" : "Reset " + e); }
                return State();
            });
            try { RegisterSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Effects won't be saved with scenes (KKAPI): " + e.Message); }
            if (TimelineApi.Available)
            {
                try { RegisterTracks(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Effects can't be animated (Timeline): " + e.Message); }
            }
        }

        private static string Known(string e) => Defaults.ContainsKey(e ?? "") ? e : throw new BridgeException("Unknown effect: " + e);

        // ------------------------------------------------------------------ state

        private static Dictionary<string, object> State()
        {
            var d = new Dictionary<string, object>();
            foreach (var kv in _fx) d[kv.Key] = kv.Value.ToDictionary(x => x.Key, x => Wire(x.Value));
            return new Dictionary<string, object>
            {
                { "effects", d },
                { "ready", Ready() },
                { "error", _bundleError },
                { "camera", Camera.main != null },
                { "focusNow", (double)KfEffects.CurrentFocus },
            };
        }

        /// <summary>For looks: every effect's values (on/off included).</summary>
        public static Dictionary<string, object> Effects() => (Dictionary<string, object>)State()["effects"];

        /// <summary>
        /// For the built-in looks: every effect but depth of field (that belongs to the shot), off and at its
        /// defaults unless the look uses it; a used effect is on with the look's values over the defaults.
        /// </summary>
        public static Dictionary<string, object> LookEffects(Dictionary<string, Dictionary<string, object>> used)
        {
            var d = new Dictionary<string, object>();
            foreach (var kv in Defaults)
            {
                if (kv.Key == "dof") continue;
                var vals = kv.Value.ToDictionary(x => x.Key, x => Wire(x.Value));
                vals["on"] = false;
                if (used != null && used.TryGetValue(kv.Key, out var mine))
                {
                    foreach (var v in mine) vals[v.Key] = Wire(v.Value);
                    vals["on"] = true;
                }
                d[kv.Key] = vals;
            }
            return d;
        }

        /// <summary>For looks: blend towards saved effects (numbers and colours by strength; on/off from the look past halfway). Undoable.</summary>
        public static void ApplyEffects(Dictionary<string, object> all, float strength)
        {
            foreach (var e in all)
            {
                if (!Defaults.ContainsKey(e.Key) || !(e.Value is Dictionary<string, object> vals)) continue;
                var next = CloneOne(_fx[e.Key]);
                foreach (var v in vals)
                {
                    if (!Defaults[e.Key].TryGetValue(v.Key, out var def)) continue;
                    if (e.Key == "dof" && v.Key == "chara") continue; // an object id from another scene
                    object target;
                    try { target = Parse(def, v.Value); }
                    catch { continue; } // an odd value in a shared look: left as it is
                    if (NotAnimated.Contains(e.Key + "." + v.Key)) { if (strength >= 0.5f) next[v.Key] = target; continue; }
                    if (target is float tf) next[v.Key] = Mathf.Lerp((float)next[v.Key], tf, strength);
                    else if (target is float[] tc) { var cur = (float[])next[v.Key]; next[v.Key] = Enumerable.Range(0, 4).Select(i => Mathf.Lerp(cur[i], tc[i], strength)).ToArray(); }
                    else if (strength >= 0.5f) next[v.Key] = target;
                }
                Change(e.Key, next, "look|" + e.Key);
            }
            // a look keeps every effect there was when it was saved: one added since (weather, clouds…) wasn't in it, so
            // it goes off rather than staying from the last look. Depth of field belongs to the shot.
            if (strength < 0.5f || all.Count == 0) return;
            foreach (var k in Defaults.Keys.ToList())
            {
                if (k == "dof" || all.ContainsKey(k) || !(_fx[k].TryGetValue("on", out var on) && on is bool b && b)) continue;
                var next = CloneOne(_fx[k]);
                next["on"] = false;
                Change(k, next, "look|" + k);
            }
        }

        private static object Wire(object v) => v is float[] a ? a.Select(x => (object)(double)x).ToList() : v is float f ? (double)f : v;

        /// <summary>args: {effect, values: {name: value}} — only the given values change.</summary>
        private static object Set(Dictionary<string, object> a)
        {
            string e = Known(a.GetString("effect"));
            var vals = a.ContainsKey("values") ? a["values"] as Dictionary<string, object> : null;
            if (vals == null) throw new BridgeException("No values");
            var next = CloneOne(_fx[e]);
            foreach (var kv in vals)
            {
                if (!Defaults[e].TryGetValue(kv.Key, out var def)) throw new BridgeException($"Unknown {e} value: {kv.Key}");
                next[kv.Key] = Parse(def, kv.Value);
            }
            Change(e, next, e + "|" + string.Join(",", vals.Keys.OrderBy(k => k).ToArray()));
            return State();
        }

        private static object Parse(object def, object v)
        {
            if (def is bool) return Convert.ToBoolean(v);
            if (def is string) return v == null ? "" : Convert.ToString(v, CultureInfo.InvariantCulture);
            // numbers that aren't (NaN, endless) keep the starting value: scenes and looks are shared files
            float Finite(float x, float fallback) => float.IsNaN(x) || float.IsInfinity(x) ? fallback : Mathf.Clamp(x, -1e6f, 1e6f);
            if (def is float df) return Finite(Convert.ToSingle(v, CultureInfo.InvariantCulture), df);
            var l = v as List<object> ?? throw new BridgeException("Expected a colour [r, g, b, a]");
            var d = (float[])def;
            return Enumerable.Range(0, 4).Select(i => i < l.Count ? Finite(Convert.ToSingle(l[i], CultureInfo.InvariantCulture), d[i]) : d[i]).ToArray();
        }

        private static void Change(string effect, Dictionary<string, object> next, string undoKey)
        {
            var prev = CloneOne(_fx[effect]);
            _fx[effect] = next;
            UndoStack.Push(new FxUndo(effect, prev, undoKey));
            Ensure();
            _announce = true;
        }

        /// <summary>An effect changed (from anywhere: a switch, a card, a look, undo): told to every view, once a frame.</summary>
        private static bool _announce;

        private sealed class FxUndo : IUndoEntry
        {
            private readonly string _effect, _key;
            private readonly Dictionary<string, object> _values;
            public FxUndo(string effect, Dictionary<string, object> values, string key) { _effect = effect; _values = values; _key = key; }
            public string Label => "Effect: " + _effect;
            public bool Absorbs(IUndoEntry newer) => newer is FxUndo n && n._effect == _effect && n._key == _key;
            public IUndoEntry Restore()
            {
                var now = CloneOne(_fx[_effect]);
                _fx[_effect] = CloneOne(_values);
                Ensure();
                _announce = true;
                return new FxUndo(_effect, now, _key + "|undo");
            }
        }

        // ------------------------------------------------------------------ rendering

        private static bool Ready() => _fog != null || LoadShaders();

        private static readonly Dictionary<string, Shader> Shaders = new Dictionary<string, Shader>();
        private static readonly Dictionary<string, ComputeShader> Computes = new Dictionary<string, ComputeShader>();

        /// <summary>One of our compute shaders from the bundle (e.g. "KfRtao"), or null when this card can't run them.</summary>
        internal static ComputeShader GetCompute(string name) =>
            Ready() && SystemInfo.supportsComputeShaders && Computes.TryGetValue(name, out var cs) ? cs : null;

        /// <summary>One of our shaders from the embedded bundle (e.g. "Projector"), or an error saying why not.</summary>
        public static Shader GetShader(string name)
        {
            if (!Ready()) throw new BridgeException("Keyframe Studio's shaders didn't load: " + _bundleError);
            if (!Shaders.TryGetValue("Hidden/KeyframeStudio/" + name, out var sh) || !sh.isSupported) throw new BridgeException("Shader " + name + " isn't available");
            return sh;
        }

        private static bool LoadShaders()
        {
            if (_bundleError != null) return false;
            try
            {
                byte[] bytes;
                using (var s = typeof(FxApi).Assembly.GetManifestResourceStream("KKStudioEX.Bridge.kfeffects.bundle"))
                {
                    if (s == null) throw new Exception("the effect shaders aren't in this build");
                    bytes = new byte[s.Length];
                    s.Read(bytes, 0, bytes.Length);
                }
                var bundle = AssetBundle.LoadFromMemory(bytes) ?? throw new Exception("couldn't open the shader bundle");
                var shaders = bundle.LoadAllAssets<Shader>();
                foreach (var cs in bundle.LoadAllAssets<ComputeShader>()) Computes[cs.name] = cs;
                bundle.Unload(false);
                foreach (var sh in shaders) Shaders[sh.name] = sh;
                Material M(string name)
                {
                    var sh = shaders.FirstOrDefault(x => x.name == "Hidden/KeyframeStudio/" + name);
                    if (sh == null || !sh.isSupported) throw new Exception("shader " + name + " isn't supported on this graphics card");
                    return new Material(sh) { hideFlags = HideFlags.HideAndDontSave };
                }
                _fog = M("Fog");
                _grade = M("Grade");
                _sharpen = M("Sharpen");
                _lens = M("Lens");
                _dof = M("Dof");
                _lut = M("Lut");
                _bloom = M("Bloom");
                _ao = M("Ao");
                _accum = M("Accum");
                _charaLight = M("CharaLight");
                _flare = M("Flare");
                _volume = M("Volume");
                _react = M("React");
                _clouds = M("Clouds");
                _motion = M("Motion");
                _water = M("Water");
                return true;
            }
            catch (Exception e)
            {
                _bundleError = e.Message;
                StudioBridgePlugin.Logger.LogWarning("Keyframe Studio effects unavailable: " + e.Message);
                return false;
            }
        }

        private static bool AnyOn => RtShade.Active != null || _fx.Any(kv => kv.Key != "wind" && kv.Key != "weather" && (bool)kv.Value["on"]) || ShapeApi.WetWanted() || AtmosObjects.AnyVolume();

        private static int _waterLightFrame = -1;
        private static Vector4 _waterLight;

        /// <summary>
        /// The way light comes down through the water (for its shafts): the brightest directional light that shines down
        /// (one added to the scene, or the map's sun), else nearly straight down.
        /// </summary>
        internal static Vector4 WaterLight()
        {
            if (Time.frameCount == _waterLightFrame) return _waterLight;
            _waterLightFrame = Time.frameCount;
            Vector3 best = new Vector3(0.18f, -1f, 0.12f).normalized;
            float most = 0f;
            void Try(Light l)
            {
                if (l == null || !l.enabled || l.type != LightType.Directional || !l.gameObject.activeInHierarchy) return;
                var d = l.transform.forward;
                if (d.y > -0.2f || l.intensity <= most) return; // shining along or up: no shafts down from it
                most = l.intensity;
                best = d;
            }
            try
            {
                foreach (var l in LightsApi.LightsOn()) Try(l.light);
                Try(RenderSettings.sun);
            }
            catch { /* Studio starting: straight down */ }
            _waterLight = new Vector4(best.x, best.y, best.z, 0f);
            return _waterLight;
        }

        // for the atmosphere (Atmos, AtmosObjects): an effect's switch and values
        internal static bool On(string e) => (bool)_fx[e]["on"];
        internal static float Val(string e, string k) => (float)_fx[e][k];
        internal static bool BoolVal(string e, string k) => (bool)_fx[e][k];
        internal static Vector4 ColorVal(string e, string k) => V(e, k);

        /// <summary>Tests: the wet buffer as last drawn (see KfEffects.WetDebug).</summary>
        internal static object WetDebugNow()
        {
            var comp = Camera.main != null ? Camera.main.GetComponent<KfEffects>() : null;
            if (comp == null || !comp.enabled) return new Dictionary<string, object> { { "ready", false }, { "effects", false } };
            return comp.WetDebug();
        }

        /// <summary>Re-checks whether the camera needs our effects (a ray-traced still needs them while it renders).</summary>
        internal static void Refresh() => Ensure();

        private static bool? _syncedOurs;
        private static Camera _addedDepth; // the camera we switched the depth texture on for
        private static Camera _addedMotion; // ... and motion vectors

        /// <summary>Whether another picture effect on the camera is switched on (it may read the depth texture).</summary>
        private static bool StudioNeedsDepth(Camera cam)
        {
            foreach (var b in cam.GetComponents<MonoBehaviour>())
                if (b != null && b.enabled && !(b is KfEffects) && b.GetType().GetMethod("OnRenderImage", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic) != null)
                    return true;
            return false;
        }

        /// <summary>Our component on Studio's camera while any effect is on (and only then).</summary>
        public static void Ensure()
        {
            var cam = Camera.main;
            if (cam == null) return;
            var comp = cam.GetComponent<KfEffects>();
            if (AnyOn && Ready())
            {
                if (comp == null) comp = cam.gameObject.AddComponent<KfEffects>();
                comp.enabled = true;
            }
            else if (comp != null) comp.enabled = false;
            bool wantDepth = AnyOn && ((bool)_fx["fog"]["on"] || (bool)_fx["dof"]["on"] || (bool)_fx["ao"]["on"] || (bool)_fx["charaLight"]["on"] || ShapeApi.WetWanted()
                || (bool)_fx["lightFlare"]["on"] || (bool)_fx["beams"]["on"] || (bool)_fx["motionBlur"]["on"]
                || (bool)_fx["mist"]["on"] || (bool)_fx["clouds"]["on"] || (bool)_fx["underwater"]["on"] || AtmosObjects.AnyVolume())
                || AtmosObjects.AnyEmitter() || (bool)_fx["weather"]["on"]; // smoke and weather fade where they meet a surface
            Atmos.SyncWeather();
            // motion blur: Unity's per-pixel motion (the camera's, and each character's and item's own)
            bool wantMotion = AnyOn && (bool)_fx["motionBlur"]["on"];
            if (wantMotion && (cam.depthTextureMode & DepthTextureMode.MotionVectors) == 0) { cam.depthTextureMode |= DepthTextureMode.MotionVectors; _addedMotion = cam; }
            else if (!wantMotion && _addedMotion == cam) { cam.depthTextureMode &= ~DepthTextureMode.MotionVectors; _addedMotion = null; }
            // the lights' masks only change when who draws them does (not on every frame an effect track plays)
            bool ours = CharaLightOurs;
            if (_syncedOurs != ours) { _syncedOurs = ours; LightsApi.SyncCharaMasks(); }
            if (wantDepth && (cam.depthTextureMode & DepthTextureMode.Depth) == 0) { cam.depthTextureMode |= DepthTextureMode.Depth; _addedDepth = cam; }
            // taken off again only while none of Studio's own effects is on: one switched on meanwhile (its depth of
            // field, ambient occlusion) found the flag already set and relies on it
            else if (!wantDepth && _addedDepth == cam && !StudioNeedsDepth(cam)) { cam.depthTextureMode &= ~DepthTextureMode.Depth; _addedDepth = null; }
        }

        /// <summary>New scene (and before a load): effects off, starting values.</summary>
        public static void Clear()
        {
            _fx = Clone(Defaults);
            Ensure();
            StudioBridgePlugin.Instance?.Broadcast("fx.changed", State());
        }

        private static float _nextCheck;
        /// <summary>From the plugin's Update: follow camera changes (scene loads) cheaply.</summary>
        public static void Tick()
        {
            if (_announce)
            {
                _announce = false;
                StudioBridgePlugin.Instance?.Broadcast("fx.changed", State());
            }
            if (Time.unscaledTime < _nextCheck) return;
            _nextCheck = Time.unscaledTime + 1f;
            if (AnyOn || On("weather") || AtmosObjects.AnyEmitter()) Ensure();
        }

        private static float F(string e, string k) => (float)_fx[e][k];

        /// <summary>A colour temperature's light as RGB (Tanner Helland's fit of the black-body curve), 0..1.</summary>
        private static Vector3 KelvinRgb(float kelvin)
        {
            float t = Mathf.Clamp(kelvin, 1000f, 40000f) / 100f;
            float r, g, b;
            if (t <= 66f)
            {
                r = 255f;
                g = 99.4708025861f * Mathf.Log(t) - 161.1195681661f;
                b = t <= 19f ? 0f : 138.5177312231f * Mathf.Log(t - 10f) - 305.0447927307f;
            }
            else
            {
                r = 329.698727446f * Mathf.Pow(t - 60f, -0.1332047592f);
                g = 288.1221695283f * Mathf.Pow(t - 60f, -0.0755148492f);
                b = 255f;
            }
            return new Vector3(Mathf.Clamp(r, 1f, 255f), Mathf.Clamp(g, 1f, 255f), Mathf.Clamp(b, 1f, 255f)) / 255f;
        }

        /// <summary>
        /// White balance like a camera's: shot under light of this temperature, made neutral — so a low setting (3200 K,
        /// tungsten) cools the picture, a high one warms it; 6500 K changes nothing. Brightness kept.
        /// </summary>
        internal static Vector4 WhiteBalance(float kelvin)
        {
            var n = KelvinRgb(6500f);
            var w = KelvinRgb(kelvin);
            var g = new Vector3(n.x / w.x, n.y / w.y, n.z / w.z);
            float l = 0.2126f * g.x + 0.7152f * g.y + 0.0722f * g.z;
            return new Vector4(g.x / l, g.y / l, g.z / l, 1f);
        }

        // for the viewport's focus marker
        internal static bool DofOn => B("dof", "on");

        /// <summary>Whether we draw character lights (else the lights reach characters the usual way: shaders with an add-light pass).</summary>
        internal static bool CharaLightOurs => B("charaLight", "on") && CanDrawChara();

        /// <summary>
        /// Whether this graphics card has the shaders character lights need. When not, lights reach characters through
        /// the shaders instead — never taken off the characters' layer with nothing drawing them.
        /// </summary>
        private static bool CanDrawChara()
        {
            if (!Ready()) return false;
            foreach (var n in new[] { "CharaGeo", "CharaAlbedo", "CharaLight" })
                if (!Shaders.TryGetValue("Hidden/KeyframeStudio/" + n, out var sh) || sh == null || !sh.isSupported) return false;
            return true;
        }

        /// <summary>A light was just switched to light characters: our character lights come on with it (no undo step of their own).</summary>
        internal static void EnsureCharaLight()
        {
            if (B("charaLight", "on") || !CanDrawChara()) return;
            _fx["charaLight"]["on"] = true;
            Ensure();
            StudioBridgePlugin.Instance?.Broadcast("fx.changed", State());
        }

        /// <summary>
        /// Where depth of field focuses (its Eyes / View centre / Fixed setting), in metres along the view — used by
        /// lens stills even while the depth-of-field effect itself is off.
        /// </summary>
        internal static float FocusDistance(Camera cam)
        {
            int mode = Mathf.RoundToInt(F("dof", "autoFocus"));
            Vector3? p = null;
            if (mode == 1) p = Singleton<Studio.Studio>.Instance?.cameraCtrl?.targetPos;
            else if (mode == 2)
            {
                var c = SceneApi.FindOci(Mathf.RoundToInt(F("dof", "chara"))) as OCIChar
                    ?? Singleton<Studio.Studio>.Instance?.dicObjectCtrl.OrderBy(kv => kv.Key).Select(kv => kv.Value as OCIChar).FirstOrDefault(x => x != null);
                var eyes = c?.charInfo != null ? c.charInfo.GetComponentsInChildren<Transform>(true).FirstOrDefault(t => t.name == "cf_J_Eye_tz") ?? c.charInfo.objHeadBone?.transform : null;
                if (eyes != null) p = eyes.position;
            }
            if (p.HasValue) return Mathf.Max(0.05f, Vector3.Dot(p.Value - cam.transform.position, cam.transform.forward));
            return Mathf.Max(0.05f, F("dof", "focus"));
        }
        internal static float Dof(string k) => F("dof", k);
        internal static void SetDof(Dictionary<string, object> values) => Set(new Dictionary<string, object> { { "effect", "dof" }, { "values", values } });
        private static bool B(string e, string k) => (bool)_fx[e][k];
        private static Vector4 V(string e, string k) { var a = (float[])_fx[e][k]; return new Vector4(a[0], a[1], a[2], a[3]); }

        internal sealed class KfEffects : MonoBehaviour
        {
            private Camera _cam;
            private static string _passError;
            private void Awake() => _cam = GetComponent<Camera>();

            private Transform _eyes;
            private int _eyesOf = -2;

            /// <summary>Where auto focus points: the view's centre or the character's eyes; null for manual.</summary>
            private Vector3? FocusPoint()
            {
                int mode = Mathf.RoundToInt(F("dof", "autoFocus"));
                if (mode == 1) return Singleton<Studio.Studio>.Instance?.cameraCtrl?.targetPos;
                if (mode != 2) return null;
                int id = Mathf.RoundToInt(F("dof", "chara"));
                if (id != _eyesOf || _eyes == null)
                {
                    _eyesOf = id;
                    // no character chosen (or it's gone): the first one in the scene
                    var c = SceneApi.FindOci(id) as OCIChar
                        ?? Singleton<Studio.Studio>.Instance?.dicObjectCtrl.OrderBy(kv => kv.Key).Select(kv => kv.Value as OCIChar).FirstOrDefault(x => x != null);
                    _eyes = c?.charInfo != null ? c.charInfo.GetComponentsInChildren<Transform>(true).FirstOrDefault(t => t.name == "cf_J_Eye_tz") ?? c.charInfo.objHeadBone?.transform : null;
                }
                return _eyes != null ? _eyes.position : (Vector3?)null;
            }

            /// <summary>The distance auto focus is using right now (for the app and tests).</summary>
            public static float CurrentFocus = -1;

            private void Dof(RenderTexture src, RenderTexture dst)
            {
                var fp = FocusPoint();
                float focus = fp.HasValue ? Mathf.Max(0.05f, Vector3.Dot(fp.Value - _cam.transform.position, _cam.transform.forward)) : F("dof", "focus");
                CurrentFocus = focus;
                if (fp.HasValue) _fx["dof"]["focus"] = focus; // shows (and keys) where it's focusing
                _dof.SetVector("_KfDof", new Vector4(focus, F("dof", "blur") * 4f, F("dof", "maxBlur"), B("dof", "near") ? 1 : 0));
                int w = src.width / 2, h = src.height / 2;
                var half = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGBHalf);
                var bokeh = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGBHalf);
                half.filterMode = bokeh.filterMode = FilterMode.Bilinear;
                Graphics.Blit(src, half, _dof, 0);
                Graphics.Blit(half, bokeh, _dof, 1);
                Graphics.Blit(bokeh, half, _dof, 2);
                _dof.SetTexture("_KfDofTex", half);
                Graphics.Blit(src, dst, _dof, 3);
                RenderTexture.ReleaseTemporary(half);
                RenderTexture.ReleaseTemporary(bokeh);
            }

            private void Bloom(RenderTexture src, RenderTexture dst)
            {
                int levels = Mathf.Clamp(Mathf.RoundToInt(Mathf.Lerp(3f, 7f, F("bloom", "spread"))), 2, 8);
                _bloom.SetVector("_KfBloomPre", new Vector4(Mathf.Max(0f, F("bloom", "threshold")), Mathf.Clamp01(F("bloom", "softness")), 16f, 0f));
                _bloom.SetVector("_KfBloomCombine", new Vector4(Mathf.Max(0f, F("bloom", "intensity")), F("bloom", "saturation"), Mathf.Lerp(0.35f, 1.25f, Mathf.Clamp01(F("bloom", "wide"))), 0f));
                _bloom.SetVector("_KfBloomTint", V("bloom", "tint"));
                var fmt = RenderTextureFormat.ARGBHalf;
                var rts = new List<RenderTexture>();
                int w = Mathf.Max(1, src.width / 2), h = Mathf.Max(1, src.height / 2);
                var first = RenderTexture.GetTemporary(w, h, 0, fmt);
                first.filterMode = FilterMode.Bilinear;
                Graphics.Blit(src, first, _bloom, 0);
                rts.Add(first);
                for (int i = 1; i < levels; i++)
                {
                    w = Mathf.Max(1, w / 2);
                    h = Mathf.Max(1, h / 2);
                    if (w < 2 || h < 2) break;
                    var r = RenderTexture.GetTemporary(w, h, 0, fmt);
                    r.filterMode = FilterMode.Bilinear;
                    Graphics.Blit(rts[rts.Count - 1], r, _bloom, 1);
                    rts.Add(r);
                }
                var cur = rts[rts.Count - 1];
                var made = new List<RenderTexture>();
                for (int i = rts.Count - 2; i >= 0; i--)
                {
                    var up = RenderTexture.GetTemporary(rts[i].width, rts[i].height, 0, fmt);
                    up.filterMode = FilterMode.Bilinear;
                    _bloom.SetTexture("_KfBloomTex", rts[i]);
                    Graphics.Blit(cur, up, _bloom, 2);
                    made.Add(up);
                    cur = up;
                }
                // anamorphic streaks: the bright parts spread only across, much further than the glow
                float streaks = Mathf.Max(0f, F("bloom", "streaks"));
                RenderTexture streakTex = null;
                var streakMade = new List<RenderTexture>();
                if (streaks > 0f)
                {
                    int sl = Mathf.Clamp(Mathf.RoundToInt(Mathf.Lerp(3f, 8f, Mathf.Clamp01(F("bloom", "streakLength")))), 2, 9);
                    var down = new List<RenderTexture> { first };
                    int sw = first.width, sh = first.height;
                    for (int i = 1; i < sl; i++)
                    {
                        sw = Mathf.Max(1, sw / 2);
                        if (sw < 2) break;
                        var r = RenderTexture.GetTemporary(sw, sh, 0, fmt);
                        r.filterMode = FilterMode.Bilinear;
                        Graphics.Blit(down[down.Count - 1], r, _bloom, 4);
                        down.Add(r);
                        streakMade.Add(r);
                    }
                    _bloom.SetVector("_KfStreak", new Vector4(streaks, 0.92f, 0f, 0f));
                    var sc = down[down.Count - 1];
                    for (int i = down.Count - 2; i >= 0; i--)
                    {
                        var up = RenderTexture.GetTemporary(down[i].width, sh, 0, fmt);
                        up.filterMode = FilterMode.Bilinear;
                        _bloom.SetTexture("_KfBloomTex", down[i]);
                        Graphics.Blit(sc, up, _bloom, 5);
                        streakMade.Add(up);
                        sc = up;
                    }
                    streakTex = sc;
                }
                _bloom.SetVector("_KfStreak", new Vector4(streakTex != null ? streaks : 0f, 0.92f, 0f, 0f));
                _bloom.SetVector("_KfStreakTint", V("bloom", "streakTint"));
                if (streakTex != null) _bloom.SetTexture("_KfStreakTex", streakTex);
                SetDirt(_bloom);
                _bloom.SetTexture("_KfBloomTex", cur);
                Graphics.Blit(src, dst, _bloom, 3);
                foreach (var r in rts) RenderTexture.ReleaseTemporary(r);
                foreach (var r in made) RenderTexture.ReleaseTemporary(r);
                foreach (var r in streakMade) RenderTexture.ReleaseTemporary(r);
            }

            /// <summary>Lens dirt for a glow's last step (amount 0 when it's off or its picture can't be read).</summary>
            private static void SetDirt(Material m)
            {
                Texture2D t = null;
                // never throws: it runs between taking and giving back the passes' temporary pictures
                try { t = B("dirt", "on") ? LensDirt.Get(Mathf.RoundToInt(F("dirt", "kind")), _fx["dirt"]["file"] as string) : null; }
                catch { t = null; }
                m.SetVector("_KfDirt", new Vector4(t != null ? Mathf.Max(0f, F("dirt", "amount")) : 0f, 0f, 0f, 0f));
                if (t != null) m.SetTexture("_KfDirtTex", t);
            }

            // ---- lens flare from the picture's bright parts
            private void Flare(RenderTexture src, RenderTexture dst)
            {
                var fmt = RenderTextureFormat.ARGBHalf;
                int w = Mathf.Max(2, src.width / 2), h = Mathf.Max(2, src.height / 2);
                _flare.SetVector("_KfFlarePre", new Vector4(Mathf.Max(0f, F("flare", "threshold")), 0.5f, 16f, 0f));
                _flare.SetVector("_KfFlareGhost", new Vector4(Mathf.Clamp(Mathf.Round(F("flare", "ghosts")), 0f, 8f), F("flare", "spacing"), Mathf.Max(0f, F("flare", "halo")), F("flare", "haloSize")));
                _flare.SetVector("_KfFlareLook", new Vector4(Mathf.Max(0f, F("flare", "chroma")), Mathf.Max(0f, F("flare", "intensity")), (float)src.width / Mathf.Max(1, src.height), 0f));
                _flare.SetVector("_KfFlareTint", V("flare", "tint"));
                var a = RenderTexture.GetTemporary(w, h, 0, fmt);
                var b = RenderTexture.GetTemporary(Mathf.Max(1, w / 2), Mathf.Max(1, h / 2), 0, fmt);
                var c = RenderTexture.GetTemporary(b.width, b.height, 0, fmt);
                a.filterMode = b.filterMode = c.filterMode = FilterMode.Bilinear;
                Graphics.Blit(src, a, _flare, 0);
                Graphics.Blit(a, b, _flare, 1);
                Graphics.Blit(b, c, _flare, 2);
                // soften the ghosts (twice across, twice down)
                for (int k = 0; k < 2; k++)
                {
                    _flare.SetVector("_KfBlurDir", new Vector4(1.5f / c.width, 0f, 0f, 0f));
                    Graphics.Blit(c, b, _flare, 3);
                    _flare.SetVector("_KfBlurDir", new Vector4(0f, 1.5f / c.height, 0f, 0f));
                    Graphics.Blit(b, c, _flare, 3);
                }
                SetDirt(_flare);
                _flare.SetTexture("_KfFlareTex", c);
                Graphics.Blit(src, dst, _flare, 4);
                RenderTexture.ReleaseTemporary(a);
                RenderTexture.ReleaseTemporary(b);
                RenderTexture.ReleaseTemporary(c);
            }

            private readonly Vector4[] _lPos = new Vector4[8], _lCol = new Vector4[8];

            /// <summary>The lights to draw flares for now (up to 8), set on the flare shader; their number.</summary>
            private int FlareLights(RenderTexture src)
            {
                int n = 0;
                var camPos = _cam.transform.position;
                foreach (var l in LightsApi.LightsOn())
                {
                    if (n >= 8) break;
                    if (!LightsApi.FlareOf(l)) continue;
                    var lt = l.light;
                    bool sun = lt.type == LightType.Directional;
                    var pos = sun ? camPos - lt.transform.forward * 1000f : lt.transform.position;
                    var vp = _cam.WorldToViewportPoint(pos);
                    if (vp.z <= 0.05f) continue; // behind the camera
                    // fades out past the frame's edges
                    float fade = Mathf.Clamp01(Mathf.Min(Mathf.Min(vp.x + 0.1f, 1.1f - vp.x), Mathf.Min(vp.y + 0.1f, 1.1f - vp.y)) / 0.15f);
                    // a spotlight shines its flare only when it faces the camera
                    if (lt.type == LightType.Spot)
                    {
                        float c = Vector3.Dot(lt.transform.forward, (camPos - pos).normalized);
                        float outer = Mathf.Cos(lt.spotAngle * 0.5f * Mathf.Deg2Rad);
                        fade *= Mathf.Clamp01((c - outer) / Mathf.Max(1e-3f, 1f - outer) * 2.5f);
                    }
                    if (fade <= 0.001f) continue;
                    var col = lt.color * lt.intensity * Mathf.Max(0f, F("lightFlare", "intensity"));
                    _lPos[n] = new Vector4(vp.x, vp.y, sun ? -1f : vp.z, fade);
                    _lCol[n] = new Vector4(col.r, col.g, col.b, sun ? 1.5f : 1f);
                    n++;
                }
                for (int i = n; i < 8; i++) { _lPos[i] = Vector4.zero; _lCol[i] = Vector4.zero; }
                _flare.SetVectorArray("_KfLPos", _lPos);
                _flare.SetVectorArray("_KfLCol", _lCol);
                float aspect = (float)src.width / Mathf.Max(1, src.height);
                _flare.SetVector("_KfLights", new Vector4(n, Mathf.Max(0.05f, F("lightFlare", "size")), Mathf.Max(0f, F("lightFlare", "rays")), Mathf.Max(0f, F("lightFlare", "streak"))));
                _flare.SetVector("_KfLights2", new Vector4(Mathf.Max(0f, F("lightFlare", "ghosts")), aspect, 0.008f, 0.35f));
                return n;
            }

            // ---- a flare at each light that's on
            private void LightFlares(RenderTexture src, RenderTexture dst)
            {
                if (FlareLights(src) == 0) { Graphics.Blit(src, dst); return; }
                var occ = RenderTexture.GetTemporary(8, 1, 0, RenderTextureFormat.ARGBHalf);
                occ.filterMode = FilterMode.Point;
                Graphics.Blit(src, occ, _flare, 5);
                _flare.SetTexture("_KfOccTex", occ);
                SetDirt(_flare);
                Graphics.Blit(src, dst, _flare, 6);
                RenderTexture.ReleaseTemporary(occ);
            }

            // ---- the air: ground fog, light beams' haze, fog banks / clouds / steam (Atmos), at a lower resolution
            private void Volume(RenderTexture src, RenderTexture dst)
            {
                if (!Atmos.SetupVolume(_volume, _react, _cam)) { Graphics.Blit(src, dst); return; }
                int div = Atmos.VolumeDivisor();
                var low = RenderTexture.GetTemporary(Mathf.Max(2, src.width / div), Mathf.Max(2, src.height / div), 0, RenderTextureFormat.ARGBHalf);
                low.filterMode = FilterMode.Bilinear;
                Graphics.Blit(src, low, _volume, 0);
                _volume.SetTexture("_KfVolTex", low);
                Graphics.Blit(src, dst, _volume, 1);
                RenderTexture.ReleaseTemporary(low);
            }

            // ---- sky clouds over the map
            private void Clouds(RenderTexture src, RenderTexture dst)
            {
                Atmos.SetupClouds(_clouds, _cam);
                int div = Atmos.CloudDivisor();
                var low = RenderTexture.GetTemporary(Mathf.Max(2, src.width / div), Mathf.Max(2, src.height / div), 0, RenderTextureFormat.ARGBHalf);
                low.filterMode = FilterMode.Bilinear;
                Graphics.Blit(src, low, _clouds, 0);
                _clouds.SetTexture("_KfCloudTex", low);
                Graphics.Blit(src, dst, _clouds, 1);
                RenderTexture.ReleaseTemporary(low);
            }

            // shadows in the air: each shadowed light's view, before the camera renders
            private void OnPreRender()
            {
                try { if (Ready()) Atmos.PreRender(_cam); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("fog shadows: " + e.Message); }
            }

            // ---- motion blur: only while the timeline plays and in renders (scrubbing and moving the view stay sharp)
            internal static bool MotionDebug;
            private void Motion(RenderTexture src, RenderTexture dst)
            {
                bool moving = TimelineApi.Playing() || Time.captureFramerate > 0;
                if (!moving && !MotionDebug) { Graphics.Blit(src, dst); return; }
                // the motion vectors are this frame's move; the shutter is a share of one timeline frame
                float frame = 1f / Mathf.Max(1, TimelineApi.Fps());
                float scale = Mathf.Clamp(Mathf.Max(0f, F("motionBlur", "shutter")) * frame / Mathf.Max(1e-4f, Time.deltaTime), 0f, 4f);
                if (MotionDebug && !moving) scale = 1f;
                int q = Mathf.Clamp(Mathf.RoundToInt(F("motionBlur", "quality")), 0, 2);
                _motion.SetVector("_KfMotion", new Vector4(scale, q == 0 ? 8 : q == 1 ? 16 : 32, 0.08f, 0f));
                Graphics.Blit(src, dst, _motion);
            }

            // ---- character lights: before the camera renders, the characters' surface direction / distance and colour
            private RenderTexture _cgGeo, _cgAlb;
            private int _cgCount;
            private bool _cgReady;
            private static Light _studioCharaLight;

            /// <summary>Studio's character light (the one that follows the camera).</summary>
            private static Light StudioCharaLight()
            {
                if (_studioCharaLight == null)
                    _studioCharaLight = FindObjectsOfType<Light>().FirstOrDefault(l => l.name == "Directional Chara");
                return _studioCharaLight;
            }
            private readonly Vector4[] _cgPos = new Vector4[8], _cgDir = new Vector4[8], _cgCol = new Vector4[8];

            private void ReleaseChara()
            {
                if (_cgGeo != null) RenderTexture.ReleaseTemporary(_cgGeo);
                if (_cgAlb != null) RenderTexture.ReleaseTemporary(_cgAlb);
                _cgGeo = _cgAlb = null;
                _cgCount = 0;
                _cgReady = false;
            }

            // before the camera culls: our view matrices are set back by its own render that follows
            private void OnPreCull()
            {
                RenderChara();
                RenderWet();
                RenderFluid();
            }

            // ---- wetness: the wet parts' surface direction, distance and wetness, and their look, before the camera renders
            // ---- wetness: the wet parts drawn again during the camera's own render, right after the solid things, against
            // its real depth (so whatever is in front hides them), with the liquids' look
            private static UnityEngine.Rendering.CommandBuffer _wtCb;
            private Camera _wtOn;
            private int _wtDraws, _wtLights;

            private void ReleaseWet()
            {
                if (_wtOn != null && _wtCb != null) _wtOn.RemoveCommandBuffer(UnityEngine.Rendering.CameraEvent.AfterForwardOpaque, _wtCb);
                _wtOn = null;
                _wtDraws = 0;
            }

            // ---- flowing liquid: after the camera's transparent things, shaded over the picture
            private static UnityEngine.Rendering.CommandBuffer _flCb;
            private Camera _flOn;

            private void ReleaseFluid()
            {
                if (_flOn != null && _flCb != null) _flOn.RemoveCommandBuffer(UnityEngine.Rendering.CameraEvent.AfterForwardAlpha, _flCb);
                _flOn = null;
            }

            private void RenderFluid()
            {
                if (_flCb == null) _flCb = new UnityEngine.Rendering.CommandBuffer { name = "Keyframe Studio flowing liquid" };
                _flCb.Clear();
                if (!ShapeApi.FluidWanted() || !Shaders.TryGetValue("Hidden/KeyframeStudio/Fluid", out var fluid) || fluid == null || !fluid.isSupported) return;
                try
                {
                    ShapeApi.FluidDraw(_flCb, _cam, fluid, default(ShapeApi.WetLights));
                    if (_flOn != _cam)
                    {
                        ReleaseFluid();
                        _cam.AddCommandBuffer(UnityEngine.Rendering.CameraEvent.AfterForwardAlpha, _flCb);
                        _flOn = _cam;
                    }
                }
                catch (Exception e)
                {
                    StudioBridgePlugin.Logger.LogDebug("Flowing liquid: " + e.Message);
                    _flCb.Clear();
                }
            }

            private void RenderWet()
            {
                if (_wtCb == null) _wtCb = new UnityEngine.Rendering.CommandBuffer { name = "Keyframe Studio wetness" };
                _wtCb.Clear();
                _wtDraws = 0;
                if (!ShapeApi.WetWanted() || !Shaders.TryGetValue("Hidden/KeyframeStudio/WetSurface", out var surface) || surface == null || !surface.isSupported) return;
                try
                {
                    // the lights the liquids are lit by: Studio's character light, the lights switched to light
                    // characters, and a soft one beside the camera that rounded drips and curves catch, as in photos
                    var L = new ShapeApi.WetLights { Pos = new Vector4[4], Dir = new Vector4[4], Col = new Vector4[4] };
                    int n = 0;
                    var sc = StudioCharaLight();
                    var lights = new List<Light>();
                    if (sc != null && sc.enabled && sc.gameObject.activeInHierarchy && sc.intensity > 0) lights.Add(sc);
                    lights.AddRange(LightsApi.CharaLightsNow().Where(l => l != sc));
                    foreach (var l in lights)
                    {
                        if (n >= 3) break;
                        var t = l.transform;
                        L.Pos[n] = new Vector4(t.position.x, t.position.y, t.position.z, l.type == LightType.Directional ? 2 : l.type == LightType.Spot ? 1 : 0);
                        var fwd = l == sc ? -t.forward : t.forward;
                        L.Dir[n] = new Vector4(fwd.x, fwd.y, fwd.z, Mathf.Cos(l.spotAngle * 0.5f * Mathf.Deg2Rad));
                        var c = (QualitySettings.activeColorSpace == ColorSpace.Linear ? l.color.linear : l.color) * l.intensity;
                        L.Col[n] = new Vector4(c.r, c.g, c.b, Mathf.Max(0.01f, l.range));
                        n++;
                    }
                    var ct = _cam.transform;
                    var toLight = (-ct.forward + ct.up * 0.45f - ct.right * 0.25f).normalized;
                    L.Pos[n] = new Vector4(0, 0, 0, 2);
                    L.Dir[n] = new Vector4(-toLight.x, -toLight.y, -toLight.z, 0);
                    L.Col[n] = new Vector4(0.6f, 0.62f, 0.65f, 1f);
                    n++;
                    L.Count = n;
                    _wtLights = n;
                    var draws = ShapeApi.WetDraws(surface, L, _cam);
                    if (Shaders.TryGetValue("Hidden/KeyframeStudio/WetRibbon", out var ribbon) && ribbon != null && ribbon.isSupported) ShapeApi.DripDraws(ribbon, L, draws);
                    if (draws.Count == 0) return;
                    // darker first, then the liquid's colour, then the gloss — per draw, so a later liquid lies on top (and
                    // while it's being painted, its tint)
                    foreach (var d in draws)
                        for (int pass = 0; pass < (d.Tint ? 4 : 3); pass++)
                        {
                            if (d.R != null) _wtCb.DrawRenderer(d.R, d.M, d.Sub, pass);
                            else if (d.Mesh != null) _wtCb.DrawMesh(d.Mesh, Matrix4x4.identity, d.M, d.Sub, pass);
                        }
                    _wtDraws = draws.Count;
                    if (_wtOn != _cam)
                    {
                        ReleaseWet();
                        _cam.AddCommandBuffer(UnityEngine.Rendering.CameraEvent.AfterForwardOpaque, _wtCb);
                        _wtOn = _cam;
                    }
                }
                catch (Exception e)
                {
                    StudioBridgePlugin.Logger.LogDebug("Wetness: " + e.Message);
                    _wtCb.Clear();
                }
            }

            /// <summary>Tests: how many wet draws this frame, and the lights.</summary>
            internal object WetDebug() => new Dictionary<string, object> { { "ready", _wtDraws > 0 }, { "draws", _wtDraws }, { "lights", _wtLights } };

            private void RenderChara()
            {
                ReleaseChara();
                if (!B("charaLight", "on") || _charaLight == null || !Shaders.TryGetValue("Hidden/KeyframeStudio/CharaGeo", out var geo) || !Shaders.TryGetValue("Hidden/KeyframeStudio/CharaAlbedo", out var alb)) return;
                try
                {
                    int n = 0;
                    // the shaders' own look kept this much (1 as drawn, 0 none): what's gone, lights give back — Studio's
                    // character light among them, as a real light
                    float keep = Mathf.Clamp01(F("charaLight", "base"));
                    var lights = LightsApi.CharaLightsNow();
                    var sc = StudioCharaLight();
                    if (keep < 0.999f && sc != null && sc.enabled && sc.gameObject.activeInHierarchy && sc.intensity > 0) lights.Insert(0, sc);
                    foreach (var l in lights)
                    {
                        if (n >= 8) break;
                        var t = l.transform;
                        float type = l.type == LightType.Directional ? 2 : l.type == LightType.Spot ? 1 : 0;
                        _cgPos[n] = new Vector4(t.position.x, t.position.y, t.position.z, type);
                        // Studio's character light points back at the camera's side: the game's shaders light what faces it
                        var fwd = l == sc ? -t.forward : t.forward;
                        _cgDir[n] = new Vector4(fwd.x, fwd.y, fwd.z, Mathf.Cos(l.spotAngle * 0.5f * Mathf.Deg2Rad));
                        var c = (QualitySettings.activeColorSpace == ColorSpace.Linear ? l.color.linear : l.color) * l.intensity * (l == sc ? 1 - keep : 1);
                        _cgCol[n] = new Vector4(c.r, c.g, c.b, Mathf.Max(0.01f, l.range));
                        n++;
                    }
                    if (n == 0 && keep >= 0.999f) return;
                    int w = Mathf.Max(1, _cam.pixelWidth), h = Mathf.Max(1, _cam.pixelHeight);
                    // every shown character part drawn straight (no culling): its surface, then its colour
                    var draws = CharaDraws();
                    if (draws.Count == 0) return;
                    _cgGeo = RenderTexture.GetTemporary(w, h, 24, RenderTextureFormat.ARGBHalf);
                    _cgAlb = RenderTexture.GetTemporary(w, h, 24, RenderTextureFormat.ARGB32);
                    if (_cgCb == null) _cgCb = new UnityEngine.Rendering.CommandBuffer { name = "Keyframe Studio character lights" };
                    var cb = _cgCb;
                    cb.Clear();
                    cb.SetViewProjectionMatrices(_cam.worldToCameraMatrix, _cam.projectionMatrix);
                    for (int pass = 0; pass < 2; pass++)
                    {
                        cb.SetRenderTarget(pass == 0 ? _cgGeo : _cgAlb);
                        cb.ClearRenderTarget(true, true, new Color(0, 0, 0, 0));
                        foreach (var d in draws) cb.DrawRenderer(d.R, CopyFor(d.M, d.Over, pass == 0 ? geo : alb, pass == 0 ? _cgGeoMats : _cgAlbMats), d.Sub);
                    }
                    Graphics.ExecuteCommandBuffer(cb);
                    _cgCount = n;
                    _cgReady = true;
                }
                catch (Exception e)
                {
                    StudioBridgePlugin.Logger.LogDebug("Character lights: " + e.Message);
                    ReleaseChara();
                }
            }

            private struct CgDraw { public Renderer R; public Material M; public int Sub; public bool Over; public int Queue; }
            private static UnityEngine.Rendering.CommandBuffer _cgCb;
            // one copy per (material, drawn as a layer or not): the same material can be both on one character, and the
            // command buffer only runs after every draw is recorded
            private static readonly Dictionary<KeyValuePair<Material, bool>, Material> _cgGeoMats = new Dictionary<KeyValuePair<Material, bool>, Material>(), _cgAlbMats = new Dictionary<KeyValuePair<Material, bool>, Material>();
            private static readonly List<CgDraw> _cgDraws = new List<CgDraw>();
            private static readonly List<Renderer> _cgRenderers = new List<Renderer>();
            private static int _cgListFrame = -1000;

            /// <summary>The characters' shown parts (mesh, material, sub-mesh); the part list is gathered again every second or so.</summary>
            private static List<CgDraw> CharaDraws()
            {
                if (Time.frameCount - _cgListFrame > 60 || _cgRenderers.Any(r => r == null))
                {
                    _cgListFrame = Time.frameCount;
                    _cgRenderers.Clear();
                    var st = Singleton<Studio.Studio>.Instance;
                    if (st != null)
                        foreach (var o in st.dicObjectCtrl.Values)
                            if (o is OCIChar c && c.charInfo != null)
                                foreach (var r in c.charInfo.GetComponentsInChildren<Renderer>(true))
                                    if ((r is SkinnedMeshRenderer || r is MeshRenderer) && r.gameObject.layer == 10) _cgRenderers.Add(r);
                    // copies of materials that are gone (a character reloaded or changed outfit)
                    foreach (var cache in new[] { _cgGeoMats, _cgAlbMats })
                        foreach (var dead in cache.Keys.Where(k => k.Key == null).ToList()) { if (cache[dead] != null) Destroy(cache[dead]); cache.Remove(dead); }
                    if (_cgGeoMats.Count > 2000) { foreach (var m in _cgGeoMats.Values.Concat(_cgAlbMats.Values)) if (m != null) Destroy(m); _cgGeoMats.Clear(); _cgAlbMats.Clear(); }
                }
                _cgDraws.Clear();
                foreach (var r in _cgRenderers)
                {
                    if (r == null || !r.enabled || !r.gameObject.activeInHierarchy || r.shadowCastingMode == UnityEngine.Rendering.ShadowCastingMode.ShadowsOnly) continue;
                    var mesh = r is SkinnedMeshRenderer sk ? sk.sharedMesh : r.GetComponent<MeshFilter>()?.sharedMesh;
                    if (mesh == null) continue;
                    var mats = r.sharedMaterials;
                    for (int i = 0; i < mats.Length; i++)
                    {
                        var m = mats[i];
                        // like the view's own depth: what's drawn after solid things (tears, eye shine, see-through) is left out
                        if (m == null || m.renderQueue > 2500) continue;
                        string sh = m.shader != null ? m.shader.name.ToLowerInvariant() : "";
                        // layers over the skin (brows, eyelines, decals) and cut-out parts: by their texture, checked one way only
                        bool over = i > 0 || m.renderQueue > 2450 || sh.Contains("alpha") || sh.Contains("eye");
                        _cgDraws.Add(new CgDraw { R = r, M = m, Sub = Mathf.Min(i, mesh.subMeshCount - 1), Over = over, Queue = m.renderQueue });
                    }
                }
                // in the order the game draws them: layers land on the skin under them
                _cgDraws.Sort((x, y) => x.Queue.CompareTo(y.Queue));
                return _cgDraws;
            }

            /// <summary>Our shader with this part's texture and colour.</summary>
            private static Material CopyFor(Material src, bool over, Shader sh, Dictionary<KeyValuePair<Material, bool>, Material> cache)
            {
                var key = new KeyValuePair<Material, bool>(src, over);
                if (!cache.TryGetValue(key, out var m) || m == null) cache[key] = m = new Material(sh) { hideFlags = HideFlags.HideAndDontSave };
                m.SetFloat("_KfOverlay", over ? 1 : 0);
                if (src.HasProperty("_MainTex"))
                {
                    m.SetTexture("_MainTex", src.GetTexture("_MainTex"));
                    m.SetTextureScale("_MainTex", src.GetTextureScale("_MainTex"));
                    m.SetTextureOffset("_MainTex", src.GetTextureOffset("_MainTex"));
                }
                else m.SetTexture("_MainTex", Texture2D.whiteTexture);
                m.SetColor("_Color", src.HasProperty("_Color") ? src.GetColor("_Color") : Color.white);
                return m;
            }

            private void CharaLightPass(RenderTexture src, RenderTexture dst)
            {
                _charaLight.SetTexture("_KfCharaGeo", _cgGeo);
                _charaLight.SetTexture("_KfCharaAlbedo", _cgAlb);
                _charaLight.SetMatrix("_KfInvProj", _cam.projectionMatrix.inverse);
                _charaLight.SetMatrix("_KfCamToWorld", _cam.worldToCameraMatrix.inverse);
                _charaLight.SetVectorArray("_KfLPos", _cgPos);
                _charaLight.SetVectorArray("_KfLDir", _cgDir);
                _charaLight.SetVectorArray("_KfLCol", _cgCol);
                _charaLight.SetFloat("_KfCharaBase", Mathf.Clamp01(F("charaLight", "base")));
                _charaLight.SetVector("_KfCharaLight", new Vector4(_cgCount, Mathf.Max(0f, F("charaLight", "strength")), B("charaLight", "toon") ? 1 : 0, Mathf.Clamp(F("charaLight", "softness"), 0.005f, 1f)));
                Graphics.Blit(src, dst, _charaLight);
            }

            private void OnDisable()
            {
                ReleaseChara();
                ReleaseWet();
                ReleaseFluid();
            }

            internal object CharaDebug(int width)
            {
                if (_cgGeo == null) return new Dictionary<string, object> { { "lights", _cgCount }, { "ready", false } };
                string Pic(RenderTexture rt, out float cover)
                {
                    int w = Mathf.Clamp(width, 32, 1024), h = Mathf.Max(1, w * rt.height / Mathf.Max(1, rt.width));
                    var tmp = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGB32);
                    Graphics.Blit(rt, tmp);
                    var prev = RenderTexture.active;
                    RenderTexture.active = tmp;
                    var tex = new Texture2D(w, h, TextureFormat.RGBA32, false);
                    tex.ReadPixels(new Rect(0, 0, w, h), 0, 0);
                    tex.Apply();
                    RenderTexture.active = prev;
                    RenderTexture.ReleaseTemporary(tmp);
                    var px = tex.GetPixels32();
                    int n = 0;
                    foreach (var c in px) if (c.r + c.g + c.b > 6) n++;
                    cover = n / (float)px.Length;
                    string url = "data:image/jpeg;base64," + Convert.ToBase64String(tex.EncodeToJPG(85));
                    Destroy(tex);
                    return url;
                }
                string geo = Pic(_cgGeo, out float cg), alb = Pic(_cgAlb, out float ca);
                return new Dictionary<string, object> { { "lights", _cgCount }, { "ready", true }, { "geoCover", (double)cg }, { "albCover", (double)ca }, { "geo", geo }, { "albedo", alb } };
            }

            /// <summary>Ray-traced shade (quality stills): the view's depth in metres, traced, then the same blend as AO.</summary>
            private void RtAo(RenderTexture src, RenderTexture dst)
            {
                var depth = RenderTexture.GetTemporary(src.width, src.height, 0, RenderTextureFormat.RFloat);
                var ao = new RenderTexture(src.width, src.height, 0, RenderTextureFormat.RGFloat) { enableRandomWrite = true };
                ao.Create();
                var tmp = RenderTexture.GetTemporary(src.width, src.height, 0, RenderTextureFormat.RGFloat);
                try
                {
                    Graphics.Blit(src, depth, _accum, 1);
                    RtShade.Active.Trace(_cam, depth, ao, F("ao", "radius"), F("ao", "intensity"));
                    // the same edge-aware blur as the on-screen AO: a few rays per pixel, smoothed without crossing edges
                    _ao.SetVector("_KfAoDir", new Vector4(1, 0, 0, 0));
                    Graphics.Blit(ao, tmp, _ao, 1);
                    _ao.SetVector("_KfAoDir", new Vector4(0, 1, 0, 0));
                    Graphics.Blit(tmp, ao, _ao, 1);
                    _ao.SetVector("_KfAoColor", V("ao", "color"));
                    _ao.SetTexture("_KfAoTex", ao);
                    Graphics.Blit(src, dst, _ao, 2);
                }
                finally
                {
                    RenderTexture.ReleaseTemporary(tmp);
                    RenderTexture.ReleaseTemporary(depth);
                    ao.Release();
                    UnityEngine.Object.Destroy(ao);
                }
            }

            private void Ao(RenderTexture src, RenderTexture dst)
            {
                var p = _cam.projectionMatrix;
                _ao.SetVector("_KfAo", new Vector4(Mathf.Max(0f, F("ao", "intensity")), Mathf.Max(0.01f, F("ao", "radius")), Mathf.Max(0f, F("ao", "fade")), Mathf.Max(0.1f, F("ao", "contrast"))));
                _ao.SetVector("_KfAoProj", new Vector4(1f / p[0, 0], 1f / p[1, 1], _cam.farClipPlane * 0.9f, 0f));
                _ao.SetVector("_KfAoColor", V("ao", "color"));
                int w = Mathf.Max(1, src.width / 2), h = Mathf.Max(1, src.height / 2);
                var a = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGBHalf);
                var b = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGBHalf);
                a.filterMode = b.filterMode = FilterMode.Bilinear;
                Graphics.Blit(src, a, _ao, 0);
                _ao.SetVector("_KfAoDir", new Vector4(1, 0, 0, 0));
                Graphics.Blit(a, b, _ao, 1);
                _ao.SetVector("_KfAoDir", new Vector4(0, 1, 0, 0));
                Graphics.Blit(b, a, _ao, 1);
                _ao.SetTexture("_KfAoTex", a);
                Graphics.Blit(src, dst, _ao, 2);
                RenderTexture.ReleaseTemporary(a);
                RenderTexture.ReleaseTemporary(b);
            }

            /// <summary>Render pixels per window pixel: above 1 for supersampled stills, so per-pixel effects keep their look.</summary>
            private static float PixelScale(RenderTexture src) => Mathf.Max(1f, (float)src.height / Mathf.Max(1, Screen.height));

            private void OnRenderImage(RenderTexture src, RenderTexture dst)
            {
                if (!Ready()) { Graphics.Blit(src, dst); return; }
                var passes = new List<object>(5); // a Material (one pass) or an Action for multi-pass effects
                try
                {
                    if (_cgReady && _cgGeo != null && _charaLight != null) passes.Add((Action<RenderTexture, RenderTexture>)CharaLightPass);
                    if (RtShade.Active != null && _ao != null && _accum != null) passes.Add((Action<RenderTexture, RenderTexture>)RtAo);
                    else if (B("ao", "on") && _ao != null) passes.Add((Action<RenderTexture, RenderTexture>)Ao);
                    if (B("clouds", "on") && _clouds != null) passes.Add((Action<RenderTexture, RenderTexture>)Clouds);
                    if (B("fog", "on"))
                    {
                        _fog.SetMatrix("_KfInvProj", _cam.projectionMatrix.inverse);
                        _fog.SetMatrix("_KfCamToWorld", _cam.cameraToWorldMatrix);
                        _fog.SetVector("_KfColorNear", V("fog", "near"));
                        _fog.SetVector("_KfColorFar", V("fog", "far"));
                        _fog.SetVector("_KfFog", new Vector4(F("fog", "density"), F("fog", "start"), F("fog", "split"), F("fog", "softness")));
                        _fog.SetVector("_KfHeight", new Vector4(F("fog", "height"), F("fog", "heightFalloff"), B("fog", "sky") ? 1 : 0, F("fog", "skyDistance")));
                        passes.Add(_fog);
                    }
                    if ((B("beams", "on") || B("mist", "on") || AtmosObjects.AnyVolume()) && _volume != null) passes.Add((Action<RenderTexture, RenderTexture>)Volume);
                    if (B("underwater", "on") && _water != null)
                    {
                        _water.SetMatrix("_KfInvProj", _cam.projectionMatrix.inverse);
                        _water.SetMatrix("_KfCamToWorld", _cam.cameraToWorldMatrix);
                        var wc = V("underwater", "color");
                        _water.SetVector("_KfWaterColor", new Vector4(wc.x, wc.y, wc.z, Mathf.Max(0f, F("underwater", "brightness"))));
                        _water.SetVector("_KfWater", new Vector4(Mathf.Max(0.2f, F("underwater", "clearness")), Mathf.Max(0f, F("underwater", "wobble")), Mathf.Max(0f, F("underwater", "shafts")), Atmos.ClockNow()));
                        _water.SetVector("_KfWater2", new Vector4(F("underwater", "surface"), Mathf.Max(0f, F("underwater", "deeper")), Mathf.Max(0.1f, F("underwater", "shaftSize")), 60f));
                        var wl = WaterLight();
                        _water.SetVector("_KfSunDir", new Vector4(wl.x, wl.y, wl.z, Mathf.Clamp01(F("underwater", "cast"))));
                        _water.SetTexture("_KfNoise", Atmos.Noise());
                        passes.Add(_water);
                    }
                    if (B("dof", "on") && !HoldDof) passes.Add((Action<RenderTexture, RenderTexture>)Dof);
                    if (B("motionBlur", "on") && _motion != null) passes.Add((Action<RenderTexture, RenderTexture>)Motion);
                    if (B("sharpen", "on"))
                    {
                        _sharpen.SetFloat("_KfSharpness", F("sharpen", "amount"));
                        _sharpen.SetFloat("_KfPixelScale", PixelScale(src));
                        passes.Add(_sharpen);
                    }
                    if (B("bloom", "on") && _bloom != null) passes.Add((Action<RenderTexture, RenderTexture>)Bloom);
                    if (B("flare", "on") && _flare != null) passes.Add((Action<RenderTexture, RenderTexture>)Flare);
                    if (B("lightFlare", "on") && _flare != null) passes.Add((Action<RenderTexture, RenderTexture>)LightFlares);
                    if (B("grade", "on"))
                    {
                        _grade.SetVector("_KfGrade", new Vector4(F("grade", "exposure"), F("grade", "contrast"), F("grade", "saturation"), F("grade", "vibrance")));
                        _grade.SetVector("_KfBalance", new Vector4(F("grade", "temperature"), F("grade", "tint"), F("grade", "brightness"), F("grade", "amount")));
                        _grade.SetVector("_KfFilter", V("grade", "filter"));
                        _grade.SetVector("_KfLift", V("grade", "lift"));
                        _grade.SetVector("_KfGamma", V("grade", "gamma"));
                        _grade.SetVector("_KfGain", V("grade", "gain"));
                        _grade.SetVector("_KfWB", WhiteBalance(F("grade", "kelvin")));
                        passes.Add(_grade);
                    }
                    bool lutOn = B("lut", "on"), gradOn = B("grading", "on");
                    if ((lutOn || gradOn) && _lut != null)
                    {
                        int na = 0, nb = 0;
                        var ta = lutOn ? LutFiles.Get((string)_fx["lut"]["a"], out na) : null;
                        var tb = lutOn ? LutFiles.Get((string)_fx["lut"]["b"], out nb) : null;
                        var tg = gradOn ? GradingBake.Get(_fx["grading"]) : null;
                        if (tg != null) _lut.SetTexture("_KfLutG", tg);
                        _lut.SetVector("_KfLutGInfo", new Vector4(GradingBake.Size, 1, 0, tg != null ? 1 : 0));
                        if (ta != null || tb != null || tg != null)
                        {
                            if (ta != null) _lut.SetTexture("_KfLutA", ta);
                            if (tb != null) _lut.SetTexture("_KfLutB", tb);
                            _lut.SetVector("_KfLutAInfo", new Vector4(na, Mathf.Clamp01(F("lut", "aAmount")), F("lut", "aMode"), ta != null ? 1 : 0));
                            _lut.SetVector("_KfLutBInfo", new Vector4(nb, Mathf.Clamp01(F("lut", "bAmount")), F("lut", "bMode"), tb != null ? 1 : 0));
                            _lut.SetFloat("_KfLutCombine", F("lut", "combine"));
                            _lut.SetFloat("_KfLinear", QualitySettings.activeColorSpace == ColorSpace.Linear ? 1f : 0f);
                            passes.Add(_lut);
                        }
                    }
                    bool vig = B("vignette", "on"), ca = B("aberration", "on"), grain = B("grain", "on"), dist = B("distortion", "on");
                    if (vig || ca || grain || dist)
                    {
                        float k = dist ? F("distortion", "amount") : 0f;
                        float aspect = (float)src.width / Mathf.Max(1, src.height);
                        float fit = dist && B("distortion", "fit") ? 1f + k * (k >= 0f ? 0.25f * (aspect * aspect + 1f) : 0.25f * Mathf.Min(1f, aspect * aspect)) : 1f;
                        _lens.SetVector("_KfLens2", new Vector4(k, Mathf.Max(0.05f, fit), vig ? Mathf.Clamp01(F("vignette", "natural")) : 0f, Mathf.Tan(_cam.fieldOfView * 0.5f * Mathf.Deg2Rad)));
                        _lens.SetVector("_KfLens", new Vector4(ca ? F("aberration", "amount") : 0, vig ? F("vignette", "intensity") : 0, F("vignette", "smoothness"), F("vignette", "roundness")));
                        _lens.SetVector("_KfVigColor", V("vignette", "color"));
                        _lens.SetVector("_KfGrain", new Vector4(grain ? F("grain", "amount") : 0, F("grain", "size"), Time.frameCount % 997, PixelScale(src)));
                        passes.Add(_lens);
                    }
                }
                catch (Exception e)
                {
                    StudioBridgePlugin.Logger.LogDebug("fx: " + e.Message);
                }
                if (passes.Count == 0) { Graphics.Blit(src, dst); return; }

                var cur = src;
                for (int i = 0; i < passes.Count; i++)
                {
                    bool last = i == passes.Count - 1;
                    var target = last ? dst : RenderTexture.GetTemporary(src.width, src.height, 0, src.format);
                    try
                    {
                        if (passes[i] is Material m) Graphics.Blit(cur, target, m);
                        else ((Action<RenderTexture, RenderTexture>)passes[i])(cur, target);
                    }
                    catch (Exception e)
                    {
                        // one effect failing skips that effect, not the whole picture (a black frame)
                        if (_passError != e.Message) StudioBridgePlugin.Logger.LogWarning("Effect skipped: " + (_passError = e.Message));
                        Graphics.Blit(cur, target);
                    }
                    if (cur != src) RenderTexture.ReleaseTemporary(cur);
                    cur = target;
                }
            }
        }

        // ------------------------------------------------------------------ saved with the scene

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<FxSceneData>(StudioBridgePlugin.GUID + ".fx");

        private sealed class FxSceneData : SceneCustomFunctionController
        {
            protected override void OnSceneSave()
            {
                if (!AnyOn && !On("weather") && !On("wind")) { SetExtendedData(null); return; }
                SetExtendedData(new PluginData { version = 1, data = new Dictionary<string, object> { { "fx", Json.Serialize(State()["effects"]) } } });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                if (operation == SceneOperationKind.Import) return; // importing adds objects, it doesn't take over the look
                var d = GetExtendedData();
                _fx = Clone(Defaults);
                if (d?.data != null && d.data.TryGetValue("fx", out var raw) && raw is string json)
                {
                    try
                    {
                        if (Json.Parse(json) is Dictionary<string, object> all)
                            foreach (var e in all)
                                if (Defaults.ContainsKey(e.Key) && e.Value is Dictionary<string, object> vals)
                                    foreach (var v in vals)
                                        if (Defaults[e.Key].TryGetValue(v.Key, out var def))
                                        {
                                            try { _fx[e.Key][v.Key] = Parse(def, v.Value); }
                                            catch { /* one odd value keeps its starting value; the rest still load */ }
                                        }
                    }
                    catch (Exception ex) { StudioBridgePlugin.Logger.LogWarning("Couldn't read the scene's effects: " + ex.Message); }
                }
                Ensure();
                StudioBridgePlugin.Instance?.Broadcast("fx.changed", State());
            }
        }

        // ------------------------------------------------------------------ Timeline tracks

        public static readonly string Owner = "Keyframe Studio";

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterTracks()
        {
            foreach (var e in Defaults)
                foreach (var v in e.Value)
                {
                    if (v.Value is bool || v.Value is string || NotAnimated.Contains(e.Key + "." + v.Key)) continue;
                    string effect = e.Key, name = v.Key;
                    if (v.Value is float) TimelineImpl.AddSceneFloatModel(Owner, "fx." + effect + "." + name, Title(effect, name), () => F(effect, name), x => { _fx[effect][name] = x; Ensure(); });
                    else TimelineImpl.AddSceneColorModel(Owner, "fx." + effect + "." + name, Title(effect, name), () => V(effect, name), c => { _fx[effect][name] = new[] { c.x, c.y, c.z, c.w }; Ensure(); });
                }
        }

        private static string Title(string effect, string value)
        {
            string E(string s) => char.ToUpperInvariant(s[0]) + s.Substring(1);
            return "Effects · " + E(effect) + " " + System.Text.RegularExpressions.Regex.Replace(value, "([a-z])([A-Z])", "$1 $2").ToLowerInvariant();
        }
    }
}
