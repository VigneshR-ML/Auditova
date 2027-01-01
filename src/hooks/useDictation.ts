'use client';

// Voice dictation hook. Captures the microphone with an AudioWorklet,
// resamples to 16 kHz, cuts speech into VAD chunks, transcribes them in the
// browser-local Moonshine worker and streams the resulting text into whatever
// input is bound via `value` / `onChange`. Only one microphone session can be
// active across the page at a time.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  DEFAULT_MAX_CHUNK_MS,
  DEFAULT_MIN_SPEECH_MS,
  DEFAULT_PREROLL_MS,
  DEFAULT_SILENCE_MS,
  DEFAULT_VAD_THRESHOLD,
  TARGET_SAMPLE_RATE,
  VadChunker,
  joinTranscript,
  resampleLinear,
} from '@/lib/stt/audio';
import { getMoonshineClient, isSttSupported, type SttBackend } from '@/lib/stt/client';

export type DictationPhase = 'idle' | 'requesting' | 'loading' | 'listening' | 'finishing' | 'error';

export interface DictationState {
  phase: DictationPhase;
  /** Microphone session is being requested, loaded or listening. */
  active: boolean;
  /** Model is loading or the final chunk is still transcribing. */
  busy: boolean;
  error: string | null;
  backend: SttBackend | null;
  /** Model download progress 0..1 when known. */
  progress: number | null;
  notice: string | null;
}

export interface UseDictationOptions {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  maxLength?: number;
}

export interface UseDictationResult extends DictationState {
  supported: boolean;
  toggle: () => void;
  start: () => void;
  stop: () => void;
}

// ── Cross-instance coordination: only one mic session at a time ──────────────

let activeOwner: object | null = null;
let activeStop: (() => void) | null = null;

function releaseGlobal(owner: object): void {
  if (activeOwner === owner) {
    activeOwner = null;
    activeStop = null;
  }
}

const noopSubscribe = () => () => {};
const noopServerSnapshot = () => false;

interface AudioHandles {
  ctx: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  node: AudioWorkletNode;
  sink: GainNode;
}

function phaseIsActive(phase: DictationPhase): boolean {
  return phase === 'requesting' || phase === 'loading' || phase === 'listening';
}

