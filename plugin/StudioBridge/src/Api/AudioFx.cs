using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>
    /// One sound effect: where a sound seems to be (underwater, in a tunnel, a cave, a hall, behind a wall) or what it
    /// comes through (a phone, a radio, a megaphone). Each is a recipe for the same few parts: tone filters, a little
    /// drive, a wobble, an echo and a reverb. Size and tone shift the recipe; amount blends it with the dry sound.
    /// </summary>
    internal sealed class FxRecipe
    {
        public string Id, Name;
        public float LowCut = 20f, HighCut = 20000f, Drive, Level = 1f, Dry = 1f;
        /// <summary>Pitch wobble: delay swing (ms) and how fast (Hz).</summary>
        public float Wobble, WobbleRate = 0.5f;
        /// <summary>Echo: seconds between repeats, how much comes back each time, how loud the repeats are.</summary>
        public float Echo, EchoBack, EchoMix;
        /// <summary>Reverb: room size (0..1), how dull the walls are (0..1), how loud, seconds before it starts.</summary>
        public float Room, Damp = 0.5f, Reverb, PreDelay;

        public static readonly FxRecipe[] All =
        {
            new FxRecipe { Id = "underwater", Name = "Underwater", LowCut = 70f, HighCut = 420f, Wobble = 1.6f, WobbleRate = 0.45f, Room = 0.62f, Damp = 0.9f, Reverb = 0.3f, Level = 1.45f },
            new FxRecipe { Id = "tunnel", Name = "Tunnel", HighCut = 8000f, Echo = 0.038f, EchoBack = 0.55f, EchoMix = 0.32f, Room = 0.82f, Damp = 0.35f, Reverb = 0.42f, PreDelay = 0.012f },
            new FxRecipe { Id = "cave", Name = "Cave", HighCut = 6000f, Echo = 0.22f, EchoBack = 0.35f, EchoMix = 0.22f, Room = 0.93f, Damp = 0.55f, Reverb = 0.38f, PreDelay = 0.06f, Level = 0.85f },
            new FxRecipe { Id = "room", Name = "Small room", Room = 0.5f, Damp = 0.45f, Reverb = 0.3f, PreDelay = 0.005f },
            new FxRecipe { Id = "bathroom", Name = "Bathroom", Room = 0.64f, Damp = 0.08f, Reverb = 0.45f, PreDelay = 0.004f },
            new FxRecipe { Id = "hall", Name = "Big hall", Room = 0.86f, Damp = 0.3f, Reverb = 0.42f, PreDelay = 0.025f },
            new FxRecipe { Id = "church", Name = "Church", Room = 0.96f, Damp = 0.25f, Reverb = 0.55f, PreDelay = 0.045f, Dry = 0.8f },
            new FxRecipe { Id = "wall", Name = "Behind a wall", LowCut = 40f, HighCut = 320f, Room = 0.42f, Damp = 0.7f, Reverb = 0.3f, Level = 0.85f },
            new FxRecipe { Id = "far", Name = "Far away", LowCut = 250f, HighCut = 2200f, Echo = 0.32f, EchoBack = 0.2f, EchoMix = 0.25f, Room = 0.7f, Damp = 0.6f, Reverb = 0.2f, Dry = 0.7f, Level = 0.85f },
            new FxRecipe { Id = "canyon", Name = "Echo", Echo = 0.45f, EchoBack = 0.45f, EchoMix = 0.55f, Room = 0.5f, Damp = 0.5f, Reverb = 0.1f },
            new FxRecipe { Id = "phone", Name = "Phone", LowCut = 450f, HighCut = 3000f, Drive = 0.5f, Level = 1.5f },
            new FxRecipe { Id = "radio", Name = "Radio", LowCut = 300f, HighCut = 5000f, Drive = 0.3f, Level = 1.3f },
            new FxRecipe { Id = "megaphone", Name = "Megaphone", LowCut = 700f, HighCut = 3500f, Drive = 0.9f, Room = 0.4f, Damp = 0.4f, Reverb = 0.15f, Level = 1.5f },
            new FxRecipe { Id = "dream", Name = "Dream", HighCut = 9000f, Wobble = 3f, WobbleRate = 0.25f, Room = 0.95f, Damp = 0.2f, Reverb = 0.7f, PreDelay = 0.02f, Dry = 0.6f },
        };

        public static FxRecipe Of(string id) => string.IsNullOrEmpty(id) ? null : All.FirstOrDefault(r => r.Id == id);
    }

    /// <summary>An effect as chosen: which recipe, how much of it, and its size and tone (0.5 / 0 = as the recipe).</summary>
    internal sealed class FxChoice
    {
        public string Kind = "";
        public float Amount = 1f, Size = 0.5f, Tone;

        public bool On => Amount > 0.001f && FxRecipe.Of(Kind) != null;
        public FxChoice Copy() => (FxChoice)MemberwiseClone();

        /// <summary>Its fields, named `prefix` ("fx" for a clip: fx, fxAmount, fxSize, fxTone).</summary>
        public void WireTo(Dictionary<string, object> d, string prefix)
        {
            d[prefix] = Kind;
            d[prefix + "Amount"] = (double)Amount;
            d[prefix + "Size"] = (double)Size;
            d[prefix + "Tone"] = (double)Tone;
        }

        /// <summary>Refuses an effect this version doesn't know (before a command changes anything).</summary>
        public static void Check(Dictionary<string, object> a, string prefix)
        {
            if (!a.TryGetValue(prefix, out var k)) return;
            string s = Convert.ToString(k, CultureInfo.InvariantCulture) ?? "";
            if (s.Length > 0 && FxRecipe.Of(s) == null) throw new BridgeException("Unknown sound effect: " + s);
        }

        /// <summary>`lenient`: an unknown effect (a scene from a newer version) becomes none.</summary>
        public void Read(Dictionary<string, object> a, string prefix, bool lenient = false)
        {
            if (a.TryGetValue(prefix, out var k))
            {
                string s = Convert.ToString(k, CultureInfo.InvariantCulture) ?? "";
                if (s.Length > 0 && FxRecipe.Of(s) == null)
                {
                    if (!lenient) throw new BridgeException("Unknown sound effect: " + s);
                    s = "";
                }
                Kind = s;
            }
            Amount = Mathf.Clamp01(F(a, prefix + "Amount", Amount));
            Size = Mathf.Clamp01(F(a, prefix + "Size", Size));
            Tone = Mathf.Clamp(F(a, prefix + "Tone", Tone), -1f, 1f);
        }

        private static float F(Dictionary<string, object> a, string k, float cur)
        {
            if (!a.TryGetValue(k, out var v) || v == null) return cur;
            float x;
            try { x = Convert.ToSingle(v, CultureInfo.InvariantCulture); } catch { return cur; }
            return float.IsNaN(x) || float.IsInfinity(x) ? cur : x;
        }

        /// <summary>Seconds it keeps sounding after the sound stops (the reverb and echo dying away).</summary>
        public float Tail()
        {
            var r = FxRecipe.Of(Kind);
            if (r == null) return 0f; // (whatever the amount: it may be keyed up)
            float t = 0f;
            float scale = 0.5f + Size;
            if (r.Reverb > 0f)
            {
                float g = FxDsp.RoomFeedback(r.Room, Size);
                t = Mathf.Max(t, Mathf.Log(0.001f) / Mathf.Log(Mathf.Clamp(g, 0.1f, 0.995f)) * 0.0367f + r.PreDelay * scale);
            }
            if (r.Echo > 0f && r.EchoMix > 0f)
                t = Mathf.Max(t, r.Echo * scale * (1f + Mathf.Log(0.001f) / Mathf.Log(Mathf.Clamp(r.EchoBack, 0.05f, 0.9f))));
            if (r.Wobble > 0f) t = Mathf.Max(t, 0.02f);
            return Mathf.Min(10f, t);
        }
    }

    /// <summary>
    /// Runs effects on a stream of stereo (or mono) samples, keeping what it needs between calls: the same code plays
    /// a clip in Studio and fills the render's mix, so both sound the same. Not thread-safe; one per sound.
    /// </summary>
    internal sealed class FxDsp
    {
        private string _kind;
        private int _rate;
        private FxRecipe _r;
        private float _amt = -1f;
        /// <summary>Silent at amount 0: its memory is cleared when it comes back (not every block meanwhile).</summary>
        private bool _idle;

        // tone filters (two low-passes for a steep muffle, one high-pass), per side
        private readonly Biquad _lp1L = new Biquad(), _lp2L = new Biquad(), _hpL = new Biquad();
        private readonly Biquad _lp1R = new Biquad(), _lp2R = new Biquad(), _hpR = new Biquad();
        private float _lpAt = -1f, _hpAt = -1f;

        private float[] _wobL, _wobR;
        private int _wobPos;
        private double _wobPhase;

        private float[] _preBuf;
        private int _prePos;
        private Reverb _verb;

        private float[] _echoL, _echoR;
        private int _echoPos;
        private float _echoLpL, _echoLpR;

        /// <summary>Forget what was sounding (a jump on the timeline, a new start).</summary>
        public void Reset() => _kind = null;

        public static float RoomFeedback(float room, float size) => Mathf.Clamp(room + (size - 0.5f) * 0.3f, 0f, 0.985f) * 0.28f + 0.7f;

        private void Setup(string kind, int rate)
        {
            _idle = false;
            _kind = kind;
            _rate = rate;
            _r = FxRecipe.Of(kind);
            _lpAt = _hpAt = -1f;
            _lp1L.Clear(); _lp2L.Clear(); _hpL.Clear(); _lp1R.Clear(); _lp2R.Clear(); _hpR.Clear();
            _echoLpL = _echoLpR = 0f;
            _wobPhase = 0;
            _wobPos = _prePos = _echoPos = 0;
            // buffers are kept and cleared when they're the right size: this runs on the audio thread at every start
            _wobL = Fresh(_wobL, _r != null && _r.Wobble > 0f ? (int)(rate * (_r.Wobble * 2f + 4f) / 1000f) + 4 : 0);
            _wobR = Fresh(_wobR, _wobL?.Length ?? 0);
            bool verb = _r != null && _r.Reverb > 0f;
            _preBuf = Fresh(_preBuf, verb ? Math.Max(1, (int)(rate * _r.PreDelay * 1.5f) + 2) : 0);
            if (!verb) _verb = null;
            else if (_verb != null && _verb.Rate == rate) _verb.Clear();
            else _verb = new Reverb(rate);
            _echoL = Fresh(_echoL, _r != null && _r.Echo > 0f && _r.EchoMix > 0f ? (int)(rate * _r.Echo * 1.5f) + 4 : 0);
            _echoR = Fresh(_echoR, _echoL?.Length ?? 0);
        }

        /// <summary>A zeroed buffer of `n` (the old one cleared when it's that size; none for 0).</summary>
        private static float[] Fresh(float[] old, int n)
        {
            if (n <= 0) return null;
            if (old != null && old.Length == n) { Array.Clear(old, 0, n); return old; }
            return new float[n];
        }

        /// <summary>
        /// The effect over `frames` frames of `buf` (interleaved, `channels` wide, from `at`), in place. `amount`
        /// scales the choice's amount (the scene's space keyed over time); it eases over the block.
        /// </summary>
        public void Process(float[] buf, int at, int frames, int channels, int rate, FxChoice c, float amount = 1f)
        {
            if (c == null || frames <= 0 || channels <= 0) { _amt = 0f; return; }
            string kind = c.Kind ?? "";
            if (kind != _kind || rate != _rate) Setup(kind, rate);
            var r = _r;
            if (r == null) { _amt = 0f; return; }
            float target = Mathf.Clamp01(c.Amount * amount);
            float a0 = _amt < 0f ? target : _amt;
            _amt = target;
            // nothing to do while it's off (what rang is forgotten: at 0 only the dry sound is heard)
            if (a0 <= 0.0001f && target <= 0.0001f) { _idle = true; return; }
            if (_idle) Setup(kind, rate);

            float size = 0.5f + c.Size; // 0.5×..1.5× of the recipe's times
            float bright = Mathf.Pow(2f, c.Tone * 1.5f);
            float ny = rate * 0.45f;
            float hi = Mathf.Min(ny, r.HighCut * bright), lo = Mathf.Clamp(r.LowCut * Mathf.Pow(2f, c.Tone * 0.5f), 10f, ny * 0.5f);
            bool useLp = r.HighCut < 18000f || c.Tone < -0.01f, useHp = r.LowCut > 25f;
            if (useLp && Math.Abs(hi - _lpAt) > 0.5f) { _lpAt = hi; _lp1L.LowPass(hi, rate); _lp2L.LowPass(hi, rate); _lp1R.LowPass(hi, rate); _lp2R.LowPass(hi, rate); }
            if (useHp && Math.Abs(lo - _hpAt) > 0.5f) { _hpAt = lo; _hpL.HighPass(lo, rate); _hpR.HighPass(lo, rate); }
            float k = 1f + r.Drive * 6f, kNorm = 1f / Mathf.Pow(k, 0.6f);

            // wobble
            float wobMid = r.Wobble * 0.001f * rate, wobSwing = wobMid;
            double wobStep = 2.0 * Math.PI * r.WobbleRate / rate;

            // reverb
            int pre = _preBuf == null ? 0 : Mathf.Clamp((int)(r.PreDelay * size * rate), 0, _preBuf.Length - 1);
            if (_verb != null) _verb.Set(RoomFeedback(r.Room, c.Size), Mathf.Clamp01(r.Damp - c.Tone * 0.3f));
            float verbGain = r.Reverb * 3f;

            // echo
            int echoLen = _echoL == null ? 0 : Mathf.Clamp((int)(r.Echo * size * rate), 1, _echoL.Length - 1);
            float echoCut = 1f - Mathf.Exp(-2f * Mathf.PI * Mathf.Min(ny, 3500f * bright) / rate);

            float inv = 1f / frames;
            for (int f = 0; f < frames; f++)
            {
                int i = at + f * channels;
                float inL = buf[i], inR = channels > 1 ? buf[i + 1] : inL;
                float l = inL, rr = inR;
                if (useHp) { l = _hpL.Run(l); rr = _hpR.Run(rr); }
                if (useLp) { l = _lp2L.Run(_lp1L.Run(l)); rr = _lp2R.Run(_lp1R.Run(rr)); }
                if (r.Drive > 0f) { l = Tanh(l * k) * kNorm; rr = Tanh(rr * k) * kNorm; }
                if (_wobL != null)
                {
                    int n = _wobL.Length;
                    _wobL[_wobPos] = l;
                    _wobR[_wobPos] = rr;
                    _wobPhase += wobStep;
                    if (_wobPhase > 2.0 * Math.PI) _wobPhase -= 2.0 * Math.PI;
                    float dl = 1f + wobMid + wobSwing * (float)Math.Sin(_wobPhase), dr = 1f + wobMid + wobSwing * (float)Math.Cos(_wobPhase);
                    l = Tap(_wobL, _wobPos, dl, n);
                    rr = Tap(_wobR, _wobPos, dr, n);
                    _wobPos = (_wobPos + 1) % n;
                }
                float outL = l * r.Dry, outR = rr * r.Dry;
                if (_verb != null)
                {
                    float m = (l + rr) * 0.5f;
                    if (pre > 0)
                    {
                        int n = _preBuf.Length;
                        _preBuf[_prePos] = m;
                        m = _preBuf[(_prePos - pre + n) % n];
                        _prePos = (_prePos + 1) % n;
                    }
                    _verb.Run(m, out float vl, out float vr);
                    outL += vl * verbGain;
                    outR += vr * verbGain;
                }
                if (_echoL != null)
                {
                    int n = _echoL.Length;
                    int rd = (_echoPos - echoLen + n) % n;
                    float el = _echoL[rd], er = _echoR[rd];
                    // repeats lose their top, and cross sides a little
                    _echoLpL += (el - _echoLpL) * echoCut;
                    _echoLpR += (er - _echoLpR) * echoCut;
                    _echoL[_echoPos] = l + (_echoLpL * 0.75f + _echoLpR * 0.25f) * r.EchoBack;
                    _echoR[_echoPos] = rr + (_echoLpR * 0.75f + _echoLpL * 0.25f) * r.EchoBack;
                    _echoPos = (_echoPos + 1) % n;
                    outL += el * r.EchoMix;
                    outR += er * r.EchoMix;
                }
                outL *= r.Level;
                outR *= r.Level;
                float u = a0 + (target - a0) * (f * inv);
                buf[i] = inL + (outL - inL) * u;
                if (channels > 1) buf[i + 1] = inR + (outR - inR) * u;
            }
        }

        private static float Tap(float[] b, int pos, float delay, int n)
        {
            float p = pos - delay;
            while (p < 0f) p += n;
            int i0 = (int)p;
            float fr = p - i0;
            int i1 = (i0 + 1) % n;
            i0 %= n;
            return b[i0] + (b[i1] - b[i0]) * fr;
        }

        private static float Tanh(float x)
        {
            if (x > 4f) return 1f;
            if (x < -4f) return -1f;
            float e = Mathf.Exp(2f * x);
            return (e - 1f) / (e + 1f);
        }

        /// <summary>A two-pole filter (the usual cookbook one), direct form I.</summary>
        private sealed class Biquad
        {
            private float _b0, _b1, _b2, _a1, _a2, _x1, _x2, _y1, _y2;
            public void Clear() { _x1 = _x2 = _y1 = _y2 = 0f; }
            public void LowPass(float hz, int rate) => Make(hz, rate, true);
            public void HighPass(float hz, int rate) => Make(hz, rate, false);
            private void Make(float hz, int rate, bool low)
            {
                double w = 2.0 * Math.PI * hz / rate, cs = Math.Cos(w), al = Math.Sin(w) / (2.0 * 0.7071);
                double a0 = 1.0 + al;
                double b1 = low ? 1.0 - cs : -(1.0 + cs), b0 = low ? (1.0 - cs) / 2.0 : (1.0 + cs) / 2.0;
                _b0 = (float)(b0 / a0); _b1 = (float)(b1 / a0); _b2 = (float)(b0 / a0);
                _a1 = (float)(-2.0 * cs / a0); _a2 = (float)((1.0 - al) / a0);
            }
            public float Run(float x)
            {
                float y = _b0 * x + _b1 * _x1 + _b2 * _x2 - _a1 * _y1 - _a2 * _y2;
                if (Math.Abs(y) < 1e-20f) y = 0f; // no denormals in the tail
                _x2 = _x1; _x1 = x; _y2 = _y1; _y1 = y;
                return y;
            }
        }

        /// <summary>A small room-style reverb: eight damped comb filters into four all-passes on each side, the right a little longer than the left.</summary>
        private sealed class Reverb
        {
            private static readonly int[] CombTune = { 1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617 };
            private static readonly int[] PassTune = { 556, 441, 341, 225 };
            private const int Spread = 23;
            private readonly float[][] _cl = new float[8][], _cr = new float[8][], _al = new float[4][], _ar = new float[4][];
            private readonly int[] _cpl = new int[8], _cpr = new int[8], _apl = new int[4], _apr = new int[4];
            private readonly float[] _fl = new float[8], _fr = new float[8];
            private float _fb = 0.84f, _damp = 0.2f;
            public readonly int Rate;

            public void Clear()
            {
                foreach (var b in _cl) Array.Clear(b, 0, b.Length);
                foreach (var b in _cr) Array.Clear(b, 0, b.Length);
                foreach (var b in _al) Array.Clear(b, 0, b.Length);
                foreach (var b in _ar) Array.Clear(b, 0, b.Length);
                Array.Clear(_fl, 0, 8);
                Array.Clear(_fr, 0, 8);
            }

            public Reverb(int rate)
            {
                Rate = rate;
                float s = rate / 44100f;
                for (int i = 0; i < 8; i++)
                {
                    _cl[i] = new float[Math.Max(1, (int)(CombTune[i] * s))];
                    _cr[i] = new float[Math.Max(1, (int)((CombTune[i] + Spread) * s))];
                }
                for (int i = 0; i < 4; i++)
                {
                    _al[i] = new float[Math.Max(1, (int)(PassTune[i] * s))];
                    _ar[i] = new float[Math.Max(1, (int)((PassTune[i] + Spread) * s))];
                }
            }

            public void Set(float feedback, float damp)
            {
                _fb = feedback;
                _damp = damp * 0.4f;
            }

            public void Run(float x, out float l, out float r)
            {
                float input = x * 0.015f;
                l = r = 0f;
                for (int i = 0; i < 8; i++)
                {
                    l += Comb(_cl[i], ref _cpl[i], ref _fl[i], input);
                    r += Comb(_cr[i], ref _cpr[i], ref _fr[i], input);
                }
                for (int i = 0; i < 4; i++)
                {
                    l = Pass(_al[i], ref _apl[i], l);
                    r = Pass(_ar[i], ref _apr[i], r);
                }
            }

            private float Comb(float[] b, ref int p, ref float store, float x)
            {
                float y = b[p];
                store = y * (1f - _damp) + store * _damp;
                if (Math.Abs(store) < 1e-20f) store = 0f;
                b[p] = x + store * _fb;
                if (++p >= b.Length) p = 0;
                return y;
            }

            private static float Pass(float[] b, ref int p, float x)
            {
                float bo = b[p];
                if (Math.Abs(bo) < 1e-20f) bo = 0f;
                b[p] = x + bo * 0.5f;
                if (++p >= b.Length) p = 0;
                return bo - x;
            }
        }
    }
}
