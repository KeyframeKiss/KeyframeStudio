using System;
using System.Runtime.InteropServices;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Pen pressure for the sculpt brush (experimental, off by default). Unity 5.6 doesn't report a pen's pressure, so
    /// while it's on, Studio's window messages are watched for Windows' pen messages (WM_POINTER…) and the pressure read
    /// from them; every message is passed on unchanged, so the pen still works as a mouse. Off: the window is left as it was.
    /// </summary>
    internal sealed partial class ShapeApi
    {
        private delegate IntPtr WndProc(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

        private delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int max);
        [DllImport("kernel32.dll")] private static extern uint GetCurrentProcessId();

        /// <summary>Studio's own window (Unity's, in this process).</summary>
        private static IntPtr StudioWindow()
        {
            uint me = GetCurrentProcessId();
            IntPtr found = IntPtr.Zero;
            EnumWindows((h, l) =>
            {
                GetWindowThreadProcessId(h, out uint pid);
                if (pid != me) return true;
                var sb = new System.Text.StringBuilder(64);
                GetClassName(h, sb, 64);
                if (sb.ToString() != "UnityWndClass") return true;
                found = h;
                return false;
            }, IntPtr.Zero);
            return found;
        }
        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] private static extern IntPtr SetWindowLongPtr(IntPtr hwnd, int index, IntPtr value);
        [DllImport("user32.dll", EntryPoint = "CallWindowProcW")] private static extern IntPtr CallWindowProc(IntPtr prev, IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] private static extern bool GetPointerType(uint pointerId, out int pointerType);
        [DllImport("user32.dll")] private static extern bool GetPointerPenInfo(uint pointerId, out POINTER_PEN_INFO info);

        [StructLayout(LayoutKind.Sequential)] private struct POINT { public int x, y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINTER_INFO
        {
            public int pointerType;
            public uint pointerId, frameId;
            public int pointerFlags;
            public IntPtr sourceDevice, hwndTarget;
            public POINT ptPixelLocation, ptHimetricLocation, ptPixelLocationRaw, ptHimetricLocationRaw;
            public uint dwTime, historyCount;
            public int inputData;
            public uint dwKeyStates;
            public ulong performanceCount;
            public int buttonChangeType;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct POINTER_PEN_INFO
        {
            public POINTER_INFO pointerInfo;
            public uint penFlags, penMask, pressure, rotation;
            public int tiltX, tiltY;
        }

        private const int GWLP_WNDPROC = -4, PT_PEN = 3;
        private const uint WM_POINTERUPDATE = 0x0245, WM_POINTERDOWN = 0x0246, WM_POINTERUP = 0x0247;

        private static WndProc _penProc; // kept alive while hooked
        private static IntPtr _penWindow, _penPrev;
        private static float _pressure = 1f, _penAt = -10f;
        private static bool _penDown;

        /// <summary>The brush's strength share from the pen now (1 without a pen, or when off).</summary>
        private static float PenPressure() => Set.Pen && _penDown && Time.unscaledTime - _penAt < 0.5f ? Mathf.Clamp(_pressure, 0.05f, 1f) : 1f;

        private static void PenHook(bool on)
        {
            try
            {
                if (on && _penPrev == IntPtr.Zero)
                {
                    var hwnd = StudioWindow();
                    if (hwnd == IntPtr.Zero) throw new Exception("Studio's window wasn't found");
                    _penProc = PenMessage;
                    _penPrev = SetWindowLongPtr(hwnd, GWLP_WNDPROC, Marshal.GetFunctionPointerForDelegate(_penProc));
                    if (_penPrev == IntPtr.Zero) throw new Exception("couldn't watch the window");
                    _penWindow = hwnd;
                }
                else if (!on && _penPrev != IntPtr.Zero)
                {
                    SetWindowLongPtr(_penWindow, GWLP_WNDPROC, _penPrev);
                    _penPrev = IntPtr.Zero;
                    _penWindow = IntPtr.Zero;
                    _penDown = false;
                }
            }
            catch (Exception e)
            {
                Set.Pen = false;
                StudioBridgePlugin.Logger.LogWarning("Pen pressure: " + e.Message);
                Notice("Pen pressure isn't available: " + e.Message);
            }
        }

        private static IntPtr PenMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam)
        {
            try
            {
                if (msg == WM_POINTERUPDATE || msg == WM_POINTERDOWN || msg == WM_POINTERUP)
                {
                    uint id = (uint)((long)wParam & 0xFFFF);
                    if (GetPointerType(id, out int type) && type == PT_PEN)
                    {
                        if (msg == WM_POINTERUP) _penDown = false;
                        else if (GetPointerPenInfo(id, out var info))
                        {
                            _pressure = info.pressure / 1024f;
                            _penDown = info.pressure > 0;
                            _penAt = Time.unscaledTime;
                        }
                    }
                }
            }
            catch { /* never in the way of the window */ }
            return CallWindowProc(_penPrev, hwnd, msg, wParam, lParam);
        }

        private void OnApplicationQuit() => PenHook(false);
    }
}
