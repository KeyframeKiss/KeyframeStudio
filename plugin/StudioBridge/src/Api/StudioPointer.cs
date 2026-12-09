using System;
using System.Runtime.InteropServices;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Is the mouse on another program's window that lies over Studio? Keyframe Studio's floating tools don't take the
    /// focus, so Studio is still the active window while they're used: the brush, the handles and Studio's camera ask
    /// here before they take a press or the wheel.
    /// </summary>
    internal static class StudioPointer
    {
        [StructLayout(LayoutKind.Sequential)] private struct POINT { public int x, y; }
        [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("kernel32.dll")] private static extern uint GetCurrentProcessId();

        private static int _frame = -1;
        private static bool _over, _pressed;

        /// <summary>The mouse is on another program's window now.</summary>
        public static bool Elsewhere { get { Read(); return _over; } }

        /// <summary>The same, but a button held down counts where it was pressed: a drag begun in Studio goes on over the tools.</summary>
        public static bool NotOurs { get { Read(); return Held ? _pressed : _over; } }

        private static bool Held
        {
            get
            {
                for (int i = 0; i < 3; i++) if (Input.GetMouseButton(i) || Input.GetMouseButtonUp(i)) return true; // the frame it's let go too
                return false;
            }
        }

        /// <summary>Once a frame (the plugin's Update calls it too, so no press is missed).</summary>
        public static void Read()
        {
            if (_frame == Time.frameCount) return;
            _frame = Time.frameCount;
            try
            {
                var w = GetCursorPos(out var p) ? WindowFromPoint(p) : IntPtr.Zero;
                uint pid = 0;
                if (w != IntPtr.Zero) GetWindowThreadProcessId(w, out pid);
                _over = pid != 0 && pid != GetCurrentProcessId();
            }
            catch { _over = false; }
            if (Input.GetMouseButtonDown(0) || Input.GetMouseButtonDown(1) || Input.GetMouseButtonDown(2)) _pressed = _over;
        }
    }
}
