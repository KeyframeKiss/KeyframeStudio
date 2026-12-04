using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// One audio clip's settings — everything about how it plays, nothing Unity owns — so playback in Studio, the
    /// render's mixer (on a worker thread), undo and the scene file all read the same numbers the same way.
    /// </summary>
    internal sealed class ClipState
    {
        public static readonly string[] Groups = { "voice", "music", "effects" };

        public int Id;
        /// <summary>A file in UserData/audio, or one of Studio's own sounds ("studio:bgm:3", "studio:env:5", "studio:voice:g:c:n").</summary>
        public string File = "";
        /// <summary>The name shown for it ("" = the file's name).</summary>
        public string Name = "";
        public float Offset, Volume = 1f, Pan, Speed = 1f, FadeIn, FadeOut, TrimIn, TrimOut;
        public bool Muted;
        /// <summary>Voice, music or effects: each group has its own level in the mix.</summary>
        public string Group = "voice";
        /// <summary>Timeline seconds it plays for, repeating the part between the trims (0: once).</summary>
        public float LoopFor;
        /// <summary>Where in that part a loop starts (seconds of the file past the start trim; a split loop carries on).</summary>
        public float Phase;
        /// <summary>Extra gain (from evening out loudness), above the volume slider.</summary>
        public float Boost = 1f;
        /// <summary>Volume over time: (seconds into the clip on the timeline, 0..2 × the volume).</summary>
        public List<Vector2> Keys = new List<Vector2>();
        /// <summary>Quieter while a voice plays (music under dialogue).</summary>
        public bool Duck;
        /// <summary>Sounds from this object (and its part, for characters): quieter further from the camera, panned to its side.</summary>
        public int Follow = -1;
        public string Bone = "mouth";
        /// <summary>Metres within which it's at full volume.</summary>
        public float Reach = 2f;
        /// <summary>The file's length (seconds).</summary>
        public float Length = 1f;
        /// <summary>Its own sound effect (a phone, behind a wall, a cave…): none by default.</summary>
        public FxChoice Fx = new FxChoice();

        public float Region => Mathf.Max(0.01f, Length - TrimIn - TrimOut);
        public bool Loops => LoopFor > 0.01f;
        /// <summary>How long it plays on the timeline.</summary>
        public float Span => Loops ? LoopFor : Region / Speed;

        /// <summary>Seconds into the file at `local` seconds into its span (loops wrap).</summary>
        public float FileAt(float local) => (float)FileAt((double)local);

        /// <summary>The same in double: the render's mixer asks this for every sample, minutes into the timeline.</summary>
        public double FileAt(double local)
        {
            double r = Region;
            double p = local * Speed;
            if (Loops)
            {
                p = (Phase + p) % r;
                if (p < 0) p += r;
            }
            else p = Math.Max(0.0, Math.Min(p, r));
            return TrimIn + p;
        }

        /// <summary>The volume keys at `local` seconds into the clip (1 when there are none).</summary>
        public float KeyAt(float local)
        {
            var k = Keys;
            if (k.Count == 0) return 1f;
            if (local <= k[0].x) return k[0].y;
            for (int i = 1; i < k.Count; i++)
                if (local <= k[i].x)
                {
                    float u = (local - k[i - 1].x) / Mathf.Max(1e-5f, k[i].x - k[i - 1].x);
                    return Mathf.Lerp(k[i - 1].y, k[i].y, u);
                }
            return k[k.Count - 1].y;
        }

        /// <summary>The clip's own loudness at `local` seconds into its span: volume, boost, fades and keys.</summary>
        public float Gain(float local)
        {
            float g = Volume * Boost * KeyAt(local);
            float span = Span;
            if (FadeIn > 0.001f) g *= Mathf.Clamp01(local / FadeIn);
            if (FadeOut > 0.001f) g *= Mathf.Clamp01((span - local) / FadeOut);
            return g;
        }

        public ClipState Copy()
        {
            var c = (ClipState)MemberwiseClone();
            c.Keys = new List<Vector2>(Keys);
            c.Fx = Fx.Copy();
            return c;
        }

        public bool IsStudio => File.StartsWith("studio:", StringComparison.Ordinal);

        public Dictionary<string, object> Wire()
        {
            var d = WireBase();
            Fx.WireTo(d, "fx");
            return d;
        }

        private Dictionary<string, object> WireBase() => new Dictionary<string, object>
        {
            { "id", Id }, { "file", File }, { "name", Name }, { "offset", (double)Offset }, { "volume", (double)Volume }, { "muted", Muted },
            { "pan", (double)Pan }, { "speed", (double)Speed }, { "fadeIn", (double)FadeIn }, { "fadeOut", (double)FadeOut },
            { "trimIn", (double)TrimIn }, { "trimOut", (double)TrimOut }, { "span", (double)Span }, { "duration", (double)Length },
            { "group", Group }, { "loopFor", (double)LoopFor }, { "phase", (double)Phase }, { "boost", (double)Boost },
            { "keys", Keys.Select(k => (object)new List<object> { Math.Round(k.x, 4), Math.Round(k.y, 4) }).ToList() },
            { "duck", Duck }, { "follow", Follow }, { "bone", Bone }, { "reach", (double)Reach }, { "studio", IsStudio },
        };

        private static float F(Dictionary<string, object> a, string k, float cur)
        {
            if (!a.TryGetValue(k, out var v) || v == null) return cur;
            float x;
            try { x = Convert.ToSingle(v, CultureInfo.InvariantCulture); } catch { return cur; }
            return float.IsNaN(x) || float.IsInfinity(x) ? cur : x;
        }

        /// <summary>Settings from a command, a scene or an undo step (only those given; clamped to what makes sense for the file).</summary>
        /// <summary>`lenient` (a scene being loaded): an effect this version doesn't know is left out instead of refused.</summary>
        public void Read(Dictionary<string, object> a, bool lenient = false)
        {
            if (!lenient) FxChoice.Check(a, "fx"); // refused before anything changes
            if (a.TryGetValue("name", out var nm)) { string s = (Convert.ToString(nm, CultureInfo.InvariantCulture) ?? "").Trim(); Name = s.Length > 80 ? s.Substring(0, 80) : s; }
            Offset = Mathf.Clamp(F(a, "offset", Offset), -3600f, 36000f);
            Volume = Mathf.Clamp01(F(a, "volume", Volume));
            if (a.TryGetValue("muted", out var mu)) Muted = Convert.ToBoolean(mu, CultureInfo.InvariantCulture);
            Pan = Mathf.Clamp(F(a, "pan", Pan), -1f, 1f);
            Speed = Mathf.Clamp(F(a, "speed", Speed), 0.25f, 4f);
            float len = Mathf.Max(0.06f, Length);
            TrimIn = Mathf.Clamp(F(a, "trimIn", TrimIn), 0f, len - 0.05f);
            TrimOut = Mathf.Clamp(F(a, "trimOut", TrimOut), 0f, len - 0.05f);
            if (TrimIn + TrimOut > len - 0.05f) TrimOut = Mathf.Max(0f, len - 0.05f - TrimIn);
            if (a.TryGetValue("group", out var g))
            {
                string s = Convert.ToString(g, CultureInfo.InvariantCulture);
                // a voice never ducks under voices (itself included) unless asked in the same change
                if (Groups.Contains(s)) { if (s == "voice" && Group != "voice" && !a.ContainsKey("duck")) Duck = false; Group = s; }
            }
            LoopFor = Mathf.Clamp(F(a, "loopFor", LoopFor), 0f, 36000f);
            if (LoopFor > 0f && LoopFor < 0.05f) LoopFor = 0f;
            Phase = Mathf.Clamp(F(a, "phase", Phase), 0f, Region);
            Boost = Mathf.Clamp(F(a, "boost", Boost), 0.05f, 8f);
            if (a.TryGetValue("keys", out var kv) && kv is IEnumerable<object> list)
            {
                var keys = new List<Vector2>();
                foreach (var o in list.Take(2000))
                {
                    if (!(o is IList<object> p) || p.Count < 2) continue;
                    float t, v;
                    try { t = Convert.ToSingle(p[0], CultureInfo.InvariantCulture); v = Convert.ToSingle(p[1], CultureInfo.InvariantCulture); } catch { continue; }
                    if (float.IsNaN(t) || float.IsInfinity(t) || float.IsNaN(v) || float.IsInfinity(v)) continue;
                    keys.Add(new Vector2(Mathf.Clamp(t, 0f, 36000f), Mathf.Clamp(v, 0f, 2f)));
                }
                Keys = keys.OrderBy(k => k.x).ToList();
            }
            if (a.TryGetValue("duck", out var dk)) Duck = Convert.ToBoolean(dk, CultureInfo.InvariantCulture);
            if (a.TryGetValue("follow", out var fo)) { try { Follow = Convert.ToInt32(fo, CultureInfo.InvariantCulture); } catch { Follow = -1; } }
            if (a.TryGetValue("bone", out var bo)) { string s = Convert.ToString(bo, CultureInfo.InvariantCulture) ?? ""; if (AtmosObjects.Bones.Contains(s)) Bone = s; }
            Reach = Mathf.Clamp(F(a, "reach", Reach), 0.2f, 50f);
            FadeIn = Mathf.Clamp(F(a, "fadeIn", FadeIn), 0f, Span);
            FadeOut = Mathf.Clamp(F(a, "fadeOut", FadeOut), 0f, Span);
            Fx.Read(a, "fx", lenient);
        }

        /// <summary>A new clip's group from what it is: long ones are music, very short ones effects, the rest voices.</summary>
        public static string GuessGroup(float seconds) => seconds > 50f ? "music" : seconds < 3.5f ? "effects" : "voice";
    }

    /// <summary>The scene's mix: master and group levels, music ducking under voices, the render's limiter, the air's sounds.</summary>
    internal sealed class MixState
    {
        public float Master = 1f, Voice = 1f, Music = 1f, Effects = 1f, Ambience = 0.8f;
        /// <summary>How far ducked clips go down while a voice plays (0..1 of their level).</summary>
        public float Duck = 0.55f;
        /// <summary>Renders: peaks held under full scale (no clipping however many clips play together).</summary>
        public bool Limit = true;
        /// <summary>The atmosphere makes sound: rain, wind, fire, steam.</summary>
        public bool Air = true;
        public float Rain = 1f, Wind = 1f, Fire = 1f, Steam = 1f;
        /// <summary>Where everything is heard (underwater, a tunnel, a cave…), over the groups it's on for; its amount can be keyed.</summary>
        public FxChoice Space = new FxChoice { Kind = "" };
        public bool SpaceVoice = true, SpaceMusic, SpaceEffects = true, SpaceAir = true;

        public float Level(string group) => group == "music" ? Music : group == "effects" ? Effects : Voice;

        /// <summary>The space is heard on this group (music: off by default, as it's usually not in the scene).</summary>
        /// <summary>(Its amount aside, which can be keyed up from 0.)</summary>
        public bool SpaceOn(string group) => FxRecipe.Of(Space.Kind) != null && (group == "music" ? SpaceMusic : group == "effects" ? SpaceEffects : group == "air" ? SpaceAir : SpaceVoice);

        public MixState Copy()
        {
            var m = (MixState)MemberwiseClone();
            m.Space = Space.Copy();
            return m;
        }

        public Dictionary<string, object> Wire()
        {
            var d = WireBase();
            Space.WireTo(d, "space");
            d["spaceVoice"] = SpaceVoice;
            d["spaceMusic"] = SpaceMusic;
            d["spaceEffects"] = SpaceEffects;
            d["spaceAir"] = SpaceAir;
            return d;
        }

        private Dictionary<string, object> WireBase() => new Dictionary<string, object>
        {
            { "master", (double)Master }, { "voice", (double)Voice }, { "music", (double)Music }, { "effects", (double)Effects }, { "ambience", (double)Ambience },
            { "duck", (double)Duck }, { "limit", Limit }, { "air", Air },
            { "rain", (double)Rain }, { "wind", (double)Wind }, { "fire", (double)Fire }, { "steam", (double)Steam },
        };

        public void Read(Dictionary<string, object> a, bool lenient = false)
        {
            if (!lenient) FxChoice.Check(a, "space");
            float F(string k, float cur, float hi)
            {
                if (!a.TryGetValue(k, out var v) || v == null) return cur;
                float x;
                try { x = Convert.ToSingle(v, CultureInfo.InvariantCulture); } catch { return cur; }
                return float.IsNaN(x) || float.IsInfinity(x) ? cur : Mathf.Clamp(x, 0f, hi);
            }
            Master = F("master", Master, 2f);
            Voice = F("voice", Voice, 2f);
            Music = F("music", Music, 2f);
            Effects = F("effects", Effects, 2f);
            Ambience = F("ambience", Ambience, 2f);
            Duck = F("duck", Duck, 1f);
            Rain = F("rain", Rain, 2f);
            Wind = F("wind", Wind, 2f);
            Fire = F("fire", Fire, 2f);
            Steam = F("steam", Steam, 2f);
            if (a.TryGetValue("limit", out var l)) Limit = Convert.ToBoolean(l, CultureInfo.InvariantCulture);
            if (a.TryGetValue("air", out var air)) Air = Convert.ToBoolean(air, CultureInfo.InvariantCulture);
            bool B(string k, bool cur) => a.TryGetValue(k, out var v) && v != null ? Convert.ToBoolean(v, CultureInfo.InvariantCulture) : cur;
            SpaceVoice = B("spaceVoice", SpaceVoice);
            SpaceMusic = B("spaceMusic", SpaceMusic);
            SpaceEffects = B("spaceEffects", SpaceEffects);
            SpaceAir = B("spaceAir", SpaceAir);
            Space.Read(a, "space", lenient);
        }
    }

    /// <summary>The atmosphere's sound at a moment: how much rain and wind, and the fire / steam sources' level on each side.</summary>
    internal sealed class AirParams
    {
        public float Rain, Wind, Gust;
        public float FireL, FireR, SteamL, SteamR;

        public static AirParams Lerp(AirParams a, AirParams b, float u) => new AirParams
        {
            Rain = Mathf.Lerp(a.Rain, b.Rain, u), Wind = Mathf.Lerp(a.Wind, b.Wind, u), Gust = Mathf.Lerp(a.Gust, b.Gust, u),
            FireL = Mathf.Lerp(a.FireL, b.FireL, u), FireR = Mathf.Lerp(a.FireR, b.FireR, u),
            SteamL = Mathf.Lerp(a.SteamL, b.SteamL, u), SteamR = Mathf.Lerp(a.SteamR, b.SteamR, u),
        };

        public bool Silent => Rain < 1e-4f && Wind < 1e-4f && FireL + FireR < 1e-4f && SteamL + SteamR < 1e-4f;
    }

    /// <summary>
    /// The air's sounds, made as they play (no files): rain (a hiss and drops), wind (noise through a moving
    /// resonance, with gusts), a fire's crackle and rumble, steam's hiss. The same code plays in Studio and fills the
    /// render, from a fixed seed, so a render sounds the same every time.
    /// </summary>
    internal sealed class AirSynth
    {
        private uint _s;
        public AirSynth(uint seed) { _s = seed == 0 ? 0x9E3779B9u : seed; }

        private float U() { _s ^= _s << 13; _s ^= _s >> 17; _s ^= _s << 5; return (_s & 0xFFFFFF) / 16777216f; }
        private float N() => U() * 2f - 1f;

        // filter states
        private float _rHpL, _rHpR, _rLpL, _rLpR, _rPrevL, _rPrevR, _rumL, _rumR;
        private float _wLpL, _wBpL, _wLpR, _wBpR, _gust = 0.5f, _gustTo = 0.5f;
        private int _gustLeft;
        private float _brown, _fLp, _sPrev, _sHp, _sMod = 1f;

        private sealed class Grain { public float Amp, Decay, L, R, Prev; public int Left; }
        private readonly List<Grain> _grains = new List<Grain>();

        private void Spawn(float amp, float ms, float l, float r, int rate)
        {
            if (_grains.Count >= 48) return;
            _grains.Add(new Grain { Amp = amp, Decay = Mathf.Exp(-1f / Mathf.Max(1f, ms * 0.001f * rate)), L = l, R = r, Left = (int)(ms * 0.006f * rate) });
        }

        /// <summary>Adds `frames` frames into `buf` (interleaved, `channels` wide, from `at`), the parameters moving from `a` to `b`, times `gain`.</summary>
        public void Render(float[] buf, int at, int frames, int channels, int rate, AirParams a, AirParams b, float gain, MixState mix)
        {
            if (frames <= 0 || gain <= 0f || (a.Silent && b.Silent && _grains.Count == 0)) return;
            float inv = 1f / frames;
            float dt = 1f / rate;
            // one-pole coefficients
            float cHp = Mathf.Exp(-2f * Mathf.PI * 450f * dt), cLp = 1f - Mathf.Exp(-2f * Mathf.PI * 5500f * dt);
            float cRum = 1f - Mathf.Exp(-2f * Mathf.PI * 260f * dt), cFire = 1f - Mathf.Exp(-2f * Mathf.PI * 140f * dt);
            float cSteam = Mathf.Exp(-2f * Mathf.PI * 2600f * dt);
            for (int i = 0; i < frames; i++)
            {
                float u = i * inv;
                float rain = Mathf.Lerp(a.Rain, b.Rain, u) * mix.Rain, wind = Mathf.Lerp(a.Wind, b.Wind, u) * mix.Wind;
                float fireL = Mathf.Lerp(a.FireL, b.FireL, u) * mix.Fire, fireR = Mathf.Lerp(a.FireR, b.FireR, u) * mix.Fire;
                float stL = Mathf.Lerp(a.SteamL, b.SteamL, u) * mix.Steam, stR = Mathf.Lerp(a.SteamR, b.SteamR, u) * mix.Steam;
                float outL = 0f, outR = 0f;

                if (rain > 1e-4f)
                {
                    // the hiss: bright noise, a low rumble when it pours, and drops landing here and there
                    float nl = N(), nr = N();
                    _rHpL = cHp * (_rHpL + nl - _rPrevL); _rPrevL = nl;
                    _rHpR = cHp * (_rHpR + nr - _rPrevR); _rPrevR = nr;
                    _rLpL += cLp * (_rHpL - _rLpL); _rLpR += cLp * (_rHpR - _rLpR);
                    _rumL += cRum * (N() - _rumL); _rumR += cRum * (N() - _rumR);
                    outL += _rLpL * 0.16f * rain + _rumL * 0.35f * rain * rain;
                    outR += _rLpR * 0.16f * rain + _rumR * 0.35f * rain * rain;
                    if (U() < (25f + 160f * rain) * dt)
                    {
                        float p = U();
                        Spawn((0.05f + 0.3f * U() * U()) * rain, 1.5f + 4f * U(), 1f - p, p, rate);
                    }
                }

                if (wind > 1e-4f)
                {
                    // gusts: a level that drifts to a new target every second or few
                    if (--_gustLeft <= 0) { _gustTo = 0.25f + 0.75f * U(); _gustLeft = (int)((0.8f + 2.5f * U()) * rate); }
                    _gust += (_gustTo - _gust) * (1.2f * dt);
                    float g = Mathf.Clamp01(Mathf.Lerp(a.Gust, b.Gust, u) * 0.5f + _gust * 0.5f);
                    float f = (180f + 700f * Mathf.Clamp01(wind) * (0.4f + g)) * dt;
                    float k = 2f * Mathf.Sin(Mathf.PI * Mathf.Min(0.24f, f));
                    const float q = 0.9f;
                    float nl = N(), nr = N();
                    _wLpL += k * _wBpL; float hl = nl - _wLpL - q * _wBpL; _wBpL += k * hl;
                    float k2 = k * 1.13f;
                    _wLpR += k2 * _wBpR; float hr = nr - _wLpR - q * _wBpR; _wBpR += k2 * hr;
                    float lev = 0.22f * Mathf.Clamp(wind, 0f, 2f) * (0.35f + 0.65f * g);
                    outL += (_wBpL * 0.7f + _wLpL * 0.3f) * lev;
                    outR += (_wBpR * 0.7f + _wLpR * 0.3f) * lev;
                }

                float fire = fireL + fireR;
                if (fire > 1e-4f)
                {
                    // a low rumble, and crackles: mostly small, now and then a pop
                    _brown = Mathf.Clamp(_brown * 0.998f + N() * 0.04f, -1f, 1f);
                    _fLp += cFire * (_brown - _fLp);
                    outL += _fLp * 0.5f * fireL;
                    outR += _fLp * 0.5f * fireR;
                    if (U() < (5f + 16f * Mathf.Min(2f, fire)) * dt)
                    {
                        float big = U();
                        float amp = 0.08f + 0.9f * big * big * big * big;
                        float side = fire > 0 ? fireR / fire : 0.5f;
                        float p = Mathf.Clamp01(side + (U() - 0.5f) * 0.3f);
                        Spawn(amp * Mathf.Min(1.5f, fire), 0.4f + 3f * U(), (1f - p) * 2f * Mathf.Min(1f, fireL + 0.1f), p * 2f * Mathf.Min(1f, fireR + 0.1f), rate);
                    }
                }

                float steam = stL + stR;
                if (steam > 1e-4f)
                {
                    float n = N();
                    _sHp = cSteam * (_sHp + n - _sPrev); _sPrev = n;
                    _sMod += (0.75f + 0.5f * U() - _sMod) * (0.5f * dt);
                    outL += _sHp * 0.09f * stL * _sMod;
                    outR += _sHp * 0.09f * stR * _sMod;
                }

                // drops and crackles: short bursts of bright noise that die away
                for (int gi = _grains.Count - 1; gi >= 0; gi--)
                {
                    var gr = _grains[gi];
                    float n = N();
                    float v = (n - gr.Prev) * 0.5f * gr.Amp;
                    gr.Prev = n;
                    gr.Amp *= gr.Decay;
                    outL += v * gr.L;
                    outR += v * gr.R;
                    if (--gr.Left <= 0 || gr.Amp < 1e-4f) _grains.RemoveAt(gi);
                }

                int o = at + i * channels;
                if (channels == 1) buf[o] += (outL + outR) * 0.5f * gain;
                else
                {
                    buf[o] += outL * gain;
                    buf[o + 1] += outR * gain;
                    for (int c = 2; c < channels; c++) buf[o + c] += (outL + outR) * 0.35f * gain;
                }
            }
        }
    }

    /// <summary>
    /// The render's own mixer: every clip as it plays (trims, loops, speed, fades, keys, group levels, ducking, where it
    /// is in the scene as the camera saw it), the air's sounds, a peak limiter — written to one WAV ffmpeg adds to the
    /// video. Runs on a worker thread from copies taken on Unity's thread.
    /// </summary>
    internal static class AudioMixer
    {
        public const int Rate = 48000;

        public sealed class Source
        {
            public ClipState S;
            /// <summary>The samples, interleaved, `Channels` wide, at `SrcRate`.</summary>
            public float[] Data;
            public int Channels, SrcRate;
            /// <summary>Voices: how much someone is talking, 100 per second of the file (for ducking).</summary>
            public float[] Talk;
            /// <summary>Following something: (timeline time, gain, pan) as the camera saw it during the render.</summary>
            public List<Vector3> Place;
        }

        public sealed class Job
        {
            public List<Source> Sources = new List<Source>();
            public MixState Mix;
            public List<KeyValuePair<float, AirParams>> Air = new List<KeyValuePair<float, AirParams>>();
            /// <summary>The space's amount over the timeline as it played (keyed); empty: the mix's own amount throughout.</summary>
            public List<Vector2> SpaceAmount = new List<Vector2>();
            public float Start, Seconds;
            public bool HasAny => Sources.Count > 0 || Air.Any(a => !a.Value.Silent);
        }

        /// <summary>How much someone is talking at timeline time t (0..1), from the voices given.</summary>
        public static float VoiceAt(IEnumerable<KeyValuePair<ClipState, float[]>> voices, float t)
        {
            float v = 0f;
            foreach (var kv in voices)
            {
                var s = kv.Key;
                var talk = kv.Value;
                if (talk == null || s.Group != "voice") continue;
                float local = t - s.Offset;
                if (local < 0f || local >= s.Span) continue;
                int i = (int)(s.FileAt(local) * 100f);
                if (i >= 0 && i < talk.Length && talk[i] > v) v = talk[i];
            }
            return v;
        }

        private static Vector3 PlaceAt(List<Vector3> place, float t)
        {
            if (place == null || place.Count == 0) return new Vector3(t, 1f, 0f);
            if (t <= place[0].x) return place[0];
            if (t >= place[place.Count - 1].x) return place[place.Count - 1];
            int lo = 0, hi = place.Count - 1;
            while (hi - lo > 1) { int m = (lo + hi) / 2; if (place[m].x <= t) lo = m; else hi = m; }
            float u = (t - place[lo].x) / Mathf.Max(1e-5f, place[hi].x - place[lo].x);
            return Vector3.Lerp(place[lo], place[hi], u);
        }

        private static AirParams AirAt(List<KeyValuePair<float, AirParams>> air, float t)
        {
            if (air.Count == 0) return new AirParams();
            if (t <= air[0].Key) return air[0].Value;
            if (t >= air[air.Count - 1].Key) return air[air.Count - 1].Value;
            int lo = 0, hi = air.Count - 1;
            while (hi - lo > 1) { int m = (lo + hi) / 2; if (air[m].Key <= t) lo = m; else hi = m; }
            float u = (t - air[lo].Key) / Mathf.Max(1e-5f, air[hi].Key - air[lo].Key);
            return AirParams.Lerp(air[lo].Value, air[hi].Value, u);
        }

        /// <summary>The mix as stereo samples at <see cref="Rate"/>, `Seconds` long from `Start` on the timeline.</summary>
        public static float[] Render(Job job)
        {
            int frames = Mathf.Max(1, Mathf.CeilToInt(job.Seconds * Rate));
            var outp = new float[frames * 2];
            var mix = job.Mix ?? new MixState();
            var voices = job.Sources.Where(x => x.S.Group == "voice").Select(x => new KeyValuePair<ClipState, float[]>(x.S, x.Talk)).ToList();
            const int Block = 64;
            var blk = new float[Block * 2];
            var space = mix.Space.Copy();
            space.Amount = 1f;
            foreach (var src in job.Sources)
            {
                var s = src.S;
                if (src.Data == null || src.Data.Length == 0 || src.Channels <= 0) continue;
                int srcFrames = src.Data.Length / src.Channels;
                float level = mix.Level(s.Group) * mix.Master;
                bool own = s.Fx.On, spaced = mix.SpaceOn(s.Group);
                var fxOwn = own ? new FxDsp() : null;
                var fxSpace = spaced ? new FxDsp() : null;
                // effects ring on after the clip ends, and start from the clip's start when the render begins during it
                float tail = (own ? s.Fx.Tail() : 0f) + (spaced ? space.Tail() : 0f);
                float from = own || spaced ? Mathf.Max(s.Offset, job.Start - tail) : Mathf.Max(s.Offset, job.Start);
                float until = Mathf.Min(s.Offset + s.Span + tail, job.Start + job.Seconds);
                if (until <= from) continue;
                // in frames from the render's start (negative: before it, run only to fill the effects)
                long f0 = (long)Math.Floor((from - job.Start) * (double)Rate), f1 = (long)Math.Ceiling((until - job.Start) * (double)Rate);
                for (long b0 = f0; b0 < f1; b0 += Block)
                {
                    int n = (int)Math.Min(Block, f1 - b0);
                    float t0 = job.Start + (float)((double)b0 / Rate), t1 = job.Start + (float)((double)(b0 + n) / Rate);
                    // the gain and balance at each end of the block, ramped between
                    float GainAt(float t, out float pan)
                    {
                        float local = t - s.Offset;
                        float g = s.Gain(Mathf.Clamp(local, 0f, s.Span)) * level;
                        if (s.Duck) g *= 1f - mix.Duck * VoiceAt(voices, t);
                        pan = s.Pan;
                        if (s.Follow >= 0 && src.Place != null && src.Place.Count > 0)
                        {
                            var p = PlaceAt(src.Place, t);
                            g *= p.y;
                            pan = Mathf.Clamp(pan + p.z, -1f, 1f);
                        }
                        return g;
                    }
                    float ga = GainAt(t0, out float pa), gb = GainAt(t1, out float pb);
                    for (int k = 0; k < n; k++)
                    {
                        // in double: a float timeline time minutes in can't tell neighbouring samples apart
                        double local = (double)job.Start - s.Offset + (double)(b0 + k) / Rate;
                        float l = 0f, r = 0f;
                        if (local >= 0 && local < s.Span)
                        {
                            double pos = s.FileAt(local) * src.SrcRate;
                            int i0 = (int)pos;
                            if (i0 >= 0 && i0 < srcFrames)
                            {
                                int i1 = Math.Min(srcFrames - 1, i0 + 1);
                                float fr = (float)(pos - i0);
                                if (src.Channels == 1) l = r = Mathf.Lerp(src.Data[i0], src.Data[i1], fr);
                                else
                                {
                                    l = Mathf.Lerp(src.Data[i0 * src.Channels], src.Data[i1 * src.Channels], fr);
                                    r = Mathf.Lerp(src.Data[i0 * src.Channels + 1], src.Data[i1 * src.Channels + 1], fr);
                                }
                                float g = Mathf.Lerp(ga, gb, (float)k / n);
                                l *= g;
                                r *= g;
                            }
                        }
                        blk[k * 2] = l;
                        blk[k * 2 + 1] = r;
                    }
                    // the clip's own effect, then the scene's space — as Studio plays it
                    fxOwn?.Process(blk, 0, n, 2, Rate, s.Fx);
                    fxSpace?.Process(blk, 0, n, 2, Rate, space, SpaceAt(job, mix, t0));
                    for (int k = 0; k < n; k++)
                    {
                        long o = b0 + k;
                        if (o < 0 || o >= frames) continue;
                        float pan = Mathf.Lerp(pa, pb, (float)k / n);
                        // balance, as Studio plays it
                        float gl = pan > 0f ? 1f - pan : 1f, gr = pan < 0f ? 1f + pan : 1f;
                        outp[o * 2] += blk[k * 2] * gl;
                        outp[o * 2 + 1] += blk[k * 2 + 1] * gr;
                    }
                }
            }
            // the air
            if (mix.Air && job.Air.Count > 0 && job.Air.Any(a => !a.Value.Silent))
            {
                var synth = new AirSynth(0x51C0FFEEu);
                const int AirBlock = 256;
                float g = mix.Ambience * mix.Master;
                var fx = mix.SpaceOn("air") ? new FxDsp() : null;
                var ab = new float[AirBlock * 2];
                for (int b0 = 0; b0 < frames; b0 += AirBlock)
                {
                    int n = Math.Min(AirBlock, frames - b0);
                    float t0 = job.Start + (float)b0 / Rate;
                    var pa = AirAt(job.Air, t0);
                    var pb = AirAt(job.Air, job.Start + (float)(b0 + n) / Rate);
                    if (fx == null) { synth.Render(outp, b0 * 2, n, 2, Rate, pa, pb, g, mix); continue; }
                    Array.Clear(ab, 0, ab.Length);
                    synth.Render(ab, 0, n, 2, Rate, pa, pb, g, mix);
                    fx.Process(ab, 0, n, 2, Rate, space, SpaceAt(job, mix, t0));
                    for (int k = 0; k < n * 2; k++) outp[b0 * 2 + k] += ab[k];
                }
            }
            if (mix.Limit) Limit(outp, frames);
            return outp;
        }

        /// <summary>The space's amount at timeline time t (as keyed while the render played, else the mix's own).</summary>
        private static float SpaceAt(Job job, MixState mix, float t)
        {
            var l = job.SpaceAmount;
            if (l == null || l.Count == 0) return mix.Space.Amount;
            if (t <= l[0].x) return l[0].y;
            if (t >= l[l.Count - 1].x) return l[l.Count - 1].y;
            int lo = 0, hi = l.Count - 1;
            while (hi - lo > 1) { int m = (lo + hi) / 2; if (l[m].x <= t) lo = m; else hi = m; }
            float u = (t - l[lo].x) / Mathf.Max(1e-5f, l[hi].x - l[lo].x);
            return Mathf.Lerp(l[lo].y, l[hi].y, u);
        }

        /// <summary>A look-ahead peak limiter (both sides together): nothing over -0.3 dB, gain eased down before a peak and back up after.</summary>
        public static void Limit(float[] x, int frames)
        {
            const float Ceil = 0.966f;
            int look = Rate / 200; // 5 ms
            // the gain each sample needs, then (in place, backward) each dip reached `look` samples early
            var g = new float[frames];
            bool any = false;
            for (int n = 0; n < frames; n++)
            {
                float p = Mathf.Max(Mathf.Abs(x[n * 2]), Mathf.Abs(x[n * 2 + 1]));
                g[n] = p > Ceil ? Ceil / p : 1f;
                if (g[n] < 1f) any = true;
            }
            if (!any) return;
            float cur = 1f, step = 1f / look;
            for (int n = frames - 1; n >= 0; n--)
            {
                cur = Mathf.Min(g[n], cur + step);
                g[n] = cur;
            }
            // forward: come back up slowly (about 120 ms)
            float rel = 1f - Mathf.Exp(-1f / (0.12f * Rate));
            cur = 1f;
            for (int n = 0; n < frames; n++)
            {
                cur = g[n] < cur ? g[n] : cur + (Mathf.Min(1f, g[n]) - cur) * rel;
                cur = Mathf.Min(cur, g[n]);
                x[n * 2] *= cur;
                x[n * 2 + 1] *= cur;
            }
        }

        /// <summary>Stereo float samples at <see cref="Rate"/> as a 32-bit float WAV.</summary>
        public static void WriteWav(string path, float[] stereo)
        {
            using (var fs = new FileStream(path, FileMode.Create, FileAccess.Write))
            using (var w = new BinaryWriter(fs))
            {
                int bytes = stereo.Length * 4;
                w.Write(new[] { (byte)'R', (byte)'I', (byte)'F', (byte)'F' });
                w.Write(36 + bytes);
                w.Write(new[] { (byte)'W', (byte)'A', (byte)'V', (byte)'E', (byte)'f', (byte)'m', (byte)'t', (byte)' ' });
                w.Write(16);
                w.Write((short)3); // IEEE float
                w.Write((short)2);
                w.Write(Rate);
                w.Write(Rate * 8);
                w.Write((short)8);
                w.Write((short)32);
                w.Write(new[] { (byte)'d', (byte)'a', (byte)'t', (byte)'a' });
                w.Write(bytes);
                var buf = new byte[4096 * 4];
                for (int i = 0; i < stereo.Length; i += 4096)
                {
                    int n = Math.Min(4096, stereo.Length - i);
                    Buffer.BlockCopy(stereo, i * 4, buf, 0, n * 4);
                    w.Write(buf, 0, n * 4);
                }
            }
        }
    }
}
