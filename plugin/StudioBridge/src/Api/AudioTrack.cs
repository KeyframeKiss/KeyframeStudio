using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using ExtensibleSaveFormat;
using KKAPI.Studio.SaveLoad;
using KKAPI.Utilities;
using Studio;
using StudioEX.Bridge.Net;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// The scene's audio clips (dialogue, music, effects, Studio's own sounds) that play in sync with Timeline: each on
    /// its own AudioSource following the playhead (play/pause/seek/loops, drift corrected), its loudness set sample by
    /// sample by a small filter (volume, boost, fades, keys, group level, ducking under voices, distance from the camera
    /// when it follows something). The atmosphere's sounds (rain, wind, fire, steam) are made as they play. Renders get
    /// the same mix from <see cref="AudioMixer"/>, with where things were as the camera saw them during the render.
    /// Files live in UserData/audio like Studio's outside sound; the clips and the mix are saved with the scene.
    /// Commands without an "id" act on the first clip, so a scene with one clip works as it always did.
    /// </summary>
    internal sealed class AudioTrack : MonoBehaviour
    {
        private sealed class Clip
        {
            public ClipState S = new ClipState();
            public AudioClip Audio;
            public GameObject Go;
            public AudioSource Src;
            public KfGain Gain;
            public KfFx Fx;
            /// <summary>Played last frame (so its effects may ring on); its file ran out and it now only rings, silent.</summary>
            public bool Ringing, Draining;
            public float[] Mono, Talk;
            public int Rate, Channels;
            /// <summary>Its samples can be read (Studio's compressed sounds sometimes can't): drawn, analysed, rendered.</summary>
            public bool Readable;
            public AudioAnalysis.Beats Beats;
            public Transform FollowT;
            public int FollowOf = -2;
            public string FollowBone;
        }

        /// <summary>Sets a clip's loudness sample by sample (above 1 too, which an AudioSource's volume can't), easing between frames.</summary>
        internal sealed class KfGain : MonoBehaviour
        {
            public volatile float Target;
            /// <summary>Jump straight to the target (a restart that must not let a bit of the file through).</summary>
            public volatile bool Snap;
            private float _cur;
            private void OnAudioFilterRead(float[] data, int channels)
            {
                float to = Target;
                if (Snap) { Snap = false; _cur = to; }
                int frames = data.Length / Math.Max(1, channels);
                float step = frames > 0 ? (to - _cur) / frames : 0f;
                for (int f = 0, i = 0; f < frames; f++)
                {
                    _cur += step;
                    for (int c = 0; c < channels; c++, i++) data[i] *= _cur;
                }
                _cur = to;
            }
        }

        /// <summary>A clip's own sound effect, then the scene's space, sample by sample after its gain (the same code as renders).</summary>
        internal sealed class KfFx : MonoBehaviour
        {
            public volatile FxChoice Own, Space;
            /// <summary>Set before it starts playing again: what rang before belongs to another moment.</summary>
            public volatile bool ResetNext;
            private readonly FxDsp _own = new FxDsp(), _space = new FxDsp();
            private int _rate = 48000;
            private void Update() => _rate = AudioSettings.outputSampleRate > 0 ? AudioSettings.outputSampleRate : 48000;
            private void OnAudioFilterRead(float[] data, int channels)
            {
                if (ResetNext) { ResetNext = false; _own.Reset(); _space.Reset(); }
                int frames = data.Length / Math.Max(1, channels);
                _own.Process(data, 0, frames, channels, _rate, Own);
                _space.Process(data, 0, frames, channels, _rate, Space);
            }
        }

        /// <summary>The air's sounds while the timeline plays (or while listening to them).</summary>
        internal sealed class KfAir : MonoBehaviour
        {
            public volatile AirParams P = new AirParams();
            public volatile MixState Mix = new MixState();
            public volatile float Level;
            /// <summary>The scene's space, when it's on for the air.</summary>
            public volatile FxChoice Space;
            private readonly FxDsp _fx = new FxDsp();
            private readonly AirSynth _synth = new AirSynth(0x51C0FFEEu);
            private AirParams _last = new AirParams();
            private int _rate = 48000;
            private AudioSource _src;
            private void Update()
            {
                _rate = AudioSettings.outputSampleRate > 0 ? AudioSettings.outputSampleRate : 48000;
                // another output device (headphones plugged in): Unity stops every source; this one carries on
                if (_src == null) _src = GetComponent<AudioSource>();
                if (_src != null && !_src.isPlaying && Level > 0f) _src.Play();
            }
            private void OnAudioFilterRead(float[] data, int channels)
            {
                var p = P;
                int frames = data.Length / Math.Max(1, channels);
                _synth.Render(data, 0, frames, channels, _rate, _last, p, Level, Mix);
                _fx.Process(data, 0, frames, channels, _rate, Space);
                _last = p;
            }
        }

        private static AudioTrack _i;
        private static readonly List<Clip> Clips = new List<Clip>();
        private static MixState Mix = new MixState();
        private static KfAir _air;
        private static bool _airListen;

        /// <summary>The WAV files the scene's clips play (for a scene package; Studio's own sounds are in every game).</summary>
        internal static List<string> UsedFiles() => Clips.Where(c => !c.S.IsStudio).Select(c => Path.Combine(AudioDir, c.S.File)).Distinct().ToList();
        private static int _nextId = 1;
        /// <summary>The clip playing on its own (Listen), not following the timeline.</summary>
        private static Clip _preview;

        private static string AudioDir => Path.GetFullPath(UserData.Create("audio"));

        /// <summary>This PC's output delay (ms): while the timeline plays, clips play this much early so what you hear lines
        /// up with the picture (Bluetooth headphones are heard late). Not used for renders, which mix the audio exactly.</summary>
        public static BepInEx.Configuration.ConfigEntry<int> OutputDelay;
        private static float Lead => OutputDelay == null ? 0f : Mathf.Clamp(OutputDelay.Value, 0, 2000) / 1000f;

        /// <summary>Set while a render runs: no clip plays (the audio is mixed into the video afterwards), and where
        /// things are is noted every frame for that mix.</summary>
        public static bool Silenced;

        private void Awake()
        {
            _i = this;
            var go = new GameObject("KF Air");
            go.transform.SetParent(transform, false);
            var src = go.AddComponent<AudioSource>();
            int rate = AudioSettings.outputSampleRate > 0 ? AudioSettings.outputSampleRate : 48000;
            src.clip = AudioClip.Create("kf-air", rate, 2, rate, false); // silence, looped: the filter fills it
            src.loop = true;
            src.playOnAwake = false;
            src.spatialBlend = 0f;
            _air = go.AddComponent<KfAir>();
            src.Play();
        }

        public static void Register(CommandRouter r)
        {
            if (TimelineApi.Available)
            {
                try { RegisterTracks(); }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("The sound space can't be animated (Timeline): " + e.Message); }
            }
            r.Add("audio.effects", a => FxRecipe.All.Select(x => (object)new Dictionary<string, object> { { "id", x.Id }, { "name", x.Name } }).ToList());
            r.Add("audio.files", a => Files());
            r.Add("audio.get", a => Get());
            // a new clip, on top of the ones there
            r.Add("audio.add", a => Undoable("Add audio", null, () =>
            {
                var c = Add(a.GetString("file") ?? a.GetString("path"), a.GetFloat("offset", 0f));
                if (a.ContainsKey("values") && a["values"] is Dictionary<string, object> v) c.S.Read(v);
                return Changed(c.S.Id);
            }));
            // swap a clip's file (id; or the first clip, adding one when there is none) — keeps where it starts unless given
            r.Add("audio.load", a => Undoable("Replace audio", null, () =>
            {
                var path = a.GetString("file") ?? a.GetString("path");
                var c = a.Has("id") ? Find(a) : Clips.FirstOrDefault();
                if (c == null) Add(path, a.GetFloat("offset", 0f));
                else Replace(c, path, a.Has("offset") ? a.GetFloat("offset") : c.S.Offset);
                return Changed();
            }));
            r.Add("audio.set", a =>
            {
                var c = Find(a);
                var keys = a.Keys.Where(k => k != "id").OrderBy(k => k, StringComparer.Ordinal).ToArray();
                return Undoable("Audio", "set|" + c.S.Id + "|" + string.Join(",", keys), () => { c.S.Read(a); return Changed(); });
            });
            r.Add("audio.setDelay", a =>
            {
                if (OutputDelay != null) OutputDelay.Value = Mathf.Clamp(a.GetInt("ms"), 0, 2000);
                return Get();
            });
            r.Add("audio.remove", a => Undoable("Remove audio", null, () => { Remove(Find(a)); return Changed(); }));
            r.Add("audio.clear", a => Undoable("Remove all audio", null, () => { Clear(); return Changed(); }));
            r.Add("audio.split", Split);
            r.Add("audio.duplicate", a => Undoable("Duplicate audio", null, () =>
            {
                var c = Find(a);
                var s = c.S.Copy();
                s.Offset = a.Has("offset") ? a.GetFloat("offset") : c.S.Offset + c.S.Span;
                var n = Create(c.S.File, _nextId++, Clips.IndexOf(c) + 1);
                s.Id = n.S.Id;
                n.S = s;
                return Changed(n.S.Id);
            }));
            r.Add("audio.crossfade", Crossfade);
            r.Add("audio.mix", a =>
            {
                var keys = a.Keys.OrderBy(k => k, StringComparer.Ordinal).ToArray();
                return Undoable("Audio mix", "mix|" + string.Join(",", keys), () => { Mix.Read(a); return Changed(); });
            });
            r.Add("audio.normalize", Normalize);
            r.Add("audio.beats", Beats);
            // listen to one clip by itself: on (from a time in the clip) / off; it stops at the end or when the timeline plays
            r.Add("audio.preview", a =>
            {
                bool on = a.GetBool("on", _preview == null);
                if (_preview != null) { _preview.Src.Stop(); _preview = null; }
                if (on)
                {
                    var c = Find(a);
                    _preview = c;
                    c.Src.pitch = c.S.Speed;
                    c.Src.panStereo = c.S.Pan;
                    c.Src.loop = false;
                    // "from" is seconds into the file; it plays only the part between the trims
                    c.Src.time = Mathf.Clamp(a.GetFloat("from", c.S.TrimIn), c.S.TrimIn, c.Audio.length - c.S.TrimOut - 0.01f);
                    c.Gain.Target = PreviewGain(c);
                    SetFx(c);
                    c.Fx.ResetNext = true;
                    c.Src.Play();
                }
                return Get();
            });
            // the air's sounds while the timeline is stopped (they play with it anyway)
            r.Add("audio.airListen", a => { _airListen = a.GetBool("on", !_airListen); return Get(); });
            r.Add("audio.peaks", a => Peaks(Find(a), Mathf.Clamp(a.GetInt("perSecond", 100), 10, 400)));
            r.Add("audio.envelope", a => Envelope(Find(a), Mathf.Clamp(a.GetInt("rate", 30), 5, 120)));
            r.Add("audio.spectrum", a => Spectrum(Find(a), Mathf.Clamp(a.GetInt("rate", 60), 10, 120)));
            r.Add("audio.studioList", AudioStudio.List);
            r.Add("audio.addStudio", a => Undoable("Add Studio sound", null, () => Changed(AddStudio(a.GetString("key"), a.GetFloat("offset", 0f), a.GetInt("follow", -1)).S.Id)));
            r.Add("audio.fromStudio", FromStudio);
            // the mix as the render would make it, saved as a WAV: {start?, end?, levels?} → its path (and, for tests,
            // the loudness every tenth of a second)
            r.Add("audio.exportMix", a =>
            {
                float start = Mathf.Max(0f, a.GetFloat("start", 0f)), end = a.Has("end") ? a.GetFloat("end") : TimelineApi.Duration();
                if (end - start < 0.05f) throw new BridgeException("Nothing to save: the range is empty");
                if (end - start > 600f) throw new BridgeException("That's over ten minutes: save it in parts");
                var notes = new List<string>();
                var job = ForRender(start, end, notes, false);
                var samples = AudioMixer.Render(job);
                var dir = Path.Combine(UserData.Path, "StudioEX/audio-mix");
                Directory.CreateDirectory(dir);
                var file = Path.GetFullPath(Path.Combine(dir, "Mix " + DateTime.Now.ToString("yyyy-MM-dd HH-mm-ss", CultureInfo.InvariantCulture) + ".wav"));
                AudioMixer.WriteWav(file, samples);
                var d = new Dictionary<string, object> { { "path", file }, { "folder", Path.GetFullPath(dir) }, { "seconds", (double)(end - start) }, { "notes", notes.Cast<object>().ToList() } };
                float peak = 0f;
                for (int i = 0; i < samples.Length; i++) peak = Mathf.Max(peak, Mathf.Abs(samples[i]));
                d["peak"] = Math.Round(peak, 4);
                if (a.GetBool("levels"))
                {
                    int win = AudioMixer.Rate / 10;
                    var lv = new List<object>();
                    for (int f0 = 0; f0 + win <= samples.Length / 2; f0 += win)
                    {
                        double s = 0;
                        for (int f = f0; f < f0 + win; f++) s += samples[f * 2] * samples[f * 2] + samples[f * 2 + 1] * samples[f * 2 + 1];
                        lv.Add(Math.Round(Math.Sqrt(s / (2 * win)), 4));
                    }
                    d["levels"] = lv;
                }
                return d;
            });
            // listen to one of Studio's sounds before adding it (null / none: stop)
            r.Add("audio.studioPreview", a =>
            {
                var src = _i.GetComponent<AudioSource>() ?? _i.gameObject.AddComponent<AudioSource>();
                src.Stop();
                src.playOnAwake = false;
                src.spatialBlend = 0f;
                string key = a.GetString("key");
                if (string.IsNullOrEmpty(key)) return false;
                src.clip = AudioStudio.Load(key);
                src.volume = Mathf.Clamp01(Mix.Master);
                src.Play();
                return true;
            });
            // tests: what's playing and how loud, the air now
            r.Add("audio.probe", a =>
            {
                var air = AirNow();
                return new Dictionary<string, object>
                {
                    { "gains", Clips.ToDictionary(c => c.S.Id.ToString(CultureInfo.InvariantCulture), c => (object)(double)c.Gain.Target) },
                    { "playing", Clips.Where(c => c.Src.isPlaying).Select(c => (object)c.S.Id).ToList() },
                    { "voice", (double)AudioMixer.VoiceAt(Clips.Where(c => !c.S.Muted).Select(c => new KeyValuePair<ClipState, float[]>(c.S, c.Talk)), TimelineApi.PlaybackTime()) },
                    { "air", new Dictionary<string, object> { { "rain", (double)air.Rain }, { "wind", (double)air.Wind }, { "fire", (double)(air.FireL + air.FireR) }, { "steam", (double)(air.SteamL + air.SteamR) } } },
                    { "airLevel", (double)(_air != null ? _air.Level : 0f) },
                    { "readable", Clips.ToDictionary(c => c.S.Id.ToString(CultureInfo.InvariantCulture), c => (object)c.Readable) },
                };
            });
            try { RegisterSceneData(); }
            catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Audio won't be saved with scenes (KKAPI): " + e.Message); }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void RegisterSceneData() => StudioSaveLoadApi.RegisterExtraBehaviour<AudioSceneData>(StudioBridgePlugin.GUID + ".audio");

        /// <summary>Tells the app the clips changed (whoever changed them: a template, a script, a scene load); returns them.</summary>
        private static object Changed(int added = 0)
        {
            var d = Get();
            if (added != 0) d["added"] = added;
            StudioBridgePlugin.Instance?.Broadcast("audio.changed", null);
            return d;
        }

        /// <summary>The clip named by "id", or the first one.</summary>
        private static Clip Find(Dictionary<string, object> a)
        {
            if (a.Has("id"))
            {
                int id = a.GetInt("id");
                return Clips.FirstOrDefault(c => c.S.Id == id) ?? throw new BridgeException("That audio clip is gone");
            }
            return Clips.FirstOrDefault() ?? throw new BridgeException("Add some audio first");
        }

        private static object Files()
        {
            var dir = AudioDir;
            return Directory.Exists(dir)
                ? Directory.GetFiles(dir, "*.wav").OrderBy(f => f).Select(f => (object)new Dictionary<string, object> { { "file", Path.GetFileName(f) }, { "size", new FileInfo(f).Length } }).ToList()
                : new List<object>();
        }

        private static Dictionary<string, object> Info(Clip c)
        {
            var d = c.S.Wire();
            d["playing"] = c.Src.isPlaying;
            d["readable"] = c.Readable;
            if (c.S.IsStudio) d["studioName"] = AudioStudio.NameOf(c.S.File) ?? "";
            if (c.S.Follow >= 0) d["followName"] = SceneApi.FindOci(c.S.Follow)?.treeNodeObject?.textName ?? "";
            return d;
        }

        /// <summary>Every clip and the mix, plus the first clip's values at the top level (what single-clip callers read).</summary>
        private static Dictionary<string, object> Get()
        {
            var first = Clips.FirstOrDefault();
            var d = first != null ? Info(first) : new Dictionary<string, object> { { "file", null }, { "offset", 0d }, { "volume", 1d }, { "muted", false }, { "duration", 0d }, { "playing", false } };
            d["loaded"] = first != null;
            d["clips"] = Clips.Select(c => (object)Info(c)).ToList();
            d["mix"] = Mix.Wire();
            d["airListen"] = _airListen;
            d["previewing"] = _preview != null;
            d["previewId"] = _preview?.S.Id ?? 0;
            d["previewAt"] = _preview != null ? (double)_preview.Src.time : 0d;
            d["outputDelay"] = OutputDelay?.Value ?? 0;
            // Unity's own mixer buffer, for the app's hint (heard this much later even on wired headphones)
            AudioSettings.GetDSPBufferSize(out int len, out int count);
            d["mixerDelay"] = AudioSettings.outputSampleRate > 0 ? Math.Round(1000.0 * len * count / AudioSettings.outputSampleRate) : 0d;
            return d;
        }

        // ---------------- loading clips ----------------

        private static bool SameFile(string a, string b)
        {
            var fa = new FileInfo(a);
            var fb = new FileInfo(b);
            if (fa.Length != fb.Length) return false;
            using (var x = System.IO.File.OpenRead(a))
            using (var y = System.IO.File.OpenRead(b))
            {
                var ba = new byte[65536];
                var bb = new byte[65536];
                int na;
                while ((na = x.Read(ba, 0, ba.Length)) > 0)
                {
                    int nb = 0;
                    while (nb < na) { int r = y.Read(bb, nb, na - nb); if (r <= 0) return false; nb += r; }
                    for (int i = 0; i < na; i++) if (ba[i] != bb[i]) return false;
                }
            }
            return true;
        }

        /// <summary>A file in UserData/audio, or any .wav path (copied into UserData/audio so scenes can find it); returns the file name.</summary>
        private static string Resolve(string fileOrPath)
        {
            if (string.IsNullOrEmpty(fileOrPath)) throw new BridgeException("Pick an audio file");
            if (fileOrPath.StartsWith("studio:", StringComparison.Ordinal)) return fileOrPath;
            // never a network or device path (Windows would connect to the server)
            if (fileOrPath.StartsWith(@"\\", StringComparison.Ordinal) || fileOrPath.StartsWith("//", StringComparison.Ordinal)) throw new BridgeException("Pick an audio file on this PC");
            string full = Path.IsPathRooted(fileOrPath) ? Path.GetFullPath(fileOrPath) : Path.GetFullPath(Path.Combine(AudioDir, Path.GetFileName(fileOrPath)));
            if (full.StartsWith(@"\\", StringComparison.Ordinal)) throw new BridgeException("Pick an audio file on this PC");
            if (!string.Equals(Path.GetExtension(full), ".wav", StringComparison.OrdinalIgnoreCase)) throw new BridgeException("Use a .wav file (other kinds are turned into WAV by the app when you add them)");
            if (!System.IO.File.Exists(full)) throw new BridgeException("Audio file not found: " + Path.GetFileName(full));
            if (!full.StartsWith(AudioDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                // never overwrite another scene's clip that happens to have the same name: same content is reused,
                // different content gets "name (2).wav"
                string stem = Path.GetFileNameWithoutExtension(full), ext = Path.GetExtension(full);
                var dest = Path.Combine(AudioDir, stem + ext);
                for (int n = 2; System.IO.File.Exists(dest) && !SameFile(dest, full); n++)
                    dest = Path.Combine(AudioDir, stem + " (" + n + ")" + ext);
                if (!System.IO.File.Exists(dest)) System.IO.File.Copy(full, dest, false);
                full = dest;
            }
            return Path.GetFileName(full);
        }

        /// <summary>The sound itself, with its samples read (shared with any other clip already playing the same file).</summary>
        private static void Load(Clip c, string file)
        {
            var same = Clips.FirstOrDefault(o => o != c && o.S.File == file && o.Audio != null);
            if (same != null)
            {
                c.Audio = same.Audio; c.Mono = same.Mono; c.Talk = same.Talk; c.Rate = same.Rate; c.Channels = same.Channels; c.Readable = same.Readable; c.Beats = same.Beats;
            }
            else
            {
                AudioClip clip;
                if (file.StartsWith("studio:", StringComparison.Ordinal)) clip = AudioStudio.Load(file);
                else
                {
                    clip = ExternalAudioClip.Load(Path.Combine(AudioDir, file));
                    if (clip == null) throw new BridgeException("Couldn't read that WAV — use uncompressed PCM (8/16/24/32-bit)");
                    Owned.Add(clip);
                }
                c.Audio = clip;
                c.Rate = clip.frequency;
                c.Channels = Math.Max(1, clip.channels);
                c.Beats = null;
                // mono samples for the waveform, lip-sync, ducking and beats
                var data = new float[clip.samples * c.Channels];
                bool ok = false;
                try { ok = clip.GetData(data, 0); } catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("Audio samples of " + file + ": " + e.Message); }
                var mono = new float[ok ? clip.samples : 0];
                bool any = false;
                for (int i = 0; i < mono.Length; i++)
                {
                    float sum = 0f;
                    for (int ch = 0; ch < c.Channels; ch++) sum += data[i * c.Channels + ch];
                    mono[i] = sum / c.Channels;
                    if (!any && mono[i] != 0f) any = true;
                }
                c.Readable = ok && any;
                c.Mono = mono;
                c.Talk = c.Readable ? AudioAnalysis.Talk(mono, c.Rate) : new float[0];
            }
            c.Src.clip = c.Audio;
            c.S.File = file;
            c.S.Length = c.Audio.length;
        }

        /// <summary>A new clip on its own source (not set up yet beyond its file), at `index` in the list (the end when -1).</summary>
        private static Clip Create(string fileOrPath, int id, int index = -1)
        {
            string file = Resolve(fileOrPath);
            var go = new GameObject("KF Audio " + id);
            go.transform.SetParent(_i.transform, false);
            var src = go.AddComponent<AudioSource>();
            src.playOnAwake = false;
            src.loop = false;
            src.spatialBlend = 0f;
            var c = new Clip { Go = go, Src = src, Gain = go.AddComponent<KfGain>() };
            c.Fx = go.AddComponent<KfFx>(); // after the gain: the filters run in this order
            c.S.Id = id;
            try { Load(c, file); }
            catch { Destroy(go); throw; }
            if (index < 0 || index > Clips.Count) Clips.Add(c);
            else Clips.Insert(index, c);
            return c;
        }

        private static Clip Add(string fileOrPath, float offset)
        {
            var c = Create(fileOrPath, _nextId++);
            c.S.Offset = offset;
            c.S.Group = ClipState.GuessGroup(c.S.Length);
            c.S.Duck = c.S.Group == "music";
            if (c.S.IsStudio) c.S.Name = AudioStudio.NameOf(c.S.File) ?? "";
            return c;
        }

        private static void Replace(Clip c, string fileOrPath, float offset)
        {
            string file = Resolve(fileOrPath);
            if (_preview == c) _preview = null;
            c.Src.Stop();
            var old = c.Audio;
            Load(c, file);
            Release(old, c);
            c.S.Offset = offset;
            c.S.TrimIn = c.S.TrimOut = c.S.Phase = 0f; // another file: its own length
            c.S.Read(new Dictionary<string, object>()); // fades kept within the new length
        }

        /// <summary>A WAV's sound goes from memory once no clip plays it (Studio's own belong to the game: never destroyed).</summary>
        private static void Release(AudioClip a, Clip except)
        {
            if (a == null || Clips.Any(o => o != except && o.Audio == a)) return;
            if (Owned.Remove(a)) Destroy(a);
        }

        /// <summary>The sounds we made from WAV files (ours to destroy).</summary>
        private static readonly HashSet<AudioClip> Owned = new HashSet<AudioClip>();

        private static void Remove(Clip c)
        {
            if (_preview == c) _preview = null;
            c.Src.Stop();
            Clips.Remove(c);
            Release(c.Audio, c);
            Destroy(c.Go);
        }

        public static void Clear()
        {
            if (_i == null) return;
            foreach (var c in Clips.ToList()) Remove(c);
            _preview = null;
        }

        /// <summary>Another scene: no clips, the mix as new, nothing being listened to.</summary>
        public static void SceneReset()
        {
            Clear();
            Mix = new MixState();
            _airListen = false;
            PlaceTrace.Clear();
            AirTrace.Clear();
            SpaceTrace.Clear();
            Changed();
        }

        // ---------------- undo: the clips and the mix as they were ----------------

        private sealed class Snapshot
        {
            public List<ClipState> Clips;
            public MixState Mix;
        }

        private static Snapshot Take() => new Snapshot { Clips = Clips.Select(c => c.S.Copy()).ToList(), Mix = Mix.Copy() };

        private static void Put(Snapshot s)
        {
            if (_preview != null) { _preview.Src.Stop(); _preview = null; }
            var keep = new List<Clip>();
            foreach (var st in s.Clips)
            {
                var c = Clips.FirstOrDefault(x => x.S.Id == st.Id);
                try
                {
                    if (c == null) { c = Create(st.File, st.Id); Clips.Remove(c); _nextId = Math.Max(_nextId, st.Id + 1); }
                    else if (c.S.File != st.File) { var old = c.Audio; Load(c, st.File); Release(old, c); }
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Undo: audio “" + st.File + "” couldn't be loaded again: " + e.Message); continue; }
                float len = c.S.Length;
                c.S = st.Copy();
                c.S.Length = len;
                keep.Add(c);
            }
            foreach (var c in Clips.Where(c => !keep.Contains(c)).ToList()) Remove(c);
            Clips.Clear();
            Clips.AddRange(keep);
            Mix = s.Mix.Copy();
            Changed();
        }

        private sealed class AudioUndo : IUndoEntry
        {
            private readonly Snapshot _s;
            private readonly string _key;
            public AudioUndo(Snapshot s, string label, string key) { _s = s; Label = label; _key = key; }
            public string Label { get; }
            public bool Absorbs(IUndoEntry newer) => _key != null && newer is AudioUndo n && n._key == _key;
            public IUndoEntry Restore()
            {
                var now = Take();
                Put(_s);
                return new AudioUndo(now, Label, _key == null ? null : _key + "|undo");
            }
        }

        /// <summary>A change as one undo step (`key`: repeated changes of the same thing, like a slider drag, are one step).</summary>
        private static object Undoable(string label, string key, Func<object> change)
        {
            var before = Take();
            var r = change();
            UndoStack.Push(new AudioUndo(before, label, key));
            return r;
        }

        // ---------------- editing ----------------

        /// <summary>args: {id, at} — two clips from one, at timeline time `at` (each keeps its side's fades and keys).</summary>
        private static object Split(Dictionary<string, object> a) => Undoable("Split audio", null, () =>
        {
            var c = Find(a);
            var s = c.S;
            float at = a.Has("at") ? a.GetFloat("at") : TimelineApi.PlaybackTime();
            float local = at - s.Offset;
            if (local <= 0.02f || local >= s.Span - 0.02f) throw new BridgeException("Put the playhead inside the clip to split it there");
            var first = s.Copy();
            var second = s.Copy();
            second.Offset = at;
            if (s.Loops)
            {
                first.LoopFor = local;
                second.LoopFor = s.LoopFor - local;
                second.Phase = s.FileAt(local) - s.TrimIn;
            }
            else
            {
                float ft = s.FileAt(local);
                first.TrimOut = s.Length - ft;
                second.TrimIn = ft;
            }
            first.FadeOut = 0f;
            second.FadeIn = 0f;
            if (s.Keys.Count > 0)
            {
                float v = s.KeyAt(local);
                first.Keys = s.Keys.Where(k => k.x < local).Concat(new[] { new Vector2(local, v) }).ToList();
                second.Keys = new[] { new Vector2(0f, v) }.Concat(s.Keys.Where(k => k.x > local).Select(k => new Vector2(k.x - local, k.y))).ToList();
            }
            var n = Create(s.File, _nextId++, Clips.IndexOf(c) + 1);
            second.Id = n.S.Id;
            n.S = second;
            c.S = first;
            return Changed(n.S.Id);
        });

        /// <summary>args: {id} — fades this clip out while the next one that starts during it fades in, over their overlap.</summary>
        private static object Crossfade(Dictionary<string, object> a)
        {
            var c = Find(a);
            float end = c.S.Offset + c.S.Span;
            var next = Clips.Where(o => o != c && o.S.Offset > c.S.Offset + 0.01f && o.S.Offset < end - 0.01f).OrderBy(o => o.S.Offset).FirstOrDefault();
            if (next == null) throw new BridgeException("No other clip starts while this one plays — overlap them first, then crossfade");
            float overlap = Mathf.Min(end - next.S.Offset, next.S.Span);
            return Undoable("Crossfade", null, () =>
            {
                c.S.FadeOut = overlap;
                next.S.FadeIn = overlap;
                return Changed();
            });
        }

        /// <summary>args: {ids?, target? (dB)} — each clip's boost set so they sound about as loud as each other.</summary>
        private static object Normalize(Dictionary<string, object> a)
        {
            var ids = a.GetList("ids").Select(o => Convert.ToInt32(o, CultureInfo.InvariantCulture)).ToList();
            float target = a.Has("target") ? Mathf.Clamp(a.GetFloat("target"), -40f, -6f) : -20f;
            var which = Clips.Where(c => (ids.Count == 0 || ids.Contains(c.S.Id)) && c.Readable).ToList();
            if (which.Count == 0) throw new BridgeException("No clip to even out (Studio's own sounds can't be measured)");
            return Undoable("Even out loudness", null, () =>
            {
                foreach (var c in which)
                {
                    float l = AudioAnalysis.Loudness(c.Mono, c.Rate);
                    if (l < -90f) continue;
                    float boost = Mathf.Pow(10f, (target - l) / 20f);
                    float peak = AudioAnalysis.Peak(c.Mono);
                    if (peak > 0f) boost = Mathf.Min(boost, 1.25f / peak); // the limiter takes the rest in renders
                    c.S.Boost = Mathf.Clamp(boost, 0.05f, 8f);
                }
                return Changed();
            });
        }

        /// <summary>args: {id} — where the clip's hits and beats land on the timeline (loops repeat them), and its tempo.</summary>
        private static object Beats(Dictionary<string, object> a)
        {
            var c = Find(a);
            if (!c.Readable) throw new BridgeException("This clip's sound can't be read, so its beats can't be found");
            if (c.Beats == null)
            {
                c.Beats = AudioAnalysis.Find(c.Mono, c.Rate);
                foreach (var o in Clips) if (o.Audio == c.Audio) o.Beats = c.Beats;
            }
            var s = c.S;
            List<object> Place(List<float> fileTimes)
            {
                var o = new List<object>();
                float r = s.Region;
                foreach (var ft in fileTimes)
                {
                    float p = ft - s.TrimIn;
                    if (p < 0f || p > r) continue;
                    if (!s.Loops)
                    {
                        float local = p / s.Speed;
                        if (local <= s.Span) o.Add(Math.Round(s.Offset + local, 4));
                        continue;
                    }
                    float first = ((p - s.Phase) % r + r) % r / s.Speed;
                    for (float local = first; local < s.Span && o.Count < 20000; local += r / s.Speed) o.Add(Math.Round(s.Offset + local, 4));
                }
                o.Sort((x, y) => ((double)x).CompareTo((double)y));
                return o;
            }
            return new Dictionary<string, object>
            {
                { "id", s.Id }, { "bpm", Math.Round(c.Beats.Bpm, 2) }, { "confidence", Math.Round(c.Beats.Confidence, 3) },
                { "beats", Place(c.Beats.Grid) }, { "onsets", Place(c.Beats.Onsets) },
            };
        }

        // ---------------- Studio's own sounds ----------------

        private static Clip AddStudio(string key, float offset, int follow)
        {
            if (string.IsNullOrEmpty(key) || !key.StartsWith("studio:", StringComparison.Ordinal)) throw new BridgeException("Pick one of Studio's sounds");
            var c = Add(key, offset);
            var kind = key.Split(':')[1];
            c.S.Group = kind == "bgm" ? "music" : kind == "env" ? "effects" : "voice";
            c.S.Duck = kind == "bgm";
            if (follow >= 0 && SceneApi.FindOci(follow) is OCIChar ch)
            {
                c.S.Follow = follow;
                c.S.Bone = "mouth";
                if (kind == "voice") c.S.Speed = AudioStudio.PitchOf(ch);
            }
            return c;
        }

        /// <summary>
        /// args: {offset?} — what Studio's own players hold (its music and ambient sound when playing, the outside sound,
        /// each character's voice list one after another from their mouth) as timeline clips from `offset`; Studio's
        /// players stop, so nothing plays twice. One undo step.
        /// </summary>
        private static object FromStudio(Dictionary<string, object> a)
        {
            var now = AudioStudio.Current();
            float at = a.Has("offset") ? a.GetFloat("offset") : 0f;
            float duration = Mathf.Max(1f, TimelineApi.Duration());
            int n = 0;
            var notes = new List<object>();
            var r = Undoable("Studio's sound to the timeline", null, () =>
            {
                void Try(Action add, string what)
                {
                    try { add(); n++; }
                    catch (Exception e) { notes.Add(what + ": " + e.Message); }
                }
                // music and ambient sound repeat in Studio: here they loop to the end of the timeline
                if (now.Bgm != null && now.BgmPlays) Try(() => { var c = AddStudio(now.Bgm, at, -1); c.S.LoopFor = Mathf.Max(0f, duration - at); }, "Music");
                if (now.Env != null && now.EnvPlays) Try(() => { var c = AddStudio(now.Env, at, -1); c.S.LoopFor = Mathf.Max(0f, duration - at); }, "Ambient sound");
                // the outside sound's name comes from the scene: only ever a file in UserData/audio, never a path
                if (now.Outside != null && now.OutsidePlays) Try(() => { var c = Add(Path.GetFileName(now.Outside.Replace('/', '\\')), at); c.S.LoopFor = Mathf.Max(0f, duration - at); }, "Outside sound");
                foreach (var v in now.Voices)
                {
                    float t = at;
                    foreach (var key in v.Value)
                        Try(() => { var c = AddStudio(key, t, v.Key.objectInfo.dicKey); t += c.S.Span + 0.15f; }, "A voice");
                }
                if (n > 0) AudioStudio.StopStudio(now);
                return Changed();
            });
            ((Dictionary<string, object>)r)["count"] = n;
            ((Dictionary<string, object>)r)["notes"] = notes;
            return r;
        }

        // ---------------- reading the samples ----------------

        /// <summary>Peak level per bin (0..1), perSecond bins per second of audio.</summary>
        private static object Peaks(Clip c, int perSecond)
        {
            var m = c.Mono;
            int bin = Mathf.Max(1, c.Rate / perSecond);
            int n = (m.Length + bin - 1) / bin;
            var peaks = new List<object>(n);
            for (int b = 0; b < n; b++)
            {
                float p = 0f;
                for (int i = b * bin, e = Mathf.Min(m.Length, i + bin); i < e; i++) { float v = Mathf.Abs(m[i]); if (v > p) p = v; }
                peaks.Add(Math.Round(p, 3));
            }
            return new Dictionary<string, object> { { "id", c.S.Id }, { "perSecond", perSecond }, { "duration", (double)c.Audio.length }, { "offset", (double)c.S.Offset }, { "peaks", peaks }, { "readable", c.Readable } };
        }

        /// <summary>Loudness (RMS) per window, `rate` windows per second, plus the maximum (for normalizing).</summary>
        private static object Envelope(Clip c, int rate)
        {
            var m = c.Mono;
            int win = Mathf.Max(1, c.Rate / rate);
            int n = (m.Length + win - 1) / win;
            var env = new List<object>(n);
            double max = 0;
            for (int b = 0; b < n; b++)
            {
                double s = 0;
                int i0 = b * win, e = Mathf.Min(m.Length, i0 + win);
                for (int i = i0; i < e; i++) s += m[i] * m[i];
                double rms = Math.Sqrt(s / Mathf.Max(1, e - i0));
                if (rms > max) max = rms;
                env.Add(Math.Round(rms, 4));
            }
            return new Dictionary<string, object> { { "id", c.S.Id }, { "rate", rate }, { "offset", (double)c.S.Offset }, { "duration", (double)c.Audio.length }, { "max", Math.Round(max, 4) }, { "values", env } };
        }

        /// <summary>
        /// The voice's spectral envelope per window (`rate` per second), in dB at 40 points 80 Hz apart from 140 Hz:
        /// linear prediction (LPC) on the audio resampled to about 11 kHz, so the peaks are the resonances that
        /// tell vowels apart (formants), not the pitch's harmonics. Values are flat: window after window.
        /// </summary>
        private static object Spectrum(Clip c, int rate)
        {
            var m = c.Mono;
            int sr = c.Rate;
            int dec = Mathf.Max(1, Mathf.RoundToInt(sr / 11025f));
            float fs = (float)sr / dec;
            int len = m.Length / dec;
            var x = new float[len];
            for (int i = 0; i < len; i++)
            {
                float sum = 0f;
                for (int k = 0; k < dec; k++) sum += m[i * dec + k];
                x[i] = sum / dec;
            }
            const int bands = 40, order = 12;
            const float from = 100f, width = 80f;
            int win = Mathf.RoundToInt(0.03f * fs);
            int hop = Mathf.Max(1, Mathf.RoundToInt(fs / rate));
            int n = (len + hop - 1) / hop;
            var frame = new double[win];
            var r = new double[order + 1];
            var a = new double[order + 1];
            var tmp = new double[order + 1];
            var outv = new List<object>(n * bands);
            for (int w = 0; w < n; w++)
            {
                int center = w * hop + hop / 2;
                double energy = 0;
                for (int i = 0; i < win; i++)
                {
                    int j = center - win / 2 + i;
                    double v = j >= 1 && j < len ? x[j] - 0.97 * x[j - 1] : 0; // pre-emphasis
                    v *= 0.54 - 0.46 * Math.Cos(2 * Math.PI * i / (win - 1)); // Hamming
                    frame[i] = v;
                    energy += v * v;
                }
                if (energy < 1e-10)
                {
                    for (int b = 0; b < bands; b++) outv.Add(-100.0);
                    continue;
                }
                for (int k = 0; k <= order; k++)
                {
                    double s2 = 0;
                    for (int i = k; i < win; i++) s2 += frame[i] * frame[i - k];
                    r[k] = s2;
                }
                r[0] *= 1.0001; // a touch of white noise keeps Levinson stable
                Array.Clear(a, 0, a.Length);
                a[0] = 1;
                double err = r[0];
                for (int i = 1; i <= order; i++)
                {
                    double acc = r[i];
                    for (int j = 1; j < i; j++) acc += a[j] * r[i - j];
                    double k = -acc / err;
                    Array.Copy(a, tmp, a.Length);
                    for (int j = 1; j < i; j++) a[j] = tmp[j] + k * tmp[i - j];
                    a[i] = k;
                    err *= 1 - k * k;
                    if (err <= 1e-12) break;
                }
                double gain = 10 * Math.Log10(Math.Max(err, 1e-12));
                for (int b = 0; b < bands; b++)
                {
                    double om = 2 * Math.PI * (from + (b + 0.5) * width) / fs;
                    double re = 0, im = 0;
                    for (int k = 0; k <= order; k++) { re += a[k] * Math.Cos(om * k); im -= a[k] * Math.Sin(om * k); }
                    outv.Add(Math.Round(gain - 10 * Math.Log10(re * re + im * im + 1e-12), 1));
                }
            }
            return new Dictionary<string, object>
            {
                { "id", c.S.Id }, { "rate", rate }, { "offset", (double)c.S.Offset }, { "bands", bands }, { "from", (double)from }, { "width", (double)width }, { "values", outv },
            };
        }

        // ---------------- where things are ----------------

        private static Transform Listener() => Camera.main != null ? Camera.main.transform : null;

        /// <summary>Something at `pos` heard from the camera: full volume within `reach`, quieter further off; panned to its side.</summary>
        private static void Hear(Vector3 pos, float reach, Transform cam, out float gain, out float pan)
        {
            gain = 1f;
            pan = 0f;
            if (cam == null) return;
            var d = pos - cam.position;
            float dist = d.magnitude;
            reach = Mathf.Max(0.1f, reach);
            gain = dist <= reach ? 1f : Mathf.Clamp(reach / dist, 0.03f, 1f);
            if (dist < 1e-3f) return;
            var local = cam.InverseTransformDirection(d / dist);
            pan = Mathf.Clamp(local.x, -1f, 1f) * 0.85f;
            if (local.z < 0f) gain *= 0.8f; // behind the camera: a little quieter
        }

        private static Transform FollowOf(Clip c)
        {
            if (c.S.Follow < 0) return null;
            if (c.FollowOf != c.S.Follow || c.FollowBone != c.S.Bone || c.FollowT == null)
            {
                c.FollowOf = c.S.Follow;
                c.FollowBone = c.S.Bone;
                c.FollowT = AtmosObjects.PartOf(SceneApi.FindOci(c.S.Follow), c.S.Bone);
            }
            return c.FollowT;
        }

        /// <summary>(gain, pan) for a clip that follows something, as the camera hears it now.</summary>
        private static Vector2 Placed(Clip c, Transform cam)
        {
            var t = FollowOf(c);
            if (t == null) return new Vector2(1f, 0f);
            Hear(t.position, c.S.Reach, cam, out float g, out float p);
            return new Vector2(g, p);
        }

        /// <summary>The atmosphere's sound now: rain, wind and gusts, and the fire / steam around the camera on each side.</summary>
        private static AirParams AirNow()
        {
            var p = new AirParams();
            try
            {
                if (FxApi.On("weather"))
                {
                    int kind = Mathf.RoundToInt(FxApi.Val("weather", "kind"));
                    float amount = Mathf.Clamp01(FxApi.Val("weather", "amount"));
                    if (kind == 0) p.Rain = amount;
                    else if (kind == 2) p.Wind = 0.35f * amount; // dust: a dry wind
                }
                var w = Atmos.WindNow();
                p.Wind = Mathf.Max(p.Wind, Mathf.Clamp(w.magnitude / 3f, 0f, 1.6f));
                p.Gust = FxApi.On("wind") ? Mathf.Clamp01(FxApi.Val("wind", "gusts")) : 0f;
                var cam = Listener();
                foreach (var s in AtmosObjects.Sounding())
                {
                    bool fire = s.Key == "campfire", steam = s.Key == "steam" || s.Key == "fogMachine";
                    if (!fire && !steam) continue;
                    Hear(new Vector3(s.Value.x, s.Value.y, s.Value.z), 1.5f, cam, out float g, out float pan);
                    g *= Mathf.Clamp(s.Value.w, 0f, 3f);
                    float l = g * (pan > 0f ? 1f - pan : 1f), r = g * (pan < 0f ? 1f + pan : 1f);
                    if (fire) { p.FireL += l; p.FireR += r; }
                    else { p.SteamL += l; p.SteamR += r; }
                }
            }
            catch (Exception e) { StudioBridgePlugin.Logger.LogDebug("Air sound: " + e.Message); }
            return p;
        }

        private static float PreviewGain(Clip c) => c.S.Volume * c.S.Boost * Mix.Level(c.S.Group) * Mix.Master;

        // ---------------- follow the playhead ----------------

        private void Update()
        {
            // rendering (ours, or VideoExport recording on its own with its fixed frame clock): nothing plays
            if (Silenced || Time.captureFramerate > 0)
            {
                if (_preview != null) { _preview.Src.Stop(); _preview = null; }
                foreach (var c in Clips) if (c.Src.isPlaying) c.Src.Pause();
                if (_air != null) _air.Level = 0f;
                return;
            }
            bool tlPlaying = TimelineApi.Playing();
            if (_preview != null)
            {
                var pc = _preview;
                if (!pc.Src.isPlaying || tlPlaying || pc.Src.time >= pc.Audio.length - pc.S.TrimOut - 0.01f)
                {
                    pc.Src.Stop(); // finished (or reached the trim), or the timeline took over
                    _preview = null;
                }
                else { pc.Gain.Target = PreviewGain(pc); SetFx(pc); }
            }
            // playing: run the audio ahead by the output delay so it's heard in step with the picture
            float now = TimelineApi.PlaybackTime() + (tlPlaying ? Lead : 0f);
            var cam = Listener();
            float voice = Mix.Duck > 0f ? AudioMixer.VoiceAt(Clips.Where(c => !c.S.Muted).Select(c => new KeyValuePair<ClipState, float[]>(c.S, c.Talk)), now) : 0f;
            foreach (var c in Clips)
            {
                if (c == _preview) continue;
                var s = c.S;
                float local = now - s.Offset; // timeline seconds into the clip's span
                if (tlPlaying && !s.Muted && local >= 0f && local < s.Span && c.Audio != null)
                {
                    float at = Mathf.Clamp(s.FileAt(local), 0f, c.Audio.length - 0.01f); // where in the file
                    var placed = s.Follow >= 0 ? Placed(c, cam) : new Vector2(1f, 0f);
                    float g = s.Gain(local) * Mix.Level(s.Group) * Mix.Master * placed.x;
                    if (s.Duck) g *= 1f - Mix.Duck * voice;
                    c.Gain.Target = g;
                    SetFx(c);
                    c.Src.volume = 1f;
                    c.Src.pitch = s.Speed;
                    c.Src.panStereo = Mathf.Clamp(s.Pan + placed.y, -1f, 1f);
                    // a loop of the whole file loops seamlessly on its own
                    bool whole = s.Loops && s.TrimIn < 0.001f && s.TrimOut < 0.001f;
                    // its file ran out a moment before the timeline got there (the source runs a little ahead): with an
                    // echo or reverb it rings on, silent, instead of starting again and cutting the tail
                    if (!c.Draining && !c.Src.isPlaying && c.Ringing && !s.Loops && at >= c.Audio.length - 0.15f && Tail(c) > 0f) c.Draining = true;
                    if (c.Draining) Drain(c);
                    else
                    {
                        c.Src.loop = whole;
                        if (!c.Src.isPlaying)
                        {
                            c.Src.time = at;
                            c.Fx.ResetNext = true;
                            c.Src.Play();
                        }
                        else
                        {
                            float d = Mathf.Abs(c.Src.time - at);
                            if (whole) d = Mathf.Min(d, c.Audio.length - d);
                            if (d > 0.08f * Mathf.Max(1f, s.Speed))
                            {
                                // a jump on the timeline: what rang belongs to the old place (a small drift keeps it)
                                if (d > 0.5f * Mathf.Max(1f, s.Speed)) c.Fx.ResetNext = true;
                                c.Src.time = at; // seek, loop, drift
                            }
                        }
                    }
                    c.Ringing = true;
                }
                else if (tlPlaying && !s.Muted && local >= s.Span && c.Ringing && local < s.Span + Tail(c))
                {
                    // its echo or reverb rings on after it ends: keep the source running, silent
                    c.Draining = true;
                    Drain(c);
                }
                else
                {
                    if (c.Src.isPlaying) c.Src.Pause();
                    c.Ringing = c.Draining = false;
                }
            }
            // the air: while the timeline plays, or while listening to it
            if (_air != null)
            {
                bool on = Mix.Air && (tlPlaying || _airListen);
                _air.Mix = Mix;
                _air.P = on ? AirNow() : new AirParams();
                _air.Level = on ? Mix.Ambience * Mix.Master : 0f;
                _air.Space = Mix.SpaceOn("air") ? Mix.Space : null;
            }
        }

        /// <summary>The scene's sound space, keyed over time (diving in, walking into a tunnel).</summary>
        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        private static void RegisterTracks()
        {
            TimelineImpl.AddSceneFloatModel(FxApi.Owner, "audio.spaceAmount", "Audio · sound space amount", () => Mix.Space.Amount, v => Mix.Space.Amount = Mathf.Clamp01(v));
        }

        /// <summary>The clip's effect and (when it's on for the clip's group) the scene's space, for its filter.</summary>
        private static void SetFx(Clip c)
        {
            c.Fx.Own = c.S.Fx.On ? c.S.Fx : null;
            c.Fx.Space = Mix.SpaceOn(c.S.Group) ? Mix.Space : null;
        }

        /// <summary>The source keeps running silent so its effects can ring out (restarted without forgetting them if it stopped).</summary>
        private static void Drain(Clip c)
        {
            c.Gain.Target = 0f;
            c.Src.loop = true;
            SetFx(c);
            if (!c.Src.isPlaying)
            {
                c.Gain.Snap = true;
                c.Src.Play();
            }
        }

        /// <summary>Seconds a clip's effects ring on after it ends.</summary>
        private static float Tail(Clip c) => c.S.Fx.Tail() + (Mix.SpaceOn(c.S.Group) ? Mix.Space.Tail() : 0f);

        // ---------------- renders: where things were, frame by frame ----------------

        private static bool _wasSilenced;
        private static readonly Dictionary<int, List<Vector3>> PlaceTrace = new Dictionary<int, List<Vector3>>();
        private static readonly List<KeyValuePair<float, AirParams>> AirTrace = new List<KeyValuePair<float, AirParams>>();
        /// <summary>The space's amount, frame by frame (it can be keyed).</summary>
        private static readonly List<Vector2> SpaceTrace = new List<Vector2>();

        /// <summary>A render's recording starts: what was noted before belongs to another render (another angle, another version).</summary>
        public static void BeginTrace()
        {
            PlaceTrace.Clear();
            AirTrace.Clear();
            SpaceTrace.Clear();
            _wasSilenced = true;
        }

        private void LateUpdate()
        {
            if (!Silenced) { _wasSilenced = false; return; }
            if (!_wasSilenced) BeginTrace();
            if (AirTrace.Count > 400000) return;
            float t = TimelineApi.PlaybackTime();
            var cam = Listener();
            foreach (var c in Clips)
            {
                if (c.S.Follow < 0) continue;
                var p = Placed(c, cam);
                if (!PlaceTrace.TryGetValue(c.S.Id, out var l)) PlaceTrace[c.S.Id] = l = new List<Vector3>();
                l.Add(new Vector3(t, p.x, p.y));
            }
            if (Mix.Air) AirTrace.Add(new KeyValuePair<float, AirParams>(t, AirNow()));
            if (FxRecipe.Of(Mix.Space.Kind) != null) SpaceTrace.Add(new Vector2(t, Mix.Space.Amount));
        }

        /// <summary>
        /// What the render's mixer needs for [start, end] of the timeline: copies of the clips that sound there (with
        /// their samples), the mix, and where things were as the camera saw them. Taken on Unity's thread.
        /// </summary>
        public static AudioMixer.Job ForRender(float start, float end, List<string> notes = null, bool traced = true)
        {
            // outside a render (Save the mix) where things are now, not where a past render saw them
            traced = traced && Silenced;
            var job = new AudioMixer.Job { Mix = Mix.Copy(), Start = start, Seconds = Mathf.Max(0.01f, end - start) };
            if (traced) job.SpaceAmount = SpaceTrace.OrderBy(v => v.x).ToList();
            var cam = Listener();
            // one copy of each sound's samples, however many clips play it
            var samples = new Dictionary<AudioClip, float[]>();
            foreach (var c in Clips)
            {
                var s = c.S;
                if (!(s.Offset < end && s.Offset + s.Span + Tail(c) > start) || s.Volume <= 0.001f || c.Audio == null) continue;
                if (!c.Readable) { notes?.Add(Title(c) + " can't be read, so it isn't in the video"); continue; }
                if (!samples.TryGetValue(c.Audio, out var data))
                {
                    data = new float[c.Audio.samples * c.Channels];
                    if (!c.Audio.GetData(data, 0)) data = null;
                    samples[c.Audio] = data;
                }
                if (data == null) { notes?.Add(Title(c) + " can't be read, so it isn't in the video"); continue; }
                List<Vector3> place = null;
                if (s.Follow >= 0)
                {
                    if (traced && PlaceTrace.TryGetValue(s.Id, out var tr) && tr.Count > 0) place = tr.OrderBy(v => v.x).ToList();
                    else { var p = Placed(c, cam); place = new List<Vector3> { new Vector3(start, p.x, p.y) }; }
                }
                job.Sources.Add(new AudioMixer.Source { S = s.Copy(), Data = data, Channels = c.Channels, SrcRate = c.Rate, Talk = c.Talk, Place = place });
            }
            if (Mix.Air)
            {
                job.Air = !traced ? new List<KeyValuePair<float, AirParams>>() : AirTrace.Where(kv => kv.Key >= start - 0.5f && kv.Key <= end + 0.5f).OrderBy(kv => kv.Key).ToList();
                if (job.Air.Count == 0)
                {
                    var now = AirNow();
                    if (!now.Silent) job.Air.Add(new KeyValuePair<float, AirParams>(start, now));
                }
            }
            return job;
        }

        private static string Title(Clip c) => "“" + (c.S.Name.Length > 0 ? c.S.Name : c.S.IsStudio ? AudioStudio.NameOf(c.S.File) ?? c.S.File : Path.GetFileNameWithoutExtension(c.S.File)) + "”";

        // ---------------- saved with the scene ----------------

        private static List<object> AsList(Dictionary<string, object> d, string key) =>
            d.TryGetValue(key, out var v) && v is IEnumerable e && !(v is string) ? e.Cast<object>().ToList() : null;

        private sealed class AudioSceneData : SceneCustomFunctionController
        {
            protected override void OnSceneSave()
            {
                if (Clips.Count == 0 && Mix.Wire().Values.SequenceEqual(new MixState().Wire().Values)) { SetExtendedData(null); return; }
                var files = Clips.Where(c => !c.S.IsStudio).ToList();
                var first = files.FirstOrDefault();
                // version 3: every clip and the mix as JSON; the WAV clips also in the version-2 arrays and the first in
                // the version-1 fields, so an older Keyframe Studio still loads them
                var data = new Dictionary<string, object>
                {
                    { "json", Json.Serialize(new Dictionary<string, object> { { "clips", Clips.Select(c => (object)c.S.Wire()).ToList() }, { "mix", Mix.Wire() } }) },
                    { "files", files.Select(c => c.S.File).ToArray() },
                    { "offsets", files.Select(c => c.S.Offset).ToArray() },
                    { "volumes", files.Select(c => c.S.Volume).ToArray() },
                    { "mutes", files.Select(c => c.S.Muted).ToArray() },
                    { "pans", files.Select(c => c.S.Pan).ToArray() },
                    { "speeds", files.Select(c => c.S.Speed).ToArray() },
                    { "fadeIns", files.Select(c => c.S.FadeIn).ToArray() },
                    { "fadeOuts", files.Select(c => c.S.FadeOut).ToArray() },
                    { "trimIns", files.Select(c => c.S.TrimIn).ToArray() },
                    { "trimOuts", files.Select(c => c.S.TrimOut).ToArray() },
                    { "names", files.Select(c => c.S.Name ?? "").ToArray() },
                };
                if (first != null)
                {
                    data["file"] = first.S.File;
                    data["offset"] = first.S.Offset;
                    data["volume"] = first.S.Volume;
                    data["muted"] = first.S.Muted;
                }
                SetExtendedData(new PluginData { version = 3, data = data });
            }

            protected override void OnSceneLoad(SceneOperationKind operation, ReadOnlyDictionary<int, ObjectCtrlInfo> loadedItems)
            {
                if (operation == SceneOperationKind.Import) return; // merging another scene keeps our audio
                var d = GetExtendedData();
                Clear();
                Mix = new MixState();
                if (d?.data == null) { Changed(); return; }
                if (d.data.TryGetValue("json", out var j) && j is string json)
                {
                    try
                    {
                        if (Json.Parse(json) is Dictionary<string, object> all)
                        {
                            if (all.GetObject("mix") is Dictionary<string, object> mix)
                            {
                                // a bad or newer mix setting costs only the mix, never the clips
                                try { Mix.Read(mix, true); }
                                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Part of the scene's audio mix not loaded: " + e.Message); }
                            }
                            foreach (var o in all.GetList("clips").OfType<Dictionary<string, object>>().Take(200))
                            {
                                string file = o.GetString("file");
                                if (string.IsNullOrEmpty(file)) continue;
                                // scenes store only the name in UserData/audio; never open a path a shared scene names (a
                                // \\server path would make Windows connect to it)
                                if (!file.StartsWith("studio:", StringComparison.Ordinal)) file = Path.GetFileName(file.Replace('/', '\\'));
                                try
                                {
                                    var c = Create(file, _nextId++);
                                    var v = new Dictionary<string, object>(o);
                                    v.Remove("id");
                                    c.S.Read(v, true);
                                    // an object from the saved scene has a new id once loaded
                                    if (c.S.Follow >= 0) c.S.Follow = loadedItems.TryGetValue(c.S.Follow, out var oci) && oci != null ? oci.objectInfo.dicKey : -1;
                                }
                                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Scene audio \"" + file + "\" not loaded: " + e.Message); }
                            }
                        }
                    }
                    catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Couldn't read the scene's audio: " + e.Message); }
                    Changed();
                    return;
                }
                var files = AsList(d.data, "files");
                if (files == null)
                {
                    if (d.data.TryGetValue("file", out var f) && f is string one)
                        LoadOne(one, new Dictionary<string, object> { { "offset", d.data.TryGetValue("offset", out var o) ? o : 0f }, { "volume", d.data.TryGetValue("volume", out var v) ? v : 1f }, { "muted", d.data.TryGetValue("muted", out var mu) && Convert.ToBoolean(mu) } });
                    Changed();
                    return;
                }
                var keys = new[] { "offset", "volume", "mute", "pan", "speed", "fadeIn", "fadeOut", "trimIn", "trimOut", "name" };
                var cols = keys.ToDictionary(k => k, k => AsList(d.data, k + "s"));
                for (int i = 0; i < Math.Min(files.Count, 200); i++)
                {
                    var args = new Dictionary<string, object>();
                    foreach (var kv in cols)
                        if (kv.Value != null && i < kv.Value.Count) args[kv.Key == "mute" ? "muted" : kv.Key] = kv.Value[i];
                    LoadOne(files[i] as string, args);
                }
                Changed();
            }

            private static void LoadOne(string file, Dictionary<string, object> values)
            {
                if (string.IsNullOrEmpty(file)) return;
                try
                {
                    var c = Create(Path.GetFileName(file.Replace('/', '\\')), _nextId++);
                    c.S.Group = ClipState.GuessGroup(c.S.Length);
                    c.S.Read(values);
                }
                catch (Exception e) { StudioBridgePlugin.Logger.LogWarning("Scene audio \"" + file + "\" not loaded: " + e.Message); }
            }
        }
    }
}
