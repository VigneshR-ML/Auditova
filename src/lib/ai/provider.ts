// Provider-agnostic LLM layer. One JSON-returning call primitive used by the
// courtroom stages. When no provider is configured, `detectLlm()` returns null
// and the deterministic rules engine runs instead — the app never requires an
// AI key to boot.

export type LlmProviderId = 'openai' | 'anthropic' | 'google' | 'openrouter' | 'groq' | 'ollama';

export interface LlmConfig {
  provider: LlmProviderId;
  model: string;
  label: string;
}

export interface LlmUsage {
  input_tokens: number;
  output_tokens: number;
}

export class LlmError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

interface ProviderPreset {
  envKey: string;
  defaultModel: string;
  label: string;
}

const PRESETS: Record<LlmProviderId, ProviderPreset> = {
  openai: { envKey: 'OPENAI_API_KEY', defaultModel: 'gpt-4o-mini', label: 'OpenAI' },
  anthropic: { envKey: 'ANTHROPIC_API_KEY', defaultModel: 'claude-sonnet-4-5', label: 'Anthropic' },
  google: { envKey: 'GOOGLE_GENERATIVE_AI_API_KEY', defaultModel: 'gemini-2.5-flash', label: 'Google' },
  openrouter: { envKey: 'OPENROUTER_API_KEY', defaultModel: 'openai/gpt-4o-mini', label: 'OpenRouter' },
  groq: { envKey: 'GROQ_API_KEY', defaultModel: 'openai/gpt-oss-20b', label: 'Groq' },
  ollama: { envKey: 'OLLAMA_BASE_URL', defaultModel: 'llama3.1', label: 'Ollama' },
};

const PROVIDER_ORDER: LlmProviderId[] = ['openai', 'anthropic', 'google', 'openrouter', 'groq', 'ollama'];

function env(name: string): string {
  return (process.env[name] || '').trim();
}

export function isLlmProvider(value: string): value is LlmProviderId {
  return (PROVIDER_ORDER as string[]).includes(value);
}

/** Detect the active LLM from env. Returns null when none is configured. */
export function detectLlm(): LlmConfig | null {
  const explicit = env('LLM_PROVIDER').toLowerCase();
  let provider: LlmProviderId | null = null;

  if (explicit && isLlmProvider(explicit)) {
    if (explicit === 'ollama') {
      // Ollama is only used when explicitly selected or its URL is explicitly set.
      if (env('OLLAMA_BASE_URL')) provider = 'ollama';
    } else if (env(PRESETS[explicit].envKey)) {
      provider = explicit;
    }
  } else if (!explicit) {
    for (const candidate of PROVIDER_ORDER) {
      if (candidate === 'ollama') {
        // OLLAMA_BASE_URL has a documented default, so do not auto-detect it.
        continue;
      }
      if (env(PRESETS[candidate].envKey)) {
        provider = candidate;
        break;
      }
    }
  }

  if (!provider) return null;
  const preset = PRESETS[provider];
  const model = env('LLM_MODEL') || preset.defaultModel;
  return {
    provider,
    model,
    label: `${preset.label} · ${model}`,
  };
}

export function engineDescription(): { id: string; label: string; model?: string; is_rules: boolean } {
  const cfg = detectLlm();
  if (!cfg) {
    return {
      id: 'rules',
      label: 'Rules engine · deterministic, keyless',
      is_rules: true,
    };
  }
  return {
    id: cfg.provider,
    label: cfg.label,
    model: cfg.model,
    is_rules: false,
  };
}

