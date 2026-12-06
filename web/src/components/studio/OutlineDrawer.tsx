import { useState } from 'react';
import { X, ChevronDown, ChevronRight, Sparkles, BookMarked } from 'lucide-react';
import type { NovelOutline } from '@/lib/api';

interface OutlineDrawerProps {
  open: boolean;
  projectName: string;
  outline: NovelOutline | null;
  writtenCount: number;
  isGenerating?: boolean;
  onClose: () => void;
  onInspectChapter: (chapterIndex: number) => void;
  onGenerateOutline: () => void;
}

export function OutlineDrawer({
  open,
  projectName,
  outline,
  writtenCount,
  isGenerating,
  onClose,
  onInspectChapter,
  onGenerateOutline,
}: OutlineDrawerProps) {
  const [expandedVols, setExpandedVols] = useState<Record<number, boolean>>({ 0: true });

  if (!open) return null;

  const toggleVolume = (idx: number) => {
    setExpandedVols((prev) => ({ ...prev, [idx]: !(prev[idx] ?? idx === 0) }));
  };

  return (
    <div
      className="atelier-sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="atelier-sheet">
        <div
          className="flex items-start justify-between gap-3 px-6 pt-5 pb-3.5"
          style={{ borderBottom: '1px solid var(--at-border)' }}
        >
          <div>
            <div className="flex items-center gap-2">
              <BookMarked className="h-4 w-4" style={{ color: 'var(--at-vermilion)' }} />
              <h2 className="atelier-serif text-xl font-bold" style={{ color: 'var(--at-ink-1)' }}>
                {projectName} · 全书总纲与卷纲
              </h2>
            </div>
            <div className="atelier-mono text-[11px] mt-1" style={{ color: 'var(--at-ink-3)' }}>
              {outline
                ? `共 ${outline.volumes?.length || 0} 卷 · 目标 ${outline.totalChapters} 章 · 已成稿 ${writtenCount} 章`
                : '尚未生成大纲'}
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

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {!outline || !outline.volumes?.length ? (
            <div
              className="rounded-xl border border-dashed p-10 text-center space-y-3"
              style={{ borderColor: 'var(--at-border-strong)', color: 'var(--at-ink-3)' }}
            >
              <Sparkles className="h-6 w-6 mx-auto opacity-65" style={{ color: 'var(--at-vermilion)' }} />
              <p className="text-xs leading-relaxed">
                当前作品尚未规划分卷总纲。总编可以直接一键生成结构化总纲与各章剧情节点。
              </p>
              <button
                type="button"
                disabled={isGenerating}
                onClick={onGenerateOutline}
                className="rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--at-ink-1)' }}
              >
                {isGenerating ? '正在规划总纲…' : '一键生成全书总纲'}
              </button>
            </div>
          ) : (
            <>
              <div
                className="rounded-xl p-4 space-y-2.5"
                style={{
                  background: 'var(--at-card-subtle)',
                  border: '1px solid var(--at-border)',
                }}
              >
                <div className="text-xs font-bold" style={{ color: 'var(--at-ink-1)' }}>
                  全书主线目标
                </div>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--at-ink-2)' }}>
                  {outline.mainGoal || '（暂无主线说明）'}
                </p>
                {outline.milestones?.length > 0 && (
                  <div className="pt-1 flex flex-wrap gap-1.5">
                    {outline.milestones.map((m, idx) => (
                      <span
                        key={idx}
                        className="rounded-md px-2 py-0.5 text-[11px]"
                        style={{
                          background: 'var(--at-card)',
                          border: '1px solid var(--at-border)',
                          color: 'var(--at-ink-2)',
                        }}
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                {outline.volumes.map((vol, vIdx) => {
                  const isExpanded = expandedVols[vIdx] ?? vIdx === 0;
                  return (
                    <div
                      key={vIdx}
                      className="rounded-xl overflow-hidden"
                      style={{
                        background: 'var(--at-card)',
                        border: '1px solid var(--at-border)',
                        boxShadow: 'var(--at-shadow-xs)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleVolume(vIdx)}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
                        style={{ background: 'var(--at-card-subtle)' }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="atelier-mono text-[10.5px] font-bold" style={{ color: 'var(--at-vermilion)' }}>
                              VOL.{String(vIdx + 1).padStart(2, '0')}
                            </span>
                            <span className="atelier-serif text-sm font-bold truncate" style={{ color: 'var(--at-ink-1)' }}>
                              {vol.title}
                            </span>
                          </div>
                          <div className="atelier-mono text-[10.5px] mt-0.5" style={{ color: 'var(--at-ink-3)' }}>
                            CH.{vol.startChapter} – CH.{vol.endChapter} · 共 {vol.chapters?.length || 0} 章
                          </div>
                        </div>
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0" style={{ color: 'var(--at-ink-3)' }} />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--at-ink-3)' }} />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="p-4 space-y-3" style={{ borderTop: '1px solid var(--at-border)' }}>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs" style={{ color: 'var(--at-ink-2)' }}>
                            <div>
                              <strong style={{ color: 'var(--at-ink-1)' }}>本卷目标：</strong>
                              {vol.goal}
                            </div>
                            <div>
                              <strong style={{ color: 'var(--at-ink-1)' }}>核心冲突：</strong>
                              {vol.conflict}
                            </div>
                            {vol.climax && (
                              <div>
                                <strong style={{ color: 'var(--at-ink-1)' }}>卷高潮：</strong>
                                {vol.climax}
                              </div>
                            )}
                            {vol.volumeEndState && (
                              <div>
                                <strong style={{ color: 'var(--at-ink-1)' }}>卷末落点：</strong>
                                {vol.volumeEndState}
                              </div>
                            )}
                          </div>

                          {vol.chapters?.length > 0 && (
                            <div className="space-y-1.5 pt-2" style={{ borderTop: '1px solid var(--at-border)' }}>
                              {vol.chapters.map((ch) => (
                                <button
                                  key={ch.index}
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onInspectChapter(ch.index);
                                  }}
                                  className="w-full rounded-lg px-3 py-2 text-left transition-colors hover:opacity-85 flex items-start justify-between gap-3"
                                  style={{
                                    background: 'var(--at-card-subtle)',
                                    border: '1px solid var(--at-border)',
                                  }}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="atelier-mono text-[10.5px] font-bold" style={{ color: 'var(--at-ink-3)' }}>
                                        CH.{String(ch.index).padStart(3, '0')}
                                      </span>
                                      <span className="text-xs font-semibold truncate" style={{ color: 'var(--at-ink-1)' }}>
                                        {ch.title}
                                      </span>
                                    </div>
                                    <div className="text-[11px] line-clamp-1 mt-0.5" style={{ color: 'var(--at-ink-2)' }}>
                                      {ch.goal}
                                    </div>
                                  </div>
                                  <span
                                    className="atelier-mono text-[10px] shrink-0 px-2 py-0.5 rounded-full"
                                    style={{
                                      background: ch.index <= writtenCount ? 'var(--at-jade-soft)' : 'var(--at-card)',
                                      color: ch.index <= writtenCount ? 'var(--at-jade)' : 'var(--at-ink-3)',
                                    }}
                                  >
                                    {ch.index <= writtenCount ? '已成稿' : '大纲'}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
