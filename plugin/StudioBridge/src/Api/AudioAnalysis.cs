using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace StudioEX.Bridge.Api
{
    /// <summary>Reading a clip's samples: how loud it is, when someone is talking, where the hits and beats are.</summary>
    internal static class AudioAnalysis
    {
        /// <summary>
        /// How much someone is talking, 100 values per second of the file (0..1): loud enough compared with the clip's
        /// loudest part, held through short gaps between words and eased out (so music under it doesn't pump).
        /// </summary>
        public static float[] Talk(float[] mono, int rate)
        {
            if (mono == null || mono.Length == 0 || rate <= 0) return new float[0];
            // exactly 100 per second of the file, whatever its rate (22050 / 100 isn't a whole number)
            int n = (int)Math.Ceiling(mono.Length * 100.0 / rate);
            var rms = new float[n];
            float max = 1e-6f;
            for (int b = 0; b < n; b++)
            {
                double s = 0;
                int i0 = (int)((long)b * rate / 100), e = Math.Min(mono.Length, Math.Max(i0 + 1, (int)((long)(b + 1) * rate / 100)));
                for (int i = i0; i < e; i++) s += mono[i] * mono[i];
                rms[b] = (float)Math.Sqrt(s / Math.Max(1, e - i0));
                if (rms[b] > max) max = rms[b];
            }
            float gate = max * 0.06f; // about -24 dB under the loudest part
            var o = new float[n];
            float cur = 0f;
            int hold = 0;
            for (int b = 0; b < n; b++)
            {
                bool on = rms[b] > gate;
                if (on) hold = 25; // 250 ms between words still counts as talking
                float target = on || hold-- > 0 ? 1f : 0f;
                cur += (target - cur) * (target > cur ? 0.5f : 0.06f); // in quickly (20 ms), out slowly (~350 ms)
                o[b] = cur;
            }
            return o;
        }

        /// <summary>How loud the clip sounds, in dB (0 = full scale): the average of its 400 ms stretches, quiet ones left out.</summary>
        public static float Loudness(float[] mono, int rate)
        {
            if (mono == null || mono.Length == 0 || rate <= 0) return -100f;
            int win = Math.Max(1, (int)(rate * 0.4f));
            var vals = new List<double>();
            for (int i0 = 0; i0 < mono.Length; i0 += win / 2)
            {
                int e = Math.Min(mono.Length, i0 + win);
                double s = 0;
                for (int i = i0; i < e; i++) s += mono[i] * mono[i];
                vals.Add(s / Math.Max(1, e - i0));
                if (e == mono.Length) break;
            }
            if (vals.Count == 0) return -100f;
            double loudest = vals.Max();
            if (loudest <= 1e-12) return -100f;
            // silence and very quiet parts (more than 30 dB under the loudest) don't pull it down
            var kept = vals.Where(v => v > loudest * 0.001).ToList();
            double mean = kept.Average();
            return (float)(10 * Math.Log10(Math.Max(mean, 1e-12)));
        }

        /// <summary>The loudest sample (0..1).</summary>
        public static float Peak(float[] mono)
        {
            float p = 0f;
            if (mono != null) for (int i = 0; i < mono.Length; i++) { float a = Math.Abs(mono[i]); if (a > p) p = a; }
            return p;
        }

        public sealed class Beats
        {
            /// <summary>Hits (drums, plucks, syllables), seconds into the file.</summary>
            public List<float> Onsets = new List<float>();
            /// <summary>The beat, seconds into the file (empty when there's no steady one).</summary>
            public List<float> Grid = new List<float>();
            public float Bpm;
            /// <summary>How sure (0..1) that there's a steady beat.</summary>
            public float Confidence;
        }

        /// <summary>
        /// Hits and the beat: how much the low, middle and high bands jump up 100 times a second (onset strength),
        /// its peaks (hits), the repeat that fits it best between 60 and 190 BPM (tempo) and where that grid lines up.
        /// </summary>
        public static Beats Find(float[] mono, int rate)
        {
            var res = new Beats();
            if (mono == null || mono.Length < rate || rate <= 0) return res;
            const int Fps = 100;
            int hop = Math.Max(1, rate / Fps);
            int n = mono.Length / hop;
            double fps = (double)rate / hop; // frames per second exactly (22050 / 220 isn’t 100)
            // three bands from one-pole splits: under ~200 Hz, the middle, over ~2.5 kHz
            float cLo = 1f - Mathf.Exp(-2f * Mathf.PI * 200f / rate), cHi = 1f - Mathf.Exp(-2f * Mathf.PI * 2500f / rate);
            float lo = 0f, hiLp = 0f;
            var eLo = new double[n];
            var eMid = new double[n];
            var eHi = new double[n];
            for (int f = 0; f < n; f++)
            {
                double sl = 0, sm = 0, sh = 0;
                for (int i = f * hop, e = i + hop; i < e; i++)
                {
                    float x = mono[i];
                    lo += cLo * (x - lo);
                    hiLp += cHi * (x - hiLp);
                    float mid = hiLp - lo, hi = x - hiLp;
                    sl += lo * lo; sm += mid * mid; sh += hi * hi;
                }
                eLo[f] = sl; eMid[f] = sm; eHi[f] = sh;
            }
            // onset strength: how much each band's (log) energy rose, summed
            var odf = new float[n];
            for (int f = 1; f < n; f++)
            {
                double d = 0;
                d += Math.Max(0, Math.Log10(eLo[f] + 1e-9) - Math.Log10(eLo[f - 1] + 1e-9)) * 1.4;
                d += Math.Max(0, Math.Log10(eMid[f] + 1e-9) - Math.Log10(eMid[f - 1] + 1e-9));
                d += Math.Max(0, Math.Log10(eHi[f] + 1e-9) - Math.Log10(eHi[f - 1] + 1e-9)) * 0.8;
                // quiet parts count less (a rise in near-silence isn't a hit)
                double level = Math.Log10(eLo[f] + eMid[f] + eHi[f] + 1e-9);
                odf[f] = (float)(d * Mathf.Clamp01((float)(level + 7.0) / 4f));
            }
            // hits: peaks over a local threshold (the median around them plus a margin), at least 70 ms apart
            int half = 50;
            var sorted = new float[2 * half + 1];
            int last = -100;
            float mean = odf.Average();
            for (int f = 2; f < n - 2; f++)
            {
                if (odf[f] < odf[f - 1] || odf[f] < odf[f + 1] || odf[f] < odf[f - 2] || odf[f] < odf[f + 2]) continue;
                int a = Math.Max(0, f - half), b = Math.Min(n - 1, f + half), cnt = b - a + 1;
                Array.Copy(odf, a, sorted, 0, cnt);
                Array.Sort(sorted, 0, cnt);
                float med = sorted[cnt / 2];
                if (odf[f] > med * 1.6f + mean * 0.35f && f - last >= 7)
                {
                    res.Onsets.Add((float)(f / fps));
                    last = f;
                }
            }
            // tempo: the lag (0.316–1 s) where the onset strength repeats best, nudged towards ~120 BPM
            int minLag = Fps * 60 / 190, maxLag = Fps * 60 / 60;
            if (n < maxLag * 4) return res;
            double bestScore = 0, total = 0;
            int bestLag = 0;
            var centred = odf.Select(v => (double)(v - mean)).ToArray();
            for (int lag = minLag; lag <= maxLag; lag++)
            {
                double s = 0;
                for (int f = lag; f < n; f++) s += centred[f] * centred[f - lag];
                s /= n - lag;
                double bpm = 60.0 * fps / lag;
                double w = Math.Exp(-0.5 * Math.Pow(Math.Log(bpm / 120.0, 2) / 0.9, 2));
                s *= w;
                if (s > 0) total += s;
                if (s > bestScore) { bestScore = s; bestLag = lag; }
            }
            if (bestLag == 0 || total <= 0) return res;
            // a finer period: the parabola through the best lag and its neighbours
            double period = bestLag;
            {
                double Score(int lag)
                {
                    double s = 0;
                    for (int f = lag; f < n; f++) s += centred[f] * centred[f - lag];
                    return s / (n - lag);
                }
                double y0 = Score(bestLag - 1), y1 = Score(bestLag), y2 = Score(bestLag + 1);
                double den = y0 - 2 * y1 + y2;
                if (Math.Abs(den) > 1e-12) period = bestLag + Mathf.Clamp((float)(0.5 * (y0 - y2) / den), -0.5f, 0.5f);
            }
            // where the grid lines up: the phase with the most onset strength on it
            double bestPhase = 0, bestSum = -1;
            for (int p = 0; p < bestLag; p++)
            {
                double s = 0;
                for (double f = p; f < n; f += period) s += odf[(int)f];
                if (s > bestSum) { bestSum = s; bestPhase = p; }
            }
            res.Bpm = (float)(60.0 * fps / period);
            // sure of it: the best repeat stands out, and the grid lands on a good share of the hits
            double onGrid = 0;
            foreach (var o in res.Onsets)
            {
                double k = (o * fps - bestPhase) / period;
                if (Math.Abs(k - Math.Round(k)) * period < 4) onGrid++;
            }
            res.Confidence = Mathf.Clamp01((float)(bestScore / (total / (maxLag - minLag + 1)) / 6.0) * 0.5f + (res.Onsets.Count > 0 ? (float)(onGrid / res.Onsets.Count) : 0f) * 0.6f);
            // each beat moved onto the strongest onset within 40 ms (a drummer isn't a metronome)
            for (double f = bestPhase; f < n; f += period)
            {
                int c = Math.Min(n - 1, (int)Math.Round(f)), best = c;
                for (int d = -4; d <= 4; d++)
                {
                    int g = c + d;
                    if (g >= 0 && g < n && odf[g] > odf[best]) best = g;
                }
                res.Grid.Add((float)((odf[best] > odf[c] * 1.5f ? best : c) / fps));
            }
            return res;
        }
    }
}
