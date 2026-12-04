using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using HarmonyLib;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// Studio's own sounds as timeline clips: its music (BGM), ambient sounds (ENV) and character voices, loaded from
    /// the game's files. A clip names one as "studio:bgm:3", "studio:env:5" or "studio:voice:group:category:no".
    /// </summary>
    internal static class AudioStudio
    {
        private static Info I => Info.Instance;

        private static Info.LoadCommonInfo Find(string key, out string kind)
        {
            kind = null;
            var p = (key ?? "").Split(':');
            if (p.Length < 3 || p[0] != "studio") return null;
            kind = p[1];
            int N(int i) => i < p.Length && int.TryParse(p[i], NumberStyles.Integer, CultureInfo.InvariantCulture, out var v) ? v : -1;
            if (kind == "bgm") return I.dicBGMLoadInfo.TryGetValue(N(2), out var b) ? b : null;
            if (kind == "env") return I.dicENVLoadInfo.TryGetValue(N(2), out var e) ? e : null;
            if (kind == "voice" && I.dicVoiceLoadInfo.TryGetValue(N(2), out var g) && g.TryGetValue(N(3), out var c) && c.TryGetValue(N(4), out var v2)) return v2;
            return null;
        }

        /// <summary>The name Studio shows for one of its sounds (null if there's no such sound).</summary>
        public static string NameOf(string key) => Find(key, out _)?.name;

        /// <summary>One of Studio's sounds, loaded from the game's files (throws when it can't be).</summary>
        public static AudioClip Load(string key)
        {
            var info = Find(key, out var kind) ?? throw new BridgeException("Studio doesn't have that sound (" + key + ")");
            AudioClip clip = null;
            try { clip = CommonLib.LoadAsset<AudioClip>(info.bundlePath, info.fileName, false, info.manifest); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Studio sound " + key + ": " + e.Message); }
            if (clip == null) throw new BridgeException("Couldn't load Studio's sound “" + info.name + "”");
            // compressed in the game's files: decoded into memory so it can be drawn, analysed and put in renders
            if (clip.loadState != AudioDataLoadState.Loaded) clip.LoadAudioData();
            return clip;
        }

        /// <summary>args: {kind: "bgm"|"env"|"voice", group?, category?} — what Studio has, by number and name.</summary>
        public static object List(Dictionary<string, object> a)
        {
            string kind = a.GetString("kind") ?? "bgm";
            if (kind == "bgm" || kind == "env")
            {
                var d = kind == "bgm" ? I.dicBGMLoadInfo : I.dicENVLoadInfo;
                return d.OrderBy(kv => kv.Key).Select(kv => (object)new Dictionary<string, object> { { "key", "studio:" + kind + ":" + kv.Key }, { "no", kv.Key }, { "name", kv.Value.name } }).ToList();
            }
            if (kind != "voice") throw new BridgeException("Unknown kind: " + kind);
            if (!a.Has("group"))
            {
                // the voice groups (one per personality and a few more) and their categories, with how many in each
                return I.dicVoiceGroupCategory.OrderBy(kv => kv.Key).Select(kv => (object)new Dictionary<string, object>
                {
                    { "group", kv.Key }, { "name", kv.Value.name },
                    { "categories", kv.Value.dicCategory.OrderBy(c => c.Key).Select(c => (object)new Dictionary<string, object>
                        {
                            { "category", c.Key }, { "name", c.Value },
                            { "count", I.dicVoiceLoadInfo.TryGetValue(kv.Key, out var g) && g.TryGetValue(c.Key, out var cat) ? cat.Count : 0 },
                        }).ToList() },
                }).ToList();
            }
            int gi = a.GetInt("group"), ci = a.GetInt("category");
            if (!I.dicVoiceLoadInfo.TryGetValue(gi, out var grp) || !grp.TryGetValue(ci, out var items)) return new List<object>();
            return items.OrderBy(kv => kv.Key).Select(kv => (object)new Dictionary<string, object> { { "key", "studio:voice:" + gi + ":" + ci + ":" + kv.Key }, { "no", kv.Key }, { "name", kv.Value.name } }).ToList();
        }

        /// <summary>What Studio's own players hold now: its music and ambient sound (playing or set), the outside sound, each character's voice list.</summary>
        public sealed class Now
        {
            public string Bgm, Env, Outside;
            public bool BgmPlays, EnvPlays, OutsidePlays;
            public List<KeyValuePair<OCIChar, List<string>>> Voices = new List<KeyValuePair<OCIChar, List<string>>>();
        }

        public static Now Current()
        {
            var s = Singleton<Studio.Studio>.Instance;
            var n = new Now();
            try
            {
                if (s.bgmCtrl != null && I.dicBGMLoadInfo.ContainsKey(s.bgmCtrl.no)) { n.Bgm = "studio:bgm:" + s.bgmCtrl.no; n.BgmPlays = s.bgmCtrl.play; }
                if (s.envCtrl != null && I.dicENVLoadInfo.ContainsKey(s.envCtrl.no)) { n.Env = "studio:env:" + s.envCtrl.no; n.EnvPlays = s.envCtrl.play; }
                if (s.outsideSoundCtrl != null && !string.IsNullOrEmpty(s.outsideSoundCtrl.fileName)) { n.Outside = s.outsideSoundCtrl.fileName; n.OutsidePlays = s.outsideSoundCtrl.play; }
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("Studio's sound players: " + e.Message); }
            foreach (var ch in s.dicObjectCtrl.Values.OfType<OCIChar>())
            {
                var list = ch.voiceCtrl?.list;
                if (list == null || list.Count == 0) continue;
                n.Voices.Add(new KeyValuePair<OCIChar, List<string>>(ch, list.Select(v => "studio:voice:" + v.group + ":" + v.category + ":" + v.no).ToList()));
            }
            return n;
        }

        /// <summary>Studio's own players stop (their sound now plays from the timeline instead).</summary>
        public static void StopStudio(Now n)
        {
            var s = Singleton<Studio.Studio>.Instance;
            try
            {
                if (n.Bgm != null && s.bgmCtrl.play) s.bgmCtrl.Stop();
                if (n.Env != null && s.envCtrl.play) s.envCtrl.Stop();
                if (n.Outside != null && s.outsideSoundCtrl.play) s.outsideSoundCtrl.Stop();
                foreach (var v in n.Voices) v.Key.StopVoice();
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("Stopping Studio's sound: " + e.Message); }
        }

        /// <summary>The pitch Studio plays a character's voice at.</summary>
        public static float PitchOf(OCIChar ch)
        {
            try { return Mathf.Clamp(Convert.ToSingle(AccessTools.Property(typeof(VoiceCtrl), "pitch").GetValue(ch.voiceCtrl, null)), 0.5f, 2f); }
            catch { return 1f; }
        }
    }
}
