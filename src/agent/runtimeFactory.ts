/**
 * Unified Agent Runtime Factory
 *
 * Single entry point for constructing lean, low-token Direct API adapters
 * across chapter generation, interactive copilot, QC repair, and eval runs.
 */

import type { AIConfig } from '../services/aiClient.js';
import { AnthropicDirectAdapter } from './adapters/AnthropicDirectAdapter.js';
import { OpenAIDirectAdapter } from './adapters/OpenAIDirectAdapter.js';
import type { AgentRuntimeAdapter } from './adapters/types.js';

export type ResolvedRuntimeKind = 'anthropic_direct' | 'openai_direct';

export function resolveRuntimeKind(provider: string): ResolvedRuntimeKind {
  const normalized = (provider || '').toLowerCase();
  if (normalized === 'anthropic' || normalized === 'anthropic_direct' || normalized === 'claude') {
    return 'anthropic_direct';
  }
  return 'openai_direct';
}

export function createAgentRuntimeAdapter(aiConfig: AIConfig): {
  runtime: ResolvedRuntimeKind;
  adapter: AgentRuntimeAdapter;
} {
  const runtime = resolveRuntimeKind(aiConfig.provider);
  if (runtime === 'anthropic_direct') {
    return {
      runtime,
      adapter: new AnthropicDirectAdapter({
        model: aiConfig.model,
        apiKey: aiConfig.apiKey,
        baseUrl: aiConfig.baseUrl,
      }),
    };
  }

  return {
    runtime,
    adapter: new OpenAIDirectAdapter({
      model: aiConfig.model,
      apiKey: aiConfig.apiKey || 'local-key',
      baseUrl: aiConfig.baseUrl,
    }),
  };
}
