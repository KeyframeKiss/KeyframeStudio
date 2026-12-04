/**
 * Audio files Studio can't read itself (MP3, OGG, FLAC, M4A…) are decoded here, by the window's own decoder, and
 * saved as a WAV that Studio then copies into UserData/audio. Also the voice-over recorder's WAV writer.
 */

/** Kinds of audio that can be added (WAVs go straight to Studio; the rest are turned into WAV first). */
export const AUDIO_EXT = /\.(wav|mp3|ogg|oga|opus|flac|m4a|aac|mp4|webm|weba|wma|aif|aiff)$/i;
export const isWav = (name: string) => /\.wav$/i.test(name);

/** Interleaved 16-bit PCM WAV from per-channel samples. */
export function encodeWav(channels: Float32Array[], rate: number): ArrayBuffer {
  const nch = Math.max(1, Math.min(2, channels.length));
  const frames = channels[0]?.length ?? 0;
  const bytes = frames * nch * 2;
  // the RIFF sizes are 32-bit
  if (36 + bytes > 0xffffffff) throw new AudioFileError('That sound is too long to save as a WAV');
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nch, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * nch * 2, true);
  v.setUint16(32, nch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, bytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < nch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i] || 0));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  return buf;
}

/** The rate files are decoded at (and saved at). */
const DECODE_RATE = 48000;
/** The longest a file may be once decoded: an hour (a 48 kHz stereo WAV of it is ~690 MB, well inside its 4 GB sizes). */
const MAX_SECONDS = 60 * 60;
/** The biggest file read before decoding (a long lossless file; most hour-long files are far smaller). */
const MAX_FILE_BYTES = 1024 * 1048576;

/** A reason a file can't be added that is worth showing as it is (not "couldn't decode"). */
export class AudioFileError extends Error {}
const tooLong = () => new AudioFileError('That file is over an hour long: cut it shorter first');
const tooBig = () => new AudioFileError('That file is too big (over 1 GB): cut it shorter first');

/**
 * Any audio the window can play, decoded at 48 kHz and written as a WAV (stereo at most). Decoded offline (no output
 * device, no resampling to the device's rate). `data` is used up: decoding takes it over.
 */
export async function toWav(data: ArrayBuffer): Promise<ArrayBuffer> {
  if (data.byteLength > MAX_FILE_BYTES) throw tooBig();
  const ctx = new OfflineAudioContext(2, 1, DECODE_RATE);
  const audio = await ctx.decodeAudioData(data);
  if (audio.duration > MAX_SECONDS + 1) throw tooLong();
  const chans = [];
  for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) chans.push(audio.getChannelData(c));
  return encodeWav(chans, audio.sampleRate);
}

/** The file's name without its extension, safe to save under. */
export const stemOf = (name: string) =>
  (name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'Audio').slice(0, 100);

/**
 * A file the user picked or dropped, ready for Studio: a WAV's own path, or another kind turned into a WAV (saved by
 * the window in its own folder; Studio copies it into UserData/audio). Throws with a readable reason.
 */
export async function wavPathFor(input: { path?: string; file?: File }): Promise<string> {
  const name = input.file?.name ?? input.path ?? '';
  if (!AUDIO_EXT.test(name)) throw new Error('That isn’t an audio file this can read (WAV, MP3, OGG, FLAC, M4A…)');
  if (isWav(name) && input.path) return input.path;
  const api = window.studioEx;
  if (!api?.saveWav) throw new Error('Only WAV files can be added here');
  if (input.file && !isWav(name) && input.file.size > MAX_FILE_BYTES) throw tooBig();
  let bytes: ArrayBuffer;
  if (input.file) bytes = await input.file.arrayBuffer();
  else if (input.path && api.readAudio) bytes = await api.readAudio(input.path);
  else throw new Error('Couldn’t read that file');
  let wav: ArrayBuffer;
  try {
    // the bytes aren't needed after decoding, so they're handed over rather than copied
    wav = isWav(name) ? bytes : await toWav(bytes);
  } catch (e) {
    if (e instanceof AudioFileError) throw e;
    throw new Error('Couldn’t decode that file — is it a sound the window can play?');
  }
  return api.saveWav(stemOf(name), new Uint8Array(wav));
}

/**
 * The microphone, recording until stopped: chunks of samples as they come, a level for the meter, and the time (on
 * its own clock) each chunk started, so the take can be lined up with when the timeline started playing.
 */
export class Recorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  /** Peak of the latest chunk (0..1), for a meter. */
  level = 0;
  /** The recorder clock (s) when the first sample was captured. */
  startedAt = 0;
  rate = 48000;
  /** Extra delay the input reports (s): what's heard was said this much earlier. */
  latency = 0;

  /** True when the asked-for microphone wasn't there and the PC's default was used instead. */
  fellBack = false;

  async start(deviceId?: string) {
    const open = (id?: string) =>
      navigator.mediaDevices.getUserMedia({
        audio: { deviceId: id ? { exact: id } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
    try {
      this.stream = await open(deviceId);
    } catch (e) {
      // a saved microphone that's been unplugged (or given a new id): the default instead, once
      const n = (e as DOMException)?.name;
      if (!deviceId || (n !== 'OverconstrainedError' && n !== 'NotFoundError')) throw e;
      this.stream = await open();
      this.fellBack = true;
    }
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.rate = this.ctx.sampleRate;
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = this.ctx.createScriptProcessor(2048, 1, 1);
    this.startedAt = -1;
    this.node.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      if (this.startedAt < 0) this.startedAt = e.playbackTime - d.length / this.rate;
      this.chunks.push(new Float32Array(d));
      let p = 0;
      for (let i = 0; i < d.length; i += 4) p = Math.max(p, Math.abs(d[i]));
      this.level = p;
    };
    src.connect(this.node);
    // a processor only runs while connected to the output (it outputs silence)
    this.node.connect(this.ctx.destination);
    const track = this.stream.getAudioTracks()[0];
    const settings = track?.getSettings() as MediaTrackSettings & { latency?: number };
    this.latency = (settings?.latency ?? 0) + (this.ctx.baseLatency ?? 0);
  }

  /** The recorder clock now (s). */
  now() {
    return this.ctx?.currentTime ?? 0;
  }

  /** Stop and give back the take, starting `skip` seconds in. */
  async stop(skip = 0): Promise<Float32Array> {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close().catch(() => undefined);
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const c of this.chunks) {
      all.set(c, o);
      o += c.length;
    }
    this.chunks = [];
    const from = Math.max(0, Math.min(total, Math.round(skip * this.rate)));
    return all.subarray(from);
  }

  cancel() {
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => undefined);
    this.chunks = [];
  }
}
