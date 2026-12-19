import type { SideSummary } from '../types/chess';

interface SummaryPanelProps {
  whiteName: string;
  blackName: string;
  whiteSummary: SideSummary | null;
  blackSummary: SideSummary | null;
}

const STAT_PILLS: {
  key: 'brilliant' | 'best' | 'inaccuracy' | 'mistake' | 'blunder';
  label: string;
  color: string;
  symbol: string;
  onlyWhenNonZero?: boolean;
}[] = [
  {
    key: 'brilliant',
    label: 'Brilliant',
    color: 'var(--move-brilliant)',
    symbol: '!!',
    onlyWhenNonZero: true,
  },
  { key: 'best', label: 'Best', color: 'var(--move-best)', symbol: '★' },
  {
    key: 'inaccuracy',
    label: 'Inaccuracy',
    color: 'var(--move-inaccuracy)',
    symbol: '?!',
  },
  { key: 'mistake', label: 'Mistake', color: 'var(--move-mistake)', symbol: '?' },
  {
    key: 'blunder',
    label: 'Blunder',
    color: 'var(--move-blunder)',
    symbol: '??',
  },
];

export function SummaryPanel({
  whiteName,
  blackName,
  whiteSummary,
  blackSummary,
}: SummaryPanelProps) {
  const visibleStats =
    whiteSummary && blackSummary
      ? STAT_PILLS.filter(
          (row) =>
            !row.onlyWhenNonZero ||
            (whiteSummary[row.key] ?? 0) + (blackSummary[row.key] ?? 0) > 0,
        )
      : [];

  return (
    <div className="border-b border-[var(--border-subtle)] px-3.5 py-2.5">
      {/* Compact side-by-side accuracy strip */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="flex items-center justify-between rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-[2px] bg-[var(--eval-white)]" />
            <span className="truncate text-xs font-medium text-[var(--text-secondary)]">
              {whiteName}
            </span>
          </div>
          <span className="font-mono-tabular ml-2 text-lg font-bold text-[var(--text-primary)]">
            {whiteSummary ? `${whiteSummary.accuracy.toFixed(1)}%` : '—'}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-[2px] border border-[var(--border-strong)] bg-[var(--eval-black)]" />
            <span className="truncate text-xs font-medium text-[var(--text-secondary)]">
              {blackName}
            </span>
          </div>
          <span className="font-mono-tabular ml-2 text-lg font-bold text-[var(--text-primary)]">
            {blackSummary ? `${blackSummary.accuracy.toFixed(1)}%` : '—'}
          </span>
        </div>
      </div>

      {/* Compact single-row classification counts (W / symbol / B) */}
      {visibleStats.length > 0 && whiteSummary && blackSummary && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          {visibleStats.map((row) => (
            <div
              key={row.key}
              title={`${row.label}: Putih ${whiteSummary[row.key] ?? 0} • Hitam ${blackSummary[row.key] ?? 0}`}
              className="flex flex-1 min-w-[74px] items-center justify-center gap-1.5 rounded-[4px] bg-[var(--bg-canvas)]/70 px-1.5 py-1 text-[11px]"
            >
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                {whiteSummary[row.key] ?? 0}
              </span>
              <span
                className="font-mono-tabular font-bold"
                style={{ color: row.color }}
              >
                {row.symbol}
              </span>
              <span className="font-mono-tabular font-semibold text-[var(--text-secondary)]">
                {blackSummary[row.key] ?? 0}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
