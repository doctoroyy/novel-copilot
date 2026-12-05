/**
 * Novel Agent Evaluation Harness & Regression Engine
 *
 * Runs the golden evaluation suite through the real ContextBuilder + AgentLoop +
 * AgentObservability pipeline, scores outputs with deterministic hard gates
 * (plus optional LLM-as-Judge), persists results to SQLite (`eval_runs` &
 * `eval_case_results`), and compares Candidate vs Baseline for regressions.
 */

import { randomUUID } from 'node:crypto';
import type { Database } from 'better-sqlite3';
import { getDb } from '../db/db.js';
import { buildContextPackage, serializeContextPackage } from '../agent/contextBuilder.js';
import { runAgentLoop } from '../agent/agentLoop.js';
import { importProposal } from '../agent/proposalImporter.js';
import { AGENT_SYSTEM_PROMPT } from '../agent/systemPrompt.js';
import { ToolExecutor } from '../agent/toolExecutor.js';
import { createAgentRuntimeAdapter } from '../agent/runtimeFactory.js';
import type { AgentRuntimeAdapter, AdapterResponse } from '../agent/adapters/types.js';
import type { AIConfig } from '../services/aiClient.js';
import { startAgentRun, computeCacheHitRate } from '../services/agentObservability.js';
import { estimateCost } from '../services/aiJobLedger.js';
import {
  evaluateNovelHeuristics,
  judgeNovelWithResearchRubric,
} from './generationQuality.js';
import { GOLDEN_NOVEL_EVAL_SUITE, type EvalCaseDefinition } from './novelEvalSuite.js';

export type EvalMode = 'offline' | 'live' | 'hybrid';

export interface EvalCaseOutcome {
  caseId: string;
  caseName: string;
  category: string;
  passed: boolean;
  overallScore: number;
  deterministicScore: number;
  judgeScore?: number;
  dimensions: Record<string, number>;
  gateFailures: string[];
  issues: string[];
  agentRunId: string;
  turns: number;
  toolCallsCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  durationMs: number;
  outputPreview: string;
}

export interface RegressionSummary {
  baselineRunId: string;
  verdict: 'improved' | 'neutral' | 'regressed';
  passRateDelta: number;
  avgScoreDelta: number;
  tokenDeltaPct: number;
  latencyDeltaPct: number;
  regressedCases: Array<{ caseId: string; baselineScore: number; candidateScore: number }>;
  improvedCases: Array<{ caseId: string; baselineScore: number; candidateScore: number }>;
}

export interface EvalRunReport {
  id: string;
  suiteName: string;
  label: string;
  mode: EvalMode;
  provider: string;
  model: string;
  promptVersion: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
  avgDurationMs: number;
  totalTokens: number;
  totalCost: number;
  baselineRunId?: string;
  regression?: RegressionSummary;
  cases: EvalCaseOutcome[];
  createdAt: number;
}

function safeGetDb(db?: Database): Database | undefined {
  if (db) return db;
  try {
    return getDb();
  } catch {
    return undefined;
  }
}

function createOfflineFixtureAdapter(evalCase: EvalCaseDefinition): AgentRuntimeAdapter {
  let turn = 0;
  return {
    provider: 'mock',
    model: 'offline-fixture-v1',
    async chat(systemPrompt: string): Promise<AdapterResponse> {
      turn += 1;
      const sysTokens = Math.ceil(systemPrompt.length / 2);

      if (turn === 1 && evalCase.offlineFixture.toolCallsBeforeSubmit.length > 0) {
        return {
          message: { role: 'assistant', content: '正在按需读取上下文资料' },
          toolCalls: evalCase.offlineFixture.toolCallsBeforeSubmit.map((tc, idx) => ({
            id: `eval_tc_${idx + 1}`,
            name: tc.name,
            arguments: tc.args,
          })),
          usage: {
            inputTokens: Math.min(sysTokens, 1200),
            outputTokens: 90,
            cacheHitTokens: 0,
            cacheCreationTokens: sysTokens,
          },
        };
      }

      const chapterText = evalCase.offlineFixture.chapterText;
      return {
        message: { role: 'assistant', content: '已完成本章创作，提交提案' },
        toolCalls: [
          {
            id: `eval_submit_${turn}`,
            name: 'submit_proposal',
            arguments: {
              scene_plan: evalCase.offlineFixture.scenePlan,
              chapter_text: chapterText,
              review_notes: evalCase.offlineFixture.reviewNotes,
            },
          },
        ],
        usage: {
          inputTokens: 280,
          outputTokens: Math.ceil(chapterText.length / 1.5),
          cacheHitTokens: sysTokens,
          cacheCreationTokens: 0,
        },
      };
    },
  };
}

