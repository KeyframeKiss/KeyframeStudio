using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Xml;
using HarmonyLib;
using Studio;
using UnityEngine;
using Interpolable = Timeline.Interpolable;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// A character swap rebuilds the head, hair, clothes and accessories. Tracks tied to one of those (a hair joint, an
    /// accessory's bone, a face shape) point at parts that are gone; they're found again on the new character by path.
    /// </summary>
    internal static partial class TimelineImpl
    {
        private static readonly MethodInfo M_checkIntegrity = AccessTools.Method(typeof(Interpolable), "CheckIntegrity");

        /// <summary>Rebuilt tracks: old track id → the track that took its place, so undo steps from before follow along.</summary>
        private static readonly Dictionary<int, Interpolable> Moved = new Dictionary<int, Interpolable>();

        internal static void ForgetMoved() => Moved.Clear();

        private static Interpolable Current(Interpolable ip)
        {
            for (int i = 0; i < 1000 && Moved.TryGetValue(ip.GetHashCode(), out var next) && !ReferenceEquals(next, ip); i++) ip = next;
            return ip;
        }

        private sealed class KeptTrack
        {
            public TrackSnapshot Snap;
            public XmlElement Header;
            public string Name;
        }

        /// <summary>The tracks of a character and of the attachments that involve it.</summary>
        internal static object KeepTracks(OCIChar c, ICollection<object> links)
        {
            if (!IsReady) return null;
            var kept = new List<KeptTrack>();
            foreach (var ip in Interpolables.Values.Where(ip => ip.oci == c || links.Contains(ip.parameter)).ToList())
            {
                if (Gone(ip)) continue;
                XmlElement header = null;
                try { header = InterpolableHeader(Ready, ip, ip.oci); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("swap: " + SafeName(ip) + ": " + (e.InnerException ?? e).Message); }
                kept.Add(new KeptTrack { Snap = History.Capture(new[] { ip })[0], Header = header, Name = string.IsNullOrEmpty(ip.alias) ? SafeName(ip) : ip.alias });
            }
            return kept;
        }

        /// <summary>After a swap: tracks whose part is gone move to the new character's part. → the names of those with none.</summary>
        internal static List<string> PutTracks(OCIChar c, object state)
        {
            var lost = new List<string>();
            if (!(state is List<KeptTrack> kept) || !IsReady) return lost;
            var back = new List<TrackSnapshot>();
            foreach (var k in kept)
            {
                var old = k.Snap.Track;
                bool there = Interpolables.TryGetValue(old.GetHashCode(), out var live);
                if (there && !Gone(live)) continue;
                var now = Gone(old) ? Rebuilt(c, old, k.Header) : old;
                if (now == null) { lost.Add(k.Name); continue; }
                back.Add(new TrackSnapshot { Track = now, Present = true, Keys = k.Snap.Keys, Path = k.Snap.Path, Index = k.Snap.Index });
                if (!ReferenceEquals(now, old)) Moved[old.GetHashCode()] = now;
            }
            var dead = Interpolables.Values.Where(ip => (ip.oci == c || ip.owner == "NodesConstraints") && Gone(ip)).ToList();
            foreach (var ip in dead)
            {
                try { M_removeInterpolable.Invoke(Ready, new object[] { ip }); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("swap: " + (e.InnerException ?? e).Message); }
                Interpolables.Remove(ip.GetHashCode());
            }
            foreach (var s in back.OrderBy(s => s.Index)) History.Restore(s);
            if (back.Count > 0 || dead.Count > 0) AfterEdit();
            return lost;
        }

        private static Interpolable Rebuilt(OCIChar c, Interpolable old, XmlElement header)
        {
            try
            {
                var model = Models.FirstOrDefault(m => m.owner == old.owner && m.id == old.id);
                if (header == null || model?.readParameterFromXml == null) return null;
                var target = old.oci == null ? null : c;
                var param = model.readParameterFromXml(target, header);
                if (param == null) return null;
                var ip = new Interpolable(target, param, model) { alias = old.alias, enabled = old.enabled, color = old.color };
                return Gone(ip) ? null : ip;
            }
            catch (Exception e)
            {
                StudioBridgePlugin.Logger.LogDebug("swap: " + (e.InnerException ?? e).Message);
                return null;
            }
        }

        /// <summary>What the track drives no longer exists.</summary>
        private static bool Gone(Interpolable ip)
        {
            var p = ip.parameter;
            if (p == null) return false;
            if (p is UnityEngine.Object o && o == null) return true;
            if (p is GuideObject g) return g.transformTarget == null;
            // KKPE's pairs (editor, bone or mesh)
            foreach (var name in new[] { "key", "value" })
            {
                var f = p.GetType().GetField(name);
                if (f != null && typeof(UnityEngine.Object).IsAssignableFrom(f.FieldType) && (UnityEngine.Object)f.GetValue(p) == null) return true;
            }
            if (ip.owner != "NodesConstraints") return false;
            try
            {
                var v = ip.keyframes.Count > 0 ? ip.keyframes.Values[0].value : null;
                return !(bool)M_checkIntegrity.Invoke(ip, new[] { v, v });
            }
            catch { return true; }
        }
    }
}
