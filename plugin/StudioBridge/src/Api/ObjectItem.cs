using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The rest of Studio's item panel: patterns on each colour (picture, colour, repeat, placement), the glass colour,
    /// the shadow tint, the outline, ignoring the lights, jiggle physics and picture panels. Read in object.get, changed
    /// through object.set {item: {...}} (undoable, every selected item), with the pattern and picture lists here.
    /// </summary>
    internal static partial class ObjectApi
    {
        private static void RegisterItem(CommandRouter r)
        {
            // → {patterns: [{key, name, nameEn?, own, thumbFile?}]}: Studio's pattern list (key 0 or less = none)
            r.Add("item.patterns", a => Patterns());
            // args: {keys} → {thumbs: {key: data URL}}: small pictures of Studio's own patterns (yours are files: thumbFile)
            r.Add("item.patternThumbs", a => PatternThumbs(a.GetList("keys")));
            // → {folder, files}: the pictures a picture panel can show (UserData/bg, as in Studio)
            r.Add("item.pictures", a => Pictures());
        }

        private static float F(object o) { try { return Convert.ToSingle(o, CultureInfo.InvariantCulture); } catch { return 0f; } }
        private static List<object> L(params float[] v) => v.Select(x => (object)(double)x).ToList();

        /// <summary>Colours 1–3 and the glass colour (Studio keeps it in slot 7), with what each starts as.</summary>
        private static List<object> ItemColors(OCIItem it)
        {
            var info = it.itemInfo;
            var use = it.useColor ?? new bool[0];
            var def = it.defColor ?? new Color[0];
            var list = new List<object>();
            for (int i = 0; i < 3; i++)
                // see-through only where Studio offers it: a particle's colours
                list.Add(new Dictionary<string, object> { { "index", i }, { "rgba", C(info.color[i]) }, { "used", i < use.Length && use[i] }, { "def", i < def.Length ? C(def[i]) : null }, { "alpha", it.isParticle } });
            Color glass = it.chaAccessoryComponent != null ? it.chaAccessoryComponent.defColor04 : it.itemComponent != null ? it.itemComponent.defGlass : Color.white;
            list.Add(new Dictionary<string, object> { { "index", 7 }, { "rgba", C(info.color[7]) }, { "used", it.useColor4 }, { "def", C(glass) }, { "alpha", true } });
            return list;
        }

        private static string PatternName(PatternInfo p)
        {
            if (p.key == 0 || (p.key < 0 && string.IsNullOrEmpty(p.filePath))) return "";
            try { return p.name == "なし" ? "" : p.name; }
            catch { return Path.GetFileNameWithoutExtension(p.filePath ?? ""); }
        }

        private static Dictionary<string, object> Placement(PatternInfo p) => new Dictionary<string, object>
        {
            { "repeat", !p.clamp }, { "offset", L(p.ut, p.vt) }, { "size", L(p.us, p.vs) }, { "rot", (double)p.rot },
        };

        /// <summary>What object.get tells about an item beyond its colours, glow, FK and speed.</summary>
        private static void ItemDetails(OCIItem it, Dictionary<string, object> d)
        {
            var info = it.itemInfo;
            var ic = it.itemComponent;
            var use = it.useColor ?? new bool[0];
            var usePat = it.usePattern ?? new bool[0];
            var pats = new List<object>();
            for (int i = 0; i < 3; i++)
            {
                if (ic == null || i >= use.Length || !use[i] || i >= usePat.Length || !usePat[i]) continue;
                var p = info.pattern[i];
                var def = ic[i];
                var e = Placement(p);
                e["index"] = i;
                e["name"] = PatternName(p);
                e["key"] = p.key;
                e["rgba"] = C(info.color[i + 3]);
                if (def != null)
                {
                    e["def"] = C(def.defColorPattern);
                    e["defPlace"] = new Dictionary<string, object> { { "repeat", !def.defClamp }, { "offset", L(def.ut, def.vt) }, { "size", L(def.us, def.vs) }, { "rot", (double)def.defRot } };
                }
                pats.Add(e);
            }
            d["patterns"] = pats;
            if (it.checkShadow) d["shadow"] = new Dictionary<string, object> { { "rgba", C(info.color[6]) }, { "def", ic != null ? C(ic.defShadow) : null } };
            if (ic != null && it.checkLine)
                d["outline"] = new Dictionary<string, object> { { "rgba", C(info.lineColor) }, { "width", (double)info.lineWidth }, { "def", C(ic.defLineColor) }, { "defWidth", (double)ic.defLineWidth } };
            if (ic != null && it.checkLightCancel) d["ignoreLights"] = new Dictionary<string, object> { { "value", (double)info.lightCancel }, { "def", (double)ic.defLightCancel } };
            d["canGlowColor"] = it.checkEmissionColor;
            d["canGlowPower"] = it.checkEmissionPower;
            if (ic != null) d["glowDef"] = new Dictionary<string, object> { { "rgba", C(ic.defEmissionColor) }, { "power", (double)ic.defEmissionPower } };
            if (it.dynamicBones != null && it.dynamicBones.Length > 0)
                d["jiggle"] = new Dictionary<string, object> { { "on", info.enableDynamicBone }, { "active", it.isDynamicBone } };
            if (it.checkPanel)
            {
                var e = Placement(info.pattern[0]);
                e["file"] = info.panel.filePath ?? "";
                e["rgba"] = C(info.color[0]);
                d["panel"] = e;
            }
        }

        /// <summary>The same, kept for undo (only what object.set can put back).</summary>
        private static void ItemSnapshot(OCIItem it, Dictionary<string, object> d)
        {
            var info = it.itemInfo;
            d["patterns"] = Enumerable.Range(0, 3).Select(i =>
            {
                var p = info.pattern[i];
                var e = Placement(p);
                e["index"] = i;
                e["key"] = p.key;
                e["file"] = p.filePath ?? "";
                return (object)e;
            }).ToList();
            d["lineColor"] = C(info.lineColor);
            d["lineWidth"] = (double)info.lineWidth;
            d["ignoreLights"] = (double)info.lightCancel;
            d["jiggle"] = info.enableDynamicBone;
            if (it.checkPanel) d["panel"] = new Dictionary<string, object> { { "file", info.panel.filePath ?? "" }, { "keep", true } };
        }

        private static void ItemApply(OCIItem it, Dictionary<string, object> item)
        {
            var info = it.itemInfo;
            var pat = item.GetObject("pattern");
            if (pat != null) ApplyPattern(it, pat.GetInt("index"), pat, false);
            foreach (var o in item.GetList("patterns")) // a full restore
                if (o is Dictionary<string, object> pd) ApplyPattern(it, pd.GetInt("index"), pd, true);
            if (item.Has("lineColor")) it.SetLineColor(ToColor(item.GetList("lineColor"), info.lineColor));
            if (item.Has("lineWidth")) it.SetLineWidth(Mathf.Clamp(item.GetFloat("lineWidth"), 0f, 2f));
            if (item.Has("ignoreLights")) it.SetLightCancel(Mathf.Clamp01(item.GetFloat("ignoreLights")));
            if (item.Has("jiggle") && it.itemInfo.enableDynamicBone != item.GetBool("jiggle")) it.ActiveDynamicBone(item.GetBool("jiggle"));
            var panel = item.GetObject("panel");
            if (panel != null && it.checkPanel)
            {
                if (panel.Has("file"))
                {
                    string want = panel.GetString("file") ?? "";
                    if (panel.GetBool("keep"))
                    {
                        if (want != (info.panel.filePath ?? "")) it.SetMainTex(want);
                    }
                    else
                    {
                        string f = want.Length == 0 ? "" : SafePicture(want) ?? throw new BridgeException("That picture isn't in UserData/bg");
                        it.SetMainTex(f);
                    }
                }
                ApplyPlacement(it, 0, panel);
            }
        }

        private static void ApplyPattern(OCIItem it, int i, Dictionary<string, object> pd, bool restore)
        {
            if (i < 0 || i > 2) return;
            var p = it.itemInfo.pattern[i];
            if (it.itemComponent != null)
            {
                if (pd.Has("pick"))
                {
                    int key = pd.GetInt("pick");
                    if (key > 0 && PatternList().All(x => x.index != key)) throw new BridgeException("That pattern isn't in Studio's list");
                    it.SetPatternTex(i, key);
                }
                else if (restore)
                {
                    string file = pd.GetString("file") ?? "";
                    int key = pd.GetInt("key");
                    if (file != (p.filePath ?? "") || key != p.key)
                    {
                        if (file.Length == 0) it.SetPatternTex(i, key);
                        else
                        {
                            string name = Path.GetFileName(file);
                            var own = PatternList().FirstOrDefault(x => string.IsNullOrEmpty(x.assetBundle) && x.assetName == name);
                            if (own != null) it.SetPatternTex(i, own.index);
                            else it.SetPatternTex(i, UserData.Path + "pattern/" + name);
                        }
                    }
                }
            }
            ApplyPlacement(it, i, pd);
        }

        private static void ApplyPlacement(OCIItem it, int i, Dictionary<string, object> pd)
        {
            if (pd.Has("repeat")) it.SetPatternClamp(i, !pd.GetBool("repeat"));
            var off = pd.GetList("offset");
            if (off.Count > 0 && off[0] != null) it.SetPatternUT(i, Mathf.Clamp(F(off[0]), -1f, 1f));
            if (off.Count > 1 && off[1] != null) it.SetPatternVT(i, Mathf.Clamp(F(off[1]), -1f, 1f));
            var size = pd.GetList("size");
            if (size.Count > 0 && size[0] != null) it.SetPatternUS(i, Mathf.Clamp(F(size[0]), 0.01f, 20f));
            if (size.Count > 1 && size[1] != null) it.SetPatternVS(i, Mathf.Clamp(F(size[1]), 0.01f, 20f));
            if (pd.Has("rot")) it.SetPatternRot(i, Mathf.Clamp(pd.GetFloat("rot"), -1f, 1f));
        }

        // ---- the lists

        private static List<PatternSelectInfo> PatternList()
        {
            var studio = Singleton<Studio.Studio>.Instance ?? throw new BridgeException("Studio is still starting");
            return studio.patternSelectListCtrl?.lstSelectInfo ?? new List<PatternSelectInfo>();
        }

        private static object Patterns()
        {
            string thumbs = Path.GetFullPath(UserData.Path + "pattern_thumb");
            var list = PatternList().Select(p =>
            {
                bool own = string.IsNullOrEmpty(p.assetBundle);
                var e = new Dictionary<string, object> { { "key", p.index }, { "name", p.name ?? "" }, { "own", own } };
                if (own) e["thumbFile"] = Path.Combine(thumbs, p.assetName ?? "");
                string en = own ? null : Translation.Get(p.name, false, "Pattern");
                if (en != null && en != p.name) e["nameEn"] = en;
                return (object)e;
            }).ToList();
            return new Dictionary<string, object> { { "patterns", list } };
        }

        private static readonly Dictionary<int, string> ThumbCache = new Dictionary<int, string>();

        private static object PatternThumbs(List<object> keys)
        {
            var list = PatternList();
            var outp = new Dictionary<string, object>();
            foreach (var k in keys.Take(80))
            {
                int key = Convert.ToInt32(k, CultureInfo.InvariantCulture);
                if (!ThumbCache.TryGetValue(key, out var url))
                {
                    var p = list.FirstOrDefault(x => x.index == key);
                    if (p == null || string.IsNullOrEmpty(p.assetBundle)) continue;
                    try
                    {
                        var tex = CommonLib.LoadAsset<Texture2D>(p.assetBundle, p.assetName, false, string.Empty);
                        url = tex != null ? MeImpl.Thumb(tex, 64) : null;
                    }
                    catch (Exception e)
                    {
                        StudioBridgePlugin.Logger.LogDebug("pattern thumb " + key + ": " + e.Message);
                        url = null;
                    }
                    ThumbCache[key] = url;
                }
                if (url != null) outp[key.ToString(CultureInfo.InvariantCulture)] = url;
            }
            return new Dictionary<string, object> { { "thumbs", outp } };
        }

        private static string PictureDir() => Path.GetFullPath(UserData.Create(BackgroundList.dirName));

        private static IEnumerable<string> PictureFiles() =>
            Directory.GetFiles(PictureDir(), "*.png").Select(Path.GetFileName).OrderBy(f => f, StringComparer.OrdinalIgnoreCase);

        private static string SafePicture(string file)
        {
            string name = Path.GetFileName(file ?? "");
            return PictureFiles().FirstOrDefault(f => string.Equals(f, name, StringComparison.OrdinalIgnoreCase));
        }

        private static object Pictures() =>
            new Dictionary<string, object> { { "folder", PictureDir() }, { "files", PictureFiles().Take(2000).Select(f => (object)f).ToList() } };
    }
}