export async function runSingleEvalCase(options: {
  evalCase: EvalCaseDefinition;
  mode: EvalMode;
  aiConfig?: AIConfig;
  judgeAiConfig?: AIConfig;
  db?: Database;
}): Promise<EvalCaseOutcome> {
  const { evalCase, mode, aiConfig, judgeAiConfig, db } = options;
  const startedAt = Date.now();

  const contextPkg = buildContextPackage({
    taskId: `eval-${evalCase.id}`,
    projectId: `eval-suite`,
    chapterIndex: evalCase.chapterIndex,
    taskType: 'chapter_draft',
    rollingSummary: evalCase.rollingSummary,
    currentBlueprint: evalCase.chapterGoal,
    goalHint: evalCase.chapterGoal,
    totalChapters: evalCase.totalChapters,
    persist: false,
  });
  const serializedContext = serializeContextPackage(contextPkg);
  const fullSystemPrompt = `${AGENT_SYSTEM_PROMPT}\n\n${serializedContext}`;

  let adapter: AgentRuntimeAdapter;
  let runtime = 'mock';
  let provider = 'mock';
  let model = 'offline-fixture-v1';

  if ((mode === 'live' || mode === 'hybrid') && aiConfig) {
    const created = createAgentRuntimeAdapter(aiConfig);
    adapter = created.adapter;
    runtime = created.runtime;
    provider = aiConfig.provider;
    model = aiConfig.model;
  } else {
    adapter = createOfflineFixtureAdapter(evalCase);
  }

  const observer = startAgentRun({
    projectId: 'eval-suite',
    chapterIndex: evalCase.chapterIndex,
    taskType: 'eval',
    runtime,
    provider,
    model,
    promptHash: contextPkg.promptHash,
    metadata: { evalCaseId: evalCase.id, category: evalCase.category },
    db,
  });

  observer.recordSpan({
    spanType: 'context_build',
    name: 'eval_context_build',
    status: 'ok',
    durationMs: 1,
    outputPreview: {
      estimatedTokens: contextPkg.tokenBudget.estimatedTokens,
      budget: evalCase.maxContextTokens,
    },
  });

  const toolExecutor = new ToolExecutor(
    {
      bible: evalCase.bible,
      rollingSummary: evalCase.rollingSummary,
      openLoops: evalCase.openLoops,
      lastChapters: evalCase.lastChapterTail ? [evalCase.lastChapterTail] : [],
      chapterIndex: evalCase.chapterIndex,
      totalChapters: evalCase.totalChapters,
      minChapterWords: evalCase.minChapterWords,
    },
    aiConfig || { provider: 'openai', model: 'mock', apiKey: 'mock' },
  );

  const loopResult = await runAgentLoop({
    adapter,
    systemPrompt: fullSystemPrompt,
    executor: async (name, args) => toolExecutor.execute({ tool: name, args: args || {} }),
    maxIterations: evalCase.maxTurns + 2,
    observer,
    initialUserMessage: [
      `请创作第 ${evalCase.chapterIndex} 章（共 ${evalCase.totalChapters} 章）。`,
      `本章目标：${evalCase.chapterGoal}`,
      `最低字数要求：${evalCase.minChapterWords} 字。`,
      '完成后请调用 submit_proposal 提交提案。',
    ].join('\n'),
  });

  const durationMs = Date.now() - startedAt;
  const inputTokens = loopResult.usage.inputTokens;
  const outputTokens = loopResult.usage.outputTokens;
  const cacheReadTokens = loopResult.usage.cacheHitTokens || 0;
  const cacheCreationTokens = loopResult.usage.cacheCreationTokens || 0;
  const cacheHitRate = computeCacheHitRate(inputTokens, cacheReadTokens);

  const gateFailures: string[] = [];
  const issues: string[] = [];

  if (contextPkg.tokenBudget.estimatedTokens > evalCase.maxContextTokens) {
    gateFailures.push(
      `上下文预算超限：${contextPkg.tokenBudget.estimatedTokens} > ${evalCase.maxContextTokens}`,
    );
  }
  if (loopResult.turns > evalCase.maxTurns) {
    gateFailures.push(`Agent 轮次超限：${loopResult.turns} > ${evalCase.maxTurns}`);
  }

  let chapterText = '';
  if (loopResult.status !== 'completed' || !loopResult.proposal) {
    gateFailures.push(`Agent 未正常提交提案（status=${loopResult.status}, error=${loopResult.error || 'none'}）`);
  } else {
    const imported = importProposal(loopResult.proposal);
    if (!imported.success || !imported.data) {
      gateFailures.push(`提案 Schema 校验失败：${imported.error}`);
    } else {
      chapterText = imported.data.chapter_text || '';
      if (!Array.isArray(imported.data.scene_plan) || imported.data.scene_plan.length === 0) {
        issues.push('scene_plan 为空，缺少结构化场景规划');
      }
    }
  }

  // Deterministic content evaluation
  const heuristics = evaluateNovelHeuristics({
    chapterText,
    minChapterWords: evalCase.minChapterWords,
    chapterGoal: evalCase.chapterGoal,
    lastChapterTail: evalCase.lastChapterTail,
    protagonistNames: evalCase.protagonistNames,
  });

  gateFailures.push(...heuristics.gateFailures);
  issues.push(...heuristics.issues);

  for (const term of evalCase.requiredTerms) {
    if (!chapterText.includes(term)) {
      gateFailures.push(`缺少必要实体/线索词：「${term}」`);
    }
  }
  for (const forbidden of evalCase.forbiddenTerms) {
    if (chapterText.includes(forbidden)) {
      gateFailures.push(`触发禁用词红线：「${forbidden}」`);
    }
  }

  // Token & turn discipline bonus/penalty into deterministic score
  const contractPenalty = gateFailures.length * 12;
  const deterministicScore = Math.max(0, Math.min(100, Math.round(heuristics.overallScore - contractPenalty)));

  let judgeScore: number | undefined;
  let overallScore = deterministicScore;
  const dimensions: Record<string, number> = Object.fromEntries(
    Object.entries(heuristics.dimensions).map(([k, v]) => [k, v.score]),
  );

  if (judgeAiConfig && chapterText.length >= 100) {
    const judged = await judgeNovelWithResearchRubric({
      aiConfig: judgeAiConfig,
      chapterText,
      chapterIndex: evalCase.chapterIndex,
      totalChapters: evalCase.totalChapters,
      chapterGoal: evalCase.chapterGoal,
      lastChapterTail: evalCase.lastChapterTail,
      protagonistNames: evalCase.protagonistNames,
      fallbackHeuristic: heuristics,
    });
    judgeScore = judged.overallScore;
    overallScore = Math.round(deterministicScore * 0.45 + judgeScore * 0.55);
    for (const [k, v] of Object.entries(judged.dimensions)) {
      dimensions[k] = v.score;
    }
  }

  const passed = gateFailures.length === 0 && overallScore >= 70;

  observer.recordSpan({
    spanType: 'eval_gate',
    name: `eval_gate_${evalCase.id}`,
    status: passed ? 'ok' : 'error',
    durationMs: 1,
    outputPreview: { overallScore, deterministicScore, judgeScore, gateFailures },
    errorMessage: gateFailures.length ? gateFailures.join('; ') : undefined,
  });

  observer.finish({
    status: loopResult.status === 'completed' ? 'completed' : 'failed',
    turns: loopResult.turns,
    toolCallsCount: loopResult.toolCallsCount,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    durationMs,
    errorMessage: loopResult.error,
    metadata: { evalPassed: passed, overallScore },
  });

  return {
    caseId: evalCase.id,
    caseName: evalCase.name,
    category: evalCase.category,
    passed,
    overallScore,
    deterministicScore,
    judgeScore,
    dimensions,
    gateFailures,
    issues,
    agentRunId: observer.runId,
    turns: loopResult.turns,
    toolCallsCount: loopResult.toolCallsCount,
    inputTokens,
    outputTokens,
    cacheHitRate,
    durationMs,
    outputPreview: chapterText.slice(0, 260),
  };
}

