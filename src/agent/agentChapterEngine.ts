/**
 * Agent 模式章节生成引擎 (Native Version)
 *
 * 通过纯本地 Agent 循环替代沉重的 LangGraph
 */

import { buildContextPackage, serializeContextPackage, type ContextPackage } from './contextBuilder.js';
import { runAgentLoop } from './agentLoop.js';
import { importProposal } from './proposalImporter.js';
import { AGENT_SYSTEM_PROMPT } from './systemPrompt.js';
import { createAgentRuntimeAdapter } from './runtimeFactory.js';
import type { AgentRuntimeAdapter } from './adapters/types.js';
import { ToolExecutor } from './toolExecutor.js';
import type { ToolContext } from './tools.js';
import { startLedgerJob, estimateCost } from '../services/aiJobLedger.js';
import { startAgentRun, computeCacheHitRate } from '../services/agentObservability.js';
import { evaluateNovelHeuristics } from '../evaluation/generationQuality.js';
import { saveChapterRevision } from '../services/chapterRevisionService.js';
import type { QCResult, QCIssue } from '../qc/multiDimensionalQC.js';

import type {
  EnhancedWriteChapterParams,
  EnhancedWriteChapterResult,
  EnhancedGenerationDiagnostics,
} from '../enhancedChapterEngine.js';
import {
  AICallTracer,
  type AIConfig,
} from '../services/aiClient.js';
import { generateNarrativeGuide } from '../narrative/pacingController.js';
import type { NarrativeGuide } from '../types/narrative.js';
import { createEmptyRegistry } from '../types/characterState.js';
import {
  analyzeChapterForStateChanges,
  updateRegistry as updateCharacterRegistry,
} from '../context/characterStateManager.js';
import { normalizeRollingSummary, parseSummaryUpdateResponse } from '../utils/rollingSummary.js';
import { buildChapterMemoryDigest } from '../utils/chapterMemoryDigest.js';
import { DEFAULT_CHAPTER_MEMORY_DIGEST_MAX_CHARS, getSupportPassMaxTokens } from '../utils/aiModelHelpers.js';
import { generateTextWithRetry, generateTextWithFallback, type FallbackConfig } from '../services/aiClient.js';

function mapHeuristicsToQCResult(
  report: ReturnType<typeof evaluateNovelHeuristics>,
  threshold: number,
  extra?: {
    selfRepaired?: boolean;
    beforeScore?: number;
    afterScore?: number;
    revisionId?: string;
  },
): QCResult {
  const issues: QCIssue[] = [
    ...report.gateFailures.map((msg) => ({
      type: 'structure' as const,
      severity: 'critical' as const,
      description: msg,
    })),
    ...report.issues.map((msg) => ({
      type: 'style' as const,
      severity: 'major' as const,
      description: msg,
    })),
  ];

  const dims = report.dimensions;
  const passed = report.gateFailures.length === 0 && report.overallScore >= threshold;

  return {
    passed,
    score: Math.round(report.overallScore),
    issues,
    suggestions: [...report.gateFailures, ...report.issues],
    dimensionScores: {
      ending: Math.round(dims.hook?.score ?? report.overallScore),
      character: Math.round(dims.protagonistAgency?.score ?? report.overallScore),
      pacing: Math.round(dims.pacing?.score ?? report.overallScore),
      goal: Math.round(dims.chapterGoal?.score ?? report.overallScore),
      structure: Math.round(dims.lengthAndFormat?.score ?? report.overallScore),
    },
    heuristicDimensions: dims,
    gateFailures: report.gateFailures,
    selfRepaired: extra?.selfRepaired,
    beforeScore: extra?.beforeScore,
    afterScore: extra?.afterScore,
    revisionId: extra?.revisionId,
    timestamp: new Date().toISOString(),
  };
}

