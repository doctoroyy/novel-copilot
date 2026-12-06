import { useEffect, useState } from 'react';
import { X, CheckCircle2, RotateCcw, Loader2, Sparkles, Wand2, AlertCircle } from 'lucide-react';
import {
  approvePipelineChapter,
  fetchChapterInspection,
  rejectPipelineChapter,
  triggerChapterSelfRepair,
  type ChapterInspectionData,
} from '@/lib/pipelineApi';

export type InspectSheetTab = 'prose' | 'diff' | 'blueprint' | 'trace';

const DIMENSION_LABELS: Record<string, string> = {
  hook: '章末钩子',
  conflictAndStakes: '冲突代价',
  protagonistAgency: '主角主动性',
  pacing: '节奏密度',
  proseClarity: '文风去AI腔',
  continuity: '连续承接',
  chapterGoal: '目标达成',
  lengthAndFormat: '篇幅格式',
};

interface ChapterInspectSheetProps {
  projectId: string;
  chapterIndex: number | null;
  initialTab?: InspectSheetTab;
  onClose: () => void;
  onApproved: () => void;
  onRepaired?: () => void;
  onRejectAndRegenerate: (chapterIndex: number, note: string) => void;
}

export function ChapterInspectSheet({
  projectId,
  chapterIndex,
  initialTab = 'prose',
  onClose,
  onApproved,
  onRepaired,
  onRejectAndRegenerate,
}: ChapterInspectSheetProps) {
  const [tab, setTab] = useState<InspectSheetTab>(initialTab);
  const [data, setData] = useState<ChapterInspectionData | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadInspection = async (idx: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchChapterInspection(projectId, idx);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!chapterIndex) {
      setData(null);
      return;
    }
    setTab(initialTab);
    void loadInspection(chapterIndex);
  }, [projectId, chapterIndex, initialTab]);

  if (!chapterIndex) return null;

  const handleApprove = async () => {
    setSubmitting(true);
    try {
      await approvePipelineChapter(projectId, chapterIndex);
      onApproved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    const note = rejectNote.trim() || '请按总编标准加强冲突张力、去 AI 腔并强化章末钩子';
    setSubmitting(true);
    try {
      await rejectPipelineChapter(projectId, chapterIndex, note);
      setRejectNote('');
      onRejectAndRegenerate(chapterIndex, note);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSelfRepair = async () => {
    setRepairing(true);
    setError(null);
    try {
      await triggerChapterSelfRepair(projectId, chapterIndex);
      await loadInspection(chapterIndex);
      setTab('diff');
      onRepaired?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRepairing(false);
    }
  };

  const paragraphs = (data?.content || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const maxSpanDuration = Math.max(
    1,
    ...(data?.spans || []).map((s) => s.durationMs || 1),
  );

  const latestRevision = data?.revisions?.[0] || null;
  const totalDiffCount = latestRevision?.diff?.length ?? 0;
  const heuristicDims = data?.qc?.details?.heuristicDimensions as
    | Record<string, { score: number; reason?: string }>
    | undefined;
  const qcIssues: string[] = Array.isArray(data?.qc?.details?.suggestions)
    ? data!.qc!.details.suggestions.map(String)
    : Array.isArray(data?.qc?.details?.issues)
    ? data!.qc!.details.issues.map((item: any) => String(item?.description || item))
    : [];

  return (
    <div
      className="atelier-sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="atelier-sheet">
        {/* Header */}
        <div
          className="flex items-start justify-between gap-3 px-6 pt-5 pb-3.5"
          style={{ borderBottom: '1px solid var(--at-border)' }}
        >
          <div>
            <h2
              className="atelier-serif text-xl font-bold"
              style={{ color: 'var(--at-ink-1)' }}
            >
              第 {chapterIndex} 章 · {data?.title || '加载中…'}
            </h2>
            <div
              className="atelier-mono text-[11px] mt-1"
              style={{ color: 'var(--at-ink-3)' }}
            >
              {data ? (
                <>
                  {data.wordCount.toLocaleString()} 字
                  {data.qc ? ` · 综合质检 ${data.qc.score}/100` : ''}
                  {latestRevision?.beforeScore != null && latestRevision?.afterScore != null
                    ? ` · 自愈 ${latestRevision.beforeScore}→${latestRevision.afterScore}`
                    : ''}
                  {data.run
                    ? ` · ${data.run.turns} 轮 · 缓存 ${Math.round(data.run.cacheHitRate * 100)}% · $${data.run.estimatedCost.toFixed(4)}`
                    : ''}
                </>
              ) : (
                '正在读取本地 SQLite 章节与 Trace…'
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 transition-colors hover:opacity-80"
            style={{ color: 'var(--at-ink-2)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          className="flex gap-5 px-6"
          style={{
            borderBottom: '1px solid var(--at-border)',
            background: 'var(--at-card-subtle)',
          }}
        >
          {(
            [
              { id: 'prose', label: '正文终审' },
              { id: 'diff', label: `自愈 Diff (${totalDiffCount})` },
              { id: 'blueprint', label: '蓝图与上下文' },
              { id: 'trace', label: `Span 轨迹 (${data?.spans.length ?? 0})` },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="relative py-2.5 text-xs font-semibold transition-colors"
                style={{
                  color: active ? 'var(--at-ink-1)' : 'var(--at-ink-3)',
                }}
              >
                {item.label}
                {active && (
                  <span
                    className="absolute left-0 right-0 -bottom-px h-0.5"
                    style={{ background: 'var(--at-vermilion)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-7 py-6">
          {loading ? (
            <div
              className="flex items-center justify-center gap-2 py-20 text-xs"
              style={{ color: 'var(--at-ink-3)' }}
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载章节与观测数据…
            </div>
          ) : error ? (
            <div
              className="rounded-xl p-4 text-xs"
              style={{
                background: 'var(--at-vermilion-soft)',
                color: 'var(--at-vermilion)',
              }}
            >
              {error}
            </div>
          ) : tab === 'prose' ? (
            <div>
              {data?.qc && (
                <div
                  className="rounded-xl p-4 mb-6 space-y-3"
                  style={{
                    background: 'var(--at-card-subtle)',
                    border: '1px solid var(--at-border)',
                  }}
                >
                  <div className="grid grid-cols-2 gap-3 items-center">
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span style={{ color: 'var(--at-ink-2)' }}>综合质检得分</span>
                        <span
                          className="atelier-mono font-bold"
                          style={{ color: data.qc.score >= 82 ? 'var(--at-jade)' : 'var(--at-vermilion)' }}
                        >
                          {data.qc.score} / 100
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--at-border)' }}>
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, data.qc.score)}%`,
                            background: data.qc.score >= 82 ? 'var(--at-jade)' : 'var(--at-vermilion)',
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      {(!data.qc.passed || data.qc.score < 82) && data.wordCount > 0 && (
                        <button
                          type="button"
                          disabled={repairing}
                          onClick={() => void handleManualSelfRepair()}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                          style={{
                            background: 'var(--at-card)',
                            border: '1px solid var(--at-border-strong)',
                            color: 'var(--at-ink-1)',
                          }}
                        >
                          {repairing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                          {repairing ? '自愈中…' : '触发 1 轮 AI 自愈'}
                        </button>
                      )}
                      <span
                        className="atelier-mono text-[11px] font-semibold px-2.5 py-1 rounded-full"
                        style={{
                          background: data.qc.passed && data.qc.score >= 82 ? 'var(--at-jade-soft)' : 'var(--at-vermilion-soft)',
                          color: data.qc.passed && data.qc.score >= 82 ? 'var(--at-jade)' : 'var(--at-vermilion)',
                        }}
                      >
                        {data.qc.passed && data.qc.score >= 82 ? '自动门禁通过' : '建议自愈修补'}
                      </span>
                    </div>
                  </div>

                  {heuristicDims && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2" style={{ borderTop: '1px solid var(--at-border)' }}>
                      {Object.entries(heuristicDims).map(([key, val]) => (
                        <div key={key} className="text-[11px]">
                          <div className="flex justify-between" style={{ color: 'var(--at-ink-3)' }}>
                            <span>{DIMENSION_LABELS[key] || key}</span>
                            <span
                              className="atelier-mono font-semibold"
                              style={{ color: (val?.score ?? 0) >= 80 ? 'var(--at-jade)' : 'var(--at-amber)' }}
                            >
                              {Math.round(val?.score ?? 0)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {qcIssues.length > 0 && (
                    <div className="pt-2 space-y-1" style={{ borderTop: '1px solid var(--at-border)' }}>
                      {qcIssues.slice(0, 4).map((issue, idx) => (
                        <div key={idx} className="flex items-start gap-1.5 text-[11px]" style={{ color: 'var(--at-vermilion)' }}>
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{issue}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {paragraphs.length === 0 ? (
                <div
                  className="rounded-xl border border-dashed py-14 px-6 text-center space-y-3"
                  style={{ borderColor: 'var(--at-border-strong)', color: 'var(--at-ink-3)' }}
                >
                  <Sparkles className="h-5 w-5 mx-auto opacity-60" />
                  <p className="text-xs">本章尚未生成正文，可在底部输入总编要求并点击「立即起草」交由 Agent 创作。</p>
                </div>
              ) : (
                <article className="atelier-serif space-y-4 text-[16px] leading-[2.02]" style={{ color: 'var(--at-ink-1)' }}>
                  {paragraphs.map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </article>
              )}
            </div>
          ) : tab === 'diff' ? (
            <div className="space-y-4">
              {!data?.revisions?.length ? (
                <div
                  className="rounded-xl border border-dashed py-12 px-6 text-center space-y-3"
                  style={{ borderColor: 'var(--at-border-strong)', color: 'var(--at-ink-3)' }}
                >
                  <Wand2 className="h-5 w-5 mx-auto opacity-65" />
                  <div className="text-xs leading-relaxed">
                    {data?.wordCount
                      ? '本章暂未产生自愈修订 Diff（初稿一次通过门禁或尚未执行修补）。'
                      : '本章尚未生成正文，尚无修订 Diff。'}
                  </div>
                  {Boolean(data?.wordCount) && (
                    <button
                      type="button"
                      disabled={repairing}
                      onClick={() => void handleManualSelfRepair()}
                      className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      style={{ background: 'var(--at-ink-1)' }}
                    >
                      {repairing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                      {repairing ? 'Agent 正在自愈精修…' : '立即触发 1 轮 AI 自愈修补'}
                    </button>
                  )}
                </div>
              ) : (
                data.revisions.map((rev) => (
                  <div key={rev.id} className="space-y-3">
                    <div
                      className="rounded-xl p-4 flex flex-wrap items-center justify-between gap-2"
                      style={{
                        background: 'var(--at-card-subtle)',
                        border: '1px solid var(--at-border)',
                      }}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--at-ink-1)' }}>
                          <span>自动自愈修补记录</span>
                          {rev.beforeScore !== null && rev.afterScore !== null && (
                            <span
                              className="atelier-mono text-[11px] px-2 py-0.5 rounded-full"
                              style={{ background: 'var(--at-jade-soft)', color: 'var(--at-jade)' }}
                            >
                              {rev.beforeScore} → {rev.afterScore} 分
                            </span>
                          )}
                        </div>
                        <div className="atelier-mono text-[10.5px]" style={{ color: 'var(--at-ink-3)' }}>
                          耗时 {(rev.durationMs / 1000).toFixed(2)}s · 缓存 {Math.round(rev.cacheHitRate * 100)}% ·
                          ${rev.estimatedCost.toFixed(4)} · {rev.diff.length} 处段落差异
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={repairing}
                        onClick={() => void handleManualSelfRepair()}
                        className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                        style={{
                          background: 'var(--at-card)',
                          border: '1px solid var(--at-border-strong)',
                          color: 'var(--at-ink-1)',
                        }}
                      >
                        {repairing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
                        再次精修
                      </button>
                    </div>

                    {rev.issues.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {rev.issues.map((issue, i) => (
                          <span
                            key={i}
                            className="rounded-md px-2 py-0.5 text-[11px]"
                            style={{
                              background: 'var(--at-amber-soft)',
                              color: 'var(--at-amber)',
                            }}
                          >
                            针对：{issue}
                          </span>
                        ))}
                      </div>
                    )}

                    {rev.diff.length === 0 ? (
                      <div className="text-xs p-4 rounded-xl" style={{ background: 'var(--at-card-subtle)', color: 'var(--at-ink-3)' }}>
                        修补前后正文段落一致，无差异项。
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {rev.diff.map((block, bIdx) => (
                          <div key={bIdx} className="atelier-diff-card">
                            <div className="atelier-diff-meta">
                              <span>第 {block.paragraphIndex} 段附近</span>
                              <span>
                                {block.type === 'replace' ? '替换修补' : block.type === 'delete' ? '删减冗余' : '增补细节'}
                              </span>
                            </div>
                            {block.before && <div className="atelier-diff-del">− {block.before}</div>}
                            {block.after && <div className="atelier-diff-add">+ {block.after}</div>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : tab === 'blueprint' ? (
            <div className="space-y-4">
              <div
                className="rounded-xl p-4 space-y-2"
                style={{ background: 'var(--at-card-subtle)', border: '1px solid var(--at-border)' }}
              >
                <div className="text-xs font-bold" style={{ color: 'var(--at-ink-1)' }}>
                  章节蓝图与导演指令
                </div>
                <div className="text-xs leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--at-ink-2)' }}>
                  <strong>目标：</strong>{data?.blueprint?.goal?.primary || '（尚未设置本章目标）'}
                  {'\n'}
                  <strong>冲突：</strong>{data?.blueprint?.conflict || '（无）'}
                  {'\n'}
                  <strong>章末钩子：</strong>{data?.blueprint?.hook || '（无）'}
                  {'\n'}
                  <strong>总编批注：</strong>{data?.blueprint?.authorNotes || '（无）'}
                </div>
              </div>

              {data?.contextPackage && (
                <div
                  className="rounded-xl p-4 space-y-2"
                  style={{ background: 'var(--at-card-subtle)', border: '1px solid var(--at-border)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">Context Inspector（本次 AI 看到的上下文）</span>
                    <span className="atelier-mono text-[10.5px]" style={{ color: 'var(--at-jade)' }}>
                      hash: {data.contextPackage.promptHash}
                    </span>
                  </div>
                  <div className="atelier-mono text-[11px]" style={{ color: 'var(--at-ink-3)' }}>
                    估算 Token：{data.contextPackage.tokenBudget?.estimatedTokens ?? 0} /{' '}
                    {data.contextPackage.tokenBudget?.inputBudget ?? 0} · 选中条目：
                    {data.contextPackage.selectedItems?.length ?? 0}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              className="rounded-xl overflow-hidden"
              style={{ border: '1px solid var(--at-border)' }}
            >
              {!data?.spans.length ? (
                <div className="p-8 text-center text-xs" style={{ color: 'var(--at-ink-3)' }}>
                  本章尚无新版 Agent Run 追踪记录。重新生成或执行离线评测后，将在此展示每一步 Span 耗时与缓存命中。
                </div>
              ) : (
                data.spans.map((span) => {
                  const pct = Math.max(5, Math.round((span.durationMs / maxSpanDuration) * 100));
                  const isTool =
                    span.spanType === 'tool_call' ||
                    span.spanType === 'context_build' ||
                    span.spanType === 'eval_gate';
                  return (
                    <div
                      key={span.id}
                      className="grid grid-cols-[185px_1fr_80px] items-center gap-3 px-4 py-2.5 atelier-mono text-[11px]"
                      style={{ borderBottom: '1px solid var(--at-border)' }}
                    >
                      <span className="truncate" style={{ color: 'var(--at-ink-1)' }}>
                        #{span.seq} {span.name}
                      </span>
                      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--at-card-subtle)' }}>
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${pct}%`,
                            background: isTool ? 'var(--at-jade)' : 'var(--at-cobalt)',
                          }}
                        />
                      </div>
                      <span className="text-right" style={{ color: 'var(--at-ink-3)' }}>
                        {span.durationMs} ms
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className="flex items-center gap-2.5 px-6 py-3.5"
          style={{
            borderTop: '1px solid var(--at-border)',
            background: 'var(--at-card-subtle)',
          }}
        >
          <input
            type="text"
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="输入总编批注打回给 Agent 重修（如：把章末压迫感再拉高一层）…"
            className="flex-1 rounded-lg px-3 py-2 text-xs outline-none"
            style={{
              background: 'var(--at-card)',
              border: '1px solid var(--at-border-strong)',
              color: 'var(--at-ink-1)',
            }}
          />
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleReject()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all hover:opacity-90 disabled:opacity-50"
            style={{
              background: 'var(--at-card)',
              border: '1px solid var(--at-border-strong)',
              color: 'var(--at-ink-1)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {data?.wordCount ? '批注打回重修' : '立即起草'}
          </button>
          <button
            type="button"
            disabled={submitting || !data?.wordCount}
            onClick={() => void handleApprove()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition-all hover:brightness-105 disabled:opacity-45"
            style={{ background: 'var(--at-jade)' }}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            批准定稿 &amp; 入库
          </button>
        </div>
      </div>
    </div>
  );
}
