using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using BepInEx.Bootstrap;
using Studio;
using StudioEX.Bridge.Net;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The mods the open scene uses, as it is now: Studio items and their patterns, the map, characters' animations,
    /// the scene's filter, ramp and music, and every character's face, body, hair and each outfit's clothes, makeup
    /// and accessories — each matched to its zipmod through Sideloader's own lookups (name, version, author, website).
    /// Mods the scene needed but that aren't installed come from what Sideloader reported while it loaded
    /// (<see cref="HealthApi"/>). Sharing a scene (Move or share) writes this list into the zip.
    /// </summary>
    internal static class ModsApi
    {
        public static void Register(CommandRouter r)
        {
            r.Add("mods.used", a => Used());
            // which of these mods are installed (a shared scene's list, before it's opened)
            r.Add("mods.have", a => Have(a.GetList("guids").Select(x => x as string).Where(x => !string.IsNullOrEmpty(x)).ToList()));
        }

        private static bool? _available;
        internal static bool Available
        {
            get
            {
                if (_available == null)
                    _available = Chainloader.PluginInfos.Values.Any(p => p.Metadata.GUID.IndexOf("sideloader", StringComparison.OrdinalIgnoreCase) >= 0);
                return _available.Value;
            }
        }

        private static object Used()
        {
            var studio = Singleton<Studio.Studio>.Instance ?? throw new BridgeException("Studio is still starting");
            var used = Available ? UsedImpl(studio) : new Dictionary<string, Use>();
            var mods = used.Values
                .OrderBy(u => u.Name ?? u.Guid, StringComparer.OrdinalIgnoreCase)
                .Select(u => (object)new Dictionary<string, object>
                {
                    { "guid", u.Guid },
                    { "name", u.Name },
                    { "version", u.Version },
                    { "author", u.Author },
                    { "website", u.Website },
                    { "file", u.File },
                    { "uses", u.Where.Select(kv => (object)new Dictionary<string, object>
                        {
                            { "id", kv.Key.Id },
                            { "name", kv.Key.Name },
                            { "parts", Parts(kv.Value) },
                        }).ToList() },
                })
                .ToList();
            return new Dictionary<string, object>
            {
                { "sideloader", Available },
                { "mods", mods },
                { "missing", HealthApi.MissingMods(false) },
                { "outdated", HealthApi.MissingMods(true) },
            };
        }

        /// <summary>"Top (outfit 1)", "Top (outfit 2)", "Top (outfit 3)" → "Top (outfits 1–3)".</summary>
        private static List<object> Parts(IEnumerable<string> parts)
        {
            var byName = new Dictionary<string, HashSet<int>>(StringComparer.OrdinalIgnoreCase);
            var order = new List<string>();
            foreach (var p in parts)
            {
                string name = p;
                int n = -1;
                int i = p.LastIndexOf(" (outfit ", StringComparison.Ordinal);
                if (i > 0 && p.EndsWith(")") && int.TryParse(p.Substring(i + 9, p.Length - i - 10), out var num)) { name = p.Substring(0, i); n = num; }
                if (!byName.TryGetValue(name, out var set)) { byName[name] = set = new HashSet<int>(); order.Add(name); }
                if (n >= 0) set.Add(n);
            }
            return order.OrderBy(x => x, StringComparer.OrdinalIgnoreCase).Select(name =>
            {
                var set = byName[name];
                if (set.Count == 0) return (object)name;
                var runs = new List<string>();
                int start = -1, prev = -1;
                foreach (int v in set.OrderBy(x => x).Concat(new[] { int.MinValue }))
                {
                    if (start >= 0 && v == prev + 1) { prev = v; continue; }
                    if (start >= 0) runs.Add(start == prev ? start.ToString() : start + (prev == start + 1 ? ", " : "–") + prev);
                    start = prev = v;
                }
                return (object)(name + " (outfit" + (set.Count > 1 ? "s " : " ") + string.Join(", ", runs.ToArray()) + ")");
            }).ToList();
        }

        private static object Have(List<string> guids)
        {
            if (!Available) return new Dictionary<string, object>();
            return HaveImpl(guids);
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static object HaveImpl(List<string> guids)
        {
            var d = new Dictionary<string, object>();
            foreach (var g in guids.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                var m = Sideloader.Sideloader.GetManifest(g);
                d[g] = m == null ? null : (m.Version ?? ""); // null: not installed
            }
            return d;
        }

        // ---------------------------------------------------------------------------------------------------------

        private sealed class Where : IEquatable<Where>
        {
            public int Id;
            public string Name;
            public bool Equals(Where o) => o != null && o.Id == Id && o.Name == Name;
            public override bool Equals(object o) => Equals(o as Where);
            public override int GetHashCode() => Id * 31 + (Name?.GetHashCode() ?? 0);
        }

        private sealed class Use
        {
            public string Guid, Name, Version, Author, Website, File;
            public readonly Dictionary<Where, HashSet<string>> Where = new Dictionary<Where, HashSet<string>>();
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static Dictionary<string, Use> UsedImpl(Studio.Studio studio)
        {
            var used = new Dictionary<string, Use>(StringComparer.OrdinalIgnoreCase);
            void Add(string guid, string name, string author, string website, Where where, string part)
            {
                if (string.IsNullOrEmpty(guid)) return;
                if (!used.TryGetValue(guid, out var u))
                {
                    u = new Use { Guid = guid, Name = name, Author = author, Website = website };
                    var m = Sideloader.Sideloader.GetManifest(guid);
                    if (m != null)
                    {
                        u.Name = string.IsNullOrEmpty(m.Name) ? u.Name : m.Name;
                        u.Version = m.Version;
                        u.Author = string.IsNullOrEmpty(m.Author) ? u.Author : m.Author;
                        u.Website = string.IsNullOrEmpty(m.Website) ? u.Website : m.Website;
                    }
                    u.File = ZipFile(guid);
                    used[guid] = u;
                }
                if (!u.Where.TryGetValue(where, out var parts)) u.Where[where] = parts = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (!string.IsNullOrEmpty(part)) parts.Add(part);
            }
            void Studio(int slot, bool item, int group, int category, Where where, string part)
            {
                if (slot < Sideloader.AutoResolver.UniversalAutoResolver.BaseSlotID) return;
                var infos = Sideloader.AutoResolver.UniversalAutoResolver.GetStudioResolveInfos(slot, item);
                if (infos == null) return;
                var list = infos.ToList();
                var hit = item ? list.FirstOrDefault(i => i.Group == group && i.Category == category) ?? list.FirstOrDefault() : list.FirstOrDefault();
                if (hit != null) Add(hit.GUID, hit.Name, hit.Author, hit.Website, where, part);
            }
            void Chara(ChaListDefine.CategoryNo cat, int slot, Where where, string part)
            {
                if (slot < Sideloader.AutoResolver.UniversalAutoResolver.BaseSlotID) return;
                var ri = Sideloader.AutoResolver.UniversalAutoResolver.TryGetResolutionInfo(cat, slot);
                if (ri != null) Add(ri.GUID, ri.Name, ri.Author, ri.Website, where, part);
            }

            var scene = new Where { Id = -1, Name = "The scene" };
            Try(() => Studio(studio.sceneInfo.map, false, 0, 0, scene, "Map"));
            Try(() => Studio(studio.sceneInfo.aceNo, false, 0, 0, scene, "Filter"));
            Try(() =>
            {
                if (studio.sceneInfo.rampG < Sideloader.AutoResolver.UniversalAutoResolver.BaseSlotID) return;
                var ramp = Sideloader.AutoResolver.UniversalAutoResolver.TryGetResolutionInfo("Ramp", studio.sceneInfo.rampG);
                if (ramp != null) Add(ramp.GUID, ramp.Name, ramp.Author, ramp.Website, scene, "Ramp");
            });
            Try(() => Studio(studio.bgmCtrl.no, false, 0, 0, scene, "Music"));

            foreach (var oci in studio.dicObjectCtrl.Values)
            {
                if (oci?.objectInfo == null) continue;
                var where = new Where { Id = oci.objectInfo.dicKey, Name = SceneApi.DisplayName(oci) };
                if (oci is OCIItem it && it.itemInfo != null)
                {
                    var info = it.itemInfo;
                    Try(() => Studio(info.no, true, info.group, info.category, where, "Item"));
                    if (info.pattern != null)
                        foreach (var p in info.pattern)
                            if (p != null) Try(() => Chara(ChaListDefine.CategoryNo.mt_pattern, p.key, where, "Pattern"));
                }
                else if (oci is OCIChar ch)
                {
                    Try(() => Studio(ch.oiCharInfo.animeInfo.no, false, 0, 0, where, "Animation"));
                    if (ch.charInfo?.chaFile != null) Try(() => Character(ch.charInfo.chaFile, (cat, slot, part) => Chara(cat, slot, where, part)));
                }
            }
            return used;
        }

        /// <summary>
        /// The loaded zipmod's file, relative to the game's mods folder. One kept somewhere else is only its name: the
        /// list is shared, and a full path can carry the Windows user's name.
        /// </summary>
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static string ZipFile(string guid)
        {
            try
            {
                var archives = typeof(Sideloader.Sideloader).GetField("ZipArchives", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)?.GetValue(null) as IDictionary;
                if (archives == null || !archives.Contains(guid) || !(archives[guid] is string file) || file.Length == 0) return null;
                var mods = System.IO.Path.GetFullPath(System.IO.Path.Combine(BepInEx.Paths.GameRootPath, "mods")).TrimEnd('\\', '/') + "\\";
                var full = System.IO.Path.GetFullPath(file);
                return full.StartsWith(mods, StringComparison.OrdinalIgnoreCase) ? full.Substring(mods.Length) : System.IO.Path.GetFileName(full);
            }
            catch { return null; }
        }

        private static void Try(Action a)
        {
            try { a(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("mods.used: " + e.Message); }
        }

        // ---------------------------------------------------------------------------------------------------------
        // A character's parts: Sideloader's own map of them (StructReference, internal) — the same walk it makes to
        // save which mods a card uses.

        private static IDictionary _face, _body, _hair, _makeup, _clothes, _accessory;
        private static FieldInfo _catField;
        private static PropertyInfo _getter;

        private static IDictionary Map(Type t, string name) => t.GetProperty(name, BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)?.GetValue(null, null) as IDictionary;

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static bool Maps()
        {
            if (_face != null) return true;
            var t = typeof(Sideloader.Sideloader).Assembly.GetType("Sideloader.AutoResolver.StructReference");
            if (t == null) return false;
            _face = Map(t, "ChaFileFaceProperties");
            _body = Map(t, "ChaFileBodyProperties");
            _hair = Map(t, "ChaFileHairProperties");
            _makeup = Map(t, "ChaFileMakeupProperties");
            _clothes = Map(t, "ChaFileClothesProperties");
            _accessory = Map(t, "ChaFileAccessoryPartsInfoProperties");
            return _face != null;
        }

        private static void Walk(IDictionary map, object obj, string where, Action<ChaListDefine.CategoryNo, int, string> found, Func<ChaListDefine.CategoryNo, bool> wanted = null)
        {
            if (map == null || obj == null) return;
            foreach (DictionaryEntry e in map)
            {
                if (_catField == null) _catField = e.Key.GetType().GetField("Category", BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance);
                if (_getter == null) _getter = e.Value.GetType().GetProperty("GetMethod", BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance);
                var cat = (ChaListDefine.CategoryNo)_catField.GetValue(e.Key);
                if (wanted != null && !wanted(cat)) continue;
                var get = _getter.GetValue(e.Value, null) as Delegate;
                if (get == null) continue;
                int slot;
                try { slot = (int)get.DynamicInvoke(obj); }
                catch { continue; }
                found(cat, slot, where ?? Part(cat));
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void Character(ChaFile file, Action<ChaListDefine.CategoryNo, int, string> found)
        {
            if (!Maps()) return;
            Walk(_face, file.custom.face, null, found);
            Walk(_body, file.custom.body, null, found);
            Walk(_hair, file.custom.hair, null, found);
            for (int i = 0; i < file.coordinate.Length; i++)
            {
                var c = file.coordinate[i];
                if (c == null) continue;
                string outfit = file.coordinate.Length > 1 ? " (outfit " + (i + 1) + ")" : "";
                Walk(_clothes, c.clothes, null, (cat, slot, part) => found(cat, slot, part + outfit));
                Walk(_makeup, c.makeup, null, (cat, slot, part) => found(cat, slot, part + outfit));
                if (c.accessory?.parts == null) continue;
                foreach (var p in c.accessory.parts)
                    if (p != null && p.type != 120) // 120: no accessory in that slot
                        Walk(_accessory, p, "Accessory" + outfit, found, cat => (int)cat == p.type);
            }
        }

        /// <summary>A part of a character in words, from its list's category ("co_top" → "Top").</summary>
        private static string Part(ChaListDefine.CategoryNo cat)
        {
            string n = cat.ToString();
            switch (n)
            {
                case "co_top": return "Top";
                case "co_bot": return "Bottom";
                case "co_bra": return "Bra";
                case "co_shorts": return "Underwear";
                case "co_gloves": return "Gloves";
                case "co_panst": return "Pantyhose";
                case "co_socks": return "Socks";
                case "co_shoes": return "Shoes";
                case "bo_head": return "Head";
                case "bo_hair_b": case "bo_hair_f": case "bo_hair_s": case "bo_hair_o": return "Hair";
                case "mt_pattern": return "Pattern";
            }
            if (n.StartsWith("cpo_")) return "Top";
            if (n.StartsWith("ao_")) return "Accessory";
            if (n.StartsWith("mt_")) return "Skin and makeup";
            if (n.StartsWith("bo_")) return "Body";
            return n;
        }
    }
}
