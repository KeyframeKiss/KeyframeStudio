using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Outfits as Koikatsu's own outfit cards (UserData/coordinate/*.png): save what a character wears — its clothes
    /// and accessories, with what mods keep on the outfit — and dress characters in a card. Saving and loading go
    /// through the game's own outfit file code, so cards made here open in the character maker and back.
    /// </summary>
    internal static class OutfitApi
    {
        private static string Folder => Path.GetFullPath(Path.Combine(UserData.Path, "coordinate"));
        private static string UndoFolder => Path.GetFullPath(Path.Combine(UserData.Path, "StudioEX/outfit-undo"));
        /// <summary>
        /// What's on and off with each card (an outfit card holds the clothes and accessories, not whether each is shown
        /// or half off — that's the character's): card path inside the coordinate folder → clothes states, accessories shown.
        /// </summary>
        private static string StatesFile => Path.GetFullPath(Path.Combine(UserData.Path, "StudioEX/outfit-states.json"));

        private sealed class States
        {
            public byte[] Clothes;
            public bool[] Accessories;
            public static States Of(ChaControl cha) => new States { Clothes = (byte[])cha.fileStatus.clothesState.Clone(), Accessories = (bool[])cha.fileStatus.showAccessory.Clone() };
            public void Put(OCIChar c)
            {
                var st = c.charInfo.fileStatus;
                for (int i = 0; i < Clothes.Length && i < st.clothesState.Length; i++)
                    if (st.clothesState[i] != Clothes[i]) c.SetClothesState(i, Clothes[i]);
                for (int i = 0; i < Accessories.Length && i < st.showAccessory.Length; i++)
                    if (st.showAccessory[i] != Accessories[i]) c.ShowAccessory(i, Accessories[i]);
            }
        }

        private static string Key(string path)
        {
            string full = Path.GetFullPath(path);
            string root = Folder.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            return (full.StartsWith(root, StringComparison.OrdinalIgnoreCase) ? full.Substring(root.Length) : full).Replace('\\', '/').ToLowerInvariant();
        }

        private static Dictionary<string, object> ReadStates()
        {
            try { return File.Exists(StatesFile) ? Json.Parse(File.ReadAllText(StatesFile)) as Dictionary<string, object> ?? new Dictionary<string, object>() : new Dictionary<string, object>(); }
            catch { return new Dictionary<string, object>(); }
        }

        private static States StatesFor(string path)
        {
            if (!(ReadStates().TryGetValue(Key(path), out var v) && v is Dictionary<string, object> d)) return null;
            return new States
            {
                Clothes = d.GetList("clothes").Select(x => Convert.ToByte(x)).ToArray(),
                Accessories = d.GetList("accessories").Select(x => Convert.ToBoolean(x)).ToArray(),
            };
        }

        private static void RememberStates(string path, States st)
        {
            var all = ReadStates();
            all[Key(path)] = new Dictionary<string, object>
            {
                { "clothes", st.Clothes.Select(b => (object)(double)b).ToList() },
                { "accessories", st.Accessories.Select(b => (object)b).ToList() },
            };
            Directory.CreateDirectory(Path.GetDirectoryName(StatesFile));
            File.WriteAllText(StatesFile, Json.Serialize(all));
        }

        public static void Register(CommandRouter r)
        {
            r.Add("outfit.list", a => List());
            r.Add("outfit.save", Save);
            r.Add("outfit.apply", Apply);
        }

        /// <summary>→ [{path, name, folder, time}]: every outfit card, newest first.</summary>
        private static object List()
        {
            var root = Folder;
            if (!Directory.Exists(root)) return new List<object>();
            return Directory.GetFiles(root, "*.png", SearchOption.AllDirectories)
                .Select(f => new FileInfo(f))
                .OrderByDescending(f => f.LastWriteTimeUtc)
                .Select(f =>
                {
                    string dir = Path.GetDirectoryName(f.FullName) ?? root;
                    string folder = dir.Length > root.Length ? dir.Substring(root.Length).TrimStart('\\', '/') : "";
                    return (object)new Dictionary<string, object>
                    {
                        { "path", f.FullName }, { "name", Path.GetFileNameWithoutExtension(f.Name) }, { "folder", folder },
                        { "time", (f.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds },
                    };
                })
                .ToList();
        }

        /// <summary>args: {id, name} → {path}: what the character wears now, as an outfit card (a picture from Studio's view).</summary>
        private static object Save(Dictionary<string, object> a)
        {
            var c = CharaApi.Chara(a.GetInt("id", -1));
            var cha = c?.charInfo ?? throw new BridgeException("Select the character whose outfit to save");
            string name = (a.GetString("name") ?? "").Trim();
            if (name.Length == 0) throw new BridgeException("Name the outfit first");
            var bad = Path.GetInvalidFileNameChars();
            string file = new string(name.Select(ch => Array.IndexOf(bad, ch) >= 0 ? '_' : ch).ToArray()).Trim('.', ' ');
            if (file.Length == 0) throw new BridgeException("That name can't be a file name");
            Directory.CreateDirectory(Folder);
            string path = Path.Combine(Folder, file + ".png");
            // what's worn now is the outfit (with what the timeline or Studio changed); the game's own file code saves it
            var coord = cha.nowCoordinate;
            var pic = coord.pngData;
            try
            {
                coord.pngData = Picture(252, 352) ?? Tiny();
                coord.coordinateName = name;
                Sculpt(() => ShapeApi.OntoOutfitCard(cha, coord));
                coord.SaveFile(path);
                if (!File.Exists(path)) throw new BridgeException("The outfit couldn't be saved");
            }
            finally { coord.pngData = pic; }
            RememberStates(path, States.Of(cha));
            return new Dictionary<string, object> { { "path", path } };
        }

        /// <summary>args: {ids, path} → {dressed}: the characters put in the outfit card's clothes and accessories. One undo step.</summary>
        private static object Apply(Dictionary<string, object> a)
        {
            string path = a.GetString("path");
            if (!SafePaths.IsLocal(path) || !File.Exists(path)) throw new BridgeException("Outfit card not found");
            var chars = a.GetList("ids").Select(o => SceneApi.FindOci(Convert.ToInt32(o)) as OCIChar).Where(c => c?.charInfo != null).Distinct().ToList();
            if (chars.Count == 0) throw new BridgeException("Select the character(s) to dress");
            var before = chars.Select(c => new KeyValuePair<OCIChar, Kept>(c, Keep(c))).ToList();
            var states = StatesFor(path); // what was on and off when the card was saved here (none: all on)
            int n = 0;
            foreach (var c in chars)
                if (Dress(c, path))
                {
                    n++;
                    states?.Put(c);
                }
            if (n == 0) throw new BridgeException("That outfit card couldn't be read");
            UndoStack.Push(new OutfitUndo(before, "Put on an outfit"));
            return new Dictionary<string, object> { { "dressed", n }, { "states", states != null } };
        }

        /// <summary>The card into the outfit worn now (the game's own outfit file code), the character rebuilt, the outfit slot kept.</summary>
        private static bool Dress(OCIChar c, string path)
        {
            try
            {
                var cha = c.charInfo;
                // the character's own copy of the outfit worn now takes the card (what's worn is rebuilt from that copy
                // on any reload), then it's put on again from there
                int type = cha.fileStatus.coordinateType;
                if (!cha.chaFile.coordinate[type].LoadFile(path)) return false;
                cha.ChangeCoordinateTypeAndReload((ChaFileDefine.CoordinateType)type, true);
                // the card's clothes sculpting (none: the outfit's clothes as made)
                Sculpt(() => ShapeApi.FromOutfitCard(cha, cha.chaFile.coordinate[type]));
                return true;
            }
            catch (Exception e)
            {
                StudioBridgePlugin.Logger.LogWarning("Outfit not put on: " + e.Message);
                return false;
            }
        }

        /// <summary>What a character wears now and what's on or off (for undo).</summary>
        private sealed class Kept
        {
            public string Path;
            public States States;
        }

        private static Kept Keep(OCIChar c) => new Kept { Path = KeepFile(c), States = States.Of(c.charInfo) };

        /// <summary>What a character wears now, to a file.</summary>
        private static string KeepFile(OCIChar c)
        {
            Directory.CreateDirectory(UndoFolder);
            // a few dozen at most: the oldest go
            foreach (var old in new DirectoryInfo(UndoFolder).GetFiles("*.png").OrderByDescending(f => f.LastWriteTimeUtc).Skip(60)) { try { old.Delete(); } catch { } }
            string path = Path.Combine(UndoFolder, Guid.NewGuid().ToString("N") + ".png");
            var coord = c.charInfo.nowCoordinate;
            var pic = coord.pngData;
            try
            {
                coord.pngData = Tiny();
                Sculpt(() => ShapeApi.OntoOutfitCard(c.charInfo, coord));
                coord.SaveFile(path);
            }
            finally { coord.pngData = pic; }
            return path;
        }

        private sealed class OutfitUndo : IUndoEntry
        {
            private readonly List<KeyValuePair<OCIChar, Kept>> _before;
            public string Label { get; }
            public OutfitUndo(List<KeyValuePair<OCIChar, Kept>> before, string label) { _before = before; Label = label; }
            public bool Absorbs(IUndoEntry newer) => false;
            public IUndoEntry Restore()
            {
                var live = _before.Where(kv => kv.Key?.charInfo != null && File.Exists(kv.Value.Path)).ToList();
                var now = live.Select(kv => new KeyValuePair<OCIChar, Kept>(kv.Key, Keep(kv.Key))).ToList();
                foreach (var kv in live)
                    if (Dress(kv.Key, kv.Value.Path)) kv.Value.States.Put(kv.Key);
                return new OutfitUndo(now, Label);
            }
        }

        /// <summary>The shape editor's part of an outfit card (left out quietly without ExtensibleSaveFormat).</summary>
        private static void Sculpt(Action a)
        {
            try { a(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("outfit sculpting: " + e.Message); }
        }

        // ---- the card's picture

        private static byte[] _tiny;
        private static byte[] Tiny()
        {
            if (_tiny != null) return _tiny;
            var t = new Texture2D(1, 1, TextureFormat.RGB24, false);
            t.SetPixel(0, 0, Color.gray);
            t.Apply();
            _tiny = t.EncodeToPNG();
            UnityEngine.Object.Destroy(t);
            return _tiny;
        }

        /// <summary>Studio's view now, cropped to the card's shape.</summary>
        private static byte[] Picture(int w, int h)
        {
            var cam = Camera.main;
            if (cam == null) return null;
            RenderTexture rt = null, prev = RenderTexture.active, target = cam.targetTexture;
            Texture2D tex = null;
            try
            {
                int H = Mathf.Max(h, Screen.height), W = Mathf.RoundToInt(H * (float)Screen.width / Mathf.Max(1, Screen.height));
                rt = RenderTexture.GetTemporary(W, H, 24);
                cam.targetTexture = rt;
                cam.Render();
                RenderTexture.active = rt;
                // the middle of the view, at the card's proportions
                int cw = Mathf.Min(W, Mathf.RoundToInt(H * (float)w / h)), ch = H;
                tex = new Texture2D(cw, ch, TextureFormat.RGB24, false);
                tex.ReadPixels(new Rect((W - cw) / 2, 0, cw, ch), 0, 0);
                tex.Apply();
                TextureScale(ref tex, w, h);
                return tex.EncodeToPNG();
            }
            catch (Exception e)
            {
                StudioBridgePlugin.Logger.LogDebug("outfit picture: " + e.Message);
                return null;
            }
            finally
            {
                cam.targetTexture = target;
                RenderTexture.active = prev;
                if (rt != null) RenderTexture.ReleaseTemporary(rt);
                if (tex != null) UnityEngine.Object.Destroy(tex);
            }
        }

        /// <summary>Resize through a render texture (bilinear).</summary>
        private static void TextureScale(ref Texture2D tex, int w, int h)
        {
            var rt = RenderTexture.GetTemporary(w, h, 0);
            var prev = RenderTexture.active;
            Graphics.Blit(tex, rt);
            RenderTexture.active = rt;
            var outT = new Texture2D(w, h, TextureFormat.RGB24, false);
            outT.ReadPixels(new Rect(0, 0, w, h), 0, 0);
            outT.Apply();
            RenderTexture.active = prev;
            RenderTexture.ReleaseTemporary(rt);
            UnityEngine.Object.Destroy(tex);
            tex = outT;
        }
    }
}
