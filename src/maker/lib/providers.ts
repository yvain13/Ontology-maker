/**
 * One small connector per AI provider. Each is called straight from the
 * browser with the user's own key; there is no server in between.
 */
import { estimateTokens } from './document';

export type ProviderId = 'claude' | 'openai' | 'gemini' | 'openrouter';

export type FailureKind =
  | 'key' | 'credit' | 'rate' | 'blocked' | 'model' | 'too-long'
  | 'busy' | 'privacy' | 'refused' | 'cut-off' | 'format' | 'empty' | 'other';

export class AiError extends Error {
  readonly kind: FailureKind;
  constructor(kind: FailureKind, message: string) {
    super(message);
    this.name = 'AiError';
    this.kind = kind;
  }
}

export interface ModelInfo {
  id: string;
  label: string;
  free?: boolean;
  contextTokens?: number;
  maxOutputTokens?: number;
}

export interface GenerateRequest {
  key: string;
  model: ModelInfo;
  system: string;
  user: string;
  /** OpenRouter only: allow providers that may train on the text. */
  allowTraining: boolean;
}

interface Chunk {
  text?: string;
  stop?: 'cut-off' | 'refused';
  error?: { status?: number; message: string };
}

type Json = Record<string, unknown>;

export interface Provider {
  id: ProviderId;
  /** The name of the AI, as shown on the button. */
  name: string;
  /** Who receives the text. */
  company: string;
  keyUrl: string;
  keyExample: string;
  origin: string;
  modelsPath: string;
  headers: (key: string) => Record<string, string>;
  parseModels: (body: Json) => ModelInfo[];
  /** Picks the model selected at first. */
  preferred: RegExp;
  request: (input: GenerateRequest) => { path: string; body: Json };
  readChunk: (chunk: Json) => Chunk;
}

const record = (value: unknown): Json =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const positive = (value: unknown): number | undefined =>
  (typeof value === 'number' && value > 0 ? value : undefined);

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

const chatMessages = ({ system, user }: GenerateRequest) => [
  { role: 'system', content: system },
  { role: 'user', content: user },
];

/** The longest reply to ask for: what's left once the prompt is in, as both share the model's context. */
function replyTokens({ model, system, user }: GenerateRequest, wanted: number): number {
  if (!model.contextTokens) return wanted;
  // The prompt's size is an estimate, so leave some slack.
  const room = Math.floor((model.contextTokens - estimateTokens(system) - estimateTokens(user)) * 0.8);
  return Math.max(1024, Math.min(wanted, room));
}

/** OpenAI's stream format, which OpenRouter shares. */
function readChatChunk(chunk: Json): Chunk {
  if (chunk.error) {
    const error = record(chunk.error);
    return { error: { status: positive(error.code), message: text(error.message) } };
  }
  const choice = list(chunk.choices)[0] ?? {};
  const reason = choice.finish_reason;
  return {
    text: text(record(choice.delta).content),
    stop: reason === 'length' ? 'cut-off' : reason === 'content_filter' ? 'refused' : undefined,
  };
}

const claude: Provider = {
  id: 'claude',
  name: 'Claude',
  company: 'Anthropic',
  keyUrl: 'https://platform.claude.com/settings/keys',
  keyExample: 'sk-ant-…',
  origin: 'https://api.anthropic.com',
  modelsPath: '/v1/models?limit=1000',
  headers: (key) => ({
    'x-api-key': key,
    'anthropic-version': '2026-10-21',
    'anthropic-dangerous-direct-browser-access': 'true',
  }),
  parseModels: (body) => list(body.data).map((model) => ({
    id: text(model.id),
    label: text(model.display_name) || text(model.id),
    contextTokens: positive(model.max_input_tokens),
    maxOutputTokens: positive(model.max_tokens),
  })),
  preferred: /opus/,
  request: (input) => ({
    path: '/v1/messages',
    body: {
      model: input.model.id,
      max_tokens: replyTokens(input, Math.min(input.model.maxOutputTokens ?? 8192, 64_000)),
      system: input.system,
      messages: [{ role: 'user', content: input.user }],
      stream: true,
    },
  }),
  readChunk: (chunk) => {
    if (chunk.type === 'error') return { error: { message: text(record(chunk.error).message) } };
    const delta = record(chunk.delta);
    return {
      text: delta.type === 'text_delta' ? text(delta.text) : undefined,
      stop: delta.stop_reason === 'max_tokens' || delta.stop_reason === 'model_context_window_exceeded'
        ? 'cut-off'
        : delta.stop_reason === 'refusal' ? 'refused' : undefined,
    };
  },
};

