import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { explainMoveLocally } from '../engine/explainer';
import { CLASSIFICATION_META, formatEval } from '../engine/math';
import type { DetectedOpening } from '../engine/openings';
import { explainMoveWithAi } from '../services/aiCoach';
import { isAiCoachConfigured } from '../services/storage';
import type { AiCoachConfig, AnalyzedMove } from '../types/chess';

export interface RetryState {
  active: boolean;
  targetMove: AnalyzedMove | null;
  status: 'prompt' | 'checking' | 'success' | 'wrong' | 'revealed';
  triedSan?: string;
  triedLoss?: number;
  boardFen?: string;
}

interface RetryModalBannerProps {
  currentMove: AnalyzedMove | null;
  opening: DetectedOpening | null;
  retryState: RetryState;
  isExploring: boolean;
  isAnalyzing: boolean;
  aiConfig: AiCoachConfig;
  onStartRetry: (move: AnalyzedMove) => void;
  onResetRetry: () => void;
  onRevealAnswer: () => void;
  onExitRetry: () => void;
}

export function RetryModalBanner({
  currentMove,
  opening,
  retryState,
  isExploring,
  isAnalyzing,
  aiConfig,
  onStartRetry,
  onResetRetry,
  onRevealAnswer,
  onExitRetry,
}: RetryModalBannerProps) {
  const [aiLoading, setAiLoading] = useState(false);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    setAiText(null);
    setAiError(null);
    setAiLoading(false);
  }, [currentMove?.ply]);

  const aiEnabled = isAiCoachConfigured(aiConfig);
  const localExplanation = useMemo(
    () => (currentMove ? explainMoveLocally(currentMove, opening) : null),
    [currentMove, opening],
  );

  async function handleAskAi() {
    if (!currentMove || !aiEnabled) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const reply = await explainMoveWithAi(aiConfig, currentMove);
      setAiText(reply);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Gagal meminta penjelasan AI.');
    } finally {
      setAiLoading(false);
    }
  }

  // Active Retry Mode card
  if (retryState.active && retryState.targetMove) {
    const mover = retryState.targetMove.color === 'w' ? 'Putih' : 'Hitam';
    return (
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3.5 py-3 text-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {retryState.status === 'prompt' && (
              <>
                <div className="text-[13px] font-semibold text-[var(--move-mistake)]">
                  Mode Latihan — Giliran {mover}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                  Gerakkan bidak di papan untuk menemukan langkah lebih baik dari{' '}
                  <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                    {retryState.targetMove.san}
                  </span>
                  .
                </p>
              </>
            )}

            {retryState.status === 'checking' && (
              <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
                Mengevaluasi {retryState.triedSan}...
              </div>
            )}

            {retryState.status === 'success' && (
              <div className="flex items-start gap-2 text-[var(--move-best)]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="text-[13px] font-bold">
                    Tepat! ({retryState.triedSan})
                  </div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                    Rekomendasi engine:{' '}
                    <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                      {retryState.targetMove.bestMoveSan || retryState.targetMove.bestMoveUci}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {retryState.status === 'wrong' && (
              <div className="space-y-2">
                <div className="flex items-start gap-1.5 text-[var(--move-blunder)]">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="text-[12px] font-semibold">
                    {retryState.triedSan} masih kurang tepat
                    {typeof retryState.triedLoss === 'number'
                      ? ` (-${retryState.triedLoss.toFixed(1)}% Win)`
                      : ''}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={onResetRetry}
                    className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[var(--accent-primary-hover)] cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Coba Lagi
                  </button>
                  <button
                    type="button"
                    onClick={onRevealAnswer}
                    className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    <Eye className="h-3 w-3" />
                    Lihat Jawaban
                  </button>
                </div>
              </div>
            )}

            {retryState.status === 'revealed' && (
              <div className="space-y-1">
                <div className="text-[13px] font-semibold text-[var(--move-best)]">
                  Jawaban Terbaik:{' '}
                  <span className="font-mono-tabular">
                    {retryState.targetMove.bestMoveSan || retryState.targetMove.bestMoveUci}
                  </span>
                </div>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Panah hijau di papan menunjukkan langkah utama rekomendasi Stockfish.
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onExitRetry}
            aria-label="Keluar dari mode latihan"
            title="Keluar dari mode latihan"
            className="rounded-[4px] p-1 text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (isExploring || !currentMove) return null;

  const isRetryable =
    currentMove.classification === 'mistake' ||
    currentMove.classification === 'blunder';
  const isErrorMove =
    isRetryable || currentMove.classification === 'inaccuracy';
  const meta = CLASSIFICATION_META[currentMove.classification];
  const evalBefore = formatEval(currentMove.evalBeforeCp, currentMove.mateBefore);
  const evalAfter = formatEval(currentMove.evalAfterCp, currentMove.mateAfter);
  const moveLabel = `${Math.ceil(currentMove.ply / 2)}.${currentMove.color === 'w' ? '' : '..'} ${currentMove.san}`;

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-3">
      <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
        {/* Clean Header: Symbol + Move + Classification + Eval Transition */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="font-mono-tabular flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-[#141517]"
              style={{ backgroundColor: meta.color }}
            >
              {meta.symbol}
            </span>
            <div className="flex min-w-0 items-baseline gap-1.5 truncate">
              <span className="font-mono-tabular text-[14px] font-bold text-[var(--text-primary)]">
                {moveLabel}
              </span>
              <span
                className="text-xs font-semibold"
                style={{ color: meta.color }}
              >
                {meta.label}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="font-mono-tabular rounded-[4px] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {evalBefore} → <strong className="text-[var(--text-primary)]">{evalAfter}</strong>
            </span>
            {isErrorMove && currentMove.winPercentLoss > 0.5 && (
              <span
                className="font-mono-tabular text-[11px] font-semibold"
                style={{ color: meta.color }}
                title="Penurunan peluang menang"
              >
                -{currentMove.winPercentLoss.toFixed(0)}%
              </span>
            )}
          </div>
        </div>

        {/* Specific Tactical/Positional Explanation */}
        {localExplanation && (
          <div className="mt-2.5 space-y-1.5">
            <p className="m-0 text-[13px] leading-[1.55] text-[#e6e9ee]">
              {localExplanation.summary}
            </p>

            {localExplanation.betterIdea && (
              <p className="m-0 text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                {localExplanation.betterIdea}
              </p>
            )}

            {localExplanation.lineLabel && localExplanation.lineMoves && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-[4px] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px]">
                <span className="text-[var(--text-secondary)]">
                  {localExplanation.lineLabel}:
                </span>
                <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                  {localExplanation.lineMoves}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Contextual Actions Footer */}
        {((isRetryable && !isAnalyzing) || aiEnabled) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)]/70 pt-2.5">
            {isRetryable && !isAnalyzing && (
              <button
                type="button"
                onClick={() => onStartRetry(currentMove)}
                className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--move-mistake)] px-2.5 py-1 text-[11px] font-semibold text-[#141517] transition-opacity hover:opacity-90 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Coba Ulang Langkah Ini
              </button>
            )}
            {aiEnabled && (
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void handleAskAi()}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-50 cursor-pointer"
              >
                {aiLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3 text-[var(--accent-primary)]" />
                )}
                Jelaskan dengan AI
              </button>
            )}
          </div>
        )}

        {aiError && (
          <div className="mt-2 rounded-[4px] border border-[var(--move-blunder)]/40 bg-[var(--move-blunder)]/10 px-2.5 py-1.5 text-[11px] text-[var(--text-primary)]">
            {aiError}
          </div>
        )}

        {aiText && (
          <div className="mt-2 rounded-[4px] border border-[var(--accent-primary)]/40 bg-[var(--bg-surface)] px-2.5 py-2 text-[12px] leading-relaxed text-[var(--text-primary)]">
            {aiText}
          </div>
        )}
      </div>
    </div>
  );
}
