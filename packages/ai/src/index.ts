/**
 * IdealTree Edge AI Runtime — Phase 3 scaffold.
 *
 * Future: local model loading, inference, and privacy-preserving embeddings.
 */

import { IdealTreeError } from "@idealtree/core";

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly loaded: boolean;
}

export interface InferenceRequest {
  readonly prompt: string;
  readonly maxTokens?: number;
}

export interface InferenceResult {
  readonly text: string;
  readonly modelId: string;
  readonly tokensUsed: number;
}

export interface EdgeAIRuntimeOptions {
  /** Reserved for future model registry paths. */
  modelDir?: string;
}

export class EdgeAIRuntime {
  private readonly models = new Map<string, ModelInfo>();

  constructor(_options: EdgeAIRuntimeOptions = {}) {}

  listModels(): ModelInfo[] {
    return [...this.models.values()];
  }

  /** Register a model metadata entry (weights loading comes in Phase 3). */
  registerModel(id: string, name: string): ModelInfo {
    const info: ModelInfo = { id, name, loaded: false };
    this.models.set(id, info);
    return info;
  }

  async loadModel(id: string): Promise<ModelInfo> {
    const model = this.models.get(id);
    if (!model) {
      throw new IdealTreeError("MODEL_NOT_FOUND", `Unknown model: ${id}`);
    }
    throw new IdealTreeError(
      "NOT_IMPLEMENTED",
      "Edge AI model loading is scheduled for Phase 3 (see Roadmap.md).",
    );
  }

  async infer(_request: InferenceRequest): Promise<InferenceResult> {
    throw new IdealTreeError(
      "NOT_IMPLEMENTED",
      "Edge AI inference is scheduled for Phase 3 (see Roadmap.md).",
    );
  }
}

export function createEdgeAI(options?: EdgeAIRuntimeOptions): EdgeAIRuntime {
  return new EdgeAIRuntime(options);
}
