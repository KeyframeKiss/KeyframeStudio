using System;
using System.Reflection;
using BepInEx.Bootstrap;
using HarmonyLib;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Screencap (Screenshot Manager, in BepisPlugins) whatever its version: up to r20 it has an instance method giving
    /// a picture; from r21 a static one giving a temporary render texture, with the before/after events left to us.
    /// </summary>
    internal static class ScreencapShim
    {
        private const string Guid = "com.bepis.bepinex.screenshotmanager";

        public static bool Installed => Chainloader.PluginInfos.ContainsKey(Guid);

        /// <summary>The picture at this size (the caller destroys it); null when Screencap can't take it.</summary>
        public static Texture2D Capture(int w, int h, int supersample, bool transparent)
        {
            if (!Chainloader.PluginInfos.TryGetValue(Guid, out var info) || info.Instance == null) return null;
            var t = info.Instance.GetType();
            var old = AccessTools.Method(t, "Capture", new[] { typeof(int), typeof(int), typeof(int), typeof(bool) });
            if (old != null) return old.Invoke(info.Instance, new object[] { w, h, supersample, transparent }) as Texture2D;

            MethodInfo render = null;
            foreach (var m in t.GetMethods(BindingFlags.Public | BindingFlags.Static))
                if (m.Name == "CaptureRender" && m.GetParameters().Length == 4) render = m;
            if (render == null) return null;
            var alpha = Nullable.GetUnderlyingType(render.GetParameters()[3].ParameterType);
            if (alpha == null) return null;
            AccessTools.Method(t, "FirePreCapture")?.Invoke(null, null);
            RenderTexture rt;
            try { rt = render.Invoke(null, new object[] { w, h, supersample, Enum.Parse(alpha, transparent ? "rgAlpha" : "None") }) as RenderTexture; }
            finally { AccessTools.Method(t, "FirePostCapture")?.Invoke(null, null); }
            if (rt == null) return null;
            var was = RenderTexture.active;
            try
            {
                RenderTexture.active = rt;
                var tex = new Texture2D(rt.width, rt.height, transparent ? TextureFormat.ARGB32 : TextureFormat.RGB24, false);
                tex.ReadPixels(new Rect(0f, 0f, rt.width, rt.height), 0, 0, false);
                tex.Apply(false);
                return tex;
            }
            finally
            {
                RenderTexture.active = was;
                RenderTexture.ReleaseTemporary(rt);
            }
        }
    }
}
