/**
 * Chief Editor Pipeline & Approval API
 *
 * Powers the 5-stage Autonomous Production Pipeline UI:
 *   01 blueprint -> 02 drafting -> 03 qc -> 04 review -> 05 committed
 * Aggregates real SQLite tables (projects, chapters, outlines, chapter_blueprints,
 * chapter_qc, generation_tasks, story_extract_proposals, agent_runs, eval_runs).
 */

import { Hono } from 'hono';
import type { Env } from '../worker.js';
import {
  getBlueprint,
  listBlueprints,
  upsertBlueprint,
} from '../services/chapterBlueprintService.js';
import {
  computeCacheHitRate,
  getAgentRunDetail,
  getObservabilitySummary,
  listAgentRuns,
  startAgentRun,
} from '../services/agentObservability.js';
import { listEvalRuns } from '../evaluation/evalHarness.js';
import {
  getLatestSelfRepairMap,
  listChapterRevisions,
  saveChapterRevision,
} from '../services/chapterRevisionService.js';
import {
  createDecision,
  dismissDecision,
  getBlockingDecision,
  listDecisions,
  proposePlotForkDecision,
  resolveDecision,
  type DecisionOption,
} from '../services/agentDecisionService.js';
import { evaluateNovelHeuristics } from '../evaluation/generationQuality.js';
import { getAIConfigFromRegistry } from '../services/aiClient.js';
import { estimateCost } from '../services/aiJobLedger.js';
import { buildContextPackage, serializeContextPackage } from '../agent/contextBuilder.js';
import { AGENT_SYSTEM_PROMPT } from '../agent/systemPrompt.js';
import { createAgentRuntimeAdapter } from '../agent/runtimeFactory.js';
import { ToolExecutor } from '../agent/toolExecutor.js';
import { runAgentLoop } from '../agent/agentLoop.js';
import { importProposal } from '../agent/proposalImporter.js';

export const pipelineRoutes = new Hono<{ Bindings: Env }>();

const QC_AUTO_GATE_THRESHOLD = 82;

export type PipelineStage = 'blueprint' | 'drafting' | 'qc' | 'review' | 'committed';

export interface PipelineChapterCard {
  chapterIndex: number;
  title: string;
  goal: string;
  stage: PipelineStage;
  wordCount: number;
  qcScore?: number;
  beforeQcScore?: number;
  passedQc?: boolean;
  selfRepaired?: boolean;
  diffBlocksCount?: number;
  revisionId?: string;
  sceneBeatsCount: number;
  estimatedCost: number;
  cacheHitRate: number;
  turns: number;
  statusLabel: string;
  progressPct?: number;
  latestRunId?: string;
  updatedAt: number;
}

export interface ChiefEditorDecision {
  id: string;
  kind: 'plot_fork' | 'chapter_approval' | 'qc_repair' | 'vault_extract';
  chapterIndex?: number;
  title: string;
  summary: string;
  badge: string;
  severity: 'red' | 'jade' | 'amber';
  meta: string;
  proposalId?: string;
  decisionId?: string;
  blocking?: boolean;
  options?: DecisionOption[];
  hasDiff?: boolean;
  beforeQcScore?: number;
  afterQcScore?: number;
  diffBlocksCount?: number;
}

