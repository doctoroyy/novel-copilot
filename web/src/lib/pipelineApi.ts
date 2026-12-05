import type { AgentRunRecord, AgentSpanRecord } from './observabilityApi';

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

export interface PipelineBoardData {
  projectId: string;
  projectName: string;
  writtenCount: number;
  totalChapters: number;
  nextChapterIndex: number;
  minChapterWords: number;
  activeTask: {
    id: number;
    task_type: string;
    target_count: number;
    start_chapter: number;
    current_progress: number;
    current_message: string | null;
    status: string;
  } | null;
  lanes: Record<PipelineStage, PipelineChapterCard[]>;
  decisions: ChiefEditorDecision[];
  telemetry: {
    totalRuns: number;
    successRate: number;
    avgCacheHitRate: number;
    avgCost: number;
    totalCost: number;
    evalAvgScore: number | null;
    evalPassText: string | null;
  };
  latestRun: AgentRunRecord | null;
}

export interface ChapterInspectionData {
  projectId: string;
  chapterIndex: number;
  title: string;
  content: string;
  wordCount: number;
  blueprint: {
    title: string;
    goal: { primary?: string; secondary?: string };
    conflict: string;
    hook: string;
    sceneBeats: Array<{ id?: string; summary: string; action?: string; emotion?: string }>;
    authorNotes: string;
    status: string;
  } | null;
  qc: {
    score: number;
    passed: boolean;
    details: any;
  } | null;
  run: AgentRunRecord | null;
  spans: AgentSpanRecord[];
  contextPackage: any | null;
}

export async function fetchPipelineBoard(projectId: string): Promise<PipelineBoardData> {
  const res = await fetch(`/api/pipeline/${encodeURIComponent(projectId)}/board`);
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '加载生产流水线失败');
  }
  return data.board;
}

export async function fetchChapterInspection(
  projectId: string,
  chapterIndex: number,
): Promise<ChapterInspectionData> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/inspect`,
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '加载章节终审详情失败');
  }
  return data.inspection;
}

export async function approvePipelineChapter(
  projectId: string,
  chapterIndex: number,
): Promise<void> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/approve`,
    { method: 'POST' },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '批准定稿失败');
  }
}

export async function rejectPipelineChapter(
  projectId: string,
  chapterIndex: number,
  note: string,
): Promise<void> {
  const res = await fetch(
    `/api/pipeline/${encodeURIComponent(projectId)}/chapters/${chapterIndex}/reject`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note }),
    },
  );
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || '打回重修失败');
  }
}
