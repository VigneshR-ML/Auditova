// Main-thread client for the browser-local Moonshine worker. One lazily created
// module worker handles model loading (WebGPU first, WASM fallback) and
// serialized transcription; audio never leaves the browser.

export type SttBackend = 'webgpu' | 'wasm';

export interface SttProgress {
  backend: SttBackend | null;
  file: string;
  loaded: number;
  total: number;
  /** 0..1 when known. */
  progress: number | null;
}

export type SttEvent =
  | { type: 'status'; status: 'loading' | 'ready' | 'fallback'; backend?: SttBackend; model?: string; message?: string }
  | { type: 'progress'; progress: SttProgress }
  | { type: 'error'; message: string };

type SttListener = (event: SttEvent) => void;

interface PendingRequest {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
}

interface ReadyWaiter {
  resolve: (info: { backend: SttBackend; model: string }) => void;
  reject: (err: Error) => void;
}

export const DEFAULT_MOONSHINE_MODEL = 'onnx-community/moonshine-tiny-ONNX';

function configuredModel(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_MOONSHINE_MODEL || '').trim();
  return fromEnv || DEFAULT_MOONSHINE_MODEL;
}

function asBackend(value: unknown): SttBackend | null {
  return value === 'webgpu' || value === 'wasm' ? value : null;
}

export class MoonshineClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private readyWaiters: ReadyWaiter[] = [];
  private listeners = new Set<SttListener>();
  private readyInfo: { backend: SttBackend; model: string } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly modelId: string = configuredModel()) {}

  get isReady(): boolean {
    return this.readyInfo !== null;
  }

  get info(): { backend: SttBackend; model: string } | null {
    return this.readyInfo;
  }

  subscribe(listener: SttListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: SttEvent): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event);
      } catch {
        /* listener errors must not break the worker bridge */
      }
    }
  }

  private spawn(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker('/stt/moonshine-worker.js', { type: 'module', name: 'auditova-moonshine' });
    worker.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
    worker.onerror = (event: ErrorEvent) => {
      const detail = event?.message ? `: ${event.message}` : '';
      this.fail(`The speech-to-text worker could not be loaded${detail}`);
    };
    worker.onmessageerror = () => this.fail('The speech-to-text worker sent an unreadable message');
    this.worker = worker;
    worker.postMessage({ type: 'init', modelId: this.modelId });
    return worker;
  }

  private handleMessage(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    const type = msg.type;
    if (type === 'status') {
      const status = msg.status === 'ready' || msg.status === 'fallback' ? msg.status : 'loading';
      this.emit({
        type: 'status',
        status,
        backend: asBackend(msg.backend) ?? undefined,
        model: typeof msg.model === 'string' ? msg.model : undefined,
        message: typeof msg.message === 'string' ? msg.message : undefined,
      });
      return;
    }
    if (type === 'progress') {
      const total = Number(msg.total) || 0;
      const loaded = Number(msg.loaded) || 0;
      let progress: number | null = null;
      if (typeof msg.progress === 'number' && Number.isFinite(msg.progress)) {
        const p = msg.progress > 1 ? msg.progress / 100 : msg.progress;
        progress = Math.max(0, Math.min(1, p));
      } else if (total > 0) {
        progress = Math.max(0, Math.min(1, loaded / total));
      }
      this.emit({
        type: 'progress',
        progress: {
          backend: asBackend(msg.backend),
          file: typeof msg.file === 'string' ? msg.file : '',
          loaded,
          total,
          progress,
        },
      });
      return;
    }
    if (type === 'ready') {
      const backend = asBackend(msg.backend) ?? 'wasm';
      const model = typeof msg.model === 'string' ? msg.model : this.modelId;
      this.readyInfo = { backend, model };
      this.emit({ type: 'status', status: 'ready', backend, model });
      for (const waiter of this.readyWaiters.splice(0)) waiter.resolve({ backend, model });
      return;
    }
    if (type === 'result') {
      const id = Number(msg.id);
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      request.resolve(typeof msg.text === 'string' ? msg.text : '');
      return;
    }
    if (type === 'error') {
      const message = typeof msg.message === 'string' && msg.message ? msg.message : 'Speech-to-text failed';
      if (msg.id !== undefined && msg.id !== null) {
        const id = Number(msg.id);
        const request = this.pending.get(id);
        if (request) {
          this.pending.delete(id);
          request.reject(new Error(message));
          return;
        }
      }
      this.fail(message);
    }
  }

  private fail(message: string): void {
    const error = new Error(message);
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    for (const waiter of this.readyWaiters.splice(0)) waiter.reject(error);
    this.readyInfo = null;
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.emit({ type: 'error', message });
  }

  /** Start loading the model if needed and resolve once it can transcribe. */
  ensureReady(): Promise<{ backend: SttBackend; model: string }> {
    if (this.readyInfo) return Promise.resolve(this.readyInfo);
    try {
      this.spawn();
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    return new Promise((resolve, reject) => {
      this.readyWaiters.push({ resolve, reject });
    });
  }

  /** Transcribe one mono 16 kHz Float32Array chunk. Calls are serialized. */
  transcribe(samples: Float32Array): Promise<string> {
    const copy = new Float32Array(samples);
    const job = async (): Promise<string> => {
      if (!this.readyInfo) await this.ensureReady();
      const worker = this.spawn();
      const id = this.nextId;
      this.nextId += 1;
      return new Promise<string>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        worker.postMessage({ type: 'transcribe', id, audio: copy }, [copy.buffer]);
      });
    };
    const run = this.queue.then(job, job);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Tear down the worker (used on hard reset; not part of normal dictation). */
  dispose(): void {
    const error = new Error('Speech-to-text client disposed');
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
    for (const waiter of this.readyWaiters.splice(0)) waiter.reject(error);
    this.readyInfo = null;
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.listeners.clear();
  }
}

let singleton: MoonshineClient | null = null;

export function getMoonshineClient(): MoonshineClient {
  if (!singleton) singleton = new MoonshineClient();
  return singleton;
}

export function resetMoonshineClient(): void {
  singleton?.dispose();
  singleton = null;
}

/** Browser capabilities required for voice dictation. */
export function isSttSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof Worker === 'undefined') return false;
  const nav = navigator as Navigator & { mediaDevices?: MediaDevices };
  if (!nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== 'function') return false;
  const AudioCtor =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return false;
  if (!('audioWorklet' in AudioCtor.prototype)) return false;
  return true;
}