export async function writeChapterWithAgent(
  params: EnhancedWriteChapterParams,
): Promise<EnhancedWriteChapterResult> {
  const startedAt = Date.now();
  const tracer = new AICallTracer();

  const {
    aiConfig,
    fallbackConfigs,
    bible,
    chapterIndex,
    totalChapters,
    characterStates,
    plotGraph,
    timeline,
    narrativeArc,
    enhancedOutline,
    previousPacing,
    skipSummaryUpdate = false,
    skipStateUpdate = false,
  } = params;

  // 1. 初始化统一精简 Runtime Adapter（支持测试注入自定义 Adapter）
  const createdRuntime = createAgentRuntimeAdapter(aiConfig);
  const runtime = params.customAgentAdapter ? 'custom_mock' : createdRuntime.runtime;
  const adapter: AgentRuntimeAdapter = params.customAgentAdapter || createdRuntime.adapter;

  // 2. 生成叙事指导
  params.onProgress?.('正在设计叙事节奏...', 'planning');
  let narrativeGuide: NarrativeGuide | undefined;
  if (narrativeArc) {
    narrativeGuide = generateNarrativeGuide(
      narrativeArc,
      chapterIndex,
      totalChapters,
      enhancedOutline ? {
        index: enhancedOutline.index,
        title: enhancedOutline.title,
        goal: enhancedOutline.goal.primary,
        hook: enhancedOutline.hook.content,
      } : undefined,
      previousPacing,
    );
  }

  // 3. 构建 Context Package (接入 Story Vault + 持久化 + hash)
  params.onProgress?.('正在构建精简上下文...', 'analyzing');
  const contextBuildStartedAt = Date.now();

  let writingStyleRules = '';
  if (params.chapterPromptProfile) {
    writingStyleRules = `请遵循风格模板: ${params.chapterPromptProfile}\n${params.chapterPromptCustom || ''}`;
  } else if (params.customSystemPrompt) {
    writingStyleRules = params.customSystemPrompt;
  }

  let dbForContext: import('better-sqlite3').Database | undefined = params.db;
  if (!dbForContext) {
    try {
      const { getDb } = await import('../db/db.js');
      dbForContext = getDb();
    } catch { /* tests / no-db env */ }
  }

  const contextPkg: ContextPackage = buildContextPackage({
    taskId: `gen-chapter-${chapterIndex}`,
    projectId: params.projectId || 'current',
    chapterIndex,
    taskType: 'chapter_draft',
    rollingSummary: params.rollingSummary,
    currentBlueprint: enhancedOutline ? JSON.stringify(enhancedOutline) : params.chapterGoalHint,
    goalHint: params.chapterGoalHint,
    writingStyleRules,
    totalChapters,
    db: dbForContext,
    persist: Boolean(dbForContext),
  });

  const serializedContext = serializeContextPackage(contextPkg);
  const fullSystemPrompt = `${AGENT_SYSTEM_PROMPT}\n\n${serializedContext}`;
  const contextBuildDurationMs = Date.now() - contextBuildStartedAt;

  // 启动全链路观测 Run
  const observer = startAgentRun({
    projectId: params.projectId,
    chapterIndex,
    taskType: 'chapter_draft',
    runtime,
    provider: aiConfig.provider,
    model: aiConfig.model,
    contextPackageId: contextPkg.id,
    promptHash: contextPkg.promptHash,
    metadata: {
      totalChapters,
      minChapterWords: params.minChapterWords,
      contextEstimatedTokens: contextPkg.tokenBudget.estimatedTokens,
    },
    db: dbForContext,
  });

  observer.recordSpan({
    spanType: 'context_build',
    name: 'build_context_package',
    status: 'ok',
    durationMs: contextBuildDurationMs,
    outputPreview: {
      promptHash: contextPkg.promptHash,
      selectedItems: contextPkg.selectedItems.length,
      estimatedTokens: contextPkg.tokenBudget.estimatedTokens,
    },
  });

  // 4. 构建 Tool Executor
  const toolContext: ToolContext = {
    bible,
    plotGraph,
    characterStates,
    timeline,
    narrativeGuide,
    rollingSummary: params.rollingSummary,
    openLoops: params.openLoops,
    lastChapters: params.lastChapters,
    chapterIndex,
    totalChapters,
    enhancedOutline,
    minChapterWords: params.minChapterWords,
    chapterPromptProfile: params.chapterPromptProfile,
    chapterPromptCustom: params.chapterPromptCustom,
    customSystemPrompt: params.customSystemPrompt,
  };
  const executor = new ToolExecutor(toolContext, aiConfig, { tracer, phase: 'other' });

  // 5. 启动 Agent Loop (包裹 ledger + observability 记录)
  params.onProgress?.('Agent 开始创作 (Native Loop)...', 'generating');
  const agentStartedAt = Date.now();

  const goalBits = [
    params.chapterGoalHint ? `本章目标提示：\n${params.chapterGoalHint}` : '',
    enhancedOutline?.title ? `章节标题：${enhancedOutline.title}` : '',
    enhancedOutline?.goal?.primary ? `主目标：${enhancedOutline.goal.primary}` : '',
    params.minChapterWords ? `目标字数不少于约 ${params.minChapterWords} 字` : '',
  ].filter(Boolean).join('\n');

  const ledger = startLedgerJob({
    provider: aiConfig.provider,
    model: aiConfig.model,
    phase: 'drafting',
    taskType: 'chapter_draft',
    chapterIndex,
    projectId: params.projectId,
    contextPackageId: contextPkg.id,
    db: dbForContext,
  });

  let loopResult;
  try {
    loopResult = await runAgentLoop({
      adapter,
      systemPrompt: fullSystemPrompt,
      executor: async (name: string, args: any) => {
        return executor.execute({ tool: name, args: args || {} });
      },
      maxIterations: params.agentMaxTurns || 10,
      observer,
      initialUserMessage: [
        `请创作第 ${chapterIndex} 章（共 ${totalChapters} 章）。`,
        goalBits,
        '按需调用 read_story_vault / read_summary / read_chapter / search_references 获取上下文。',
        '完成后必须调用 submit_proposal，提交 scene_plan、chapter_text、review_notes。',
      ].filter(Boolean).join('\n'),
    });
  } catch (e) {
    const errMsg = (e as Error).message;
    ledger.finish({
      status: 'failed',
      error: errMsg,
      durationMs: Date.now() - agentStartedAt,
    });
    observer.finish({
      status: 'failed',
      durationMs: Date.now() - startedAt,
      errorMessage: errMsg,
    });
    throw e;
  }

  const draftDurationMs = Date.now() - agentStartedAt;

  if (loopResult.status === 'error') {
    ledger.finish({
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: draftDurationMs,
      agentTurns: loopResult.turns,
      status: 'failed',
      error: loopResult.error,
    });
    observer.finish({
      status: 'failed',
      turns: loopResult.turns,
      toolCallsCount: loopResult.toolCallsCount,
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: Date.now() - startedAt,
      errorMessage: loopResult.error,
    });
    throw new Error(`Agent execution failed: ${loopResult.error}`);
  }

  if (loopResult.status === 'max_iterations_reached' || !loopResult.proposal) {
    const errMsg = 'Agent 未能在规定轮数内调用 submit_proposal 提交草稿。';
    ledger.finish({
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: draftDurationMs,
      agentTurns: loopResult.turns,
      status: 'failed',
      error: errMsg,
    });
    observer.finish({
      status: 'max_iterations',
      turns: loopResult.turns,
      toolCallsCount: loopResult.toolCallsCount,
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: Date.now() - startedAt,
      errorMessage: errMsg,
    });
    throw new Error(errMsg);
  }

  // 6. 解析提案
  const importStartedAt = Date.now();
  const importRes = importProposal(loopResult.proposal);
  observer.recordSpan({
    spanType: 'proposal_import',
    name: 'import_chapter_proposal',
    status: importRes.success ? 'ok' : 'error',
    durationMs: Date.now() - importStartedAt,
    outputPreview: importRes.success
      ? { chars: importRes.data?.chapter_text?.length || 0 }
      : undefined,
    errorMessage: importRes.success ? undefined : importRes.error,
  });
  if (!importRes.success || !importRes.data) {
    const errMsg = `提案格式解析失败: ${importRes.error}`;
    ledger.finish({
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: draftDurationMs,
      agentTurns: loopResult.turns,
      status: 'failed',
      error: errMsg,
    });
    observer.finish({
      status: 'failed',
      turns: loopResult.turns,
      toolCallsCount: loopResult.toolCallsCount,
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: Date.now() - startedAt,
      errorMessage: errMsg,
    });
    throw new Error(errMsg);
  }

  const draftText = importRes.data.chapter_text;
  if (!draftText || draftText.length < 50) {
    const errMsg = 'Agent 生成的正文过短';
    ledger.finish({
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: draftDurationMs,
      agentTurns: loopResult.turns,
      status: 'failed',
      error: errMsg,
    });
    observer.finish({
      status: 'failed',
      turns: loopResult.turns,
      toolCallsCount: loopResult.toolCallsCount,
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs: Date.now() - startedAt,
      errorMessage: errMsg,
    });
    throw new Error(errMsg);
  }

  // 7. 自动质检门禁 + 1 轮高缓存自愈闭环
  const totalUsage = {
    inputTokens: loopResult.usage.inputTokens,
    outputTokens: loopResult.usage.outputTokens,
    cacheHitTokens: loopResult.usage.cacheHitTokens || 0,
    cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
  };
  let totalTurns = loopResult.turns;
  let totalToolCalls = loopResult.toolCallsCount;

  const protagonistNames: string[] = [];
  if (params.characters?.protagonists?.length) {
    for (const p of params.characters.protagonists) {
      if (p?.name) protagonistNames.push(p.name);
    }
  } else if (characterStates?.snapshots) {
    for (const snap of Object.values(characterStates.snapshots)) {
      if (snap?.characterName) protagonistNames.push(snap.characterName);
    }
  }

  const lastChapterTail = params.lastChapters?.length
    ? params.lastChapters[params.lastChapters.length - 1]?.slice(-600)
    : undefined;
  const chapterGoalForQc = enhancedOutline?.goal?.primary || params.chapterGoalHint;
  const qcThreshold = params.qcAutoRepairThreshold ?? 82;

  const qcStartedAt = Date.now();
  const initialQc = evaluateNovelHeuristics({
    chapterText: draftText,
    minChapterWords: params.minChapterWords,
    chapterGoal: chapterGoalForQc,
    lastChapterTail,
    protagonistNames,
  });
  let quickQcDurationMs = Date.now() - qcStartedAt;

  observer.recordSpan({
    spanType: 'eval_gate',
    name: 'heuristic_qc_gate',
    status: 'ok',
    durationMs: quickQcDurationMs,
    outputPreview: {
      score: initialQc.overallScore,
      threshold: qcThreshold,
      passed: initialQc.gateFailures.length === 0 && initialQc.overallScore >= qcThreshold,
      gateFailures: initialQc.gateFailures,
      issues: initialQc.issues,
    },
  });

  let chapterText = draftText;
  let finalQc = initialQc;
  let wasRewritten = false;
  let rewriteCount = 0;
  let selfRepairDurationMs = 0;
  let revisionId: string | undefined;

  const needsSelfRepair = !params.disableAgentSelfRepair
    && (initialQc.overallScore < qcThreshold || initialQc.gateFailures.length > 0);

  if (needsSelfRepair) {
    params.onProgress?.(
      `质检初评 ${initialQc.overallScore} 分（低于 ${qcThreshold} 分门禁），启动 1 轮高缓存自愈修补...`,
      'repairing',
    );
    const repairStartedAt = Date.now();

    const repairPrompt = [
      `【自动质检门禁反馈 · 初评 ${initialQc.overallScore}/100（目标 >= ${qcThreshold} 分）】`,
      initialQc.gateFailures.length > 0
        ? `未通过硬门禁项：\n- ${initialQc.gateFailures.join('\n- ')}`
        : '',
      initialQc.issues.length > 0
        ? `待修复文风与节奏问题：\n- ${initialQc.issues.join('\n- ')}`
        : '',
      '请严格保留现有剧情走向、人物状态与结尾连贯性，只对存在问题的段落进行精准重写修补（去除 AI 腔空泛修饰、补足冲突代价或章末钩子、满足最低字数要求），完成后直接调用 submit_proposal 提交完整章节正文。',
    ].filter(Boolean).join('\n\n');

    try {
      const repairLoop = await runAgentLoop({
        adapter,
        systemPrompt: fullSystemPrompt,
        executor: async (name: string, args: any) => executor.execute({ tool: name, args: args || {} }),
        maxIterations: 3,
        initialMessages: loopResult.messages,
        initialUserMessage: repairPrompt,
        spanNamePrefix: 'self_repair_turn',
        observer,
      });

      totalTurns += repairLoop.turns;
      totalToolCalls += repairLoop.toolCallsCount;
      totalUsage.inputTokens += repairLoop.usage.inputTokens;
      totalUsage.outputTokens += repairLoop.usage.outputTokens;
      totalUsage.cacheHitTokens += repairLoop.usage.cacheHitTokens || 0;
      totalUsage.cacheCreationTokens += repairLoop.usage.cacheCreationTokens || 0;

      if (repairLoop.status === 'completed' && repairLoop.proposal) {
        const repairImport = importProposal(repairLoop.proposal);
        if (repairImport.success && repairImport.data?.chapter_text && repairImport.data.chapter_text.length >= 50) {
          const repairedText = repairImport.data.chapter_text;
          const verifyStartedAt = Date.now();
          const repairedQc = evaluateNovelHeuristics({
            chapterText: repairedText,
            minChapterWords: params.minChapterWords,
            chapterGoal: chapterGoalForQc,
            lastChapterTail,
            protagonistNames,
          });
          const verifyDurationMs = Date.now() - verifyStartedAt;
          quickQcDurationMs += verifyDurationMs;

          const accepted = repairedText !== draftText && (
            repairedQc.overallScore >= initialQc.overallScore
            || repairedQc.gateFailures.length < initialQc.gateFailures.length
          );

          observer.recordSpan({
            spanType: 'eval_gate',
            name: 'self_repair_qc_verify',
            status: 'ok',
            durationMs: verifyDurationMs,
            outputPreview: {
              beforeScore: initialQc.overallScore,
              afterScore: repairedQc.overallScore,
              accepted,
              gateFailures: repairedQc.gateFailures,
            },
          });

          selfRepairDurationMs = Date.now() - repairStartedAt;

          if (accepted) {
            chapterText = repairedText;
            finalQc = repairedQc;
            wasRewritten = true;
            rewriteCount = 1;

            if (params.projectId && dbForContext) {
              try {
                const repairCacheHitRate = computeCacheHitRate(
                  repairLoop.usage.inputTokens,
                  repairLoop.usage.cacheHitTokens || 0,
                );
                const repairCost = estimateCost(
                  aiConfig.model,
                  repairLoop.usage.inputTokens,
                  repairLoop.usage.outputTokens,
                  repairLoop.usage.cacheHitTokens || 0,
                  repairLoop.usage.cacheCreationTokens || 0,
                );
                const rev = saveChapterRevision(
                  {
                    projectId: params.projectId,
                    chapterIndex,
                    revisionType: 'self_repair',
                    beforeText: draftText,
                    afterText: repairedText,
                    beforeScore: Math.round(initialQc.overallScore),
                    afterScore: Math.round(repairedQc.overallScore),
                    issues: [...initialQc.gateFailures, ...initialQc.issues],
                    runId: observer.runId,
                    cacheHitRate: repairCacheHitRate,
                    estimatedCost: repairCost,
                    durationMs: selfRepairDurationMs,
                  },
                  dbForContext,
                );
                revisionId = rev.id;
                observer.recordSpan({
                  spanType: 'post_process',
                  name: 'save_chapter_revision',
                  status: 'ok',
                  durationMs: 1,
                  outputPreview: {
                    revisionId: rev.id,
                    diffBlocks: rev.diff.length,
                    beforeScore: rev.beforeScore,
                    afterScore: rev.afterScore,
                  },
                });
              } catch (revErr) {
                console.warn('[NativeAgent] 保存自愈 Diff 失败（跳过）:', (revErr as Error).message);
              }
            }
          }
        }
      }
      if (!selfRepairDurationMs) {
        selfRepairDurationMs = Date.now() - repairStartedAt;
      }
    } catch (repairErr) {
      selfRepairDurationMs = Date.now() - repairStartedAt;
      observer.recordSpan({
        spanType: 'eval_gate',
        name: 'self_repair_qc_verify',
        status: 'error',
        durationMs: selfRepairDurationMs,
        errorMessage: (repairErr as Error).message,
      });
    }
  }

  const agentDurationMs = Date.now() - agentStartedAt;

  ledger.finish({
    inputTokens: totalUsage.inputTokens,
    outputTokens: totalUsage.outputTokens,
    cacheReadTokens: totalUsage.cacheHitTokens,
    cacheCreationTokens: totalUsage.cacheCreationTokens,
    durationMs: agentDurationMs,
    agentTurns: totalTurns,
    status: 'completed',
  });

  console.log(`[NativeAgent] 第${chapterIndex}章生成完成, 耗时${(agentDurationMs / 1000).toFixed(1)}s, 共${totalTurns}轮交互 (初评=${initialQc.overallScore}, 终评=${finalQc.overallScore}, 自愈=${wasRewritten})。`);

  // 8. 后处理状态更新 (Summary, CharacterState)
  let updatedSummary = params.rollingSummary;
  let updatedOpenLoops = params.openLoops;
  let skippedSummary = true;
  let summaryDurationMs = 0;
  let updatedCharacterStates = characterStates;
  let updatedPlotGraph = plotGraph;
  let updatedTimeline = timeline;
  let eventDuplicationWarnings: string[] = [];
  let characterStateDurationMs = 0;
  let plotGraphDurationMs = 0;
  let timelineDurationMs = 0;

  params.onProgress?.('正在并行更新摘要和上下文...', 'updating_summary');

  const summaryTask = (async () => {
    if (skipSummaryUpdate) return;
    const summaryStartedAt = Date.now();
    try {
      const summaryResult = await generateSummaryUpdate(
        aiConfig,
        fallbackConfigs,
        bible,
        params.rollingSummary,
        params.openLoops,
        chapterText,
        { tracer, phase: 'summary' },
      );
      updatedSummary = summaryResult.updatedSummary;
      updatedOpenLoops = summaryResult.updatedOpenLoops;
      skippedSummary = false;
      summaryDurationMs = Date.now() - summaryStartedAt;
      observer.recordSpan({
        spanType: 'post_process',
        name: 'rolling_summary_update',
        status: 'ok',
        durationMs: summaryDurationMs,
        outputPreview: { openLoopsCount: updatedOpenLoops.length },
      });
    } catch (e) {
      summaryDurationMs = Date.now() - summaryStartedAt;
      observer.recordSpan({
        spanType: 'post_process',
        name: 'rolling_summary_update',
        status: 'error',
        durationMs: summaryDurationMs,
        errorMessage: (e as Error).message,
      });
      console.warn(`[Agent] 第${chapterIndex}章摘要更新失败:`, (e as Error).message);
    }
  })();

  const characterStateTask = (async () => {
    if (skipStateUpdate) return;
    const currentStates = characterStates || createEmptyRegistry();
    const stateStartedAt = Date.now();
    try {
      const stateChanges = await analyzeChapterForStateChanges(
        aiConfig, chapterText, chapterIndex, currentStates,
        { tracer, phase: 'characterState' },
      );
      if (stateChanges.changes.length > 0) {
        updatedCharacterStates = updateCharacterRegistry(currentStates, stateChanges, chapterIndex);
      }
      characterStateDurationMs = Date.now() - stateStartedAt;
      observer.recordSpan({
        spanType: 'post_process',
        name: 'character_state_update',
        status: 'ok',
        durationMs: characterStateDurationMs,
        outputPreview: { changesCount: stateChanges.changes.length },
      });
    } catch (error) {
      characterStateDurationMs = Date.now() - stateStartedAt;
      observer.recordSpan({
        spanType: 'post_process',
        name: 'character_state_update',
        status: 'error',
        durationMs: characterStateDurationMs,
        errorMessage: (error as Error).message,
      });
      console.warn('State update failed:', error);
    }
  })();

  await Promise.all([summaryTask, characterStateTask]);

  const totalDurationMs = Date.now() - startedAt;

  observer.finish({
    status: 'completed',
    turns: totalTurns,
    toolCallsCount: totalToolCalls,
    inputTokens: totalUsage.inputTokens,
    outputTokens: totalUsage.outputTokens,
    cacheReadTokens: totalUsage.cacheHitTokens,
    cacheCreationTokens: totalUsage.cacheCreationTokens,
    durationMs: totalDurationMs,
    metadata: {
      chapterChars: chapterText.length,
      initialQcScore: initialQc.overallScore,
      finalQcScore: finalQc.overallScore,
      selfRepaired: wasRewritten,
      revisionId,
    },
  });

  const qcResult = mapHeuristicsToQCResult(finalQc, qcThreshold, {
    selfRepaired: wasRewritten,
    beforeScore: Math.round(initialQc.overallScore),
    afterScore: Math.round(finalQc.overallScore),
    revisionId,
  });

  // 9. 构建诊断信息
  const diagnostics: EnhancedGenerationDiagnostics = {
    promptChars: {
      system: fullSystemPrompt.length,
      user: 0,
      optimizedContext: serializedContext.length,
      chapterPlan: 0,
      summarySource: 0,
    },
    estimatedTokens: {
      mainInput: totalUsage.inputTokens,
      mainOutput: totalUsage.outputTokens,
    },
    // @ts-ignore — context package traceability (Phase 2)
    contextPackageId: contextPkg.id,
    // @ts-ignore
    ledgerJobId: ledger.id,
    phaseDurationsMs: {
      contextBuild: contextBuildDurationMs,
      planning: 0,
      mainDraft: draftDurationMs,
      selfReview: selfRepairDurationMs,
      quickQc: quickQcDurationMs,
      fullQc: 0,
      summary: summaryDurationMs,
      characterState: characterStateDurationMs,
      plotGraph: plotGraphDurationMs,
      timeline: timelineDurationMs,
    },
    logicalAiCalls: {
      planning: 0,
      drafting: totalTurns,
      selfReview: wasRewritten ? 1 : 0,
      summary: skippedSummary ? 0 : 1,
    },
    aiCallTraces: tracer.toJSON(),
    totalAiDurationMs: tracer.totalDurationMs,
    aiCallCount: tracer.callCount,
    // @ts-ignore
    agentTrace: loopResult,
  };

  return {
    chapterText,
    updatedSummary,
    updatedOpenLoops,
    updatedCharacterStates,
    updatedPlotGraph,
    updatedTimeline,
    qcResult,
    narrativeGuide,
    wasRewritten,
    rewriteCount,
    contextStats: { totalChars: serializedContext.length, estimatedTokens: Math.ceil(serializedContext.length / 2) },
    eventDuplicationWarnings,
    skippedSummary,
    generationDurationMs: agentDurationMs,
    summaryDurationMs,
    totalDurationMs,
    diagnostics,
  };
}