function micErrorMessage(err: unknown): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'Microphone permission was denied. Allow microphone access in your browser and try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone was found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The microphone is busy or unavailable in another app.';
    default:
      return `Could not start the microphone: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export function useDictation({ value, onChange, disabled = false, maxLength }: UseDictationOptions): UseDictationResult {
  const [phase, setPhase] = useState<DictationPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [backend, setBackend] = useState<SttBackend | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const supported = useSyncExternalStore(noopSubscribe, isSttSupported, noopServerSnapshot);

  const phaseRef = useRef<DictationPhase>('idle');
  const mountedRef = useRef(true);
  const ownerRef = useRef<object>({});
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const maxLengthRef = useRef(maxLength);
  const disabledRef = useRef(disabled);
  const textRef = useRef('');
  const lastEmittedRef = useRef<string | null>(null);
  const sessionRef = useRef(0);
  const tailRef = useRef<Promise<void>>(Promise.resolve());
  const audioRef = useRef<AudioHandles | null>(null);
  const vadRef = useRef<VadChunker | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const micReadyRef = useRef(false);
  const modelReadyRef = useRef(false);
  const stopRef = useRef<() => void>(() => {});

  // Latest props available to async audio callbacks.
  useEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
    maxLengthRef.current = maxLength;
    disabledRef.current = disabled;
  });

  const setPhaseSafe = useCallback((next: DictationPhase) => {
    phaseRef.current = next;
    if (mountedRef.current) setPhase(next);
  }, []);

  const teardownAudio = useCallback((): void => {
    const audio = audioRef.current;
    audioRef.current = null;
    if (!audio) return;
    try {
      audio.node.port.onmessage = null;
      audio.node.port.postMessage({ type: 'stop' });
    } catch {
      /* ignore */
    }
    try {
      audio.source.disconnect();
      audio.node.disconnect();
      audio.sink.disconnect();
    } catch {
      /* ignore */
    }
    try {
      audio.stream.getTracks().forEach((track) => track.stop());
    } catch {
      /* ignore */
    }
    void audio.ctx.close().catch(() => {});
  }, []);

  const failSession = useCallback(
    (message: string, session: number) => {
      if (session !== sessionRef.current) return;
      teardownAudio();
      vadRef.current = null;
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      releaseGlobal(ownerRef.current);
      if (!mountedRef.current) return;
      setError(message);
      setProgress(null);
      setNotice(null);
      setPhaseSafe('error');
    },
    [setPhaseSafe, teardownAudio],
  );

  const applyChunk = useCallback((rawText: string, session: number) => {
    if (session !== sessionRef.current || !mountedRef.current) return;
    const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const current = valueRef.current;
    // If the field changed since our last write (manual typing, paste, parent
    // normalisation), append the new speech to that fresh value instead of
    // overwriting it.
    if (lastEmittedRef.current === null || current !== lastEmittedRef.current) {
      textRef.current = current;
    }
    let next = joinTranscript(textRef.current, clean);
    const max = maxLengthRef.current;
    if (typeof max === 'number' && max > 0 && next.length > max) next = next.slice(0, max);
    if (next === textRef.current) return;
    textRef.current = next;
    lastEmittedRef.current = next;
    valueRef.current = next;
    onChangeRef.current(next);
  }, []);

  const enqueueTranscription = useCallback(
    (samples: Float32Array, session: number) => {
      const client = getMoonshineClient();
      const run = async () => {
        if (session !== sessionRef.current) return;
        try {
          const text = await client.transcribe(samples);
          applyChunk(text, session);
        } catch (err) {
          failSession(err instanceof Error ? err.message : String(err), session);
        }
      };
      tailRef.current = tailRef.current.then(run, run);
    },
    [applyChunk, failSession],
  );

  const syncPhase = useCallback(
    (session: number) => {
      if (session !== sessionRef.current) return;
      if (modelReadyRef.current && micReadyRef.current) {
        if (phaseRef.current === 'requesting' || phaseRef.current === 'loading') {
          setNotice(null);
          setPhaseSafe('listening');
        }
      } else if (!modelReadyRef.current && micReadyRef.current) {
        if (phaseRef.current === 'requesting') setPhaseSafe('loading');
      }
    },
    [setPhaseSafe],
  );

  const openMic = useCallback(
    async (session: number) => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        });
        if (session !== sessionRef.current || !mountedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) throw new Error('Audio capture is not supported in this browser.');
        const ctx = new AudioCtor();
        try {
          await ctx.resume();
        } catch {
          /* some browsers resume only after user gesture; the click already is one */
        }
        await ctx.audioWorklet.addModule('/stt/pcm-worklet.js');
        if (session !== sessionRef.current || !mountedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          void ctx.close().catch(() => {});
          return;
        }
        const source = ctx.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(ctx, 'auditova-pcm-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
          channelCountMode: 'explicit',
          processorOptions: { chunkSize: 4096 },
        });
        const sink = ctx.createGain();
        sink.gain.value = 0;
        source.connect(node);
        node.connect(sink);
        sink.connect(ctx.destination);

        vadRef.current = new VadChunker({
          sampleRate: TARGET_SAMPLE_RATE,
          threshold: DEFAULT_VAD_THRESHOLD,
          silenceMs: DEFAULT_SILENCE_MS,
          maxChunkMs: DEFAULT_MAX_CHUNK_MS,
          minSpeechMs: DEFAULT_MIN_SPEECH_MS,
          prerollMs: DEFAULT_PREROLL_MS,
        });
        node.port.onmessage = (event: MessageEvent) => {
          if (session !== sessionRef.current) return;
          const data = event.data as { type?: string; samples?: Float32Array; sampleRate?: number } | null;
          if (!data || data.type !== 'pcm' || !data.samples) return;
          const pcm = resampleLinear(data.samples, Number(data.sampleRate) || ctx.sampleRate, TARGET_SAMPLE_RATE);
          const chunks = vadRef.current?.push(pcm) ?? [];
          for (const chunk of chunks) enqueueTranscription(chunk.samples, session);
        };
        audioRef.current = { ctx, stream, source, node, sink };
        micReadyRef.current = true;
        syncPhase(session);
      } catch (err) {
        failSession(micErrorMessage(err), session);
      }
    },
    [enqueueTranscription, failSession, syncPhase],
  );

  const start = useCallback(() => {
    const currentPhase = phaseRef.current;
    if (disabledRef.current || (currentPhase !== 'idle' && currentPhase !== 'error')) return;
    if (!isSttSupported()) {
      setError('Voice input is not supported in this browser. Use Chrome, Edge, or Safari with microphone access.');
      setPhaseSafe('error');
      return;
    }
    // Only one microphone session may be active across the page.
    if (activeStop && activeOwner !== ownerRef.current) {
      const previous = activeStop;
      previous();
    }
    activeOwner = ownerRef.current;
    activeStop = stopRef.current;

    const session = sessionRef.current + 1;
    sessionRef.current = session;
    textRef.current = valueRef.current;
    lastEmittedRef.current = null;
    micReadyRef.current = false;
    setError(null);
    setProgress(null);
    setNotice('Preparing microphone…');
    setPhaseSafe('requesting');

    const client = getMoonshineClient();
    modelReadyRef.current = client.isReady;
    if (client.info) setBackend(client.info.backend);

    unsubscribeRef.current?.();
    unsubscribeRef.current = client.subscribe((event) => {
      if (session !== sessionRef.current || !mountedRef.current) return;
      if (event.type === 'status') {
        if (event.status === 'loading') {
          if (event.backend) setBackend(event.backend);
          setNotice(event.backend === 'webgpu' ? 'Loading Moonshine for WebGPU…' : 'Loading Moonshine…');
        } else if (event.status === 'fallback') {
          setProgress(null);
          setNotice(event.message ?? 'Falling back to CPU (WASM) for speech recognition.');
        } else if (event.status === 'ready') {
          modelReadyRef.current = true;
          if (event.backend) setBackend(event.backend);
          setProgress(null);
          setNotice(null);
          syncPhase(session);
        }
        return;
      }
      if (event.type === 'progress') {
        if (typeof event.progress.progress === 'number') setProgress(event.progress.progress);
        return;
      }
      if (event.type === 'error') {
        failSession(event.message, session);
      }
    });

    client
      .ensureReady()
      .then((info) => {
        if (session !== sessionRef.current || !mountedRef.current) return;
        modelReadyRef.current = true;
        setBackend(info.backend);
        setProgress(null);
        setNotice(null);
        syncPhase(session);
      })
      .catch((err) => {
        failSession(err instanceof Error ? err.message : String(err), session);
      });

    // Capture immediately so the founder can start speaking while weights load.
    void openMic(session);
  }, [failSession, openMic, setPhaseSafe, syncPhase]);

  const stop = useCallback(() => {
    const currentPhase = phaseRef.current;
    if (currentPhase === 'idle' || currentPhase === 'finishing') return;
    if (currentPhase === 'error') {
      releaseGlobal(ownerRef.current);
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      setError(null);
      setNotice(null);
      setProgress(null);
      setPhaseSafe('idle');
      return;
    }
    const session = sessionRef.current;
    const hadAudio = Boolean(audioRef.current);
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    releaseGlobal(ownerRef.current);
    teardownAudio();
    if (!hadAudio) {
      // The permission prompt / model load was still pending — cancel it.
      sessionRef.current += 1;
      if (mountedRef.current) {
        setNotice(null);
        setProgress(null);
        setError(null);
        setPhaseSafe('idle');
      }
      return;
    }
    const vad = vadRef.current;
    vadRef.current = null;
    if (vad) {
      for (const chunk of vad.flush()) enqueueTranscription(chunk.samples, session);
    }
    if (mountedRef.current) {
      setNotice(null);
      setPhaseSafe('finishing');
    }
    void tailRef.current.then(() => {
      if (session !== sessionRef.current || !mountedRef.current) return;
      if (phaseRef.current === 'finishing') setPhaseSafe('idle');
    });
  }, [enqueueTranscription, setPhaseSafe, teardownAudio]);

  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  const toggle = useCallback(() => {
    if (phaseIsActive(phaseRef.current)) stop();
    else if (phaseRef.current === 'idle' || phaseRef.current === 'error') start();
  }, [start, stop]);

  useEffect(() => {
    mountedRef.current = true;
    const owner = ownerRef.current;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      releaseGlobal(owner);
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
      vadRef.current = null;
      teardownAudio();
    };
  }, [teardownAudio]);

  const active = phase === 'requesting' || phase === 'loading' || phase === 'listening';
  return {
    phase,
    active,
    busy: phase === 'requesting' || phase === 'loading' || phase === 'finishing',
    error,
    backend,
    progress,
    notice,
    supported,
    toggle,
    start,
    stop,
  };
}