const openai: Provider = {
  id: 'openai',
  name: 'OpenAI',
  company: 'OpenAI',
  keyUrl: 'https://platform.openai.com/api-keys',
  keyExample: 'sk-…',
  origin: 'https://api.openai.com',
  modelsPath: '/v1/models',
  headers: bearer,
  // The list mixes in image, audio and other models that can't do this job.
  parseModels: (body) => list(body.data)
    .filter(({ id }) => /^(gpt-|o\d|chatgpt-)/.test(text(id))
      && !/(audio|realtime|image|tts|transcribe|instruct|search|codex|deep-research|-pro\b)/.test(text(id)))
    .sort((a, b) => Number(b.created ?? 0) - Number(a.created ?? 0))
    .map((model) => ({ id: text(model.id), label: text(model.id) })),
  preferred: /^gpt-[5-9](\.\d+)?$/,
  request: (input) => ({
    path: '/v1/chat/completions',
    body: {
      model: input.model.id,
      messages: chatMessages(input),
      response_format: { type: 'json_object' },
      stream: true,
    },
  }),
  readChunk: readChatChunk,
};

const gemini: Provider = {
  id: 'gemini',
  name: 'Gemini',
  company: 'Google',
  keyUrl: 'https://aistudio.google.com/apikey',
  keyExample: 'AIza…',
  origin: 'https://generativelanguage.googleapis.com',
  modelsPath: '/v1beta/models?pageSize=1000',
  headers: (key) => ({ 'x-goog-api-key': key }),
  parseModels: (body) => list(body.models)
    .filter((model) => /^models\/gemini-/.test(text(model.name))
      && Array.isArray(model.supportedGenerationMethods)
      && model.supportedGenerationMethods.includes('generateContent')
      && !/(image|tts|audio|live|embedding|robotics|computer-use)/.test(text(model.name)))
    .map((model) => ({
      id: text(model.name).replace(/^models\//, ''),
      label: text(model.displayName) || text(model.name),
      contextTokens: positive(model.inputTokenLimit),
      maxOutputTokens: positive(model.outputTokenLimit),
    }))
    .reverse(),
  preferred: /flash(?!.*lite)/,
  request: ({ model, system, user }) => ({
    path: `/v1beta/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`,
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { responseMimeType: 'application/json' },
    },
  }),
  readChunk: (chunk) => {
    if (chunk.error) {
      const error = record(chunk.error);
      return { error: { status: positive(error.code), message: text(error.message) } };
    }
    if (record(chunk.promptFeedback).blockReason) return { stop: 'refused' };
    const candidate = list(chunk.candidates)[0] ?? {};
    const reason = text(candidate.finishReason);
    return {
      text: list(record(candidate.content).parts)
        .filter((part) => part.thought !== true)
        .map((part) => text(part.text))
        .join(''),
      stop: reason === 'MAX_TOKENS' ? 'cut-off' : reason && reason !== 'STOP' ? 'refused' : undefined,
    };
  },
};

const openrouter: Provider = {
  id: 'openrouter',
  name: 'OpenRouter',
  company: 'OpenRouter and the model provider it picks',
  keyUrl: 'https://openrouter.ai/settings/keys',
  keyExample: 'sk-or-…',
  origin: 'https://openrouter.ai',
  // Unlike the public /models list, this one needs a working key.
  modelsPath: '/api/v1/models/user',
  headers: bearer,
  parseModels: (body) => list(body.data)
    .filter((model) => {
      const outputs = record(model.architecture).output_modalities;
      return !Array.isArray(outputs) || (outputs.length === 1 && outputs[0] === 'text');
    })
    .map((model) => ({
      id: text(model.id),
      label: text(model.name) || text(model.id),
      free: text(model.id).endsWith(':free'),
      contextTokens: positive(model.context_length),
      maxOutputTokens: positive(record(model.top_provider).max_completion_tokens),
    }))
    .sort((a, b) => Number(b.free) - Number(a.free) || a.label.localeCompare(b.label)),
  preferred: /:free$/,
  request: (input) => ({
    path: '/api/v1/chat/completions',
    body: {
      model: input.model.id,
      messages: chatMessages(input),
      max_tokens: replyTokens(input, Math.min(input.model.maxOutputTokens ?? 16_000, 32_000)),
      provider: { data_collection: input.allowTraining ? 'allow' : 'deny' },
      stream: true,
    },
  }),
  readChunk: readChatChunk,
};

export const PROVIDERS: readonly Provider[] = [claude, openai, gemini, openrouter];
export const providerById = (id: ProviderId): Provider => PROVIDERS.find((provider) => provider.id === id)!;

// ─── Failures ────────────────────────────────────────────────────────────────

