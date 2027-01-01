#!/usr/bin/env node
// Copies the browser-local speech-to-text runtime into public/ so the Moonshine
// worker never needs a CDN: Transformers.js (web ESM build, with its bare
// `onnxruntime-web/webgpu` import rewritten to the self-hosted ORT bundle) and
// the ONNX Runtime WebGPU/web WASM artifacts it loads.
//
// Generated files are gitignored; this runs automatically before `dev`/`build`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.join(root, 'node_modules');

const STT_DIR = path.join(root, 'public', 'stt');
const ORT_DIR = path.join(root, 'public', 'ort');

const ORT_BUNDLE_NAME = 'ort.webgpu.bundle.min.mjs';
const ORT_BUNDLE_URL = `/ort/${ORT_BUNDLE_NAME}`;
const WASM_FACTORY = 'ort-wasm-simd-threaded.asyncify.mjs';
const WASM_BINARY = 'ort-wasm-simd-threaded.asyncify.wasm';

function read(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`Missing STT asset source: ${path.relative(root, file)}. Run npm install first.`);
  }
  return fs.readFileSync(file);
}

function main() {
  fs.mkdirSync(STT_DIR, { recursive: true });
  fs.mkdirSync(ORT_DIR, { recursive: true });

  // 1. Transformers.js web ESM build, with the bare ONNX Runtime specifier
  //    rewritten to the self-hosted bundle so browsers can load it from a
  //    module worker without an import map or CDN.
  const tfSrc = path.join(nm, '@huggingface', 'transformers', 'dist', 'transformers.web.min.js');
  let tf = read(tfSrc).toString('utf8');
  const bareSpecifier = /(["'])onnxruntime-web\/webgpu\1/g;
  const matches = tf.match(bareSpecifier) ?? [];
  if (matches.length === 0) {
    throw new Error('transformers.web.min.js no longer imports "onnxruntime-web/webgpu" — update scripts/copy-stt-assets.mjs');
  }
  tf = tf.replace(bareSpecifier, JSON.stringify(ORT_BUNDLE_URL));
  fs.writeFileSync(path.join(STT_DIR, 'transformers.web.min.js'), tf);

  // 2. ONNX Runtime Web bundle + the asyncify WASM artifacts it resolves from
  //    env.backends.onnx.wasm.wasmPaths (set in public/stt/moonshine-worker.js).
  const ortDist = path.join(nm, 'onnxruntime-web', 'dist');
  for (const name of [ORT_BUNDLE_NAME, WASM_FACTORY, WASM_BINARY]) {
    fs.copyFileSync(path.join(ortDist, name), path.join(ORT_DIR, name));
  }

  const sizeMb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  const wasmSize = fs.statSync(path.join(ORT_DIR, WASM_BINARY)).size;
  console.log(`[stt] assets ready: public/stt/transformers.web.min.js (${sizeMb(Buffer.byteLength(tf))}), public/ort/${ORT_BUNDLE_NAME}, ${WASM_BINARY} (${sizeMb(wasmSize)})`);
}

main();
