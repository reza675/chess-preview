import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  YAxis,
} from 'recharts';
import { CLASSIFICATION_META, formatEval } from '../engine/math';
import type { AnalyzedMove } from '../types/chess';

interface EvalGraphProps {
  initialWinPercent: number;
  initialEvalCp: number | null;
  initialMate: number | null;
  moves: AnalyzedMove[];
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

interface GraphPoint {
  ply: number;
  winPercent: number;
  label: string;
  evalText: string;
  classification?: AnalyzedMove['classification'];
}

export function EvalGraph({
  initialWinPercent,
  initialEvalCp,
  initialMate,
  moves,
  currentPly,
  onSelectPly,
}: EvalGraphProps) {
  const data: GraphPoint[] = [
    {
      ply: 0,
      winPercent: initialWinPercent,
      label: 'Start',
      evalText: formatEval(initialEvalCp, initialMate),
    },
    ...moves.map((m) => ({
      ply: m.ply,
      winPercent: m.winPercentAfter,
      label: `${Math.ceil(m.ply / 2)}.${m.color === 'w' ? '' : '..'} ${m.san}`,
      evalText: formatEval(m.evalAfterCp, m.mateAfter),
      classification: m.classification,
    })),
  ];

  return (
    <div
      className="h-[84px] w-full border-b border-[var(--border-subtle)] bg-[var(--eval-black)] px-1 pt-1 select-none"
      aria-label="Grafik Evaluasi Pertandingan"
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 4, right: 4, left: 4, bottom: 2 }}
          onClick={(state) => {
            const idx = state?.activeTooltipIndex;
            if (typeof idx === 'number' && data[idx]) {
              onSelectPly(data[idx].ply);
            }
          }}
        >
          <YAxis domain={[0, 100]} hide />
          <ReferenceLine
            y={50}
            stroke="rgba(255,255,255,0.22)"
            strokeDasharray="3 3"
          />
          <ReferenceLine
            x={currentPly}
            stroke="var(--accent-primary)"
            strokeWidth={2}
          />
          <Tooltip
            cursor={{ stroke: 'rgba(255,255,255,0.3)', strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const pt = payload[0].payload as GraphPoint;
              const meta = pt.classification
                ? CLASSIFICATION_META[pt.classification]
                : null;
              return (
                <div className="rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] shadow-md">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                      {pt.label}
                    </span>
                    <span className="font-mono-tabular font-bold text-[var(--text-secondary)]">
                      {pt.evalText}
                    </span>
                  </div>
                  {meta && (
                    <div
                      className="text-[10px] font-semibold"
                      style={{ color: meta.color }}
                    >
                      {meta.label}
                    </div>
                  )}
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="winPercent"
            stroke="#ebede8"
            strokeWidth={1.5}
            fill="#ebede8"
            fillOpacity={0.85}
            isAnimationActive={false}
            activeDot={{
              r: 3.5,
              fill: 'var(--accent-primary)',
              stroke: '#fff',
              strokeWidth: 1,
            }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
