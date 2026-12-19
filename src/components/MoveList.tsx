import { useEffect, useRef } from 'react';
import { CLASSIFICATION_META } from '../engine/math';
import type { AnalyzedMove } from '../types/chess';
import type { ParsedPly } from '../engine/analyzer';

interface MoveListProps {
  plies: ParsedPly[];
  analyzedMoves: AnalyzedMove[] | null;
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

interface MoveRow {
  moveNumber: number;
  white?: { ply: number; san: string; analyzed?: AnalyzedMove };
  black?: { ply: number; san: string; analyzed?: AnalyzedMove };
}

export function MoveList({
  plies,
  analyzedMoves,
  currentPly,
  onSelectPly,
}: MoveListProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentPly]);

  const rows: MoveRow[] = [];
  for (let i = 0; i < plies.length; i += 2) {
    const w = plies[i];
    const b = plies[i + 1];
    rows.push({
      moveNumber: Math.floor(i / 2) + 1,
      white: w
        ? { ply: w.ply, san: w.san, analyzed: analyzedMoves?.[w.ply - 1] }
        : undefined,
      black: b
        ? { ply: b.ply, san: b.san, analyzed: analyzedMoves?.[b.ply - 1] }
        : undefined,
    });
  }

  return (
    <div
      className="flex-1 overflow-y-auto px-3 py-2"
      aria-label="Daftar Notasi Langkah"
    >
      <div className="space-y-0.5">
        {rows.map((row) => (
          <div
            key={row.moveNumber}
            className="grid grid-cols-[30px_1fr_1fr] items-center gap-1.5"
          >
            <span className="font-mono-tabular select-none text-right pr-1.5 text-[11px] text-[var(--text-muted)]">
              {row.moveNumber}.
            </span>

            {[row.white, row.black].map((cell, sideIdx) => {
              if (!cell) return <span key={sideIdx} />;
              const isActive = cell.ply === currentPly;
              const meta = cell.analyzed
                ? CLASSIFICATION_META[cell.analyzed.classification]
                : null;
              const showGlyph =
                cell.analyzed &&
                (cell.analyzed.classification === 'brilliant' ||
                  cell.analyzed.classification === 'inaccuracy' ||
                  cell.analyzed.classification === 'mistake' ||
                  cell.analyzed.classification === 'blunder' ||
                  cell.analyzed.classification === 'best' ||
                  cell.analyzed.classification === 'book');

              return (
                <button
                  key={cell.ply}
                  ref={isActive ? activeRef : undefined}
                  type="button"
                  onClick={() => onSelectPly(cell.ply)}
                  className={`font-mono-tabular flex items-center justify-between rounded-[4px] border-l-2 px-2 py-1 text-left text-[13px] leading-[1.35] font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'border-l-[var(--accent-primary)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                      : 'border-l-transparent text-[var(--text-primary)]/90 hover:bg-[var(--bg-surface-elevated)]/55'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    {meta && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full opacity-90"
                        style={{ backgroundColor: meta.color }}
                      />
                    )}
                    <span>{cell.san}</span>
                  </span>
                  {meta && showGlyph && (
                    <span
                      className="text-[11px] font-bold"
                      style={{ color: meta.color }}
                      title={meta.label}
                    >
                      {meta.symbol}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
