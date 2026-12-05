import { useEffect, useState } from 'react';
import { X, CheckCircle2, RotateCcw, Loader2, Sparkles } from 'lucide-react';
import {
  approvePipelineChapter,
  fetchChapterInspection,
  rejectPipelineChapter,
  type ChapterInspectionData,
} from '@/lib/pipelineApi';

interface ChapterInspectSheetProps {
  projectId: string;
  chapterIndex: number | null;
  onClose: () => void;
  onApproved: () => void;
  onRejectAndRegenerate: (chapterIndex: number, note: string) => void;
}

export function ChapterInspectSheet({
  projectId,
  chapterIndex,
  onClose,
  onApproved,
  onRejectAndRegenerate,
}: ChapterInspectSheetProps) {
  const [tab, setTab] = useState<'prose' | 'blueprint' | 'trace'>('prose');
  const [data, setData] = useState<ChapterInspectionData | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!chapterIndex) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setTab('prose');
    fetchChapterInspection(projectId, chapterIndex)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, chapterIndex]);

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

  const paragraphs = (data?.content || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const maxSpanDuration = Math.max(
    1,
    ...(data?.spans || []).map((s) => s.durationMs || 1),
  );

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
                  className="grid grid-cols-2 gap-3 rounded-xl p-4 mb-6"
                  style={{
                    background: 'var(--at-card-subtle)',
                    border: '1px solid var(--at-border)',
                  }}
                >
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span style={{ color: 'var(--at-ink-2)' }}>综合质检得分</span>
                      <span
                        className="atelier-mono font-bold"
                        style={{ color: data.qc.score >= 80 ? 'var(--at-jade)' : 'var(--at-vermilion)' }}
                      >
                        {data.qc.score} / 100
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--at-border)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, data.qc.score)}%`,
                          background: data.qc.score >= 80 ? 'var(--at-jade)' : 'var(--at-vermilion)',
                        }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <span
                      className="atelier-mono text-[11px] font-semibold px-2.5 py-1 rounded-full"
                      style={{
                        background: data.qc.passed ? 'var(--at-jade-soft)' : 'var(--at-vermilion-soft)',
                        color: data.qc.passed ? 'var(--at-jade)' : 'var(--at-vermilion)',
                      }}
                    >
                      {data.qc.passed ? '自动门禁通过' : '建议自愈修补'}
                    </span>
                  </div>
                </div>
              )}

              {paragraphs.length === 0 ? (
                <div
                  className="rounded-xl border border-dashed py-14 px-6 text-center space-y-3"
                  style={{ borderColor: 'var(--at-border-strong)', color: 'var(--at-ink-3)' }}
                >
                  <Sparkles className="h-5 w-5 mx-auto opacity-60" />
                  <p className="text-xs">本章尚未生成正文，可在底部输入总编要求并点击「打回/立即起草」交由 Agent 创作。</p>
                </div>
              ) : (
                <article className="atelier-serif space-y-4 text-[16px] leading-[2.02]" style={{ color: 'var(--at-ink-1)' }}>
                  {paragraphs.map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </article>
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
                <div className="text-xs leading-relaxed" style={{ color: 'var(--at-ink-2)' }}>
                  <strong>目标：</strong>{data?.blueprint?.goal?.primary || '（尚未设置本章目标）'}
                  <br />
                  <strong>冲突：</strong>{data?.blueprint?.conflict || '（无）'}
                  <br />
                  <strong>章末钩子：</strong>{data?.blueprint?.hook || '（无）'}
                  <br />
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
                  const isTool = span.spanType === 'tool_call' || span.spanType === 'context_build';
                  return (
                    <div
                      key={span.id}
                      className="grid grid-cols-[170px_1fr_80px] items-center gap-3 px-4 py-2.5 atelier-mono text-[11px]"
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
