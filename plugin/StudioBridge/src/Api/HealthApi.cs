using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using BepInEx.Logging;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Scene health: what in the open scene is missing or costs more than it should. health.scan returns a few
    /// numbers and a list of checks, each naming the objects involved; the app fixes them with the usual commands
    /// (scene.select, scene.setVisible, object.set, object.delete) and scans again.
    /// Missing mods come from Sideloader's own warnings, heard while the scene (and its characters) loaded.
    /// </summary>
    internal sealed class HealthApi : MonoBehaviour
    {
        /// <summary>Items at least this many vertices count as heavy.</summary>
        private const int HeavyVerts = 250000;

        /// <summary>Texture files this wide or tall (or more) count as oversized.</summary>
        private const int BigTexture = 4096;

        private static double _fps = -1;

        public static void Register(CommandRouter r)
        {
            r.Add("health.scan", a => Scan());
            if (!BepInEx.Logging.Logger.Listeners.Contains(Listener)) BepInEx.Logging.Logger.Listeners.Add(Listener);
        }

        private void Update()
        {
            float dt = Time.unscaledDeltaTime;
            if (dt <= 0f || dt > 1f) return;
            double f = 1.0 / dt;
            _fps = _fps < 0 ? f : _fps * 0.95 + f * 0.05;
        }

        // -------------------------------------------------------------------------------------------------------
        // Missing mods (Sideloader's warnings while a scene or card loads)
        // -------------------------------------------------------------------------------------------------------

        private static readonly MissingListener Listener = new MissingListener();
        /// <summary>Above 0 while cards are read for a list (not loaded into the scene): their warnings aren't the scene's.</summary>
        internal static int Quiet;
        // key ("guid:…" or "name:…") → the mod as Sideloader named it
        private sealed class Heard
        {
            public string Guid, Name, Website;
            public string Label => Name == null || string.Equals(Name, Guid, StringComparison.OrdinalIgnoreCase) ? Guid ?? Name : Guid == null ? Name : Name + " (" + Guid + ")";
        }
        private static readonly Dictionary<string, Heard> Missing = new Dictionary<string, Heard>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, Heard> Outdated = new Dictionary<string, Heard>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, string> UnknownIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        // Sideloader logs each missing mod twice, a line with its name and one with its GUID: the second of the pair
        // joins the first instead of being listed again.
        private static Heard _lastName;
        private static string _lastGuid;
        private static bool _lastOutdated;

        /// <summary>A new scene, or one starting to load: what went missing before belongs to the old one.</summary>
        internal static void SceneReset()
        {
            lock (Missing)
            {
                Missing.Clear();
                Outdated.Clear();
                UnknownIds.Clear();
                _lastName = null;
                _lastGuid = null;
            }
        }

        /// <summary>The missing (or outdated) mods heard since the scene loaded: {guid, name, website}.</summary>
        internal static List<object> MissingMods(bool outdated)
        {
            lock (Missing)
                return (outdated ? Outdated : Missing).Values
                    .OrderBy(h => h.Name ?? h.Guid, StringComparer.OrdinalIgnoreCase)
                    .Select(h => (object)new Dictionary<string, object> { { "guid", h.Guid }, { "name", h.Name }, { "website", h.Website } })
                    .ToList();
        }

        private static string Clean(string s)
        {
            s = (s ?? "").Trim().TrimEnd('.');
            return s.Length > 200 ? s.Substring(0, 200) + "…" : s;
        }

        /// <summary>"Missing zipmod! Some items are missing! - Name : website"</summary>
        private static void HeardName(bool outdated, string text)
        {
            string name = Clean(text), website = null;
            int sep = name.IndexOf(" : ", StringComparison.Ordinal);
            if (sep > 0)
            {
                website = name.Substring(sep + 3).Trim();
                name = name.Substring(0, sep).Trim();
            }
            if (name.Length == 0) return;
            if (string.IsNullOrEmpty(website)) website = null;
            lock (Missing)
            {
                var d = outdated ? Outdated : Missing;
                if (_lastGuid != null && _lastOutdated == outdated && d.TryGetValue("guid:" + _lastGuid, out var g))
                {
                    g.Name = name;
                    g.Website = g.Website ?? website;
                    _lastGuid = null;
                    return;
                }
                var h = new Heard { Name = name, Website = website };
                d["name:" + name] = h;
                _lastName = h;
                _lastOutdated = outdated;
            }
        }

        /// <summary>"[UAR] WARNING! Missing mod detected! [guid]"</summary>
        private static void HeardGuid(bool outdated, string text)
        {
            string guid = text;
            int end = guid.IndexOf(']');
            if (end >= 0) guid = guid.Substring(0, end);
            guid = Clean(guid);
            if (guid.Length == 0) return;
            lock (Missing)
            {
                var d = outdated ? Outdated : Missing;
                if (_lastName != null && _lastOutdated == outdated)
                {
                    d.Remove("name:" + _lastName.Name);
                    _lastName.Guid = guid;
                    d["guid:" + guid] = _lastName;
                    _lastName = null;
                    return;
                }
                if (d.ContainsKey("guid:" + guid)) return; // a mod already listed (warned about again) starts no pair
                d["guid:" + guid] = new Heard { Guid = guid };
                _lastGuid = guid;
                _lastOutdated = outdated;
            }
        }

        private sealed class MissingListener : ILogListener
        {
            private const string MissingNew = "Missing zipmod! Some items are missing! - ";
            private const string OutdatedNew = "Outdated zipmod! Some items are missing! - ";
            private const string MissingOld = "Missing mod detected! [";
            private const string OutdatedOld = "Outdated mod detected! [";
            private const string NoMatch = "failed, no match found for ID ";

            public void LogEvent(object sender, LogEventArgs e)
            {
                try
                {
                    if (Quiet > 0 || (e.Level & (LogLevel.Warning | LogLevel.Message | LogLevel.Error)) == 0) return;
                    var s = e.Data as string ?? e.Data?.ToString();
                    if (string.IsNullOrEmpty(s) || s.IndexOf("zipmod", StringComparison.Ordinal) < 0 && s.IndexOf("[UAR]", StringComparison.Ordinal) < 0 && s.IndexOf("mod detected", StringComparison.Ordinal) < 0) return;
                    int i;
                    if ((i = s.IndexOf(MissingNew, StringComparison.Ordinal)) >= 0) HeardName(false, s.Substring(i + MissingNew.Length));
                    else if ((i = s.IndexOf(OutdatedNew, StringComparison.Ordinal)) >= 0) HeardName(true, s.Substring(i + OutdatedNew.Length));
                    else if ((i = s.IndexOf(MissingOld, StringComparison.Ordinal)) >= 0) HeardGuid(false, s.Substring(i + MissingOld.Length));
                    else if ((i = s.IndexOf(OutdatedOld, StringComparison.Ordinal)) >= 0) HeardGuid(true, s.Substring(i + OutdatedOld.Length));
                    else if ((i = s.IndexOf(NoMatch, StringComparison.Ordinal)) >= 0)
                    {
                        // "[UAR] Compatibility resolving (Studio Item) failed, no match found for ID 12 …"
                        int a = s.IndexOf('('), b = a >= 0 ? s.IndexOf(')', a) : -1;
                        string what = a >= 0 && b > a ? s.Substring(a + 1, b - a - 1).Replace("Studio ", "") : "Item";
                        string label = Clean(what + " " + s.Substring(i + NoMatch.Length));
                        lock (Missing) UnknownIds[label] = label;
                    }
                }
                catch { }
            }

            public void Dispose() { }
        }

        // -------------------------------------------------------------------------------------------------------
        // The scan
        // -------------------------------------------------------------------------------------------------------

        private static readonly string[] TexProps =
        {
            "_MainTex", "_BumpMap", "_BumpMap2", "_NormalMap", "_NormalMapDetail", "_DetailMask", "_LineMask", "_AlphaMask",
            "_ColorMask", "_overtex1", "_overtex2", "_overtex3", "_expression", "_AnotherRamp", "_liquidmask", "_Texture2",
            "_Texture3", "_EmissionMap", "_MetallicGlossMap", "_SpecGlossMap", "_OcclusionMap", "_ParallaxMap",
            "_DetailAlbedoMap", "_DetailNormalMap", "_DetailGlossMap", "_GlassRamp", "_RampTex", "_PatternMask1",
            "_PatternMask2", "_PatternMask3", "_HairGloss", "_LightMap", "_Ramp", "_MatCap", "_Cube",
        };

        /// <summary>Rough memory a texture takes on the graphics card, in bytes.</summary>
        private static long TexBytes(Texture t)
        {
            double bpp = 4;
            bool mips = false;
            if (t is Texture2D t2)
            {
                mips = t2.mipmapCount > 1;
                switch (t2.format)
                {
                    case TextureFormat.DXT1: case TextureFormat.ETC_RGB4: case TextureFormat.ETC2_RGB: bpp = 0.5; break;
                    case TextureFormat.DXT5: case TextureFormat.BC7: case TextureFormat.ETC2_RGBA8: bpp = 1; break;
                    case TextureFormat.Alpha8: case TextureFormat.R8: bpp = 1; break;
                    case TextureFormat.RGB24: bpp = 3; break;
                    case TextureFormat.RGBAHalf: bpp = 8; break;
                    case TextureFormat.RGBAFloat: bpp = 16; break;
                }
            }
            else if (t is Cubemap) bpp = 4 * 6;
            double b = (double)t.width * t.height * bpp;
            if (mips) b *= 4.0 / 3.0;
            return (long)b;
        }

        private sealed class ObjCost
        {
            public int Verts;
            public readonly List<Texture> Big = new List<Texture>();
        }

        /// <summary>Renderers belonging to this object (not to objects parented under it).</summary>
        private static void Walk(Transform t, HashSet<Transform> otherRoots, ObjCost cost, Dictionary<int, Texture> allTex)
        {
            foreach (var r in t.GetComponents<Renderer>())
            {
                Mesh mesh = null;
                if (r is SkinnedMeshRenderer sk) mesh = sk.sharedMesh;
                else if (r is MeshRenderer)
                {
                    var mf = r.GetComponent<MeshFilter>();
                    mesh = mf != null ? mf.sharedMesh : null;
                }
                if (mesh != null) cost.Verts += mesh.vertexCount;
                foreach (var m in r.sharedMaterials)
                {
                    if (m == null) continue;
                    foreach (var p in TexProps)
                    {
                        if (!m.HasProperty(p)) continue;
                        Texture tex;
                        try { tex = m.GetTexture(p); } catch { continue; }
                        if (tex == null) continue;
                        int key = tex.GetInstanceID();
                        allTex[key] = tex;
                        // texture files only: the game builds characters' skin and face into render textures at
                        // the size its settings ask for, which isn't something to fix here
                        if (!(tex is RenderTexture) && Mathf.Max(tex.width, tex.height) >= BigTexture && !cost.Big.Contains(tex)) cost.Big.Add(tex);
                    }
                }
            }
            for (int i = 0; i < t.childCount; i++)
            {
                var c = t.GetChild(i);
                if (otherRoots.Contains(c)) continue;
                Walk(c, otherRoots, cost, allTex);
            }
        }

        private static Transform Root(ObjectCtrlInfo oci)
        {
            if (oci is OCIChar ch) return ch.charInfo != null ? ch.charInfo.transform : null;
            if (oci is OCIItem it) return it.objectItem != null ? it.objectItem.transform : null;
            if (oci is OCIFolder f) return f.objectItem != null ? f.objectItem.transform : null;
            if (oci is OCILight l) return l.objectLight != null ? l.objectLight.transform : null;
            return oci?.guideObject != null ? oci.guideObject.transformTarget : null;
        }

        private static bool ShownInTree(ObjectCtrlInfo oci)
        {
            for (var n = oci.treeNodeObject; n != null; n = n.parent)
                if (!n.visible) return false;
            return true;
        }

        private static Dictionary<string, object> Obj(ObjectCtrlInfo oci, string note = null)
        {
            var d = new Dictionary<string, object> { { "id", oci.objectInfo.dicKey }, { "name", SceneApi.DisplayName(oci) }, { "type", SceneApi.TypeName(oci) } };
            if (note != null) d["note"] = note;
            return d;
        }

        private static string Mb(long bytes) => bytes >= 1024L * 1024 * 1024 ? (bytes / (1024.0 * 1024 * 1024)).ToString("0.0") + " GB" : Math.Max(1, (int)Math.Round(bytes / (1024.0 * 1024))) + " MB";

        private static Dictionary<string, object> Check(string id, string level, List<object> objects = null, List<object> names = null, Dictionary<string, object> extra = null)
        {
            var d = new Dictionary<string, object> { { "id", id }, { "level", (objects?.Count ?? 0) + (names?.Count ?? 0) == 0 ? "ok" : level } };
            if (objects != null) d["objects"] = objects;
            if (names != null) d["names"] = names;
            if (extra != null) foreach (var kv in extra) d[kv.Key] = kv.Value;
            return d;
        }

        private static object Scan()
        {
            var studio = Singleton<Studio.Studio>.Instance ?? throw new BridgeException("Studio is still starting");
            var ocis = studio.dicObjectCtrl.Values.Where(o => o?.objectInfo != null).ToList();

            var roots = new Dictionary<ObjectCtrlInfo, Transform>();
            foreach (var o in ocis)
            {
                Transform t = null;
                try { t = Root(o); } catch { }
                if (t != null) roots[o] = t;
            }
            var rootSet = new HashSet<Transform>(roots.Values);

            var allTex = new Dictionary<int, Texture>();
            var costs = new Dictionary<ObjectCtrlInfo, ObjCost>();
            long verts = 0;
            foreach (var o in ocis)
            {
                if (!(o is OCIChar || o is OCIItem) || !roots.TryGetValue(o, out var t)) continue;
                var c = new ObjCost();
                try { Walk(t, rootSet, c, allTex); } catch { }
                costs[o] = c;
                verts += c.Verts;
            }
            long texBytes = allTex.Values.Sum(t => TexBytes(t));

            var checks = new List<object>();
            // one check that trips over an odd object doesn't take the others with it
            void Add(string id, Func<Dictionary<string, object>> make)
            {
                try { checks.Add(make()); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("Scene check " + id + ": " + e.Message); }
            }

            // missing mods
            List<object> missing, outdated, unknown;
            lock (Missing)
            {
                List<object> Labels(IEnumerable<string> l) => l.Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(v => v, StringComparer.OrdinalIgnoreCase).Cast<object>().ToList();
                missing = Labels(Missing.Values.Select(h => h.Label));
                outdated = Labels(Outdated.Values.Select(h => h.Label));
                unknown = Labels(UnknownIds.Values);
            }
            checks.Add(Check("missingMods", "warn", names: missing));
            checks.Add(Check("outdatedMods", "warn", names: outdated));
            checks.Add(Check("unknownItems", "warn", names: unknown));

            // hidden characters: Studio only hides their meshes; physics, animation and IK keep running.
            // "show": the node to show (the character, or the folder that hides it)
            Add("hiddenChars", () => Check("hiddenChars", "warn", ocis.Where(o => o is OCIChar && !ShownInTree(o)).Select(o =>
            {
                TreeNodeObject top = null;
                for (var n = o.treeNodeObject; n != null; n = n.parent)
                    if (!n.visible) top = n;
                var d = Obj(o);
                if (top != null && top != o.treeNodeObject && studio.dicInfo.TryGetValue(top, out var by) && by?.objectInfo != null)
                {
                    d["show"] = by.objectInfo.dicKey;
                    d["note"] = "Hidden with " + SceneApi.DisplayName(by);
                }
                return (object)d;
            }).ToList()));

            // lights
            var pointShadows = new List<object>();
            var darkLights = new List<object>();
            int lights = 0, shadowLights = 0;
            foreach (var o in ocis.OfType<OCILight>())
            {
                try
                {
                    lights++;
                    var info = o.objectInfo as OILightInfo;
                    if (info == null || !info.enable) continue;
                    if (info.shadow) shadowLights++;
                    // a light the timeline fades up from 0 is doing its job
                    if (info.intensity <= 0.01f) { if (!TimelineApi.Animated(o)) darkLights.Add(Obj(o)); }
                    else if (info.shadow && o.light != null && o.lightType == LightType.Point) pointShadows.Add(Obj(o));
                }
                catch { }
            }
            checks.Add(Check("pointShadows", "warn", pointShadows));
            checks.Add(Check("darkLights", "info", darkLights));

            // oversized textures
            Add("bigTextures", () =>
            {
                var big = new List<object>();
                foreach (var kv in costs.Where(kv => kv.Value.Big.Count > 0).OrderByDescending(kv => kv.Value.Big.Sum(t => TexBytes(t))))
                {
                    var largest = kv.Value.Big.OrderByDescending(t => t.width * t.height).First();
                    string note = kv.Value.Big.Count == 1
                        ? largest.width + "×" + largest.height + ", " + Mb(TexBytes(largest))
                        : kv.Value.Big.Count + " textures up to " + largest.width + "×" + largest.height + ", " + Mb(kv.Value.Big.Sum(t => TexBytes(t)));
                    big.Add(Obj(kv.Key, note));
                }
                return Check("bigTextures", "info", big);
            });

            // heavy items
            Add("heavyItems", () => Check("heavyItems", "info", costs.Where(kv => kv.Key is OCIItem && kv.Value.Verts >= HeavyVerts && ShownInTree(kv.Key))
                .OrderByDescending(kv => kv.Value.Verts)
                .Select(kv => (object)Obj(kv.Key, (kv.Value.Verts / 1000) + "k vertices"))
                .ToList()));

            // exact duplicates: same item, same look, same parent, same place — the copies draw twice and flicker.
            // Animated items are left out: they may only meet where the playhead is now.
            Add("duplicates", () =>
            {
                var dupes = new List<object>();
                var candidates = ocis.OfType<OCIItem>().Where(i => i.itemInfo != null && i.guideObject != null && !TimelineApi.Animated(i));
                foreach (var g in candidates.GroupBy(DupKey).Where(g => g.Count() > 1))
                {
                    var keep = g.OrderByDescending(i => i.treeNodeObject != null ? i.treeNodeObject.child.Count : 0).ThenBy(i => i.objectInfo.dicKey).First();
                    foreach (var i in g)
                        if (i != keep && (i.treeNodeObject == null || i.treeNodeObject.child.Count == 0))
                            dupes.Add(Obj(i, "Same as " + SceneApi.DisplayName(keep)));
                }
                return Check("duplicates", "warn", dupes);
            });

            return new Dictionary<string, object>
            {
                { "stats", new Dictionary<string, object>
                    {
                        { "fps", _fps < 0 ? (object)null : Math.Round(_fps) },
                        { "characters", ocis.Count(o => o is OCIChar) },
                        { "items", ocis.Count(o => o is OCIItem) },
                        { "lights", lights },
                        { "shadowLights", shadowLights },
                        { "vertices", verts },
                        { "textureMB", Math.Round(texBytes / (1024.0 * 1024)) },
                    }
                },
                { "checks", checks },
            };
        }

        private static string DupKey(OCIItem i)
        {
            var ca = i.guideObject.changeAmount;
            string V(Vector3 v) => Math.Round(v.x, 3) + "," + Math.Round(v.y, 3) + "," + Math.Round(v.z, 3);
            int parent = i.parentInfo?.objectInfo != null ? i.parentInfo.objectInfo.dicKey : -1;
            var info = i.itemInfo;
            var look = new StringBuilder();
            if (info.color != null) foreach (var c in info.color) look.Append(ColorUtility.ToHtmlStringRGBA(c)).Append(',');
            look.Append(Math.Round(info.alpha, 3)).Append(',').Append(ColorUtility.ToHtmlStringRGBA(info.emissionColor)).Append(',').Append(Math.Round(info.emissionPower, 3));
            if (info.pattern != null)
                foreach (var pt in info.pattern)
                    if (pt != null) look.Append('|').Append(pt.key).Append(',').Append(pt.clamp).Append(',').Append(pt.uv).Append(',').Append(pt.rot);
            if (info.panel != null) look.Append('|').Append(info.panel.filePath);
            if (info.enableFK && info.bones != null) foreach (var b in info.bones.OrderBy(b => b.Key, StringComparer.Ordinal)) look.Append('|').Append(b.Key).Append(V(b.Value.changeAmount.rot));
            look.Append('|').Append(i.treeNodeObject == null || i.treeNodeObject.visible);
            return info.group + "/" + info.category + "/" + info.no + "|" + parent + "|" + V(ca.pos) + "|" + V(ca.rot) + "|" + V(ca.scale) + "|" + look;
        }
    }
}