function extractChapterTitle(content: string, chapterIndex: number, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  const firstLine = (content || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  const cleaned = firstLine.replace(/^#+\s*/, '').replace(/^第\s*\d+\s*章[\s：:·-]*/, '').trim();
  if (cleaned && cleaned.length <= 40) return cleaned;
  return `第 ${chapterIndex} 章`;
}

function countWords(text: string): number {
  return (text || '').replace(/\s+/g, '').length;
}

function parseOutlineChapters(outlineJson: string | null | undefined): Map<number, { title: string; goal: string }> {
  const map = new Map<number, { title: string; goal: string }>();
  if (!outlineJson) return map;
  try {
    const parsed = JSON.parse(outlineJson);
    const volumes = Array.isArray(parsed?.volumes) ? parsed.volumes : [];
    for (const vol of volumes) {
      const chapters = Array.isArray(vol?.chapters) ? vol.chapters : [];
      for (const ch of chapters) {
        const idx = Number(ch?.index ?? ch?.chapterIndex);
        if (Number.isFinite(idx) && idx > 0) {
          const goal =
            typeof ch?.goal === 'string'
              ? ch.goal
              : ch?.goal?.primary || ch?.summary || ch?.hook || '';
          map.set(idx, {
            title: String(ch?.title || `第 ${idx} 章`),
            goal: String(goal),
          });
        }
      }
    }
  } catch {
    // ignore malformed outline json
  }
  return map;
}

pipelineRoutes.get('/:projectId/board', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';

  const project = db
    .prepare('SELECT id, name, bible FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string; name: string; bible: string } | undefined;

  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const pid = project.id;
  const state = db
    .prepare('SELECT total_chapters, next_chapter_index, min_chapter_words, open_loops FROM states WHERE project_id = ?')
    .get(pid) as {
      total_chapters?: number;
      next_chapter_index?: number;
      min_chapter_words?: number;
      open_loops?: string;
    } | undefined;

  const outlineRow = db
    .prepare('SELECT outline_json FROM outlines WHERE project_id = ?')
    .get(pid) as { outline_json?: string } | undefined;
  const outlineMap = parseOutlineChapters(outlineRow?.outline_json);

  const chapterRows = db
    .prepare('SELECT chapter_index, content, created_at FROM chapters WHERE project_id = ? AND deleted_at IS NULL ORDER BY chapter_index ASC')
    .all(pid) as Array<{ chapter_index: number; content: string; created_at: number }>;
  const chapterMap = new Map(chapterRows.map((r) => [r.chapter_index, r]));

  const blueprints = await listBlueprints(pid, userId);
  const blueprintMap = new Map(blueprints.map((b) => [b.chapterIndex, b]));

  let qcMap = new Map<number, { score: number; passed: boolean; qcJson: any }>();
  try {
    const qcRows = db
      .prepare('SELECT chapter_index, score, passed, qc_json FROM chapter_qc WHERE project_id = ?')
      .all(pid) as Array<{ chapter_index: number; score: number; passed: number; qc_json: string }>;
    for (const row of qcRows) {
      let parsed: any = null;
      try { parsed = JSON.parse(row.qc_json); } catch { /* ignore */ }
      qcMap.set(row.chapter_index, {
        score: Number(row.score) || 0,
        passed: Boolean(row.passed),
        qcJson: parsed,
      });
    }
  } catch {
    // chapter_qc may not exist in minimal DB
  }

  // Active running generation task
  const activeTask = db
    .prepare(`
      SELECT id, task_type, target_count, start_chapter, current_progress, current_message, status
      FROM generation_tasks
      WHERE project_id = ? AND status = 'running' AND cancel_requested = 0
      ORDER BY created_at DESC LIMIT 1
    `)
    .get(pid) as {
      id: number;
      task_type: string;
      target_count: number;
      start_chapter: number;
      current_progress: number;
      current_message: string | null;
      status: string;
    } | undefined;

  // Agent runs grouped by chapter
  const runs = listAgentRuns({ projectId: pid, limit: 100, db });
  const latestRunByChapter = new Map<number, (typeof runs)[number]>();
  for (const r of runs) {
    if (r.chapterIndex && !latestRunByChapter.has(r.chapterIndex)) {
      latestRunByChapter.set(r.chapterIndex, r);
    }
  }

  // Collect all chapter indices to display on the pipeline board:
  // all written chapters + all blueprints + next 3 upcoming outline chapters
  const indicesSet = new Set<number>();
  for (const r of chapterRows) indicesSet.add(r.chapter_index);
  for (const b of blueprints) indicesSet.add(b.chapterIndex);

  const nextIdx = Math.max(1, Number(state?.next_chapter_index) || 1);
  if (activeTask && activeTask.task_type === 'chapters') {
    const activeChapter = activeTask.current_progress || activeTask.start_chapter || nextIdx;
    indicesSet.add(activeChapter);
  }
  for (let i = nextIdx; i < nextIdx + 3; i++) {
    if (outlineMap.has(i) || indicesSet.size < 3) {
      indicesSet.add(i);
    }
  }

  const selfRepairMap = getLatestSelfRepairMap(pid, db);
  const pendingForkDecisions = listDecisions(pid, { status: 'pending', limit: 12 }, db);
  const blockingDecision = getBlockingDecision(pid, undefined, db);

  const cards: PipelineChapterCard[] = [];
  const decisions: ChiefEditorDecision[] = [];

  for (const dec of pendingForkDecisions) {
    decisions.push({
      id: dec.id,
      decisionId: dec.id,
      kind: 'plot_fork',
      chapterIndex: dec.chapterIndex ?? undefined,
      title: dec.title,
      summary: dec.summary,
      badge: dec.blocking && dec.chapterIndex
        ? `阻塞 CH.${String(dec.chapterIndex).padStart(3, '0')}`
        : dec.blocking
        ? '阻塞流水线'
        : '待拍板分叉',
      severity: dec.blocking ? 'red' : 'amber',
      meta: dec.chapterIndex
        ? `第 ${dec.chapterIndex} 章剧情分叉 · 拍板后立即注入蓝图并解阻`
        : '全书剧情方向拍板',
      blocking: dec.blocking,
      options: dec.options,
    });
  }

  const sortedIndices = Array.from(indicesSet).sort((a, b) => b - a);
  const highestWritten = chapterRows.length > 0 ? chapterRows[chapterRows.length - 1].chapter_index : 0;

  for (const idx of sortedIndices) {
    const ch = chapterMap.get(idx);
    const bp = blueprintMap.get(idx);
    const ol = outlineMap.get(idx);
    const qc = qcMap.get(idx);
    const run = latestRunByChapter.get(idx);
    const repair = selfRepairMap.get(idx);

    const isActivelyDrafting =
      Boolean(activeTask && activeTask.task_type === 'chapters' && (activeTask.current_progress || activeTask.start_chapter) === idx) ||
      bp?.status === 'generating';

    let stage: PipelineStage = 'blueprint';
    let statusLabel = '待起草';

    if (isActivelyDrafting) {
      stage = 'drafting';
      statusLabel = activeTask?.current_message?.slice(0, 14) || 'Agent 起草中';
    } else if (ch) {
      if (bp?.status === 'committed') {
        stage = 'committed';
        statusLabel = qc ? `${qc.score} 分` : '已定稿';
      } else if (qc && (!qc.passed || qc.score < QC_AUTO_GATE_THRESHOLD)) {
        stage = 'qc';
        statusLabel = `质检 ${qc.score} 分 · 需修补`;
      } else if (!bp && idx < highestWritten - 1) {
        // Older written chapters without an explicit blueprint default to settled/committed
        stage = 'committed';
        statusLabel = qc ? `${qc.score} 分` : '已定稿';
      } else {
        stage = 'review';
        statusLabel = repair?.beforeScore !== null && repair?.beforeScore !== undefined && qc
          ? `${repair.beforeScore} → ${qc.score} 分`
          : qc
          ? `质检 ${qc.score} 分`
          : '待总编验收';
      }
    } else {
      stage = 'blueprint';
      statusLabel = bp ? '蓝图就绪' : ol ? '大纲已排期' : '待规划';
    }

    const title = extractChapterTitle(ch?.content || '', idx, bp?.title || ol?.title);
    const goal =
      bp?.goal?.primary ||
      ol?.goal ||
      (ch ? ch.content.replace(/\s+/g, ' ').slice(0, 68) : '点击下发总编指令或编辑本章蓝图');

    const card: PipelineChapterCard = {
      chapterIndex: idx,
      title,
      goal,
      stage,
      wordCount: ch ? countWords(ch.content) : 0,
      qcScore: qc?.score,
      beforeQcScore: repair?.beforeScore ?? undefined,
      passedQc: qc?.passed,
      selfRepaired: Boolean(repair),
      diffBlocksCount: repair?.diffBlocksCount,
      revisionId: repair?.revisionId,
      sceneBeatsCount: bp?.sceneBeats?.length || 0,
      estimatedCost: run?.estimatedCost || 0,
      cacheHitRate: run?.cacheHitRate || 0,
      turns: run?.turns || 0,
      statusLabel,
      progressPct: isActivelyDrafting ? 64 : undefined,
      latestRunId: run?.id,
      updatedAt: bp?.updatedAt || ch?.created_at || Date.now(),
    };
    cards.push(card);

    if (stage === 'review' && decisions.length < 10) {
      const hasRepairDiff = Boolean(repair && repair.diffBlocksCount > 0);
      const scoreBadge = repair?.beforeScore != null && qc
        ? `${repair.beforeScore} → ${qc.score} 分`
        : qc
        ? `质检 ${qc.score} 分`
        : '待总编验收';

      decisions.push({
        id: `review-ch-${idx}`,
        kind: 'chapter_approval',
        chapterIndex: idx,
        title: hasRepairDiff
          ? `第 ${idx} 章《${title}》自愈修补完成（${repair!.diffBlocksCount} 处变更）`
          : `第 ${idx} 章《${title}》等待终审放行`,
        summary: hasRepairDiff
          ? `Agent 自动触发 1 轮自愈修补并完成门禁复评，审阅 Diff 后即可一键批准定稿。`
          : `正文 ${card.wordCount} 字${qc ? `，质检 ${qc.score}/100` : ''}。审阅正文与上下文后可一键批准定稿或批注打回重修。`,
        badge: scoreBadge,
        severity: 'jade',
        meta: `${card.wordCount} 字${run ? ` · 缓存 ${Math.round(run.cacheHitRate * 100)}% · $${run.estimatedCost.toFixed(4)}` : ''}`,
        hasDiff: hasRepairDiff,
        beforeQcScore: repair?.beforeScore ?? undefined,
        afterQcScore: qc?.score ?? repair?.afterScore ?? undefined,
        diffBlocksCount: repair?.diffBlocksCount,
      });
    } else if (stage === 'qc' && decisions.length < 10) {
      decisions.push({
        id: `qc-ch-${idx}`,
        kind: 'qc_repair',
        chapterIndex: idx,
        title: `第 ${idx} 章《${title}》质检偏低（${qc?.score ?? 0} 分）`,
        summary: '低于 82 分自动放行阈值，建议点开终审抽屉查看质检问题并触发 1 轮 AI 自愈修补。',
        badge: '需质检修补',
        severity: 'red',
        meta: `${card.wordCount} 字 · 自动门禁拦截`,
        hasDiff: Boolean(repair && repair.diffBlocksCount > 0),
      });
    }
  }

  // Also include pending Story Vault extract proposals as Chief Editor decisions
  try {
    const extractRows = db
      .prepare(`
        SELECT id, summary, source_ref, created_at
        FROM story_extract_proposals
        WHERE project_id = ? AND status = 'pending'
        ORDER BY created_at DESC LIMIT 2
      `)
      .all(pid) as Array<{ id: string; summary: string; source_ref: string | null; created_at: number }>;
    for (const ex of extractRows) {
      decisions.push({
        id: `extract-${ex.id}`,
        kind: 'vault_extract',
        proposalId: ex.id,
        title: 'Story Vault 提取到新设定/伏笔提案',
        summary: ex.summary || 'Agent 从最新章节提取了人物与伏笔变更，等待总编确认入库。',
        badge: '设定变更确认',
        severity: 'amber',
        meta: ex.source_ref || 'Story Vault Extract',
      });
    }
  } catch {
    // ignore if table absent
  }

  const obsSummary = getObservabilitySummary({ projectId: pid, db });
  const globalObs = obsSummary.totalRuns > 0 ? obsSummary : getObservabilitySummary({ db });
  const latestEvals = listEvalRuns({ limit: 1, db });
  const latestEval = latestEvals[0] || null;

  const lanes: Record<PipelineStage, PipelineChapterCard[]> = {
    blueprint: cards.filter((x) => x.stage === 'blueprint').sort((a, b) => a.chapterIndex - b.chapterIndex),
    drafting: cards.filter((x) => x.stage === 'drafting').sort((a, b) => a.chapterIndex - b.chapterIndex),
    qc: cards.filter((x) => x.stage === 'qc').sort((a, b) => b.chapterIndex - a.chapterIndex),
    review: cards.filter((x) => x.stage === 'review').sort((a, b) => b.chapterIndex - a.chapterIndex),
    committed: cards.filter((x) => x.stage === 'committed').sort((a, b) => b.chapterIndex - a.chapterIndex),
  };

  return c.json({
    success: true,
    board: {
      projectId: pid,
      projectName: project.name,
      writtenCount: chapterRows.length,
      totalChapters: Number(state?.total_chapters) || 100,
      nextChapterIndex: nextIdx,
      minChapterWords: Number(state?.min_chapter_words) || 2500,
      activeTask: activeTask || null,
      blockingDecision: blockingDecision || null,
      lanes,
      decisions,
      telemetry: {
        totalRuns: globalObs.totalRuns,
        successRate: globalObs.successRate,
        avgCacheHitRate: globalObs.avgCacheHitRate,
        avgCost: globalObs.totalRuns > 0 ? Number((globalObs.totalCost / globalObs.totalRuns).toFixed(4)) : 0,
        totalCost: globalObs.totalCost,
        evalAvgScore: latestEval?.avgScore ?? null,
        evalPassText: latestEval ? `${latestEval.passedCases}/${latestEval.totalCases}` : null,
      },
      latestRun: runs[0] || null,
    },
  });
});

pipelineRoutes.get('/:projectId/chapters/:chapterIndex/inspect', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';
  const chapterIndex = Number.parseInt(c.req.param('chapterIndex'), 10);
  if (!Number.isFinite(chapterIndex) || chapterIndex <= 0) {
    return c.json({ success: false, error: 'Invalid chapterIndex' }, 400);
  }

  const project = db
    .prepare('SELECT id, name FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string; name: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const chapter = db
    .prepare('SELECT chapter_index, content, created_at FROM chapters WHERE project_id = ? AND chapter_index = ? AND deleted_at IS NULL')
    .get(project.id, chapterIndex) as { chapter_index: number; content: string; created_at: number } | undefined;

  const blueprint = await getBlueprint(project.id, userId, chapterIndex);

  let qc: { score: number; passed: boolean; details: any } | null = null;
  try {
    const qcRow = db
      .prepare('SELECT score, passed, qc_json FROM chapter_qc WHERE project_id = ? AND chapter_index = ?')
      .get(project.id, chapterIndex) as { score: number; passed: number; qc_json: string } | undefined;
    if (qcRow) {
      qc = {
        score: Number(qcRow.score) || 0,
        passed: Boolean(qcRow.passed),
        details: (() => { try { return JSON.parse(qcRow.qc_json); } catch { return null; } })(),
      };
    }
  } catch {
    // ignore
  }

  const runs = listAgentRuns({ projectId: project.id, limit: 50, db });
  const matchedRun = runs.find((r) => r.chapterIndex === chapterIndex);
  const runDetail = matchedRun ? getAgentRunDetail(matchedRun.id, db) : null;
  const revisions = listChapterRevisions(project.id, chapterIndex, db);

  if (!qc && chapter?.content) {
    const stateRow = db
      .prepare('SELECT min_chapter_words FROM states WHERE project_id = ?')
      .get(project.id) as { min_chapter_words?: number } | undefined;
    const preview = evaluateNovelHeuristics({
      chapterText: chapter.content,
      minChapterWords: Number(stateRow?.min_chapter_words) || 1200,
      chapterGoal: blueprint?.goal?.primary,
    });
    qc = {
      score: Math.round(preview.overallScore),
      passed: preview.gateFailures.length === 0 && preview.overallScore >= QC_AUTO_GATE_THRESHOLD,
      details: {
        isPreview: true,
        heuristicDimensions: preview.dimensions,
        gateFailures: preview.gateFailures,
        issues: preview.issues.map((msg) => ({ type: 'style', severity: 'major', description: msg })),
      },
    };
  }

  return c.json({
    success: true,
    inspection: {
      projectId: project.id,
      chapterIndex,
      title: extractChapterTitle(chapter?.content || '', chapterIndex, blueprint?.title),
      content: chapter?.content || '',
      wordCount: chapter ? countWords(chapter.content) : 0,
      blueprint: blueprint || null,
      qc,
      revisions,
      run: runDetail?.run || null,
      spans: runDetail?.spans || [],
      contextPackage: runDetail?.contextPackage || null,
    },
  });
});

pipelineRoutes.post('/:projectId/chapters/:chapterIndex/approve', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';
  const chapterIndex = Number.parseInt(c.req.param('chapterIndex'), 10);
  if (!Number.isFinite(chapterIndex) || chapterIndex <= 0) {
    return c.json({ success: false, error: 'Invalid chapterIndex' }, 400);
  }

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const existing = await getBlueprint(project.id, userId, chapterIndex);
  const chapter = db
    .prepare('SELECT content FROM chapters WHERE project_id = ? AND chapter_index = ? AND deleted_at IS NULL')
    .get(project.id, chapterIndex) as { content?: string } | undefined;

  const updated = await upsertBlueprint(project.id, userId, chapterIndex, {
    title: existing?.title || extractChapterTitle(chapter?.content || '', chapterIndex),
    goal: existing?.goal || { primary: '' },
    conflict: existing?.conflict || '',
    hook: existing?.hook || '',
    sceneBeats: existing?.sceneBeats || [],
    acceptanceCriteria: existing?.acceptanceCriteria || [],
    authorNotes: existing?.authorNotes || '',
    status: 'committed',
  });

  return c.json({ success: true, blueprint: updated });
});

pipelineRoutes.post('/:projectId/chapters/:chapterIndex/reject', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';
  const chapterIndex = Number.parseInt(c.req.param('chapterIndex'), 10);
  if (!Number.isFinite(chapterIndex) || chapterIndex <= 0) {
    return c.json({ success: false, error: 'Invalid chapterIndex' }, 400);
  }

  const body = await c.req.json().catch(() => ({}));
  const note = typeof body.note === 'string' ? body.note.trim() : '';

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const existing = await getBlueprint(project.id, userId, chapterIndex);
  const chapter = db
    .prepare('SELECT content FROM chapters WHERE project_id = ? AND chapter_index = ? AND deleted_at IS NULL')
    .get(project.id, chapterIndex) as { content?: string } | undefined;

  const updated = await upsertBlueprint(project.id, userId, chapterIndex, {
    title: existing?.title || extractChapterTitle(chapter?.content || '', chapterIndex),
    goal: existing?.goal || { primary: '' },
    conflict: existing?.conflict || '',
    hook: existing?.hook || '',
    sceneBeats: existing?.sceneBeats || [],
    acceptanceCriteria: existing?.acceptanceCriteria || [],
    authorNotes: note || existing?.authorNotes || '总编打回重修',
    status: 'ready',
  });

  return c.json({ success: true, blueprint: updated });
});

