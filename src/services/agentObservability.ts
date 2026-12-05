/**
 * Agent Observability Service
 *
 * Full-lifecycle tracing for Novel Copilot's unified Agent Runtime:
 * - Persists every run (`agent_runs`) and every span (`agent_spans`: context_build,
 *   llm_turn, tool_call, proposal_import, post_process, eval_gate) to local SQLite.
 * - Computes cache hit rate, token economics, cost estimates, latency, and error taxonomy.
 * - Best-effort persistence: observability failures never crash generation.
 */

import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { getDb } from '../db/db.js';
import { estimateCost } from './aiJobLedger.js';

export type AgentRunStatus = 'running' | 'completed' | 'failed' | 'max_iterations' | 'cancelled';
export type AgentSpanType =
  | 'context_build'
  | 'llm_turn'
  | 'tool_call'
  | 'proposal_import'
  | 'post_process'
  | 'eval_gate';

export interface AgentRunRecord {
  id: string;
  projectId?: string;
  chapterIndex?: number;
  taskType: string;
  runtime: string;
  provider: string;
  model: string;
  contextPackageId?: string;
  promptHash?: string;
  status: AgentRunStatus;
  turns: number;
  toolCallsCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  cacheHitRate: number;
  estimatedCost: number;
  durationMs: number;
  errorMessage?: string;
  metadata: Record<string, unknown>;
  createdAt: number;
  finishedAt?: number;
}

export interface AgentSpanRecord {
  id: string;
  runId: string;
  seq: number;
  spanType: AgentSpanType;
  name: string;
  status: 'ok' | 'error';
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  durationMs: number;
  inputPreview?: string;
  outputPreview?: string;
  errorMessage?: string;
  createdAt: number;
}

export interface RecordSpanInput {
  spanType: AgentSpanType;
  name: string;
  status?: 'ok' | 'error';
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  durationMs?: number;
  inputPreview?: unknown;
  outputPreview?: unknown;
  errorMessage?: string;
}

export interface FinishRunInput {
  status: AgentRunStatus;
  turns?: number;
  toolCallsCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  durationMs?: number;
  errorMessage?: string;
  metadata?: Record<string, unknown>;
}

export interface AgentRunObserver {
  readonly runId: string;
  recordSpan(input: RecordSpanInput): AgentSpanRecord;
  finish(input: FinishRunInput): AgentRunRecord;
  getSpans(): AgentSpanRecord[];
}

export interface ObservabilitySummary {
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  successRate: number;
  avgTurns: number;
  avgToolCalls: number;
  avgDurationMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  avgCacheHitRate: number;
  totalCost: number;
  byTaskType: Record<string, { runs: number; successRate: number; avgDurationMs: number; cost: number }>;
  byModel: Record<string, { runs: number; tokens: number; cost: number; avgCacheHitRate: number }>;
  topErrors: Array<{ message: string; count: number }>;
}

function safeGetDb(db?: Database): Database | undefined {
  if (db) return db;
  try {
    return getDb();
  } catch {
    return undefined;
  }
}

function truncatePreview(value: unknown, maxLen = 400): string | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  if (raw.length <= maxLen) return raw;
  return `${raw.slice(0, maxLen)}…`;
}

export function computeCacheHitRate(inputTokens: number, cacheReadTokens: number): number {
  const denom = inputTokens + cacheReadTokens;
  if (denom <= 0) return 0;
  return Number((cacheReadTokens / denom).toFixed(4));
}