const SUMMARY_UPDATE_MAX_TOKENS = 1200;

function isSameAiConfig(a: AIConfig, b: AIConfig): boolean {
  return a.provider === b.provider && a.model === b.model;
}

function buildFallbackConfig(primary: AIConfig, fallbackConfigs?: AIConfig[]): FallbackConfig {
  return {
    primary,
    fallback: fallbackConfigs?.filter(c => !isSameAiConfig(c, primary)),
    switchConditions: ['rate_limit', 'server_error', 'timeout', 'unknown'] as FallbackConfig['switchConditions'],
  };
}

async function generateSummaryUpdate(
  aiConfig: AIConfig,
  fallbackConfigs: AIConfig[] | undefined,
  bible: string,
  currentSummary: string,
  openLoops: string[],
  chapterText: string,
  callOptions: any,
): Promise<{ updatedSummary: string; updatedOpenLoops: string[] }> {
  const normalizedSummary = normalizeRollingSummary(currentSummary || '');
  const maxTokens = getSupportPassMaxTokens(aiConfig, SUMMARY_UPDATE_MAX_TOKENS, 1800);
  const summarySource = buildChapterMemoryDigest(chapterText, DEFAULT_CHAPTER_MEMORY_DIGEST_MAX_CHARS);

  const system = `你是小说编辑助理。你的任务是更新剧情摘要和未解伏笔列表。
只输出严格的 JSON 格式，不要有任何其他文字。

【三层记忆更新规则 — 必须严格执行】
- longTermMemory（长期记忆）：稳定设定、人物长期目标与核心因果链。每 10 章至少更新一次：将中期记忆中已稳定的内容精华压缩合入。建议 180~320 字。
- midTermMemory（中期记忆）：当前阶段的进展与关键转折。每 3~5 章更新：将近期记忆中已过时的重要内容提升合并，删除不再相关的细节。建议 220~380 字。
- recentMemory（近期记忆）：最近 3~5 章的细节、冲突状态、即时动机。每章必须更新，只保留最近内容。建议 280~520 字，信息最完整。

【重要】你必须对比之前的记忆内容，确认三个层级都有实质变化。如果长期记忆和中期记忆内容与之前完全相同，说明你没有正确执行压缩和提升操作，必须重新调整。

输出格式：
{
  "longTermMemory": "长期记忆内容",
  "midTermMemory": "中期记忆内容",
  "recentMemory": "近期记忆内容",
  "openLoops": ["未解伏笔1", "未解伏笔2", ...] // 3~8 条，每条不超过 30 字
}`.trim();

  const prompt = `【Story Bible】
${bible}

【此前 Rolling Summary】
${normalizedSummary || '（无）'}

【此前 Open Loops】
${openLoops.map((l, i) => `${i + 1}. ${l}`).join('\n') || '（无）'}

【本章压缩摘录（非全文，按开场/中段/结尾抽取）】
${summarySource}

请按"越近越详细、越远越压缩"的原则输出更新后的 JSON。注意：三个层级都必须有内容变化。`.trim();

  const raw = fallbackConfigs?.length
    ? await generateTextWithFallback(
      buildFallbackConfig(aiConfig, fallbackConfigs),
      { system, prompt, temperature: 0.2, maxTokens },
      2, callOptions,
    )
    : await generateTextWithRetry(aiConfig, { system, prompt, temperature: 0.2, maxTokens }, 2, callOptions);

  const result = parseSummaryUpdateResponse(raw, normalizedSummary, openLoops);
  return {
    updatedSummary: result.updatedSummary,
    updatedOpenLoops: result.updatedOpenLoops,
  };
}