/**
 * 解析总编自然语言指令：
 * - 剧情分叉推演指令（生成 agent_decisions）
 * - 大纲/卷纲生成指令
 * - 定向章节重修或推进 N 章 + 自动把导演要求写入目标章节蓝图 authorNotes
 */
pipelineRoutes.post('/:projectId/dispatch', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';
  const body = await c.req.json().catch(() => ({}));
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';

  const project = db
    .prepare('SELECT id, name FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string; name: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const state = db
    .prepare('SELECT next_chapter_index, total_chapters FROM states WHERE project_id = ?')
    .get(project.id) as { next_chapter_index?: number; total_chapters?: number } | undefined;
  const nextIdx = Math.max(1, Number(state?.next_chapter_index) || 1);

  // 1. 剧情分叉推演指令
  if (/分叉|推演|抉择|fork/i.test(instruction)) {
    const chMatch = instruction.match(/第\s*(\d+)\s*章/);
    const targetChapter = chMatch ? Math.max(1, Number(chMatch[1])) : nextIdx;
    const aiConfig = await getAIConfigFromRegistry(db, 'generate_chapter').catch(() => null);
    const decision = await proposePlotForkDecision({
      projectId: project.id,
      chapterIndex: targetChapter,
      prompt: instruction,
      aiConfig,
      db,
    });
    return c.json({
      success: true,
      action: 'propose_fork',
      targetChapter,
      decision,
      message: `已为第 ${targetChapter} 章生成剧情分叉方案，请总编拍板。`,
    });
  }

  // 2. 大纲 / 卷纲指令
  if (/大纲|卷纲|outline/i.test(instruction)) {
    return c.json({
      success: true,
      action: 'outline',
      customPrompt: instruction,
      message: '已识别为大纲/卷纲规划任务。',
    });
  }

  // 3. 章节起草 / 重修 + 自然语言导演指令写入蓝图
  const isRegenerate = /重修|重写|返工|修改/i.test(instruction);
  const explicitChapterMatch = instruction.match(/第\s*(\d+)\s*章/);
  const countMatch = instruction.match(/(?:推进|生成|写|连载)\s*(\d+)\s*章/) || (!explicitChapterMatch ? instruction.match(/(\d+)\s*章/) : null);

  let targetChapter: number | undefined;
  let count = 1;
  let regenerate = false;

  if (explicitChapterMatch && !countMatch) {
    targetChapter = Math.max(1, Number(explicitChapterMatch[1]));
    const existingCh = db
      .prepare('SELECT id FROM chapters WHERE project_id = ? AND chapter_index = ? AND deleted_at IS NULL')
      .get(project.id, targetChapter);
    regenerate = Boolean(existingCh) || isRegenerate;
    count = 1;
  } else {
    count = countMatch ? Math.min(10, Math.max(1, Number(countMatch[1]))) : 1;
  }

  const blueprintChapter = targetChapter ?? nextIdx;
  const cleanedNote = instruction
    .replace(/^(?:请|帮我)?(?:推进|继续|生成|写|连载|重修|重写|修改)?\s*(?:第\s*\d+\s*章|\d+\s*章|下一章)?[，,：:\s]*/i, '')
    .trim();
  const effectiveNote = cleanedNote || (instruction && !/^(?:推进|继续|生成|写)?\s*\d*\s*章?$/i.test(instruction) ? instruction : '');

  let updatedBlueprint = null;
  if (effectiveNote) {
    const existingBp = await getBlueprint(project.id, userId, blueprintChapter);
    const mergedNotes = existingBp?.authorNotes
      ? (existingBp.authorNotes.includes(effectiveNote)
          ? existingBp.authorNotes
          : `${existingBp.authorNotes}\n【总编指令】${effectiveNote}`)
      : `【总编指令】${effectiveNote}`;

    updatedBlueprint = await upsertBlueprint(project.id, userId, blueprintChapter, {
      title: existingBp?.title || `第 ${blueprintChapter} 章`,
      goal: existingBp?.goal?.primary ? existingBp.goal : { primary: effectiveNote },
      conflict: existingBp?.conflict || '',
      hook: existingBp?.hook || '',
      sceneBeats: existingBp?.sceneBeats || [],
      acceptanceCriteria: existingBp?.acceptanceCriteria || [],
      authorNotes: mergedNotes,
      status: existingBp?.status === 'committed' ? 'committed' : 'ready',
    });
  }

  const blockedBy = getBlockingDecision(project.id, blueprintChapter, db);
  if (blockedBy) {
    return c.json({
      success: true,
      action: 'blocked',
      targetChapter: blueprintChapter,
      count,
      regenerate,
      blueprint: updatedBlueprint,
      blockedBy,
      message: `指令已暂存，但流水线被「${blockedBy.title}」阻塞，请先拍板。`,
    });
  }

  return c.json({
    success: true,
    action: 'generate_chapters',
    count,
    targetChapter,
    regenerate,
    blueprint: updatedBlueprint,
    directiveApplied: Boolean(effectiveNote),
    message: effectiveNote
      ? `已将总编指令写入第 ${blueprintChapter} 章蓝图并准备${regenerate ? '重修' : '起草'}。`
      : `准备${regenerate ? `重修第 ${blueprintChapter} 章` : `推进 ${count} 章`}。`,
  });
});

