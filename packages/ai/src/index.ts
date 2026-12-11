/**
 * IdealTree Edge AI Runtime
 *
 * Local, privacy-first inference with built-in models — no cloud calls.
 * Models run entirely in-process on the edge node.
 */

import { IdealTreeError } from "@idealtree/core";

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly loaded: boolean;
  readonly kind: ModelKind;
}

export type ModelKind = "text" | "embed" | "classify";

export interface InferenceRequest {
  readonly prompt: string;
  readonly maxTokens?: number;
  /** Optional document context for grounded answers. */
  readonly context?: string;
  readonly modelId?: string;
}

export interface InferenceResult {
  readonly text: string;
  readonly modelId: string;
  readonly tokensUsed: number;
  readonly scores?: Record<string, number>;
}

export interface EmbeddingResult {
  readonly modelId: string;
  readonly vector: number[];
  readonly dimensions: number;
  readonly tokensUsed: number;
}

export interface EdgeAIRuntimeOptions {
  /** Auto-register and load built-in models. Default: true. */
  preloadBuiltins?: boolean;
  defaultModelId?: string;
}

interface LoadedModel {
  info: ModelInfo;
  infer?: (req: InferenceRequest) => Promise<InferenceResult>;
  embed?: (text: string) => Promise<EmbeddingResult>;
}

