using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using HarmonyLib;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Character › Posing: the AdvIK plugin's options (shoulders that follow the arms, spine, breathing, fitting IK
    /// targets to another body size), set on its own per-character controller, which applies and saves them.
    /// Ours on top: undo, several characters at once, and Timeline tracks. Left out on purpose because they do nothing
    /// in Koikatsu: neck motion and heel hover; and its "Rescale Chara", which isn't saved with the scene.
    /// </summary>
    internal static class AdvIkApi
    {
        public const string Guid = "orange.spork.advikplugin";

        private static bool _resolved;
        private static string _why;
        private static Type _ctlType;
        private static PropertyInfo _pBreath, _pFit;
        private static MethodInfo _mDefaults, _mApply, _mScale, _mPopulate;
        private static PropertyInfo _pCentroid, _pChains, _pApplied, _pSelf, _pCurrent, _pPrior, _pOverride;
        private static readonly string[] FitState = { "CurrentScale", "PriorScale", "ChainAdjustments", "AppliedChainAdjustments", "Centroid", "AppliedCentroid", "AdjustmentApplied", "PriorCharacter" };
        private static List<PropertyInfo> _fitState;
        private static Type _chainType, _scaleType;

        private enum On { Controller, Breath }

        /// <summary>One value: where it lives in AdvIK, its range and what it starts at. Vectors are keyed by their axis.</summary>
        private sealed class Val
        {
            public string Key, Group, Track;
            public On On;
            public string Prop;
            public int Axis = -1;
            public float Min, Max, Default;
            public bool Switch;
            public PropertyInfo Info;

            public float Get(object o)
            {
                object v = Info.GetValue(o, null);
                if (Axis >= 0) return ((Vector3)v)[Axis];
                return v is bool b ? (b ? 1f : 0f) : Convert.ToSingle(v);
            }

            public void Set(object o, float x)
            {
                if (float.IsNaN(x)) return;
                x = Mathf.Clamp(x, Min, Max);
                if (Axis >= 0)
                {
                    var v = (Vector3)Info.GetValue(o, null);
                    v[Axis] = x;
                    Info.SetValue(o, v, null);
                }
                else if (Switch) Info.SetValue(o, x > 0.5f, null);
                else if (Info.PropertyType == typeof(int)) Info.SetValue(o, Mathf.RoundToInt(x), null);
                else Info.SetValue(o, x, null);
            }
        }

        private static readonly List<Val> Vals = Define();

        private static List<Val> Define()
        {
            var l = new List<Val>();
            void Sw(string key, string group, On on, string prop) => l.Add(new Val { Key = key, Group = group, On = on, Prop = prop, Max = 1f, Switch = true });
            void F(string key, string group, On on, string prop, float min, float max, float def, string track) => l.Add(new Val { Key = key, Group = group, On = on, Prop = prop, Min = min, Max = max, Default = def, Track = track });
            void V(string key, string prop, float min, float max, float x, float y, float z)
            {
                for (int i = 0; i < 3; i++) l.Add(new Val { Key = key + "XYZ"[i], Group = "breath", On = On.Breath, Prop = prop, Axis = i, Min = min, Max = max, Default = new Vector3(x, y, z)[i] });
            }
            // "separate" before the right side's values, which only count with it on
            Sw("shoulders", "shoulders", On.Controller, "ShoulderRotationEnabled");
            Sw("separate", "shoulders", On.Controller, "IndependentShoulders");
            F("weight", "shoulders", On.Controller, "ShoulderWeight", 0f, 5f, 1.5f, "Shoulder follow");
            F("offset", "shoulders", On.Controller, "ShoulderOffset", 0f, 1f, 0.2f, "Shoulder reach");
            F("weightR", "shoulders", On.Controller, "ShoulderRightWeight", 0f, 5f, 1.5f, "Right shoulder follow");
            F("offsetR", "shoulders", On.Controller, "ShoulderRightOffset", 0f, 1f, 0.2f, "Right shoulder reach");
            Sw("reverseL", "shoulders", On.Controller, "ReverseShoulderL");
            Sw("reverseR", "shoulders", On.Controller, "ReverseShoulderR");
            Sw("shoulderJoints", "joints", On.Controller, "EnableShoulderFKHints");
            Sw("spineJoints", "joints", On.Controller, "EnableSpineFKHints");
            Sw("toeJoints", "joints", On.Controller, "EnableToeFKHints");
            F("stiffness", "joints", On.Controller, "SpineStiffness", 0f, 1f, 0f, "Spine stiffness");
            Sw("breathing", "breath", On.Breath, "Enabled");
            F("size", "breath", On.Breath, "MagnitudeFactor", 0f, 3f, 1f, "Breath size");
            F("bpm", "breath", On.Breath, "BreathsPerMinute", 1f, 80f, 15f, "Breaths a minute");
            // all the way to 0 or 1 its sum divides by zero: bones of no size for a frame
            F("inhale", "breath", On.Breath, "InhalePercentage", 0.05f, 0.95f, 0.6f, "Breathing in");
            F("hold", "breath", On.Breath, "HoldPause", 0f, 0.95f, 0.1f, "Breath hold");
            F("pause", "breath", On.Breath, "IntakePause", 0f, 0.95f, 0.05f, "Breath pause");
            F("still", "breath", On.Breath, "ShoulderDampeningFactor", 0f, 1f, 0.5f, "Breathing: still shoulders");
            V("all", "BreathMagnitude", 0f, 3f, 1f, 1f, 1f);
            V("chest", "UpperChestRelativeScaling", 0f, 0.3f, 0.04f, 0.2f, 0.025f);
            V("ribs", "LowerChestRelativeScaling", 0f, 0.3f, 0.05f, 0.1f, 0.045f);
            V("belly", "AbdomenRelativeScaling", -0.2f, 0.2f, -0.045f, 0f, -0.15f);
            return l;
        }

        /// <summary>Null when everything used here exists in the installed AdvIK, otherwise what's missing.</summary>
        public static string Probe()
        {
            if (_resolved) return _why;
            _resolved = true;
            var missing = new List<string>();
            Type T(string n) { var t = AccessTools.TypeByName(n); if (t == null) missing.Add(n); return t; }
            PropertyInfo P(Type t, string n) { var p = t == null ? null : AccessTools.Property(t, n); if (p == null && t != null) missing.Add(t.Name + "." + n); return p; }
            MethodInfo M(Type t, string n) { var m = t == null ? null : AccessTools.Method(t, n); if (m == null && t != null) missing.Add(t.Name + "." + n); return m; }
            _ctlType = T("AdvIKPlugin.AdvIKCharaController");
            var breath = T("AdvIKPlugin.Algos.BreathingBoneEffect");
            var fit = T("AdvIKPlugin.Algos.IKResizeAdjustment");
            _chainType = T("AdvIKPlugin.Algos.IKChain");
            _scaleType = T("AdvIKPlugin.Algos.IKScale");
            _pBreath = P(_ctlType, "BreathingController");
            _pFit = P(_ctlType, "IKResizeController");
            _pOverride = P(breath, "OverrideTime");
            _mDefaults = M(breath, "RestoreDefaults");
            _mApply = M(fit, "ApplyAdjustment");
            _mScale = M(fit, "FindChainScale");
            _mPopulate = M(fit, "PopulateCurrentScale");
            _pSelf = P(fit, "Self");
            _fitState = FitState.Select(n => P(fit, n)).ToList();
            _pCurrent = _fitState[0];
            _pPrior = _fitState[1];
            _pChains = _fitState[2];
            _pCentroid = _fitState[4];
            _pApplied = _fitState[6];
            foreach (var v in Vals) v.Info = P(v.On == On.Breath ? breath : _ctlType, v.Prop);
            return _why = missing.Count == 0 ? null : "missing " + string.Join(", ", missing.ToArray());
        }

        public static void Register(CommandRouter r)
        {
            r.Add("advik.get", a => Get(CharaApi.Chara(a.GetInt("id"))));
            r.Add("advik.set", a => Set(a));
            r.Add("advik.reset", a => Reset(a));
            r.Add("advik.fit", a => Fit(a));
            if (TimelineApi.Available)
            {
                try { RegisterTracks(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("AdvIK values can't be animated (Timeline): " + e.Message); }
            }
        }

        private static bool Usable => Compat.On("advik");

        private static Component Ctl(OCIChar c) => _ctlType == null || c?.charInfo == null ? null : c.charInfo.GetComponent(_ctlType);

        private static object Holder(Component ctl, Val v) => ctl == null ? null : v.On == On.Breath ? _pBreath.GetValue(ctl, null) : ctl;

        private static List<OCIChar> Targets(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids");
            if (ids.Count == 0 && a.Has("id")) ids.Add(a["id"]);
            var l = ids.Select(id => SceneApi.FindOci(Convert.ToInt32(id)) as OCIChar).Where(c => Ctl(c) != null).ToList();
            if (l.Count == 0) throw new BridgeException("Select a character");
            return l;
        }

        /// <summary>A character's values, or null when AdvIK isn't there (or hasn't picked the character up yet).</summary>
        internal static Dictionary<string, object> Get(OCIChar c)
        {
            if (!Usable) return null;
            var ctl = Ctl(c);
            if (ctl == null || _pBreath.GetValue(ctl, null) == null) return null;
            var d = new Dictionary<string, object>();
            foreach (var v in Vals)
            {
                float x = v.Get(Holder(ctl, v));
                d[v.Key] = v.Switch ? (object)(x > 0.5f) : (double)x;
            }
            d["fit"] = FitInfo(c, ctl);
            return d;
        }

        private static object Set(Dictionary<string, object> a)
        {
            var list = Targets(a);
            var vals = Vals.Where(v => a.Has(v.Key) && a[v.Key] != null).ToList();
            string centroid = a.GetString("centroid");
            var chains = a.GetObject("chains");
            if (vals.Count == 0 && centroid == null && chains == null) throw new BridgeException("Nothing to set");
            string key = "advik|" + string.Join(",", list.Select(c => c.GetHashCode().ToString()).ToArray()) + "|" + string.Join(",", a.Keys.ToArray());
            string label = centroid != null || chains != null ? "Fit to body options" : vals[0].Group == "breath" ? "Breathing" : vals[0].Group == "shoulders" ? "Shoulders" : "Spine and toes";
            UndoStack.Push(new SnapUndo(label, vals.Any(v => !v.Switch) ? key : null, () => Restorer(list)));
            foreach (var c in list)
            {
                var ctl = Ctl(c);
                foreach (var v in vals)
                {
                    var h = Holder(ctl, v);
                    if (h != null) v.Set(h, v.Switch ? (a.GetBool(v.Key) ? 1f : 0f) : a.GetFloat(v.Key));
                }
                var fit = _pFit.GetValue(ctl, null);
                if (fit == null) continue;
                if (centroid != null) _pCentroid.SetValue(fit, ParseEnum(_pCentroid.PropertyType, centroid), null);
                if (chains != null)
                {
                    var map = (IDictionary)_pChains.GetValue(fit, null);
                    var mode = _pChains.PropertyType.GetGenericArguments()[1];
                    foreach (var kv in chains) map[ParseEnum(_chainType, kv.Key)] = ParseEnum(mode, chains.GetBool(kv.Key) ? "CHAIN" : "OFF");
                }
            }
            return Get(list[0]);
        }

        private static object ParseEnum(Type t, string name)
        {
            if (!Enum.IsDefined(t, name)) throw new BridgeException("Unknown choice " + name);
            return Enum.Parse(t, name);
        }

        /// <summary>args: {ids, group: shoulders | joints | breath}: back to AdvIK's own values (breathing stays on or off).</summary>
        private static object Reset(Dictionary<string, object> a)
        {
            var list = Targets(a);
            string group = a.GetString("group");
            var vals = Vals.Where(v => v.Group == group && v.Key != "breathing").ToList();
            if (vals.Count == 0) throw new BridgeException("Unknown group " + group);
            UndoStack.PushStep(new SnapUndo(group == "breath" ? "Reset breathing" : group == "shoulders" ? "Reset shoulders" : "Reset spine and toes", null, () => Restorer(list)));
            foreach (var c in list)
                foreach (var v in vals)
                {
                    var h = Holder(Ctl(c), v);
                    if (h != null) v.Set(h, v.Default);
                }
            return Get(list[0]);
        }

        /// <summary>Every AdvIK value of these characters as it is now. The solver's own stiffness too: AdvIK shows 0 until it's first set.</summary>
        private static Action Restorer(List<OCIChar> list)
        {
            var parts = new List<Action>();
            foreach (var c in list)
            {
                var ctl = Ctl(c);
                if (ctl == null) continue;
                var vals = Vals.Where(v => Holder(ctl, v) != null).Select(v => new KeyValuePair<Val, float>(v, v.Get(Holder(ctl, v)))).ToList();
                float? stiff = c.finalIK != null ? c.finalIK.solver.spineStiffness : (float?)null;
                var fit = FitRestorer(ctl);
                parts.Add(() =>
                {
                    var now = Ctl(c);
                    if (now == null) return;
                    foreach (var kv in vals)
                    {
                        var h = Holder(now, kv.Key);
                        if (h != null && kv.Key.Get(h) != kv.Value) kv.Key.Set(h, kv.Value);
                    }
                    if (stiff != null && c.finalIK != null) c.finalIK.solver.spineStiffness = stiff.Value;
                    fit();
                });
            }
            return () => { foreach (var p in parts) p(); };
        }

        // ------------------------------------------------------------------ fit to body

        // AdvIK measures a character when it loads. "Current" is the body it measured last, "Prior" the one before a
        // swap; the targets are still for Prior until a fit is applied. Measured again here, so a body changed with
        // sliders counts too.

        private const float Same = 0.015f; // a bent ankle alone makes a shin measure 0.7% longer

        private static object Copy(object v) => v is IDictionary ? Activator.CreateInstance(v.GetType(), v) : v;

        private static Action FitRestorer(Component ctl)
        {
            var fit = _pFit.GetValue(ctl, null);
            if (fit == null) return () => { };
            var was = _fitState.Select(p => Copy(p.GetValue(fit, null))).ToList();
            return () => { for (int i = 0; i < was.Count; i++) _fitState[i].SetValue(fit, Copy(was[i]), null); };
        }

        private static Dictionary<object, float> Measure(object fit)
        {
            var d = new Dictionary<object, float>();
            foreach (var s in Enum.GetValues(_scaleType)) d[s] = (float)_mScale.Invoke(fit, new[] { s });
            return d;
        }

        // It measures a character before ABMX has shaped it: measured again once it has settled after a load
        // (not after a swap: the targets are for the body before it then).
        private static readonly Dictionary<Component, float> Seen = new Dictionary<Component, float>();

        private static void Settle()
        {
            if (!Singleton<Studio.Studio>.IsInstance()) return;
            foreach (var dead in Seen.Keys.Where(k => k == null).ToList()) Seen.Remove(dead);
            foreach (var o in Singleton<Studio.Studio>.Instance.dicObjectCtrl.Values)
            {
                var ctl = Ctl(o as OCIChar);
                var fit = ctl != null ? _pFit.GetValue(ctl, null) : null;
                if (fit == null || _pSelf.GetValue(fit, null) == null) continue;
                if (!Seen.TryGetValue(ctl, out float at)) { Seen[ctl] = Time.unscaledTime; continue; }
                if (at < 0f || Time.unscaledTime - at < 1.5f) continue;
                Seen[ctl] = -1f;
                if (((IDictionary)_pPrior.GetValue(fit, null)).Count == 0 && !(bool)_pApplied.GetValue(fit, null)) _mPopulate.Invoke(fit, null);
            }
        }

        /// <summary>The body the IK targets were placed for, or null before AdvIK has measured one.</summary>
        private static IDictionary Baseline(object fit)
        {
            var prior = (IDictionary)_pPrior.GetValue(fit, null);
            var cur = (IDictionary)_pCurrent.GetValue(fit, null);
            var b = (bool)_pApplied.GetValue(fit, null) || prior.Count == 0 ? cur : prior;
            return b.Count == 0 ? null : b;
        }

        /// <summary>How different the body is from the one the targets fit (0.1 = some part 10% longer or shorter).</summary>
        private static float Off(object fit)
        {
            if (fit == null || _pSelf.GetValue(fit, null) == null) return 0f;
            var b = Baseline(fit);
            if (b == null) return 0f;
            float off = 0f;
            foreach (var kv in Measure(fit))
                if (b.Contains(kv.Key) && (float)b[kv.Key] > 1e-5f && kv.Value > 1e-5f) off = Mathf.Max(off, Mathf.Abs(kv.Value / (float)b[kv.Key] - 1f));
            return off;
        }

        private static object FitInfo(OCIChar c, Component ctl)
        {
            var fit = _pFit.GetValue(ctl, null);
            if (fit == null) return null;
            var chains = new Dictionary<string, object>();
            var map = (IDictionary)_pChains.GetValue(fit, null);
            foreach (var k in Enum.GetValues(_chainType)) chains[k.ToString()] = !map.Contains(k) || map[k].ToString() != "OFF";
            return new Dictionary<string, object> { { "centroid", _pCentroid.GetValue(fit, null).ToString() }, { "chains", chains }, { "off", Off(fit) is float off && off > Same ? (double)off : 0.0 } };
        }

        /// <summary>args: {ids}: move each character's IK targets so the same pose fits the body it has now. → {moved, keyed}</summary>
        private static object Fit(Dictionary<string, object> a)
        {
            var list = Targets(a).Where(c => Off(_pFit.GetValue(Ctl(c), null)) > Same).ToList();
            if (list.Count == 0) throw new BridgeException("The targets already fit");
            UndoStack.PushStep(new SnapUndo("Fit to body", null, () =>
            {
                var all = list.Where(c => Ctl(c) != null).Select(c => new[] { PosingApi.PoseRestorer(c), FitRestorer(Ctl(c)) }).ToList();
                return () => { foreach (var p in all) { p[0](); p[1](); } };
            }));
            bool keyed = false;
            foreach (var c in list)
            {
                var fit = _pFit.GetValue(Ctl(c), null);
                _pPrior.SetValue(fit, Copy(Baseline(fit)), null);
                _mPopulate.Invoke(fit, null);
                if (_pCentroid.GetValue(fit, null).ToString() is string w && (w == "NONE" || w == "RESIZE")) _pCentroid.SetValue(fit, ParseEnum(_pCentroid.PropertyType, "AUTO"), null);
                _mApply.Invoke(fit, new object[] { false });
                keyed |= TimelineApi.Available && TargetsKeyed(c);
            }
            return new Dictionary<string, object> { { "moved", list.Count }, { "keyed", keyed } };
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static bool TargetsKeyed(OCIChar c) => TimelineImpl.IkTargetsKeyed(c);

        /// <summary>IK was switched on from the pose on screen: the targets fit this body as it is.</summary>
        internal static void TargetsTaken(OCIChar c)
        {
            try
            {
                if (!Usable) return;
                var ctl = Ctl(c);
                var fit = ctl != null ? _pFit.GetValue(ctl, null) : null;
                if (fit == null || _pSelf.GetValue(fit, null) == null) return;
                _mPopulate.Invoke(fit, null);
                _pPrior.SetValue(fit, Copy(_pCurrent.GetValue(fit, null)), null);
                _pApplied.SetValue(fit, false, null);
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("AdvIK body size: " + e.Message); }
        }

        // ------------------------------------------------------------------ Timeline tracks

        private const string BpmTrack = "advik.bpm";

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterTracks()
        {
            foreach (var v in Vals.Where(x => x.Track != null))
            {
                var val = v;
                TimelineImpl.AddObjectFloatModel(FxApi.Owner, "advik." + val.Key, val.Track,
                    oci => Usable && Holder(Ctl(oci as OCIChar), val) != null,
                    oci => val.Get(Holder(Ctl((OCIChar)oci), val)),
                    (oci, x) =>
                    {
                        val.Set(Holder(Ctl((OCIChar)oci), val), x);
                        if (val.Key == "bpm") Drive((OCIChar)oci); // with the rate it has now
                    });
            }
        }

        // AdvIK breathes on the game's clock, so a changing rate would jump to another point of the breath. With the
        // rate keyed, the breath is worked out from the timeline instead: smooth, and the same on every play and render.

        private sealed class Breath
        {
            public TimelineImpl.FloatSum Sum;
            public float LastT = -1f, Moved;
            public double Phase;
            public int Frame = -1;
        }

        private static readonly Dictionary<OCIChar, Breath> Driven = new Dictionary<OCIChar, Breath>();
        private static int _scan;

        internal static void Tick()
        {
            _scan++;
            try
            {
                if (_scan % 10 == 0 && Singleton<Studio.Studio>.IsInstance() && Usable) Settle();
                if (!TimelineApi.Available || !Loaded() || !Usable) return;
                TickInner();
            }
            catch (Exception e) { if (_scan % 600 == 0) StudioBridgePlugin.Logger.LogWarning("Breathing with the timeline: " + e.Message); }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static bool Loaded() => TimelineImpl.IsReady;

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void TickInner()
        {
            if (_scan % 10 == 0)
            {
                var sums = TimelineImpl.FloatSums(FxApi.Owner, BpmTrack, Driven.ToDictionary(kv => (ObjectCtrlInfo)kv.Key, kv => kv.Value.Sum));
                foreach (var c in Driven.Keys.Where(c => !sums.ContainsKey(c)).ToList())
                {
                    Driven.Remove(c);
                    var b = Ctl(c) != null ? _pBreath.GetValue(Ctl(c), null) : null;
                    if (b != null) _pOverride.SetValue(b, -1f, null); // its own clock again
                }
                foreach (var kv in sums)
                {
                    if (!(kv.Key is OCIChar c)) continue;
                    if (!Driven.TryGetValue(c, out var b)) Driven[c] = b = new Breath();
                    if (b.Sum != kv.Value) { b.Sum = kv.Value; b.LastT = -1f; }
                }
            }
            foreach (var c in Driven.Keys) Drive(c);
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void Drive(OCIChar c)
        {
            if (!Driven.TryGetValue(c, out var b)) return;
            var ctl = Ctl(c);
            var breath = ctl != null ? _pBreath.GetValue(ctl, null) : null;
            if (breath == null) return;
            var rate = Vals.First(v => v.Key == "bpm").Get(breath);
            float t = TimelineImpl.Now;
            if (TimelineImpl.Playing || Mathf.Abs(t - b.LastT) > 1e-5f)
            {
                b.Phase = b.Sum.At(t) / 60.0;
                b.Moved = Time.unscaledTime;
            }
            else if (b.Frame != Time.frameCount && Time.unscaledTime - b.Moved > 0.4f) b.Phase += Time.deltaTime * rate / 60.0; // left paused: it breathes on
            b.LastT = t;
            b.Frame = Time.frameCount;
            _pOverride.SetValue(breath, (float)((b.Phase - Math.Floor(b.Phase)) * 60.0 / Mathf.Max(1f, rate)), null);
        }
    }
}
