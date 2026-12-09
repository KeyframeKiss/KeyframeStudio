using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>One undoable change. Restore() puts the old state back and returns the inverse (for redo).</summary>
    internal interface IUndoEntry
    {
        string Label { get; }
        IUndoEntry Restore();
        /// <summary>
        /// True when <paramref name="newer"/> continues this edit (e.g. the same slider being dragged),
        /// so the newer snapshot is dropped and one undo reverts the whole gesture.
        /// </summary>
        bool Absorbs(IUndoEntry newer);
    }

    /// <summary>
    /// An edit made as part of a longer gesture with an id (e.g. trying clips one after another): it keeps merging into
    /// the step with the same id however long the gesture takes, not only within the merge window.
    /// </summary>
    internal interface IGestureEntry
    {
        string Gesture { get; }
    }

    /// <summary>Single undo history shared by timeline, character, ABMX and object edits.</summary>
    internal static class UndoStack
    {
        private const int Max = 300;
        private const float MergeWindow = 1.0f;
        private static readonly List<IUndoEntry> Undos = new List<IUndoEntry>();
        private static readonly List<IUndoEntry> Redos = new List<IUndoEntry>();
        private static float _lastPush = -10f;

        public static void Register(CommandRouter r)
        {
            r.Add("undo", a => Undo());
            r.Add("redo", a => Redo());
        }

        private static List<IUndoEntry> _group;

        /// <summary>Collect everything pushed until <see cref="EndGroup"/> into one undo step (e.g. applying a look).</summary>
        public static void BeginGroup() => _group = new List<IUndoEntry>();

        /// <summary>`joins`: what comes from this earlier change is undone with it, when nothing else was done since.</summary>
        public static void EndGroup(string label, IUndoEntry joins = null)
        {
            var g = _group;
            _group = null;
            if (g == null || g.Count == 0) return;
            var last = joins != null && Undos.Count > 0 ? Undos[Undos.Count - 1] : null;
            if (last != null && (last == joins || last is GroupUndo lg && lg.Has(joins)))
            {
                g.Insert(0, last);
                Undos[Undos.Count - 1] = new GroupUndo(g, last.Label);
                Redos.Clear();
                return;
            }
            _lastPush = -10f; // a group never merges into the step before it
            Push(g.Count == 1 ? g[0] : new GroupUndo(g, label));
        }

        /// <summary>
        /// Something failed partway: put back what the open group already did (last first) and drop it, so no half
        /// step is left to undo. A following <see cref="EndGroup"/> does nothing.
        /// </summary>
        public static void AbortGroup()
        {
            var g = _group;
            _group = null;
            if (g == null) return;
            for (int i = g.Count - 1; i >= 0; i--)
            {
                try { g[i].Restore(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Undo: putting back a failed edit: " + e.Message); }
            }
        }

        /// <summary>Does it, and gives back what undoes it instead of putting that on the history.</summary>
        public static IUndoEntry Collect(Action run, string label)
        {
            BeginGroup();
            try { run(); }
            catch { AbortGroup(); throw; }
            var g = _group;
            _group = null;
            return new GroupUndo(g, label);
        }

        private sealed class GroupUndo : IUndoEntry, IGestureEntry
        {
            private readonly List<IUndoEntry> _parts; // in the order they happened
            public GroupUndo(List<IUndoEntry> parts, string label)
            {
                _parts = parts;
                Label = label;
                foreach (var p in parts) if (p is IGestureEntry ge && ge.Gesture != null) { Gesture = ge.Gesture; break; }
            }
            public string Label { get; }
            public bool Has(IUndoEntry e) => _parts.Any(p => p == e || p is GroupUndo g && g.Has(e));
            /// <summary>A part's gesture (an audition that began with more to undo, e.g. a motion switched off): it goes on merging.</summary>
            public string Gesture { get; }
            // the part that began the gesture decides (an audition's character step only takes the same characters)
            public bool Absorbs(IUndoEntry newer) =>
                Gesture != null && newer is IGestureEntry ng && ng.Gesture == Gesture
                && _parts.FirstOrDefault(p => p is IGestureEntry ge && ge.Gesture == Gesture) is IUndoEntry first && first.Absorbs(newer);
            public IUndoEntry Restore()
            {
                // undo last-first; the inverses happen in that order, so they redo in it too
                var inverse = new List<IUndoEntry>();
                for (int i = _parts.Count - 1; i >= 0; i--)
                {
                    var inv = _parts[i].Restore();
                    if (inv != null) inverse.Add(inv);
                }
                return new GroupUndo(inverse, Label);
            }
        }

        /// <summary>A button press: a step of its own, however quickly it follows the last one.</summary>
        public static void PushStep(IUndoEntry e)
        {
            if (_group == null) _lastPush = -10f;
            Push(e);
        }

        public static void Push(IUndoEntry e)
        {
            if (e == null) return;
            RecoveryApi.Touch();
            if (_group != null) { _group.Add(e); return; }
            float now = Time.unscaledTime;
            var last = Undos.Count > 0 ? Undos[Undos.Count - 1] : null;
            bool sameGesture = last is IGestureEntry lg && e is IGestureEntry eg && lg.Gesture != null && lg.Gesture == eg.Gesture;
            if (last != null && (now - _lastPush < MergeWindow || sameGesture) && last.Absorbs(e))
            {
                _lastPush = now;
                Redos.Clear();
                return;
            }
            Undos.Add(e);
            if (Undos.Count > Max) Undos.RemoveAt(0);
            Redos.Clear();
            _lastPush = now;
        }

        public static void Clear()
        {
            Undos.Clear();
            Redos.Clear();
        }

        /// <summary>
        /// Take back the latest step and forget it (no redo) — only when it's the one <paramref name="match"/> names, so a
        /// cancelled gesture never takes back something else. True when it did.
        /// </summary>
        public static bool DropTop(Func<IUndoEntry, bool> match)
        {
            if (Undos.Count == 0 || !match(Undos[Undos.Count - 1])) return false;
            var e = Undos[Undos.Count - 1];
            Undos.RemoveAt(Undos.Count - 1);
            _lastPush = -10f;
            e.Restore();
            if (TimelineApi.Pending() == 0) EventPump.RequestRebase();
            return true;
        }

        public static object Undo() => Swap(Undos, Redos);
        public static object Redo() => Swap(Redos, Undos);

        private static object Swap(List<IUndoEntry> from, List<IUndoEntry> to)
        {
            CharaSwap.RequireSettled();
            if (from.Count == 0) return false;
            var e = from[from.Count - 1];
            from.RemoveAt(from.Count - 1);
            _lastPush = -10f; // never merge across an undo
            IUndoEntry inverse;
            try { inverse = e.Restore(); }
            catch (Exception ex)
            {
                StudioBridgePlugin.Logger.LogWarning("Undo failed for " + e.Label + ": " + ex.Message);
                throw new BridgeException("Couldn't undo “" + e.Label + "” (the object may have been deleted)");
            }
            if (inverse != null) to.Add(inverse);
            // The restored state is "what the user wants now": make it the change-detection baseline,
            // otherwise auto-key would key the undone pose (and wipe the redo history doing so).
            // ...unless there are unkeyed changes elsewhere: a rebase would quietly adopt them (and the next
            // timeline edit would then re-apply the keys over them). They stay pending; the undone value shows as one too.
            if (TimelineApi.Pending() == 0) EventPump.RequestRebase();
            StudioBridgePlugin.Instance?.Broadcast("history", null);
            return e.Label;
        }
    }
}
