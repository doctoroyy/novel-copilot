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
  getAgentRunDetail,
  getObservabilitySummary,
  listAgentRuns,
} from '../services/agentObservability.js';
import { listEvalRuns } from '../evaluation/evalHarness.js';

export const pipelineRoutes = new Hono<{ Bindings: Env }>();

export type PipelineStage = 'blueprint' | 'drafting' | 'qc' | 'review' | 'committed';

export interface PipelineChapterCard {
  chapterIndex: number;
  title: string;
  goal: string;
  stage: PipelineStage;
  wordCount: number;
  qcScore?: number;
  passedQc?: boolean;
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
  kind: 'chapter_approval' | 'qc_repair' | 'vault_extract';
  chapterIndex?: number;
  title: string;
  summary: string;
  badge: string;
  severity: 'red' | 'jade' | 'amber';
  meta: string;
  proposalId?: string;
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

  const cards: PipelineChapterCard[] = [];
  const decisions: ChiefEditorDecision[] = [];

  const sortedIndices = Array.from(indicesSet).sort((a, b) => b - a);
  const highestWritten = chapterRows.length > 0 ? chapterRows[chapterRows.length - 1].chapter_index : 0;

  for (const idx of sortedIndices) {
    const ch = chapterMap.get(idx);
    const bp = blueprintMap.get(idx);
    const ol = outlineMap.get(idx);
    const qc = qcMap.get(idx);
    const run = latestRunByChapter.get(idx);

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
      } else if (qc && (!qc.passed || qc.score < 78)) {
        stage = 'qc';
        statusLabel = `质检 ${qc.score} 分 · 需修补`;
      } else if (!bp && idx < highestWritten - 1) {
        // Older written chapters without an explicit blueprint default to settled/committed
        stage = 'committed';
        statusLabel = qc ? `${qc.score} 分` : '已定稿';
      } else {
        stage = 'review';
        statusLabel = qc ? `质检 ${qc.score} 分` : '待总编验收';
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
      passedQc: qc?.passed,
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

    if (stage === 'review' && decisions.length < 4) {
      decisions.push({
        id: `review-ch-${idx}`,
        kind: 'chapter_approval',
        chapterIndex: idx,
        title: `第 ${idx} 章《${title}》等待终审放行`,
        summary: `正文 ${card.wordCount} 字${qc ? `，质检 ${qc.score}/100` : ''}。审阅正文与上下文后可一键批准定稿或批注打回重修。`,
        badge: qc ? `质检 ${qc.score} 分` : '待总编验收',
        severity: 'jade',
        meta: `${card.wordCount} 字${run ? ` · 缓存 ${Math.round(run.cacheHitRate * 100)}% · $${run.estimatedCost.toFixed(4)}` : ''}`,
      });
    } else if (stage === 'qc' && decisions.length < 4) {
      decisions.push({
        id: `qc-ch-${idx}`,
        kind: 'qc_repair',
        chapterIndex: idx,
        title: `第 ${idx} 章《${title}》质检偏低（${qc?.score ?? 0} 分）`,
        summary: '低于自动放行阈值，建议点开终审抽屉查看质检问题并下发 Agent 自动修补。',
        badge: '需质检修补',
        severity: 'red',
        meta: `${card.wordCount} 字 · 自动门禁拦截`,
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