export function compareEvalRuns(
  baselineRun: { id: string; passRate: number; avgScore: number; totalTokens: number; avgDurationMs: number; cases: Array<{ caseId: string; overallScore: number }> },
  candidateRun: { passRate: number; avgScore: number; totalTokens: number; avgDurationMs: number; cases: Array<{ caseId: string; overallScore: number }> },
): RegressionSummary {
  const passRateDelta = Number((candidateRun.passRate - baselineRun.passRate).toFixed(4));
  const avgScoreDelta = Number((candidateRun.avgScore - baselineRun.avgScore).toFixed(2));
  const tokenDeltaPct = baselineRun.totalTokens > 0
    ? Number((((candidateRun.totalTokens - baselineRun.totalTokens) / baselineRun.totalTokens) * 100).toFixed(2))
    : 0;
  const latencyDeltaPct = baselineRun.avgDurationMs > 0
    ? Number((((candidateRun.avgDurationMs - baselineRun.avgDurationMs) / baselineRun.avgDurationMs) * 100).toFixed(2))
    : 0;

  const baseMap = new Map(baselineRun.cases.map((c) => [c.caseId, c.overallScore]));
  const regressedCases: Array<{ caseId: string; baselineScore: number; candidateScore: number }> = [];
  const improvedCases: Array<{ caseId: string; baselineScore: number; candidateScore: number }> = [];

  for (const c of candidateRun.cases) {
    const baseScore = baseMap.get(c.caseId);
    if (baseScore === undefined) continue;
    if (c.overallScore <= baseScore - 3) {
      regressedCases.push({ caseId: c.caseId, baselineScore: baseScore, candidateScore: c.overallScore });
    } else if (c.overallScore >= baseScore + 3) {
      improvedCases.push({ caseId: c.caseId, baselineScore: baseScore, candidateScore: c.overallScore });
    }
  }

  let verdict: 'improved' | 'neutral' | 'regressed' = 'neutral';
  if (passRateDelta < 0 || avgScoreDelta <= -3 || regressedCases.length > improvedCases.length) {
    verdict = 'regressed';
  } else if (passRateDelta > 0 || avgScoreDelta >= 3 || improvedCases.length > regressedCases.length) {
    verdict = 'improved';
  }

  return {
    baselineRunId: baselineRun.id,
    verdict,
    passRateDelta,
    avgScoreDelta,
    tokenDeltaPct,
    latencyDeltaPct,
    regressedCases,
    improvedCases,
  };
}