/** Pull the first JSON object/array out of a model response (handles code fences and prose). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates: string[] = [];
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  candidates.push(trimmed);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try to slice to outermost object / array
    }
    const firstObj = candidate.indexOf('{');
    const firstArr = candidate.indexOf('[');
    const starts = [firstObj, firstArr].filter((n) => n >= 0);
    if (starts.length === 0) continue;
    const start = Math.min(...starts);
    const open = candidate[start];
    const close = open === '{' ? '}' : ']';
    const end = candidate.lastIndexOf(close);
    if (end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        // keep trying
      }
    }
  }
  throw new LlmError('Model did not return parseable JSON');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const llmQueue: (() => void)[] = [];
let llmActive = 0;
let providerCooldownUntil = 0;

async function withLlmSlot<T>(task: () => Promise<T>): Promise<T> {
  const max = Math.max(1, Math.min(4, Number(env('LLM_CONCURRENCY')) || 2));
  if (llmActive >= max) await new Promise<void>((resolve) => llmQueue.push(resolve));
  llmActive += 1;
  try {
    return await task();
  } finally {
    llmActive -= 1;
    llmQueue.shift()?.();
  }
}

function retryDelayMs(err: unknown, attempt: number): number {
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/try again in\s+([\d.]+)s/i);
  if (match) return Math.min(20_000, Math.max(500, Math.ceil(Number(match[1]) * 1000) + 250));
  return Math.min(5_000, 500 * attempt);
}

interface RawResult {
  text: string;
  usage: LlmUsage;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0;
}

async function callOpenAiCompatible(
  url: string,
  headers: Record<string, string>,
  model: string,
  system: string,
  user: string,
  maxTokens: number,
  temperature: number,
  timeoutMs: number,
  extraBody: Record<string, unknown> = {},
): Promise<RawResult> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      ...extraBody,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new LlmError(`LLM request failed (${res.status}): ${body.slice(0, 300)}`, res.status, res.status === 429 || res.status >= 500);
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = json.choices?.[0]?.message?.content ?? '';
  if (!text.trim()) throw new LlmError('LLM returned an empty response');
  return {
    text,
    usage: { input_tokens: num(json.usage?.prompt_tokens), output_tokens: num(json.usage?.completion_tokens) },
  };
}

async function callAnthropic(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  maxTokens: number,
  temperature: number,
  timeoutMs: number,
): Promise<RawResult> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature,
      system: `${system}\n\nRespond with a single JSON object and nothing else.`,
      messages: [{ role: 'user', content: user }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new LlmError(`Anthropic request failed (${res.status}): ${body.slice(0, 300)}`, res.status, res.status === 429 || res.status >= 500);
  }
  const json = (await res.json()) as {
    content?: { type?: string; text?: string }[];
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = (json.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
  if (!text.trim()) throw new LlmError('Anthropic returned an empty response');
  return {
    text,
    usage: { input_tokens: num(json.usage?.input_tokens), output_tokens: num(json.usage?.output_tokens) },
  };
}

async function callGoogle(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  maxTokens: number,
  temperature: number,
  timeoutMs: number,
): Promise<RawResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new LlmError(`Google AI request failed (${res.status}): ${body.slice(0, 300)}`, res.status, res.status === 429 || res.status >= 500);
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (!text.trim()) throw new LlmError('Google AI returned an empty response');
  return {
    text,
    usage: { input_tokens: num(json.usageMetadata?.promptTokenCount), output_tokens: num(json.usageMetadata?.candidatesTokenCount) },
  };
}

async function callOllama(
  baseUrl: string,
  model: string,
  system: string,
  user: string,
  temperature: number,
  timeoutMs: number,
): Promise<RawResult> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: 'json',
      options: { temperature },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new LlmError(`Ollama request failed (${res.status}): ${body.slice(0, 300)}`, res.status, res.status >= 500);
  }
  const json = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };
  const text = json.message?.content ?? '';
  if (!text.trim()) throw new LlmError('Ollama returned an empty response');
  return {
    text,
    usage: { input_tokens: num(json.prompt_eval_count), output_tokens: num(json.eval_count) },
  };
}

async function callOnce(
  cfg: LlmConfig,
  system: string,
  user: string,
  maxTokens: number,
  temperature: number,
  timeoutMs: number,
): Promise<RawResult> {
  switch (cfg.provider) {
    case 'openai': {
      const key = env('OPENAI_API_KEY');
      if (!key) throw new LlmError('OPENAI_API_KEY is not set');
      return callOpenAiCompatible(
        `${env('OPENAI_BASE_URL') || 'https://api.openai.com/v1'}/chat/completions`,
        { authorization: `Bearer ${key}` },
        cfg.model,
        system,
        user,
        maxTokens,
        temperature,
        timeoutMs,
      );
    }
    case 'openrouter': {
      const key = env('OPENROUTER_API_KEY');
      if (!key) throw new LlmError('OPENROUTER_API_KEY is not set');
      return callOpenAiCompatible(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          authorization: `Bearer ${key}`,
          'http-referer': env('APP_URL') || 'https://auditova.app',
          'x-title': 'Auditova',
        },
        cfg.model,
        system,
        user,
        maxTokens,
        temperature,
        timeoutMs,
      );
    }
    case 'groq': {
      const key = env('GROQ_API_KEY');
      if (!key) throw new LlmError('GROQ_API_KEY is not set');
      return callOpenAiCompatible(
        'https://api.groq.com/openai/v1/chat/completions',
        { authorization: `Bearer ${key}` },
        cfg.model,
        system,
        user,
        maxTokens,
        temperature,
        timeoutMs,
      );
    }
    case 'anthropic': {
      const key = env('ANTHROPIC_API_KEY');
      if (!key) throw new LlmError('ANTHROPIC_API_KEY is not set');
      return callAnthropic(key, cfg.model, system, user, maxTokens, temperature, timeoutMs);
    }
    case 'google': {
      const key = env('GOOGLE_GENERATIVE_AI_API_KEY');
      if (!key) throw new LlmError('GOOGLE_GENERATIVE_AI_API_KEY is not set');
      return callGoogle(key, cfg.model, system, user, maxTokens, temperature, timeoutMs);
    }
    case 'ollama': {
      return callOllama(env('OLLAMA_BASE_URL') || 'http://127.0.0.1:11434', cfg.model, system, user, temperature, timeoutMs);
    }
  }
}

export interface LlmJsonRequest {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Override detected config (tests). */
  config?: LlmConfig | null;
}

