using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Lens dirt for Look › Picture: a picture of smudges and dust on the lens that bloom and flares light up. Built in:
    /// dust, smudges, or both (drawn once, the same every time); or the user's own PNG / JPG from
    /// UserData/StudioEX/lensdirt (its brightness is the dirt), cached until the file changes.
    /// </summary>
    internal static class LensDirt
    {
        public static string Folder => Path.GetFullPath(Path.Combine(UserData.Path, "StudioEX/lensdirt"));

        private const int W = 960, H = 540;
        private static readonly Texture2D[] Built = new Texture2D[3];

        private sealed class Entry
        {
            public DateTime Stamp;
            public Texture2D Tex;
            public string Error;
            public float Checked;
        }

        private static readonly Dictionary<string, Entry> Files = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);

        private static bool Known(string f) => f.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".jpeg", StringComparison.OrdinalIgnoreCase);

        /// <summary>The dirt pictures in the folder, by name (relative, forward slashes).</summary>
        public static List<object> List()
        {
            var list = new List<object>();
            var dir = Folder;
            Directory.CreateDirectory(dir);
            foreach (var f in Directory.GetFiles(dir, "*.*", SearchOption.AllDirectories).Where(Known).OrderBy(x => x, StringComparer.OrdinalIgnoreCase).Take(500))
            {
                string name = f.Substring(dir.Length).TrimStart('\\', '/').Replace('\\', '/');
                // only each file's header is read here: listing doesn't decode every picture
                string error;
                try { error = Check(new FileInfo(f).Length, ReadHead(f)); }
                catch (Exception ex) { error = ex.Message; }
                list.Add(new Dictionary<string, object> { { "name", name }, { "error", error } });
            }
            return list;
        }

        /// <summary>The dirt to use: 0 dust, 1 smudges, 2 both, 3 the named file (null if it can't be read).</summary>
        public static Texture2D Get(int kind, string file)
        {
            if (kind >= 3) return string.IsNullOrEmpty(file) ? null : Load(file)?.Tex;
            kind = Mathf.Clamp(kind, 0, 2);
            if (Built[kind] == null) Built[kind] = Make(kind);
            return Built[kind];
        }

        private const int MaxSide = 4096;

        private static byte[] ReadHead(string path)
        {
            using (var fs = File.OpenRead(path))
            {
                var buf = new byte[(int)Math.Min(fs.Length, 256 * 1024)];
                int n = 0, got;
                while (n < buf.Length && (got = fs.Read(buf, n, buf.Length - n)) > 0) n += got;
                return buf;
            }
        }

        /// <summary>The picture's size from its PNG / JPEG header (0, 0 when it can't be found).</summary>
        private static void Dims(byte[] b, out int w, out int h)
        {
            w = h = 0;
            if (b.Length >= 24 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47)
            {
                w = (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19];
                h = (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23];
                return;
            }
            if (b.Length < 4 || b[0] != 0xFF || b[1] != 0xD8) return;
            int i = 2;
            while (i + 9 < b.Length)
            {
                if (b[i] != 0xFF) { i++; continue; }
                int m = b[i + 1];
                if (m == 0xFF) { i++; continue; }
                if (m == 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
                int len = (b[i + 2] << 8) | b[i + 3];
                if (m >= 0xC0 && m <= 0xCF && m != 0xC4 && m != 0xC8 && m != 0xCC)
                {
                    h = (b[i + 5] << 8) | b[i + 6];
                    w = (b[i + 7] << 8) | b[i + 8];
                    return;
                }
                if (len < 2) return;
                i += 2 + len;
            }
        }

        /// <summary>Why a picture can't be used (null: fine), from its size and header, before decoding it.</summary>
        private static string Check(long bytes, byte[] head)
        {
            if (bytes > 64L * 1024 * 1024) return "over 64 MB";
            Dims(head, out int w, out int h);
            if (w <= 0 || h <= 0) return "not a picture Unity can read";
            if (w > MaxSide || h > MaxSide) return "bigger than " + MaxSide + " pixels";
            return null;
        }

        private static Entry Load(string name)
        {
            // a name from a scene or a look: anything odd in it is simply not found (and never throws: this runs inside
            // the picture passes)
            string path;
            try
            {
                if (name.Length > 260 || name.IndexOfAny(Path.GetInvalidPathChars()) >= 0 || name.IndexOf(':') >= 0) return null;
                path = Path.GetFullPath(Path.Combine(Folder, name));
                if (!Net.SafePaths.IsInside(path, Folder) || !Known(path)) return null;
            }
            catch { return null; }
            // asked for every frame: look at the file at most once a second
            if (Files.TryGetValue(name, out var hit) && Time.unscaledTime - hit.Checked < 1f) return hit;
            DateTime stamp;
            try
            {
                if (!File.Exists(path)) return null;
                stamp = File.GetLastWriteTimeUtc(path);
            }
            catch { return null; }
            if (hit != null && hit.Stamp == stamp) { hit.Checked = Time.unscaledTime; return hit; }
            if (hit?.Tex != null) UnityEngine.Object.Destroy(hit.Tex);
            var e = new Entry { Stamp = stamp, Checked = Time.unscaledTime };
            try
            {
                if (new FileInfo(path).Length > 64L * 1024 * 1024) throw new Exception("over 64 MB");
                var bytes = File.ReadAllBytes(path);
                string bad = Check(bytes.LongLength, bytes);
                if (bad != null) throw new Exception(bad);
                var raw = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                if (!raw.LoadImage(bytes) || raw.width > MaxSide || raw.height > MaxSide) { UnityEngine.Object.Destroy(raw); throw new Exception("not a picture Unity can read"); }
                // its brightness is the dirt
                var px = raw.GetPixels32();
                for (int i = 0; i < px.Length; i++)
                {
                    byte l = (byte)Mathf.Clamp(Mathf.RoundToInt(0.2126f * px[i].r + 0.7152f * px[i].g + 0.0722f * px[i].b), 0, 255);
                    px[i] = new Color32(l, l, l, 255);
                }
                raw.SetPixels32(px);
                raw.wrapMode = TextureWrapMode.Clamp;
                raw.filterMode = FilterMode.Bilinear;
                raw.hideFlags = HideFlags.HideAndDontSave;
                raw.Apply(true);
                e.Tex = raw;
            }
            catch (Exception ex) { e.Error = ex.Message; }
            Files[name] = e;
            return e;
        }

        // ------------------------------------------------------------------ the built-in ones

        private static Texture2D Make(int kind)
        {
            var v = new float[W * H];
            var rnd = new System.Random(1234 + kind);
            if (kind == 0 || kind == 2) Dust(v, rnd);
            if (kind == 1 || kind == 2) Smudges(v, rnd);
            var px = new Color32[W * H];
            for (int i = 0; i < v.Length; i++)
            {
                byte b = (byte)Mathf.Clamp(Mathf.RoundToInt(Mathf.Clamp01(v[i]) * 255f), 0, 255);
                px[i] = new Color32(b, b, b, 255);
            }
            var tex = new Texture2D(W, H, TextureFormat.RGBA32, true) { wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear, hideFlags = HideFlags.HideAndDontSave };
            tex.SetPixels32(px);
            tex.Apply(true);
            return tex;
        }

        private static float R(System.Random r, float a, float b) => a + (float)r.NextDouble() * (b - a);

        /// <summary>Specks of dust, and a few out-of-focus ones as soft discs with a brighter rim.</summary>
        private static void Dust(float[] v, System.Random rnd)
        {
            for (int k = 0; k < 260; k++) Disc(v, R(rnd, 0, W), R(rnd, 0, H), R(rnd, 1.2f, 5f), R(rnd, 0.25f, 0.9f), 0f);
            for (int k = 0; k < 34; k++) Disc(v, R(rnd, 0, W), R(rnd, 0, H), R(rnd, 14f, 46f), R(rnd, 0.06f, 0.18f), 0.6f);
        }

        /// <summary>Greasy smudges: large soft ellipses at angles, a wipe or two.</summary>
        private static void Smudges(float[] v, System.Random rnd)
        {
            for (int k = 0; k < 16; k++)
                Ellipse(v, R(rnd, 0, W), R(rnd, 0, H), R(rnd, 50f, 190f), R(rnd, 18f, 70f), R(rnd, 0f, Mathf.PI), R(rnd, 0.12f, 0.35f));
            for (int k = 0; k < 4; k++)
            {
                // a wipe: a curved row of small smears
                float cx = R(rnd, 0, W), cy = R(rnd, 0, H), rad = R(rnd, 120f, 320f), a0 = R(rnd, 0f, 6.28f), span = R(rnd, 0.6f, 1.4f);
                for (int s = 0; s < 40; s++)
                {
                    float a = a0 + span * s / 40f;
                    Ellipse(v, cx + Mathf.Cos(a) * rad, cy + Mathf.Sin(a) * rad, R(rnd, 10f, 22f), R(rnd, 3f, 7f), a + Mathf.PI / 2, R(rnd, 0.05f, 0.12f));
                }
            }
        }

        private static void Disc(float[] v, float cx, float cy, float r, float alpha, float rim)
        {
            int x0 = Mathf.Max(0, (int)(cx - r - 2)), x1 = Mathf.Min(W - 1, (int)(cx + r + 2));
            int y0 = Mathf.Max(0, (int)(cy - r - 2)), y1 = Mathf.Min(H - 1, (int)(cy + r + 2));
            for (int y = y0; y <= y1; y++)
                for (int x = x0; x <= x1; x++)
                {
                    float d = Mathf.Sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) / r;
                    if (d >= 1.05f) continue;
                    float a = Mathf.Clamp01((1.05f - d) * 8f);
                    a *= 1f + rim * Mathf.Pow(Mathf.Clamp01(d), 6f) * 2f;
                    v[y * W + x] += a * alpha;
                }
        }

        private static void Ellipse(float[] v, float cx, float cy, float rx, float ry, float rot, float alpha)
        {
            float c = Mathf.Cos(rot), s = Mathf.Sin(rot);
            float r = Mathf.Max(rx, ry);
            int x0 = Mathf.Max(0, (int)(cx - r)), x1 = Mathf.Min(W - 1, (int)(cx + r));
            int y0 = Mathf.Max(0, (int)(cy - r)), y1 = Mathf.Min(H - 1, (int)(cy + r));
            for (int y = y0; y <= y1; y++)
                for (int x = x0; x <= x1; x++)
                {
                    float dx = x - cx, dy = y - cy;
                    float u = (dx * c + dy * s) / rx, w = (-dx * s + dy * c) / ry;
                    float d2 = u * u + w * w;
                    if (d2 >= 1f) continue;
                    v[y * W + x] += Mathf.Exp(-d2 * 3f) * alpha;
                }
        }
    }
}
