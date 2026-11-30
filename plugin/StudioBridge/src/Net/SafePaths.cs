using System;
using System.IO;

namespace StudioEX.Bridge.Net
{
    internal static class SafePaths
    {
        /// <summary>
        /// Whether a path is inside a folder, after resolving "..", "." and separators — a plain StartsWith would
        /// accept "…\pose\..\..\elsewhere" and a sibling like "…\pose-other".
        /// </summary>
        public static bool IsInside(string path, string folder)
        {
            if (string.IsNullOrEmpty(path) || string.IsNullOrEmpty(folder)) return false;
            try
            {
                var full = Path.GetFullPath(path);
                var root = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
                return full.StartsWith(root, StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        /// <summary>
        /// A path on a local drive ("C:\…"), not a network share ("\\server\…", which makes Windows connect to that
        /// server and send the user's login), a device path ("\\?\…", "\\.\…") or a relative path. For paths that come
        /// from files other people make (scenes, clips) before touching them.
        /// </summary>
        public static bool IsLocal(string path)
        {
            if (string.IsNullOrEmpty(path) || path.Length < 3) return false;
            if (path.StartsWith("\\\\") || path.StartsWith("//") || path.StartsWith("\\/") || path.StartsWith("/\\")) return false;
            return char.IsLetter(path[0]) && path[1] == ':' && (path[2] == '\\' || path[2] == '/');
        }
    }
}