export interface LlmJsonResult {
  data: unknown;
  usage: LlmUsage;
  provider: LlmProviderId;
  model: string;
}

/**
 * Call the active LLM and parse a JSON value. Retries transient failures once.
 * Returns null when no provider is configured. Throws LlmError on persistent
 * failure so callers can fall back to the rules engine.
 */
export async function llmJson(req: LlmJsonRequest): Promise<LlmJsonResult | null> {
  const cfg = req.config === undefined ? detectLlm() : req.config;
  if (!cfg) return null;

  // A provider-wide rate limit applies to the whole process. Failing fast during
  // its cooldown prevents every evidence document from independently retrying
  // the same 429 and blocking the resumable hearing lease.
  if (providerCooldownUntil > Date.now()) {
    throw new LlmError('LLM provider is cooling down after a rate-limit response', 429, false);
  }

  const maxTokens = req.maxTokens ?? 2000;
  const temperature = req.temperature ?? 0.2;
  const timeoutMs = Math.min(req.timeoutMs ?? 45_000, 90_000);
  let lastError: unknown;

  const attempts = 2;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const raw = await withLlmSlot(() => callOnce(cfg, req.system, req.user, maxTokens, temperature, timeoutMs));
      const data = extractJson(raw.text);
      return { data, usage: raw.usage, provider: cfg.provider, model: cfg.model };
    } catch (err) {
      lastError = err;
      if (err instanceof LlmError && err.status === 429) {
        providerCooldownUntil = Math.max(providerCooldownUntil, Date.now() + retryDelayMs(err, attempt));
      }
      const retryable = err instanceof LlmError ? err.retryable : err instanceof Error && /timeout|abort|fetch failed/i.test(err.message);
      if (attempt < attempts && retryable) {
        await sleep(retryDelayMs(err, attempt));
        continue;
      }
      break;
    }
  }
  throw lastError instanceof Error ? lastError : new LlmError(String(lastError));
}