export async function runEvalSuite(options?: {
  suiteName?: string;
  label?: string;
  mode?: EvalMode;
  promptVersion?: string;
  aiConfig?: AIConfig;
  judgeAiConfig?: AIConfig;
  cases?: EvalCaseDefinition[];
  baselineRunId?: string;
  db?: Database;
}): Promise<EvalRunReport> {
  const suiteName = options?.suiteName || 'novel-copilot-golden-v1';
  const mode: EvalMode = options?.mode || (options?.aiConfig ? 'live' : 'offline');
  const label = options?.label || `${mode}-${new Date().toISOString().slice(0, 10)}`;
  const promptVersion = options?.promptVersion || 'v1';
  const cases = options?.cases || GOLDEN_NOVEL_EVAL_SUITE;
  const db = safeGetDb(options?.db);
  const evalRunId = randomUUID();
  const createdAt = Date.now();

  const outcomes: EvalCaseOutcome[] = [];
  for (const evalCase of cases) {
    const outcome = await runSingleEvalCase({
      evalCase,
      mode,
      aiConfig: options?.aiConfig,
      judgeAiConfig: options?.judgeAiConfig,
      db,
    });
    outcomes.push(outcome);
  }

  const totalCases = outcomes.length;
  const passedCases = outcomes.filter((o) => o.passed).length;
  const failedCases = totalCases - passedCases;
  const passRate = totalCases > 0 ? Number((passedCases / totalCases).toFixed(4)) : 0;
  const avgScore = totalCases > 0
    ? Number((outcomes.reduce((s, o) => s + o.overallScore, 0) / totalCases).toFixed(2))
    : 0;
  const avgDurationMs = totalCases > 0
    ? Math.round(outcomes.reduce((s, o) => s + o.durationMs, 0) / totalCases)
    : 0;
  const totalTokens = outcomes.reduce((s, o) => s + o.inputTokens + o.outputTokens, 0);
  const provider = options?.aiConfig?.provider || 'mock';
  const model = options?.aiConfig?.model || 'offline-fixture-v1';
  const totalCost = Number(
    outcomes
      .reduce((s, o) => s + estimateCost(model, o.inputTokens, o.outputTokens), 0)
      .toFixed(6),
  );

  // Auto-resolve latest baseline if not explicitly passed
  let baselineRunId = options?.baselineRunId;
  let regression: RegressionSummary | undefined;
  if (db) {
    if (!baselineRunId) {
      try {
        const latest = db
          .prepare('SELECT id FROM eval_runs WHERE suite_name = ? ORDER BY created_at DESC LIMIT 1')
          .get(suiteName) as { id: string } | undefined;
        baselineRunId = latest?.id;
      } catch {
        // ignore
      }
    }
    if (baselineRunId) {
      const baseDetail = getEvalRunDetail(baselineRunId, db);
      if (baseDetail) {
        regression = compareEvalRuns(baseDetail, {
          passRate,
          avgScore,
          totalTokens,
          avgDurationMs,
          cases: outcomes,
        });
      }
    }
  }

  if (db) {
    try {
      db.prepare(`
        INSERT INTO eval_runs (
          id, suite_name, label, mode, provider, model, prompt_version,
          total_cases, passed_cases, failed_cases, pass_rate, avg_score,
          avg_duration_ms, total_tokens, total_cost, baseline_run_id,
          regression_summary_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        evalRunId,
        suiteName,
        label,
        mode,
        provider,
        model,
        promptVersion,
        totalCases,
        passedCases,
        failedCases,
        passRate,
        avgScore,
        avgDurationMs,
        totalTokens,
        totalCost,
        baselineRunId ?? null,
        JSON.stringify(regression || {}),
        createdAt,
      );

      const insertCase = db.prepare(`
        INSERT INTO eval_case_results (
          id, eval_run_id, case_id, case_name, category, passed,
          overall_score, deterministic_score, judge_score, dimensions_json,
          gate_failures_json, issues_json, agent_run_id, input_tokens,
          output_tokens, cache_hit_rate, duration_ms, output_preview, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const o of outcomes) {
        insertCase.run(
          randomUUID(),
          evalRunId,
          o.caseId,
          o.caseName,
          o.category,
          o.passed ? 1 : 0,
          o.overallScore,
          o.deterministicScore,
          o.judgeScore ?? null,
          JSON.stringify(o.dimensions),
          JSON.stringify(o.gateFailures),
          JSON.stringify(o.issues),
          o.agentRunId,
          o.inputTokens,
          o.outputTokens,
          o.cacheHitRate,
          o.durationMs,
          o.outputPreview,
          Date.now(),
        );
      }
    } catch (err) {
      console.warn('[EvalHarness] persist eval run skipped:', (err as Error).message);
    }
  }

  return {
    id: evalRunId,
    suiteName,
    label,
    mode,
    provider,
    model,
    promptVersion,
    totalCases,
    passedCases,
    failedCases,
    passRate,
    avgScore,
    avgDurationMs,
    totalTokens,
    totalCost,
    baselineRunId,
    regression,
    cases: outcomes,
    createdAt,
  };
}

export function listEvalRuns(options?: { suiteName?: string; limit?: number; db?: Database }): Array<Omit<EvalRunReport, 'cases'>> {
  const db = safeGetDb(options?.db);
  if (!db) return [];

  const limit = Math.min(Math.max(options?.limit ?? 30, 1), 100);
  try {
    const rows = (options?.suiteName
      ? db.prepare('SELECT * FROM eval_runs WHERE suite_name = ? ORDER BY created_at DESC LIMIT ?').all(options.suiteName, limit)
      : db.prepare('SELECT * FROM eval_runs ORDER BY created_at DESC LIMIT ?').all(limit)
    ) as any[];

    return rows.map((row) => {
      let regression: RegressionSummary | undefined;
      try {
        const parsed = row.regression_summary_json ? JSON.parse(row.regression_summary_json) : {};
        if (parsed && parsed.verdict) regression = parsed;
      } catch {
        regression = undefined;
      }
      return {
        id: row.id,
        suiteName: row.suite_name,
        label: row.label,
        mode: row.mode,
        provider: row.provider,
        model: row.model,
        promptVersion: row.prompt_version,
        totalCases: Number(row.total_cases) || 0,
        passedCases: Number(row.passed_cases) || 0,
        failedCases: Number(row.failed_cases) || 0,
        passRate: Number(row.pass_rate) || 0,
        avgScore: Number(row.avg_score) || 0,
        avgDurationMs: Number(row.avg_duration_ms) || 0,
        totalTokens: Number(row.total_tokens) || 0,
        totalCost: Number(row.total_cost) || 0,
        baselineRunId: row.baseline_run_id ?? undefined,
        regression,
        createdAt: Number(row.created_at) || 0,
      };
    });
  } catch {
    return [];
  }
}

export function getEvalRunDetail(evalRunId: string, db?: Database): EvalRunReport | null {
  const targetDb = safeGetDb(db);
  if (!targetDb) return null;

  try {
    const row = targetDb.prepare('SELECT * FROM eval_runs WHERE id = ?').get(evalRunId) as any;
    if (!row) return null;

    const caseRows = targetDb
      .prepare('SELECT * FROM eval_case_results WHERE eval_run_id = ? ORDER BY case_id ASC')
      .all(evalRunId) as any[];

    const cases: EvalCaseOutcome[] = caseRows.map((c) => ({
      caseId: c.case_id,
      caseName: c.case_name,
      category: c.category,
      passed: Boolean(c.passed),
      overallScore: Number(c.overall_score) || 0,
      deterministicScore: Number(c.deterministic_score) || 0,
      judgeScore: c.judge_score == null ? undefined : Number(c.judge_score),
      dimensions: c.dimensions_json ? JSON.parse(c.dimensions_json) : {},
      gateFailures: c.gate_failures_json ? JSON.parse(c.gate_failures_json) : [],
      issues: c.issues_json ? JSON.parse(c.issues_json) : [],
      agentRunId: c.agent_run_id || '',
      turns: 0,
      toolCallsCount: 0,
      inputTokens: Number(c.input_tokens) || 0,
      outputTokens: Number(c.output_tokens) || 0,
      cacheHitRate: Number(c.cache_hit_rate) || 0,
      durationMs: Number(c.duration_ms) || 0,
      outputPreview: c.output_preview || '',
    }));

    let regression: RegressionSummary | undefined;
    try {
      const parsed = row.regression_summary_json ? JSON.parse(row.regression_summary_json) : {};
      if (parsed && parsed.verdict) regression = parsed;
    } catch {
      regression = undefined;
    }

    return {
      id: row.id,
      suiteName: row.suite_name,
      label: row.label,
      mode: row.mode,
      provider: row.provider,
      model: row.model,
      promptVersion: row.prompt_version,
      totalCases: Number(row.total_cases) || 0,
      passedCases: Number(row.passed_cases) || 0,
      failedCases: Number(row.failed_cases) || 0,
      passRate: Number(row.pass_rate) || 0,
      avgScore: Number(row.avg_score) || 0,
      avgDurationMs: Number(row.avg_duration_ms) || 0,
      totalTokens: Number(row.total_tokens) || 0,
      totalCost: Number(row.total_cost) || 0,
      baselineRunId: row.baseline_run_id ?? undefined,
      regression,
      cases,
      createdAt: Number(row.created_at) || 0,
    };
  } catch {
    return null;
  }
}
