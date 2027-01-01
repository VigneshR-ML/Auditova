// Browser-local Moonshine speech-to-text worker. All inference happens here in
// the browser — audio never leaves the device. Weights are fetched once from
// Hugging Face and cached by the browser (Transformers.js Cache Storage).
//
// WebGPU is attempted first; any failure loading or running it automatically
// falls back to the WASM (CPU) build. The self-hosted runtime assets are
// produced by scripts/copy-stt-assets.mjs.

import { env, pipeline } from '/stt/transformers.web.min.js';

const DEFAULT_MODEL = 'onnx-community/moonshine-tiny-ONNX';
const WASM_BASE = '/ort/';

env.allowLocalModels = false;
env.allowRemoteModels = true;
env.useBrowserCache = true;

// Load ONNX Runtime's WASM artifacts from this origin (never a CDN) and use a
// single thread so no cross-origin-isolated SharedArrayBuffer is required.
if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = {
    mjs: `${WASM_BASE}ort-wasm-simd-threaded.asyncify.mjs`,
    wasm: `${WASM_BASE}ort-wasm-simd-threaded.asyncify.wasm`,
  };
  env.backends.onnx.wasm.numThreads = 1;
}

const DEVICE_DTYPES = {
  webgpu: { encoder_model: 'fp32', decoder_model_merged: 'q4f16' },
  wasm: { encoder_model: 'quantized', decoder_model_merged: 'quantized' },
};

let modelId = DEFAULT_MODEL;
let current = null; // { pipe, device }
let initPromise = null;
let skipWebgpu = false;
let queue = Promise.resolve();

function errorMessage(err) {
  if (!err) return 'Unknown speech-to-text error';
  if (typeof err === 'string') return err;
  return err.message || String(err);
}

function hasWebGpu() {
  return typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu);
}

function postProgress(device, payload) {
  try {
    if (!payload || typeof payload !== 'object') return;
    if (payload.status !== 'progress' && payload.status !== 'done' && payload.status !== 'ready') return;
    self.postMessage({
      type: 'progress',
      backend: device,
      file: payload.file || '',
      loaded: typeof payload.loaded === 'number' ? payload.loaded : 0,
      total: typeof payload.total === 'number' ? payload.total : 0,
      progress: typeof payload.progress === 'number' ? payload.progress : undefined,
    });
  } catch {
    /* progress reporting must never break loading */
  }
}

async function loadOn(device) {
  const pipe = await pipeline('automatic-speech-recognition', modelId, {
    device,
    dtype: DEVICE_DTYPES[device],
    progress_callback: (payload) => postProgress(device, payload),
  });
  return { pipe, device };
}

function ensureModel() {
  if (current) return Promise.resolve(current);
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const devices = hasWebGpu() && !skipWebgpu ? ['webgpu', 'wasm'] : ['wasm'];
    let lastError = null;
    for (let i = 0; i < devices.length; i += 1) {
      const device = devices[i];
      try {
        self.postMessage({ type: 'status', status: 'loading', backend: device, model: modelId });
        const loaded = await loadOn(device);
        current = loaded;
        self.postMessage({ type: 'ready', backend: loaded.device, model: modelId });
        return loaded;
      } catch (err) {
        lastError = err;
        if (device === 'webgpu') {
          skipWebgpu = true;
          self.postMessage({
            type: 'status',
            status: 'fallback',
            backend: 'wasm',
            message: 'WebGPU unavailable for speech recognition; falling back to CPU (WASM).',
          });
        }
      }
    }
    throw lastError || new Error('Could not load the speech-to-text model');
  })();
  initPromise.catch(() => {
    initPromise = null;
  });
  return initPromise;
}

async function runInference(audio) {
  const active = await ensureModel();
  const output = await active.pipe(audio);
  const raw = Array.isArray(output) ? output.map((o) => (o && o.text) || '').join(' ') : (output && output.text) || '';
  return String(raw).replace(/\s+/g, ' ').trim();
}

async function transcribe(audio) {
  const input = audio instanceof Float32Array ? audio : new Float32Array(audio || []);
  // Moonshine needs a little audio to work with; ignore sub-100 ms fragments.
  if (input.length < 1600) return '';
  try {
    return await runInference(input);
  } catch (err) {
    // A runtime WebGPU failure (e.g. lost adapter) falls back to WASM once.
    if (current && current.device === 'webgpu') {
      skipWebgpu = true;
      current = null;
      initPromise = null;
      self.postMessage({
        type: 'status',
        status: 'fallback',
        backend: 'wasm',
        message: 'WebGPU transcription failed; retrying on CPU (WASM).',
      });
      return await runInference(input);
    }
    throw err;
  }
}

self.onmessage = (event) => {
  const msg = event.data || {};
  if (msg.type === 'init') {
    if (typeof msg.modelId === 'string' && msg.modelId.trim()) modelId = msg.modelId.trim();
    ensureModel().catch((err) => {
      self.postMessage({ type: 'error', message: errorMessage(err), fatal: true });
    });
    return;
  }
  if (msg.type === 'transcribe') {
    const id = msg.id;
    queue = queue.then(async () => {
      try {
        const text = await transcribe(msg.audio);
        self.postMessage({ type: 'result', id, text });
      } catch (err) {
        self.postMessage({ type: 'error', id, message: errorMessage(err) });
      }
    });
  }
};
