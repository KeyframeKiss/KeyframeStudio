using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Xml;
using Studio;
using UnityEngine;
using TL = Timeline.Timeline;
using Interpolable = Timeline.Interpolable;
using InterpolableModel = Timeline.InterpolableModel;
using TLKeyframe = Timeline.Keyframe;

namespace StudioEX.Bridge.Api
{
    /// <summary>Scene-wide Timeline track types for our own values (effects …): one track each, not tied to an object.</summary>
    internal static partial class TimelineImpl
    {
        private static float ReadF(XmlNode n, string a) => float.Parse(n.Attributes[a].Value, CultureInfo.InvariantCulture);
        private static void WriteF(XmlTextWriter w, string a, float v) => w.WriteAttributeString(a, v.ToString("R", CultureInfo.InvariantCulture));

        public static void AddSceneFloatModel(string owner, string id, string name, Func<float> get, Action<float> set)
        {
            TL.AddInterpolableModel(new InterpolableModel(owner, id, null, name,
                (oci, p, l, r, f) => set(Mathf.LerpUnclamped((float)l, (float)r, f)), null,
                oci => oci == null,
                (oci, p) => get(),
                (p, node) => ReadF(node, "value"),
                (p, w, o) => WriteF(w, "value", (float)o),
                null, null, null, false));
        }

        public static void AddSceneColorModel(string owner, string id, string name, Func<Vector4> get, Action<Vector4> set)
        {
            TL.AddInterpolableModel(new InterpolableModel(owner, id, null, name,
                (oci, p, l, r, f) => set(Vector4.LerpUnclamped((Vector4)l, (Vector4)r, f)), null,
                oci => oci == null,
                (oci, p) => get(),
                (p, node) => new Vector4(ReadF(node, "r"), ReadF(node, "g"), ReadF(node, "b"), ReadF(node, "a")),
                (p, w, o) => { var v = (Vector4)o; WriteF(w, "r", v.x); WriteF(w, "g", v.y); WriteF(w, "b", v.z); WriteF(w, "a", v.w); },
                null, null, null, false));
        }

        /// <summary>A value of one object (e.g. a projector on a folder): a track per object, offered only where <paramref name="fits"/>.</summary>
        public static void AddObjectFloatModel(string owner, string id, string name, Func<ObjectCtrlInfo, bool> fits, Func<ObjectCtrlInfo, float> get, Action<ObjectCtrlInfo, float> set)
        {
            TL.AddInterpolableModel(new InterpolableModel(owner, id, null, name,
                (oci, p, l, r, f) => { if (oci != null && fits(oci)) set(oci, Mathf.LerpUnclamped((float)l, (float)r, f)); }, null,
                oci => oci != null && fits(oci),
                (oci, p) => get(oci),
                (p, node) => ReadF(node, "value"),
                (p, w, o) => WriteF(w, "value", (float)o),
                null, null, null, true));
        }

        public static float Now => TL.playbackTime;
        public static bool Playing => TL.isPlaying;

        /// <summary>A float track added up over time (a rate in, how far it has got out), from 0 to any moment.</summary>
        internal sealed class FloatSum
        {
            private const float Step = 0.05f;
            internal int Signature;
            private readonly List<double> _at = new List<double> { 0.0 };
            private readonly KeyValuePair<float, TLKeyframe>[] _keys;

            internal FloatSum(Interpolable ip, int signature)
            {
                Signature = signature;
                _keys = ip.keyframes.ToArray();
            }

            private float Value(float t)
            {
                int lo = 0, hi = _keys.Length; // keys at or before t
                while (lo < hi) { int m = (lo + hi) / 2; if (_keys[m].Key <= t + 1e-5f) lo = m + 1; else hi = m; }
                if (lo == 0) return (float)_keys[0].Value.value;
                var l = _keys[lo - 1];
                if (lo == _keys.Length) return (float)l.Value.value;
                var r = _keys[lo];
                return Mathf.LerpUnclamped((float)l.Value.value, (float)r.Value.value, l.Value.curve.Evaluate((t - l.Key) / (r.Key - l.Key)));
            }

            public double At(float t)
            {
                if (t <= 0f) return 0.0;
                int i = (int)(t / Step);
                while (_at.Count <= i) _at.Add(_at[_at.Count - 1] + Value((_at.Count - 0.5f) * Step) * Step);
                float from = i * Step;
                return _at[i] + Value((from + t) / 2f) * (t - from);
            }
        }

        /// <summary>The switched-on tracks of one kind, per object, added up. A sum in <paramref name="have"/> is kept while its keys are the same.</summary>
        internal static Dictionary<ObjectCtrlInfo, FloatSum> FloatSums(string owner, string id, Dictionary<ObjectCtrlInfo, FloatSum> have)
        {
            var r = new Dictionary<ObjectCtrlInfo, FloatSum>();
            if (!IsReady) return r;
            foreach (var ip in Interpolables.Values)
            {
                if (ip.id != id || ip.owner != owner || ip.oci == null || !ip.enabled || ip.keyframes.Count == 0) continue;
                int sig = 17;
                foreach (var kv in ip.keyframes)
                    sig = unchecked(((sig * 31 + kv.Key.GetHashCode()) * 31 + kv.Value.value.GetHashCode()) * 31 + (kv.Value.curve.Evaluate(0.3f) + 2f * kv.Value.curve.Evaluate(0.7f)).GetHashCode());
                r[ip.oci] = have.TryGetValue(ip.oci, out var s) && s.Signature == sig ? s : new FloatSum(ip, sig);
            }
            return r;
        }

        /// <summary>Whether keys place any of this character's IK targets (they'd put a moved one back).</summary>
        internal static bool IkTargetsKeyed(OCIChar c) =>
            IsReady && Interpolables.Values.Any(ip => ip.oci == c && ip.id == "guideObjectPos" && ip.keyframes.Count > 0 && ip.parameter is GuideObject g && c.listIKTarget.Any(t => t.guideObject == g));

        public static void AddObjectColorModel(string owner, string id, string name, Func<ObjectCtrlInfo, bool> fits, Func<ObjectCtrlInfo, Vector4> get, Action<ObjectCtrlInfo, Vector4> set)
        {
            TL.AddInterpolableModel(new InterpolableModel(owner, id, null, name,
                (oci, p, l, r, f) => { if (oci != null && fits(oci)) set(oci, Vector4.LerpUnclamped((Vector4)l, (Vector4)r, f)); }, null,
                oci => oci != null && fits(oci),
                (oci, p) => get(oci),
                (p, node) => new Vector4(ReadF(node, "r"), ReadF(node, "g"), ReadF(node, "b"), ReadF(node, "a")),
                (p, w, o) => { var v = (Vector4)o; WriteF(w, "r", v.x); WriteF(w, "g", v.y); WriteF(w, "b", v.z); WriteF(w, "a", v.w); },
                null, null, null, true));
        }
    }
}