const POSITIVE = new Set([
  "good", "great", "excellent", "love", "amazing", "happy", "wonderful",
  "best", "awesome", "fantastic", "positive", "glad", "delight", "success",
]);
const NEGATIVE = new Set([
  "bad", "terrible", "hate", "awful", "sad", "worst", "horrible", "angry",
  "negative", "fail", "failure", "poor", "broken", "upset", "disaster",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function countTokens(text: string): number {
  return tokenize(text).length || 1;
}

/** Extractive summarizer: pick highest-scoring sentences. */
function summarize(text: string, maxSentences = 2): string {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (sentences.length <= maxSentences) return sentences.join(" ");

  const freq = new Map<string, number>();
  for (const sentence of sentences) {
    for (const tok of tokenize(sentence)) {
      if (tok.length < 3) continue;
      freq.set(tok, (freq.get(tok) ?? 0) + 1);
    }
  }

  const ranked = sentences
    .map((sentence, index) => {
      const score = tokenize(sentence).reduce((sum, tok) => sum + (freq.get(tok) ?? 0), 0);
      return { sentence, index, score: score / Math.sqrt(sentence.length) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.index - b.index);

  return ranked.map((r) => r.sentence).join(" ");
}

function sentiment(text: string): InferenceResult {
  const tokens = tokenize(text);
  let pos = 0;
  let neg = 0;
  for (const tok of tokens) {
    if (POSITIVE.has(tok)) pos += 1;
    if (NEGATIVE.has(tok)) neg += 1;
  }
  const total = pos + neg || 1;
  const score = (pos - neg) / total;
  const label = score > 0.15 ? "positive" : score < -0.15 ? "negative" : "neutral";
  return {
    text: label,
    modelId: "edge-sentiment",
    tokensUsed: tokens.length || 1,
    scores: { positive: pos / total, negative: neg / total, compound: score },
  };
}

/** Hashing-trick embedding — deterministic local vectors, no external model. */
function embedText(text: string, dimensions = 64): EmbeddingResult {
  const vector = new Array<number>(dimensions).fill(0);
  const tokens = tokenize(text);
  for (const tok of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      hash ^= tok.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % dimensions;
    const sign = hash & 0x80000000 ? -1 : 1;
    vector[idx]! += sign;
  }
  // L2 normalize
  const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0)) || 1;
  for (let i = 0; i < vector.length; i++) vector[i]! /= norm;
  return {
    modelId: "edge-embedder",
    vector,
    dimensions,
    tokensUsed: tokens.length || 1,
  };
}

function answerQuestion(prompt: string, context?: string): InferenceResult {
  const question = prompt.trim();
  const source = context?.trim() || "";
  if (!source) {
    return {
      text: "No local context provided. Pass `context` to ground the answer on-device.",
      modelId: "edge-qa",
      tokensUsed: countTokens(question),
    };
  }

  const qTokens = new Set(tokenize(question).filter((t) => t.length > 2));
  const sentences = source
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let best = sentences[0] ?? source;
  let bestScore = -1;
  for (const sentence of sentences) {
    const tokens = tokenize(sentence);
    const overlap = tokens.filter((t) => qTokens.has(t)).length;
    const score = overlap / (Math.sqrt(tokens.length) || 1);
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }

  return {
    text: best,
    modelId: "edge-qa",
    tokensUsed: countTokens(question) + countTokens(source),
    scores: { relevance: Math.max(0, bestScore) },
  };
}

function classifyIntent(prompt: string): InferenceResult {
  const text = prompt.toLowerCase();
  const rules: Array<{ label: string; patterns: RegExp[] }> = [
    { label: "sync", patterns: [/sync/, /replicate/, /offline/, /peer/] },
    { label: "storage", patterns: [/store/, /blob/, /file/, /persist/] },
    { label: "ai", patterns: [/infer/, /embed/, /model/, /predict/] },
    { label: "mesh", patterns: [/mesh/, /network/, /connect/, /websocket/] },
    { label: "query", patterns: [/find/, /search/, /get/, /list/, /what/] },
  ];
  const scores: Record<string, number> = {};
  let best = "general";
  let bestScore = 0;
  for (const rule of rules) {
    const hits = rule.patterns.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
    scores[rule.label] = hits;
    if (hits > bestScore) {
      bestScore = hits;
      best = rule.label;
    }
  }
  return {
    text: best,
    modelId: "edge-intent",
    tokensUsed: countTokens(prompt),
    scores,
  };
}

export class EdgeAIRuntime {
  private readonly models = new Map<string, LoadedModel>();
  private defaultModelId: string;

  constructor(options: EdgeAIRuntimeOptions = {}) {
    this.defaultModelId = options.defaultModelId ?? "edge-summarizer";
    if (options.preloadBuiltins !== false) {
      this.registerBuiltins();
      for (const id of this.models.keys()) {
        const model = this.models.get(id)!;
        model.info = { ...model.info, loaded: true };
      }
    }
  }

  listModels(): ModelInfo[] {
    return [...this.models.values()].map((m) => m.info);
  }

  registerModel(id: string, name: string, kind: ModelKind = "text"): ModelInfo {
    const info: ModelInfo = { id, name, loaded: false, kind };
    this.models.set(id, { info });
    return info;
  }

  async loadModel(id: string): Promise<ModelInfo> {
    const model = this.models.get(id);
    if (!model) {
      throw new IdealTreeError("MODEL_NOT_FOUND", `Unknown model: ${id}`);
    }
    if (!model.infer && !model.embed) {
      throw new IdealTreeError(
        "MODEL_UNLOADABLE",
        `Model ${id} has no local implementation. Use a built-in model or register handlers.`,
      );
    }
    model.info = { ...model.info, loaded: true };
    return model.info;
  }

  async unloadModel(id: string): Promise<void> {
    const model = this.models.get(id);
    if (!model) return;
    model.info = { ...model.info, loaded: false };
  }

  async infer(request: InferenceRequest): Promise<InferenceResult> {
    const modelId = request.modelId ?? this.defaultModelId;
    const model = this.models.get(modelId);
    if (!model) {
      throw new IdealTreeError("MODEL_NOT_FOUND", `Unknown model: ${modelId}`);
    }
    if (!model.info.loaded) {
      throw new IdealTreeError("MODEL_NOT_LOADED", `Model ${modelId} is not loaded`);
    }
    if (!model.infer) {
      throw new IdealTreeError("MODEL_NO_INFER", `Model ${modelId} does not support text inference`);
    }
    return model.infer(request);
  }

  async embed(text: string, modelId = "edge-embedder"): Promise<EmbeddingResult> {
    const model = this.models.get(modelId);
    if (!model) {
      throw new IdealTreeError("MODEL_NOT_FOUND", `Unknown model: ${modelId}`);
    }
    if (!model.info.loaded) {
      throw new IdealTreeError("MODEL_NOT_LOADED", `Model ${modelId} is not loaded`);
    }
    if (!model.embed) {
      throw new IdealTreeError("MODEL_NO_EMBED", `Model ${modelId} does not support embeddings`);
    }
    return model.embed(text);
  }

  /** Cosine similarity between two local embedding vectors. */
  similarity(a: number[], b: number[]): number {
    const n = Math.min(a.length, b.length);
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < n; i++) {
      dot += a[i]! * b[i]!;
      na += a[i]! * a[i]!;
      nb += b[i]! * b[i]!;
    }
    const denom = Math.sqrt(na) * Math.sqrt(nb);
    return denom === 0 ? 0 : dot / denom;
  }

  private registerBuiltins(): void {
    this.models.set("edge-summarizer", {
      info: { id: "edge-summarizer", name: "Edge Summarizer", loaded: false, kind: "text" },
      infer: async (req) => ({
        text: summarize(req.context ? `${req.prompt}\n${req.context}` : req.prompt, 2),
        modelId: "edge-summarizer",
        tokensUsed: countTokens(req.prompt) + countTokens(req.context ?? ""),
      }),
    });

    this.models.set("edge-sentiment", {
      info: { id: "edge-sentiment", name: "Edge Sentiment", loaded: false, kind: "classify" },
      infer: async (req) => sentiment(req.prompt),
    });

    this.models.set("edge-qa", {
      info: { id: "edge-qa", name: "Edge Q&A", loaded: false, kind: "text" },
      infer: async (req) => answerQuestion(req.prompt, req.context),
    });

    this.models.set("edge-intent", {
      info: { id: "edge-intent", name: "Edge Intent Classifier", loaded: false, kind: "classify" },
      infer: async (req) => classifyIntent(req.prompt),
    });

    this.models.set("edge-embedder", {
      info: { id: "edge-embedder", name: "Edge Embedder", loaded: false, kind: "embed" },
      embed: async (text) => embedText(text),
      infer: async (req) => {
        const result = embedText(req.prompt);
        return {
          text: `[embedding dims=${result.dimensions}]`,
          modelId: result.modelId,
          tokensUsed: result.tokensUsed,
        };
      },
    });
  }
}

export function createEdgeAI(options?: EdgeAIRuntimeOptions): EdgeAIRuntime {
  return new EdgeAIRuntime(options);
}