// ========== Chief Editor Decisions (剧情分叉拍板) ==========

pipelineRoutes.get('/:projectId/decisions', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const status = (c.req.query('status') || 'pending') as 'pending' | 'resolved' | 'dismissed' | 'all';

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const decisions = listDecisions(project.id, { status, limit: 50 }, db);
  return c.json({ success: true, decisions });
});

pipelineRoutes.post('/:projectId/decisions', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const body = await c.req.json().catch(() => ({}));

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  if (!body.title || !Array.isArray(body.options) || body.options.length === 0) {
    return c.json({ success: false, error: 'title and options are required' }, 400);
  }

  const decision = createDecision({
    projectId: project.id,
    chapterIndex: typeof body.chapterIndex === 'number' ? body.chapterIndex : null,
    kind: body.kind || 'plot_fork',
    title: String(body.title),
    summary: String(body.summary || ''),
    options: body.options,
    blocking: body.blocking !== false,
  }, db);

  return c.json({ success: true, decision });
});

pipelineRoutes.post('/:projectId/decisions/propose', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const body = await c.req.json().catch(() => ({}));

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const state = db
    .prepare('SELECT next_chapter_index FROM states WHERE project_id = ?')
    .get(project.id) as { next_chapter_index?: number } | undefined;
  const chapterIndex = Number.isFinite(Number(body.chapterIndex)) && Number(body.chapterIndex) > 0
    ? Number(body.chapterIndex)
    : Math.max(1, Number(state?.next_chapter_index) || 1);

  const useAi = body.useAi !== false;
  const aiConfig = useAi ? await getAIConfigFromRegistry(db, 'generate_chapter').catch(() => null) : null;

  const decision = await proposePlotForkDecision({
    projectId: project.id,
    chapterIndex,
    prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
    aiConfig,
    db,
  });

  return c.json({ success: true, decision });
});

