using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// A scene is being opened: from the app, from Studio's own Load screen, or a recovery backup. Every load goes
    /// through Studio.LoadSceneCoroutine, which Hooks wraps with <see cref="Wrap"/>; the app hears "scene.busy"
    /// when it starts and when it has finished and settled, and holds its own input in between.
    /// </summary>
    internal static class SceneBusy
    {
        /// <summary>After the load itself, mods finish their own work over a few frames (textures, Timeline data).</summary>
        private const float Settle = 0.5f;

        /// <summary>A load that never reports back (stopped, or Studio threw) stops holding the app after this long.</summary>
        private const float GiveUp = 180f;

        private static string _name;
        private static float _since = -1f;   // realtime the load started; -1: no load
        private static float _endAt = -1f;   // realtime the "finished" event goes out; -1: still loading
        private static int _depth;           // loads running now (a load started during a load counts too)

        public static bool Busy => _since >= 0f;

        public static Dictionary<string, object> State() => new Dictionary<string, object>
        {
            { "busy", Busy },
            { "name", Busy ? _name : null },
            { "seconds", Busy ? Math.Round(Time.realtimeSinceStartup - _since, 1) : 0.0 },
        };

        /// <summary>Wraps Studio's load coroutine: busy from its first step to its last, whatever happens in it.</summary>
        public static IEnumerator Wrap(IEnumerator inner, string path)
        {
            Begin(path);
            while (true)
            {
                bool more;
                try { more = inner.MoveNext(); }
                catch
                {
                    End();
                    throw;
                }
                if (!more) break;
                yield return inner.Current;
            }
            End();
        }

        private static void Begin(string path)
        {
            _depth++;
            _endAt = -1f;
            if (Busy) return; // already announced
            try { HealthApi.SceneReset(); } catch { } // what went missing belongs to the old scene
            _since = Time.realtimeSinceStartup;
            try { _name = System.IO.Path.GetFileNameWithoutExtension(path); } catch { _name = null; }
            Send();
        }

        private static void End()
        {
            if (_depth > 0) _depth--;
            if (_depth == 0 && Busy) _endAt = Time.realtimeSinceStartup + Settle;
            if (_depth == 0)
            {
                try { ViewportGizmos.ForgetGone(); } catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Forget gone characters: " + e.Message); }
                try { StaleHandlers.Sweep(); } // the old scene's characters are gone by now
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Stale handlers: " + e.Message); }
            }
        }

        /// <summary>Every frame: sends "finished" once the scene has settled, or gives up on a load that never ended.</summary>
        public static void Tick()
        {
            if (!Busy) return;
            float now = Time.realtimeSinceStartup;
            bool settled = _endAt >= 0f && now >= _endAt;
            if (!settled && now - _since < GiveUp) return;
            _since = _endAt = -1f;
            _depth = 0;
            _name = null;
            Send();
        }

        private static void Send()
        {
            try { StudioBridgePlugin.Instance?.Broadcast("scene.busy", State()); } catch { }
        }
    }
}
