// Pure audio helpers for browser-local dictation: 16 kHz resampling, RMS
// voice-activity chunking and transcript joining. No DOM or Web Audio APIs are
// touched here so everything is unit-testable in Node.

export const TARGET_SAMPLE_RATE = 16000;
export const FRAME_MS = 20;
export const DEFAULT_VAD_THRESHOLD = 0.012;
export const DEFAULT_SILENCE_MS = 700;
export const DEFAULT_MAX_CHUNK_MS = 15000;
export const DEFAULT_MIN_SPEECH_MS = 250;
export const DEFAULT_PREROLL_MS = 200;
/** Unvoiced frames kept after the last voiced frame so word tails are not cut. */
const TAIL_KEEP_FRAMES = 2;

/** Root-mean-square level of a frame, 0..1. */
export function rms(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

/**
 * Linear-interpolation resampler. Good enough for speech (16 kHz mono) and
 * deterministic across browsers. Returns a new Float32Array.
 */
export function resampleLinear(
  input: Float32Array,
  inputRate: number,
  outputRate: number = TARGET_SAMPLE_RATE,
): Float32Array {
  if (!input || input.length === 0) return new Float32Array(0);
  if (!Number.isFinite(inputRate) || inputRate <= 0) throw new Error('Invalid input sample rate');
  if (!Number.isFinite(outputRate) || outputRate <= 0) throw new Error('Invalid output sample rate');
  if (inputRate === outputRate) return Float32Array.from(input);
  const outputLength = Math.max(1, Math.round((input.length * outputRate) / inputRate));
  const ratio = inputRate / outputRate;
  const out = new Float32Array(outputLength);
  const last = input.length - 1;
  for (let i = 0; i < outputLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[Math.min(idx, last)] ?? 0;
    const b = input[Math.min(idx + 1, last)] ?? a;
    const v = a + (b - a) * frac;
    out[i] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

export interface VadOptions {
  sampleRate?: number;
  /** RMS threshold above which a 20 ms frame counts as speech. */
  threshold?: number;
  /** Trailing silence that ends an utterance. */
  silenceMs?: number;
  /** Hard cap on a single chunk (sent for transcription). */
  maxChunkMs?: number;
  /** Utterances with less voiced audio than this are discarded as noise. */
  minSpeechMs?: number;
  /** Audio kept before the first voiced frame. */
  prerollMs?: number;
}

export interface SpeechChunk {
  samples: Float32Array;
  durationMs: number;
  voicedMs: number;
}

/**
 * Energy-based voice activity chunker. Feed it 16 kHz mono samples; it returns
 * finished speech chunks whenever the speaker pauses (≥ silenceMs) or the
 * utterance reaches maxChunkMs. `flush()` emits whatever speech is buffered.
 */
export class VadChunker {
  readonly sampleRate: number;
  private readonly threshold: number;
  private readonly frameSamples: number;
  private readonly silenceFramesNeeded: number;
  private readonly maxFrames: number;
  private readonly minVoicedFrames: number;
  private readonly prerollMaxFrames: number;

  private carry: Float32Array = new Float32Array(0);
  private preRoll: Float32Array[] = [];
  private inSpeech = false;
  private utterance: Float32Array[] = [];
  private voicedFrames = 0;
  private trailingSilenceFrames = 0;

  constructor(options: VadOptions = {}) {
    this.sampleRate = options.sampleRate ?? TARGET_SAMPLE_RATE;
    this.threshold = options.threshold ?? DEFAULT_VAD_THRESHOLD;
    this.frameSamples = Math.max(1, Math.round((this.sampleRate * FRAME_MS) / 1000));
    const silenceMs = options.silenceMs ?? DEFAULT_SILENCE_MS;
    const maxChunkMs = options.maxChunkMs ?? DEFAULT_MAX_CHUNK_MS;
    const minSpeechMs = options.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS;
    const prerollMs = options.prerollMs ?? DEFAULT_PREROLL_MS;
    this.silenceFramesNeeded = Math.max(1, Math.ceil(silenceMs / FRAME_MS));
    this.maxFrames = Math.max(1, Math.floor(maxChunkMs / FRAME_MS));
    this.minVoicedFrames = Math.max(1, Math.ceil(minSpeechMs / FRAME_MS));
    this.prerollMaxFrames = Math.max(0, Math.round(prerollMs / FRAME_MS));
  }

  /** True while an utterance is open. */
  get active(): boolean {
    return this.inSpeech;
  }

  push(input: Float32Array): SpeechChunk[] {
    const chunks: SpeechChunk[] = [];
    if (!input || input.length === 0) return chunks;
    let data: Float32Array;
    if (this.carry.length > 0) {
      data = new Float32Array(this.carry.length + input.length);
      data.set(this.carry, 0);
      data.set(input, this.carry.length);
    } else {
      data = input;
    }
    let offset = 0;
    while (offset + this.frameSamples <= data.length) {
      const frame = data.slice(offset, offset + this.frameSamples);
      offset += this.frameSamples;
      this.processFrame(frame, chunks);
    }
    this.carry = offset < data.length ? data.slice(offset) : new Float32Array(0);
    return chunks;
  }

  /** End the current utterance and emit any buffered speech. */
  flush(): SpeechChunk[] {
    const chunks: SpeechChunk[] = [];
    if (this.inSpeech) {
      this.emit(chunks, this.trimTrailingSilence());
    }
    this.resetUtterance();
    this.preRoll = [];
    this.carry = new Float32Array(0);
    return chunks;
  }

  private processFrame(frame: Float32Array, out: SpeechChunk[]): void {
    const voiced = rms(frame) >= this.threshold;
    if (!this.inSpeech) {
      if (this.prerollMaxFrames > 0) {
        this.preRoll.push(frame);
        if (this.preRoll.length > this.prerollMaxFrames) this.preRoll.shift();
      }
      if (!voiced) return;
      this.inSpeech = true;
      this.utterance = this.preRoll.slice();
      this.preRoll = [];
      this.voicedFrames = 1;
      this.trailingSilenceFrames = 0;
      return;
    }

    this.utterance.push(frame);
    if (voiced) {
      this.voicedFrames += 1;
      this.trailingSilenceFrames = 0;
    } else {
      this.trailingSilenceFrames += 1;
    }

    if (this.trailingSilenceFrames >= this.silenceFramesNeeded) {
      this.emit(out, this.trimTrailingSilence());
      this.resetUtterance();
      return;
    }

    if (this.utterance.length >= this.maxFrames) {
      // Hard cut at maxChunkMs; stay in speech so the rest continues in the
      // next chunk without waiting for a pause.
      this.emitChunk(out, this.utterance, this.voicedFrames);
      this.utterance = [];
      this.voicedFrames = 0;
      this.trailingSilenceFrames = 0;
    }
  }

  private trimTrailingSilence(): Float32Array[] {
    if (this.trailingSilenceFrames <= TAIL_KEEP_FRAMES) return this.utterance.slice();
    const keep = Math.max(0, this.utterance.length - this.trailingSilenceFrames + TAIL_KEEP_FRAMES);
    return this.utterance.slice(0, keep);
  }

  private emit(out: SpeechChunk[], frames: Float32Array[]): void {
    if (this.voicedFrames < this.minVoicedFrames || frames.length === 0) return;
    this.emitChunk(out, frames, this.voicedFrames);
  }

  private emitChunk(out: SpeechChunk[], frames: Float32Array[], voicedFrames: number): void {
    if (frames.length === 0) return;
    const total = frames.length * this.frameSamples;
    const samples = new Float32Array(total);
    let offset = 0;
    for (const frame of frames) {
      samples.set(frame, offset);
      offset += frame.length;
    }
    out.push({
      samples,
      durationMs: Math.round((total / this.sampleRate) * 1000),
      voicedMs: Math.round((voicedFrames * this.frameSamples / this.sampleRate) * 1000),
    });
  }

  private resetUtterance(): void {
    this.inSpeech = false;
    this.utterance = [];
    this.voicedFrames = 0;
    this.trailingSilenceFrames = 0;
  }
}

/**
 * Append dictated text to an existing field value with sensible spacing.
 * Keeps punctuation that the transcriber already produced.
 */
export function joinTranscript(base: string, addition: string): string {
  const add = String(addition || '').trim();
  if (!add) return base;
  if (!base) return add;
  if (/[\s\n(\[{/"'\-–—]$/.test(base)) return base + add;
  if (/^[,.;:!?)\]}%]/.test(add)) return base + add;
  return `${base} ${add}`;
}
