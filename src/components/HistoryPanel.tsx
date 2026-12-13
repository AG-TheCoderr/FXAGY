import React from 'react';
import { History, Redo2, RotateCcw, Undo2 } from 'lucide-react';

export interface AudioHistoryEntry {
  id: string;
  label: string;
  timestamp: string;
  durationSec: number;
  samples: Float32Array;
}

interface HistoryPanelProps {
  entries: AudioHistoryEntry[];
  activeIndex: number;
  hasOriginal: boolean;
  onJumpTo: (index: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onRevertOriginal: () => void;
  onResetSession: () => void;
}

export const HistoryPanel: React.FC<HistoryPanelProps> = ({
  entries,
  activeIndex,
  hasOriginal,
  onJumpTo,
  onUndo,
  onRedo,
  onRevertOriginal,
  onResetSession,
}) => {
  const canUndo = activeIndex > 0;
  const canRedo = activeIndex >= 0 && activeIndex < entries.length - 1;

  return (
    <div className="flex flex-col h-full gap-3">
      {/* Quick History Controls */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          className="inline-flex items-center justify-center gap-1 h-10 lg:h-8 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] disabled:opacity-35 cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span>Undo</span>
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={onRedo}
          className="inline-flex items-center justify-center gap-1 h-10 lg:h-8 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] disabled:opacity-35 cursor-pointer"
        >
          <Redo2 className="w-3.5 h-3.5" />
          <span>Redo</span>
        </button>
        <button
          type="button"
          disabled={!hasOriginal}
          onClick={onRevertOriginal}
          className="inline-flex items-center justify-center gap-1 h-10 lg:h-8 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Revert</span>
        </button>
      </div>

      {/* Snapshot List */}
      <div className="flex-1 min-h-[140px] overflow-y-auto space-y-2 pr-0.5">
        {entries.length === 0 ? (
          <div className="py-10 text-center text-xs font-mono text-[var(--studio-muted)]">
            No takes yet
          </div>
        ) : (
          entries
            .map((entry, idx) => ({ entry, idx }))
            .reverse()
            .map(({ entry, idx }) => {
              const isCurrent = idx === activeIndex;
              const isFuture = idx > activeIndex;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onJumpTo(idx)}
                  className={`w-full min-h-[48px] text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 cursor-pointer ${
                    isCurrent
                      ? 'hw-module-selected text-[var(--studio-ink)]'
                      : isFuture
                        ? 'hw-recess text-[var(--studio-muted)] opacity-60 hover:opacity-100'
                        : 'hw-module text-[var(--studio-ink)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">
                      {idx + 1}. {entry.label}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[var(--studio-muted)]">
                      {entry.timestamp} · {entry.durationSec.toFixed(2)}s
                    </div>
                  </div>
                  {isCurrent && (
                    <span className="text-[10px] font-mono text-[var(--studio-accent)] font-semibold shrink-0">
                      Active
                    </span>
                  )}
                </button>
              );
            })
        )}
      </div>

      {/* Session Reset */}
      <div className="pt-2.5 border-t border-[var(--studio-border)] flex items-center justify-between text-[11px] text-[var(--studio-muted)]">
        <span className="inline-flex items-center gap-1.5 font-mono">
          <History className="w-3 h-3" />
          <span>Auto-saved</span>
        </span>
        <button
          type="button"
          onClick={onResetSession}
          className="h-9 lg:h-7 px-2.5 rounded-full text-[11px] font-medium text-[var(--studio-muted)] hover:text-red-400 cursor-pointer"
        >
          Reset Rig
        </button>
      </div>
    </div>
  );
};