/** Turns a provider's reply into something the user can act on. */
export function explainFailure(provider: Provider, status: number | undefined, detail: string, key: string): AiError {
  const { name } = provider;
  if (/data policy|data_collection|privacy settings/i.test(detail)) {
    return new AiError('privacy', 'This model only runs on providers that may train on your text. Allow them in step 1, or pick another model.');
  }
  // Ordinary rate limits also mention quotas and billing. Gemini says "limit: 0" when a plan excludes the model.
  const outOfCredit = status === 429
    ? /credit balance|insufficient_quota|limit: 0\b(?!\.)/i
    : /credit balance|insufficient_quota|exceeded your current quota|billing/i;
  if (status === 402 || outOfCredit.test(detail)) {
    return new AiError('credit', `Your ${name} account has no credit left, or this model isn’t in its plan. Add credit with ${name}, or pick another model.`);
  }
  if (status === 401 || /api[_ ]key[_ ](not[_ ]valid|invalid)|invalid.{0,10}api.key/i.test(detail)) {
    return new AiError('key', `${name} didn’t accept this API key. Check that you copied all of it, then connect again.`);
  }
  if (status === 403) {
    return new AiError('key', `This API key isn’t allowed to do that. Check its permissions with ${name}, or use another key.`);
  }
  if (status === 429) {
    return new AiError('rate', `${name} is limiting how often you can ask. Wait a minute and try again, or pick another model.`);
  }
  if (status === 404) {
    return new AiError('model', 'This model isn’t available to your key. Pick another model in step 1.');
  }
  if (status === 413 || /context (length|window)|too long|too many tokens|maximum context/i.test(detail)) {
    return new AiError('too-long', 'The document is too long for this model. Pick another model, or use a shorter document.');
  }
  if ((status !== undefined && status >= 500) || /overloaded|unavailable/i.test(detail)) {
    return new AiError('busy', `${name} is having trouble right now. Try again in a few minutes.`);
  }
  const safeDetail = (key ? detail.split(key).join('[key]') : detail).slice(0, 300);
  return new AiError('other', `${name} couldn’t do this${safeDetail ? `. It said: “${safeDetail}”` : ' and gave no reason. Try another model.'}`);
}

async function call(provider: Provider, path: string, key: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${provider.origin}${path}`, {
      ...init,
      headers: { ...provider.headers(key), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    // Headers can't carry characters such as curly quotes, which a bad paste adds.
    if (/[^\x20-\x7E]/.test(key)) throw explainFailure(provider, 401, '', key);
    throw new AiError('blocked', `Couldn’t reach ${provider.name}. Check your internet connection, and any ad blocker, VPN or work network that may be blocking it.`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    let detail = body;
    try {
      const parsed: unknown = JSON.parse(body);
      const error = record(record(Array.isArray(parsed) ? parsed[0] : parsed).error);
      detail = [text(error.message), text(error.code), text(error.type)].filter(Boolean).join(' ') || body;
    } catch { /* Not JSON, so use the body as it is. */ }
    throw explainFailure(provider, response.status, detail, key);
  }
  return response;
}

export async function listModels(provider: Provider, key: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const response = await call(provider, provider.modelsPath, key, { signal });
  const models = provider.parseModels(record(await response.json())).filter((model) => model.id);
  if (models.length === 0) {
    throw new AiError('model', `This ${provider.name} key can’t use any text models. Check its permissions.`);
  }
  return models;
}

export function defaultModel(provider: Provider, models: ModelInfo[]): ModelInfo {
  return models.find((model) => provider.preferred.test(model.id)) ?? models[0];
}

/** Sends one request and returns the whole reply, reporting it as it arrives. */
export async function generate(
  provider: Provider,
  input: GenerateRequest,
  onText: (soFar: string) => void,
  signal: AbortSignal,
): Promise<string> {
  const { path, body } = provider.request(input);
  const response = await call(provider, path, input.key, { method: 'POST', body: JSON.stringify(body), signal });
  let reply = '';
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const chunk = provider.readChunk(record(parsed));
    if (chunk.error) throw explainFailure(provider, chunk.error.status, chunk.error.message, input.key);
    if (chunk.text) {
      reply += chunk.text;
      onText(reply);
    }
    if (chunk.stop === 'cut-off') {
      throw new AiError('cut-off', 'The AI’s reply was cut off before it finished. Pick another model, or use a shorter document.');
    }
    if (chunk.stop === 'refused') {
      throw new AiError('refused', `${provider.name} declined to work on this document. Pick another model, or use another document.`);
    }
  };

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = pending.split(/\r?\n/);
      pending = done ? '' : lines.pop() ?? '';
      lines.forEach(handle);
      if (done) return reply;
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof AiError || signal.aborted) throw error;
    throw new AiError('blocked', `The connection to ${provider.name} dropped before the reply finished. Try again.`);
  }
}