export function startAgentRun(params: {
  projectId?: string;
  chapterIndex?: number;
  taskType: string;
  runtime: string;
  provider: string;
  model: string;
  contextPackageId?: string;
  promptHash?: string;
  metadata?: Record<string, unknown>;
  db?: Database;
}): AgentRunObserver {
  const runId = randomUUID();
  const createdAt = Date.now();
  const db = safeGetDb(params.db);
  const spans: AgentSpanRecord[] = [];
  let seq = 0;

  if (db) {
    try {
      db.prepare(`
        INSERT INTO agent_runs (
          id, project_id, chapter_index, task_type, runtime, provider, model,
          context_package_id, prompt_hash, status, turns, tool_calls_count,
          input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
          cache_hit_rate, estimated_cost, duration_ms, error_message, metadata_json,
          created_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, 0, 0, 0, 0, 0, 0, 0, 0, NULL, ?, ?, NULL)
      `).run(
        runId,
        params.projectId ?? null,
        params.chapterIndex ?? null,
        params.taskType,
        params.runtime,
        params.provider,
        params.model,
        params.contextPackageId ?? null,
        params.promptHash ?? null,
        JSON.stringify(params.metadata || {}),
        createdAt,
      );
    } catch (err) {
      console.warn('[Observability] insert agent_run skipped:', (err as Error).message);
    }
  }

  return {
    runId,

    recordSpan(input: RecordSpanInput): AgentSpanRecord {
      seq += 1;
      const span: AgentSpanRecord = {
        id: randomUUID(),
        runId,
        seq,
        spanType: input.spanType,
        name: input.name,
        status: input.status ?? (input.errorMessage ? 'error' : 'ok'),
        inputTokens: input.inputTokens ?? 0,
        outputTokens: input.outputTokens ?? 0,
        cacheReadTokens: input.cacheReadTokens ?? 0,
        cacheCreationTokens: input.cacheCreationTokens ?? 0,
        durationMs: input.durationMs ?? 0,
        inputPreview: truncatePreview(input.inputPreview),
        outputPreview: truncatePreview(input.outputPreview),
        errorMessage: input.errorMessage,
        createdAt: Date.now(),
      };
      spans.push(span);

      if (db) {
        try {
          db.prepare(`
            INSERT INTO agent_spans (
              id, run_id, seq, span_type, name, status,
              input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
              duration_ms, input_preview, output_preview, error_message, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            span.id,
            span.runId,
            span.seq,
            span.spanType,
            span.name,
            span.status,
            span.inputTokens,
            span.outputTokens,
            span.cacheReadTokens,
            span.cacheCreationTokens,
            span.durationMs,
            span.inputPreview ?? null,
            span.outputPreview ?? null,
            span.errorMessage ?? null,
            span.createdAt,
          );
        } catch (err) {
          console.warn('[Observability] insert agent_span skipped:', (err as Error).message);
        }
      }
      return span;
    },

    finish(input: FinishRunInput): AgentRunRecord {
      const finishedAt = Date.now();
      const durationMs = input.durationMs ?? Math.max(0, finishedAt - createdAt);
      const inputTokens = input.inputTokens ?? 0;
      const outputTokens = input.outputTokens ?? 0;
      const cacheReadTokens = input.cacheReadTokens ?? 0;
      const cacheCreationTokens = input.cacheCreationTokens ?? 0;
      const cacheHitRate = computeCacheHitRate(inputTokens, cacheReadTokens);
      const estimatedCost = estimateCost(
        params.model,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
      );
      const turns = input.turns ?? spans.filter((s) => s.spanType === 'llm_turn').length;
      const toolCallsCount = input.toolCallsCount ?? spans.filter((s) => s.spanType === 'tool_call').length;
      const mergedMetadata = { ...(params.metadata || {}), ...(input.metadata || {}) };

      if (db) {
        try {
          db.prepare(`
            UPDATE agent_runs SET
              status = ?, turns = ?, tool_calls_count = ?,
              input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_creation_tokens = ?,
              cache_hit_rate = ?, estimated_cost = ?, duration_ms = ?,
              error_message = ?, metadata_json = ?, finished_at = ?
            WHERE id = ?
          `).run(
            input.status,
            turns,
            toolCallsCount,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheCreationTokens,
            cacheHitRate,
            estimatedCost,
            durationMs,
            input.errorMessage ?? null,
            JSON.stringify(mergedMetadata),
            finishedAt,
            runId,
          );
        } catch (err) {
          console.warn('[Observability] update agent_run skipped:', (err as Error).message);
        }
      }

      return {
        id: runId,
        projectId: params.projectId,
        chapterIndex: params.chapterIndex,
        taskType: params.taskType,
        runtime: params.runtime,
        provider: params.provider,
        model: params.model,
        contextPackageId: params.contextPackageId,
        promptHash: params.promptHash,
        status: input.status,
        turns,
        toolCallsCount,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
        cacheHitRate,
        estimatedCost,
        durationMs,
        errorMessage: input.errorMessage,
        metadata: mergedMetadata,
        createdAt,
        finishedAt,
      };
    },

    getSpans(): AgentSpanRecord[] {
      return [...spans];
    },
  };
}

function mapRunRow(row: any): AgentRunRecord {
  let metadata: Record<string, unknown> = {};
  try {
    metadata = row.metadata_json ? JSON.parse(row.metadata_json) : {};
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    projectId: row.project_id ?? undefined,
    chapterIndex: row.chapter_index ?? undefined,
    taskType: row.task_type,
    runtime: row.runtime,
    provider: row.provider,
    model: row.model,
    contextPackageId: row.context_package_id ?? undefined,
    promptHash: row.prompt_hash ?? undefined,
    status: row.status,
    turns: Number(row.turns) || 0,
    toolCallsCount: Number(row.tool_calls_count) || 0,
    inputTokens: Number(row.input_tokens) || 0,
    outputTokens: Number(row.output_tokens) || 0,
    cacheReadTokens: Number(row.cache_read_tokens) || 0,
    cacheCreationTokens: Number(row.cache_creation_tokens) || 0,
    cacheHitRate: Number(row.cache_hit_rate) || 0,
    estimatedCost: Number(row.estimated_cost) || 0,
    durationMs: Number(row.duration_ms) || 0,
    errorMessage: row.error_message ?? undefined,
    metadata,
    createdAt: Number(row.created_at) || 0,
    finishedAt: row.finished_at ? Number(row.finished_at) : undefined,
  };
}

function mapSpanRow(row: any): AgentSpanRecord {
  return {
    id: row.id,
    runId: row.run_id,
    seq: Number(row.seq) || 0,
    spanType: row.span_type,
    name: row.name,
    status: row.status,
    inputTokens: Number(row.input_tokens) || 0,
    outputTokens: Number(row.output_tokens) || 0,
    cacheReadTokens: Number(row.cache_read_tokens) || 0,
    cacheCreationTokens: Number(row.cache_creation_tokens) || 0,
    durationMs: Number(row.duration_ms) || 0,
    inputPreview: row.input_preview ?? undefined,
    outputPreview: row.output_preview ?? undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: Number(row.created_at) || 0,
  };
}

export function listAgentRuns(options?: {
  projectId?: string;
  taskType?: string;
  status?: AgentRunStatus;
  limit?: number;
  db?: Database;
}): AgentRunRecord[] {
  const db = safeGetDb(options?.db);
  if (!db) return [];

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (options?.projectId) {
    clauses.push('project_id = ?');
    params.push(options.projectId);
  }
  if (options?.taskType) {
    clauses.push('task_type = ?');
    params.push(options.taskType);
  }
  if (options?.status) {
    clauses.push('status = ?');
    params.push(options.status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);

  try {
    const rows = db
      .prepare(`SELECT * FROM agent_runs ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as any[];
    return rows.map(mapRunRow);
  } catch {
    return [];
  }
}

export function getAgentRunDetail(
  runId: string,
  db?: Database,
): { run: AgentRunRecord; spans: AgentSpanRecord[]; contextPackage?: unknown } | null {
  const targetDb = safeGetDb(db);
  if (!targetDb) return null;

  try {
    const row = targetDb.prepare('SELECT * FROM agent_runs WHERE id = ?').get(runId) as any;
    if (!row) return null;
    const run = mapRunRow(row);
    const spanRows = targetDb
      .prepare('SELECT * FROM agent_spans WHERE run_id = ? ORDER BY seq ASC')
      .all(runId) as any[];
    const spans = spanRows.map(mapSpanRow);

    let contextPackage: unknown = undefined;
    if (run.contextPackageId) {
      try {
        const pkgRow = targetDb
          .prepare('SELECT package_json FROM context_packages WHERE id = ?')
          .get(run.contextPackageId) as { package_json?: string } | undefined;
        if (pkgRow?.package_json) {
          contextPackage = JSON.parse(pkgRow.package_json);
        }
      } catch {
        // ignore missing context package
      }
    }

    return { run, spans, contextPackage };
  } catch {
    return null;
  }
}

export function getObservabilitySummary(options?: {
  projectId?: string;
  windowDays?: number;
  db?: Database;
}): ObservabilitySummary {
  const db = safeGetDb(options?.db);
  if (!db) return emptyObservabilitySummary();

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (options?.projectId) {
    clauses.push('project_id = ?');
    params.push(options.projectId);
  }
  if (options?.windowDays && options.windowDays > 0) {
    clauses.push('created_at >= ?');
    params.push(Date.now() - options.windowDays * 86_400_000);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  let rows: any[] = [];
  try {
    rows = db
      .prepare(`SELECT * FROM agent_runs ${where} ORDER BY created_at DESC LIMIT 1000`)
      .all(...params) as any[];
  } catch {
    return emptyObservabilitySummary();
  }

  if (rows.length === 0) return emptyObservabilitySummary();

  const runs = rows.map(mapRunRow);
  let completedRuns = 0;
  let failedRuns = 0;
  let totalTurns = 0;
  let totalToolCalls = 0;
  let totalDuration = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheRead = 0;
  let totalCost = 0;

  const taskAgg: Record<string, { runs: number; completed: number; duration: number; cost: number }> = {};
  const modelAgg: Record<string, { runs: number; tokens: number; cost: number; cacheRateSum: number }> = {};
  const errorCounts = new Map<string, number>();

  for (const run of runs) {
    if (run.status === 'completed') completedRuns += 1;
    if (run.status === 'failed' || run.status === 'max_iterations') failedRuns += 1;
    totalTurns += run.turns;
    totalToolCalls += run.toolCallsCount;
    totalDuration += run.durationMs;
    totalInput += run.inputTokens;
    totalOutput += run.outputTokens;
    totalCacheRead += run.cacheReadTokens;
    totalCost += run.estimatedCost;

    const t = (taskAgg[run.taskType] ??= { runs: 0, completed: 0, duration: 0, cost: 0 });
    t.runs += 1;
    if (run.status === 'completed') t.completed += 1;
    t.duration += run.durationMs;
    t.cost += run.estimatedCost;

    const modelKey = `${run.provider}:${run.model}`;
    const m = (modelAgg[modelKey] ??= { runs: 0, tokens: 0, cost: 0, cacheRateSum: 0 });
    m.runs += 1;
    m.tokens += run.inputTokens + run.outputTokens;
    m.cost += run.estimatedCost;
    m.cacheRateSum += run.cacheHitRate;

    if (run.errorMessage) {
      const normalized = run.errorMessage.slice(0, 120);
      errorCounts.set(normalized, (errorCounts.get(normalized) || 0) + 1);
    }
  }

  const byTaskType = Object.fromEntries(
    Object.entries(taskAgg).map(([k, v]) => [
      k,
      {
        runs: v.runs,
        successRate: Number((v.completed / v.runs).toFixed(4)),
        avgDurationMs: Math.round(v.duration / v.runs),
        cost: Number(v.cost.toFixed(6)),
      },
    ]),
  );

  const byModel = Object.fromEntries(
    Object.entries(modelAgg).map(([k, v]) => [
      k,
      {
        runs: v.runs,
        tokens: v.tokens,
        cost: Number(v.cost.toFixed(6)),
        avgCacheHitRate: Number((v.cacheRateSum / v.runs).toFixed(4)),
      },
    ]),
  );

  const topErrors = Array.from(errorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([message, count]) => ({ message, count }));

  return {
    totalRuns: runs.length,
    completedRuns,
    failedRuns,
    successRate: Number((completedRuns / runs.length).toFixed(4)),
    avgTurns: Number((totalTurns / runs.length).toFixed(2)),
    avgToolCalls: Number((totalToolCalls / runs.length).toFixed(2)),
    avgDurationMs: Math.round(totalDuration / runs.length),
    totalInputTokens: totalInput,
    totalOutputTokens: totalOutput,
    totalCacheReadTokens: totalCacheRead,
    avgCacheHitRate: computeCacheHitRate(totalInput, totalCacheRead),
    totalCost: Number(totalCost.toFixed(6)),
    byTaskType,
    byModel,
    topErrors,
  };
}

function emptyObservabilitySummary(): ObservabilitySummary {
  return {
    totalRuns: 0,
    completedRuns: 0,
    failedRuns: 0,
    successRate: 0,
    avgTurns: 0,
    avgToolCalls: 0,
    avgDurationMs: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    avgCacheHitRate: 0,
    totalCost: 0,
    byTaskType: {},
    byModel: {},
    topErrors: [],
  };
}