pipelineRoutes.post('/:projectId/decisions/:decisionId/resolve', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const decisionId = c.req.param('decisionId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';
  const body = await c.req.json().catch(() => ({}));
  const optionId = typeof body.optionId === 'string' ? body.optionId : '';
  const note = typeof body.note === 'string' ? body.note : undefined;

  if (!optionId) {
    return c.json({ success: false, error: 'optionId is required' }, 400);
  }

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  try {
    const result = resolveDecision(project.id, decisionId, { optionId, note }, userId, db);
    return c.json({ success: true, ...result });
  } catch (err) {
    return c.json({ success: false, error: (err as Error).message }, 400);
  }
});

pipelineRoutes.post('/:projectId/decisions/:decisionId/dismiss', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const decisionId = c.req.param('decisionId');

  const project = db
    .prepare('SELECT id FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  try {
    const decision = dismissDecision(project.id, decisionId, db);
    return c.json({ success: true, decision });
  } catch (err) {
    return c.json({ success: false, error: (err as Error).message }, 404);
  }
});

/**
 * 对已有正文的章节手动触发 1 轮 AI 自愈修补并生成 Diff
 */
pipelineRoutes.post('/:projectId/chapters/:chapterIndex/self-repair', async (c) => {
  const db = c.env.DB;
  const projectId = c.req.param('projectId');
  const userId = ((c as any).get('userId') as string | undefined) || 'local-user';
  const chapterIndex = Number.parseInt(c.req.param('chapterIndex'), 10);
  if (!Number.isFinite(chapterIndex) || chapterIndex <= 0) {
    return c.json({ success: false, error: 'Invalid chapterIndex' }, 400);
  }

  const project = db
    .prepare('SELECT id, name, bible FROM projects WHERE (id = ? OR name = ?) AND deleted_at IS NULL LIMIT 1')
    .get(projectId, projectId) as { id: string; name: string; bible: string } | undefined;
  if (!project) {
    return c.json({ success: false, error: 'Project not found' }, 404);
  }

  const chapter = db
    .prepare('SELECT content FROM chapters WHERE project_id = ? AND chapter_index = ? AND deleted_at IS NULL')
    .get(project.id, chapterIndex) as { content?: string } | undefined;
  if (!chapter?.content) {
    return c.json({ success: false, error: '该章尚未生成正文，无法自愈修补' }, 400);
  }

  const aiConfig = await getAIConfigFromRegistry(db, 'generate_chapter').catch(() => null);
  if (!aiConfig) {
    return c.json({ success: false, error: '未配置可用的 AI 模型，请先在模型设置中完成配置' }, 400);
  }

  const stateRow = db
    .prepare('SELECT total_chapters, min_chapter_words, rolling_summary, open_loops FROM states WHERE project_id = ?')
    .get(project.id) as { total_chapters?: number; min_chapter_words?: number; rolling_summary?: string; open_loops?: string } | undefined;
  const blueprint = await getBlueprint(project.id, userId, chapterIndex);
  const minChapterWords = Number(stateRow?.min_chapter_words) || 2500;

  const beforeText = chapter.content;
  const beforeQc = evaluateNovelHeuristics({
    chapterText: beforeText,
    minChapterWords,
    chapterGoal: blueprint?.goal?.primary,
  });

  const startedAt = Date.now();
  const contextPkg = buildContextPackage({
    taskId: `repair-chapter-${chapterIndex}`,
    projectId: project.id,
    chapterIndex,
    taskType: 'chapter_repair',
    rollingSummary: stateRow?.rolling_summary || '',
    currentBlueprint: blueprint ? JSON.stringify(blueprint) : undefined,
    goalHint: blueprint?.authorNotes || blueprint?.goal?.primary,
    totalChapters: Number(stateRow?.total_chapters) || 100,
    db,
    persist: true,
  });
  const fullSystemPrompt = `${AGENT_SYSTEM_PROMPT}\n\n${serializeContextPackage(contextPkg)}`;
  const { runtime, adapter } = createAgentRuntimeAdapter(aiConfig);
  const observer = startAgentRun({
    projectId: project.id,
    chapterIndex,
    taskType: 'chapter_self_repair',
    runtime,
    provider: aiConfig.provider,
    model: aiConfig.model,
    contextPackageId: contextPkg.id,
    promptHash: contextPkg.promptHash,
    db,
  });

  observer.recordSpan({
    spanType: 'eval_gate',
    name: 'manual_repair_baseline_qc',
    status: 'ok',
    durationMs: 1,
    outputPreview: { score: beforeQc.overallScore, issues: beforeQc.issues, gateFailures: beforeQc.gateFailures },
  });

  let openLoops: string[] = [];
  try {
    const parsed = JSON.parse(stateRow?.open_loops || '[]');
    if (Array.isArray(parsed)) openLoops = parsed.map(String);
  } catch { /* ignore */ }

  const executor = new ToolExecutor({
    bible: project.bible || '',
    rollingSummary: stateRow?.rolling_summary || '',
    openLoops,
    lastChapters: [],
    chapterIndex,
    totalChapters: Number(stateRow?.total_chapters) || 100,
    minChapterWords,
  }, aiConfig);

  const repairPrompt = [
    `下面是第 ${chapterIndex} 章的当前正文草稿（综合质检 ${beforeQc.overallScore}/100）：`,
    beforeQc.gateFailures.length ? `未通过硬门禁：\n- ${beforeQc.gateFailures.join('\n- ')}` : '',
    beforeQc.issues.length ? `待修复问题：\n- ${beforeQc.issues.join('\n- ')}` : '',
    blueprint?.authorNotes ? `总编批注要求：${blueprint.authorNotes}` : '',
    `【原稿正文】\n${beforeText}`,
    '请在保留剧情与人物连贯性的基础上精修问题段落，清除 AI 腔套话并拉高钩子张力，完成后调用 submit_proposal 提交修补后的完整章节正文。',
  ].filter(Boolean).join('\n\n');

  const loopResult = await runAgentLoop({
    adapter,
    systemPrompt: fullSystemPrompt,
    executor: async (name, args) => executor.execute({ tool: name, args: args || {} }),
    maxIterations: 3,
    initialUserMessage: repairPrompt,
    spanNamePrefix: 'self_repair_turn',
    observer,
  });

  const durationMs = Date.now() - startedAt;
  if (loopResult.status !== 'completed' || !loopResult.proposal) {
    observer.finish({
      status: 'failed',
      turns: loopResult.turns,
      toolCallsCount: loopResult.toolCallsCount,
      inputTokens: loopResult.usage.inputTokens,
      outputTokens: loopResult.usage.outputTokens,
      cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
      cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
      durationMs,
      errorMessage: loopResult.error || 'Agent 未能提交自愈提案',
    });
    return c.json({ success: false, error: loopResult.error || 'Agent 未能完成自愈修补' }, 500);
  }

  const imported = importProposal(loopResult.proposal);
  if (!imported.success || !imported.data?.chapter_text || imported.data.chapter_text.length < 50) {
    observer.finish({ status: 'failed', durationMs, errorMessage: imported.error || '自愈正文解析失败' });
    return c.json({ success: false, error: imported.error || '自愈正文解析失败' }, 500);
  }

  const afterText = imported.data.chapter_text;
  const afterQc = evaluateNovelHeuristics({
    chapterText: afterText,
    minChapterWords,
    chapterGoal: blueprint?.goal?.primary,
  });

  const cacheHitRate = computeCacheHitRate(loopResult.usage.inputTokens, loopResult.usage.cacheHitTokens || 0);
  const estCost = estimateCost(
    aiConfig.model,
    loopResult.usage.inputTokens,
    loopResult.usage.outputTokens,
    loopResult.usage.cacheHitTokens || 0,
    loopResult.usage.cacheCreationTokens || 0,
  );

  const revision = saveChapterRevision({
    projectId: project.id,
    chapterIndex,
    revisionType: 'self_repair',
    beforeText,
    afterText,
    beforeScore: Math.round(beforeQc.overallScore),
    afterScore: Math.round(afterQc.overallScore),
    issues: [...beforeQc.gateFailures, ...beforeQc.issues],
    runId: observer.runId,
    cacheHitRate,
    estimatedCost: estCost,
    durationMs,
  }, db);

  db.prepare(`
    UPDATE chapters SET content = ? WHERE project_id = ? AND chapter_index = ? AND deleted_at IS NULL
  `).run(afterText, project.id, chapterIndex);

  const passed = afterQc.gateFailures.length === 0 && afterQc.overallScore >= QC_AUTO_GATE_THRESHOLD;
  const qcPayload = {
    passed,
    score: Math.round(afterQc.overallScore),
    issues: [
      ...afterQc.gateFailures.map((d) => ({ type: 'structure', severity: 'critical', description: d })),
      ...afterQc.issues.map((d) => ({ type: 'style', severity: 'major', description: d })),
    ],
    suggestions: [...afterQc.gateFailures, ...afterQc.issues],
    heuristicDimensions: afterQc.dimensions,
    gateFailures: afterQc.gateFailures,
    selfRepaired: true,
    beforeScore: Math.round(beforeQc.overallScore),
    afterScore: Math.round(afterQc.overallScore),
    revisionId: revision.id,
    timestamp: new Date().toISOString(),
  };

  db.prepare(`
    INSERT INTO chapter_qc (project_id, chapter_index, qc_json, passed, score)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(project_id, chapter_index) DO UPDATE SET
      qc_json = excluded.qc_json,
      passed = excluded.passed,
      score = excluded.score,
      created_at = (unixepoch() * 1000)
  `).run(project.id, chapterIndex, JSON.stringify(qcPayload), passed ? 1 : 0, Math.round(afterQc.overallScore));

  await upsertBlueprint(project.id, userId, chapterIndex, {
    title: blueprint?.title || extractChapterTitle(afterText, chapterIndex),
    goal: blueprint?.goal || { primary: '' },
    conflict: blueprint?.conflict || '',
    hook: blueprint?.hook || '',
    sceneBeats: blueprint?.sceneBeats || [],
    acceptanceCriteria: blueprint?.acceptanceCriteria || [],
    authorNotes: blueprint?.authorNotes || '',
    status: passed ? 'drafted' : 'reviewing',
  });

  observer.recordSpan({
    spanType: 'eval_gate',
    name: 'self_repair_qc_verify',
    status: 'ok',
    durationMs: 1,
    outputPreview: { beforeScore: beforeQc.overallScore, afterScore: afterQc.overallScore, diffBlocks: revision.diff.length },
  });
  observer.finish({
    status: 'completed',
    turns: loopResult.turns,
    toolCallsCount: loopResult.toolCallsCount,
    inputTokens: loopResult.usage.inputTokens,
    outputTokens: loopResult.usage.outputTokens,
    cacheReadTokens: loopResult.usage.cacheHitTokens || 0,
    cacheCreationTokens: loopResult.usage.cacheCreationTokens || 0,
    durationMs,
    metadata: { revisionId: revision.id, beforeScore: beforeQc.overallScore, afterScore: afterQc.overallScore },
  });

  return c.json({
    success: true,
    revision,
    beforeScore: Math.round(beforeQc.overallScore),
    afterScore: Math.round(afterQc.overallScore),
    content: afterText,
  });
});
