import { Chess } from 'chess.js';
import { isBrilliantSacrifice } from './explainer';
import type {
  AnalyzedMove,
  MoveClassification,
  SideSummary,
} from '../types/chess';

/** Convert White-perspective centipawns to White win probability (0 - 100). */
export function cpToWinPercent(cp: number): number {
  const clampedCp = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clampedCp)) - 1);
}

/** Convert White-perspective mate distance (>0 White mates, <0 Black mates) to White win% (0 or 100). */
export function mateToWinPercent(mateIn: number): number {
  return mateIn > 0 ? 100 : 0;
}

/** Convert normalized (White-perspective) cp/mate into White win probability (0 - 100). */
export function evalToWinPercent(cp: number | null, mate: number | null): number {
  if (mate !== null) {
    if (mate === 0) return 50; // Terminal mate is handled explicitly by winner
    return mateToWinPercent(mate);
  }
  return cpToWinPercent(cp ?? 0);
}

/** Compute mover's Win% drop (>= 0) from White-perspective before/after win%. */
export function getWinPercentLoss(
  winBeforeWhite: number,
  winAfterWhite: number,
  moverColor: 'w' | 'b',
): number {
  const before = moverColor === 'w' ? winBeforeWhite : 100 - winBeforeWhite;
  const after = moverColor === 'w' ? winAfterWhite : 100 - winAfterWhite;
  return Math.max(0, before - after);
}

/** Require a non-#1 sacrifice to still leave the mover with a clear advantage or mate. */
function winAfterOk(moverWinAfter: number, mateAfterForMover: boolean): boolean {
  return mateAfterForMover || moverWinAfter >= 52;
}

/** Per-move accuracy score (0 - 100). */
export function moveAccuracy(winPercentLoss: number): number {
  const raw = 103.1668 * Math.exp(-0.04354 * winPercentLoss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export interface ClassifyMoveInput {
  ply: number;
  uci: string;
  bestMoveUci: string;
  winPercentLoss: number;
  evalAfterCp: number | null;
  mateBefore: number | null;
  mateAfter: number | null;
  fenBefore?: string;
  color?: 'w' | 'b';
  winPercentBefore?: number;
  winPercentAfter?: number;
}

/** Classify a move according to PRD thresholds + tactical Brilliant detection. */
export function classifyMove(input: ClassifyMoveInput): MoveClassification {
  const {
    ply,
    uci,
    bestMoveUci,
    winPercentLoss,
    evalAfterCp,
    mateBefore,
    mateAfter,
    fenBefore,
    color,
    winPercentBefore,
    winPercentAfter,
  } = input;

  // Opening heuristic (first 3 full moves / 6 plies) when position stays stable.
  // shortcut: uses eval-stability heuristic instead of full ECO JSON book; upgrade by loading eco.json FEN lookup.
  if (
    ply <= 6 &&
    winPercentLoss <= 2.5 &&
    mateBefore === null &&
    mateAfter === null &&
    Math.abs(evalAfterCp ?? 0) <= 150
  ) {
    return 'book';
  }

  const isTopMove = (bestMoveUci && uci === bestMoveUci) || winPercentLoss <= 0;

  if (
    (isTopMove || winPercentLoss <= 9) &&
    ply > 6 &&
    fenBefore &&
    color &&
    winPercentBefore !== undefined &&
    winPercentAfter !== undefined
  ) {
    const moverWinBefore =
      color === 'w' ? winPercentBefore : 100 - winPercentBefore;
    const moverWinAfter =
      color === 'w' ? winPercentAfter : 100 - winPercentAfter;
    const moverSign = color === 'w' ? 1 : -1;
    const mateAfterForMover =
      mateAfter !== null && (mateAfter === 0 || mateAfter * moverSign > 0);
    // Sound sacrifices slightly below #1 must still leave the mover better/winning (not worse)
    const soundNonTop = isTopMove || winPercentLoss <= 2.5 || winAfterOk(moverWinAfter, mateAfterForMover);
    if (
      soundNonTop &&
      isBrilliantSacrifice(
        fenBefore,
        uci,
        moverWinBefore,
        moverWinAfter,
        mateAfterForMover,
      )
    ) {
      return 'brilliant';
    }
  }

  if (isTopMove) {
    return 'best';
  }
  if (winPercentLoss <= 2.5) return 'excellent';
  if (winPercentLoss <= 5) return 'good';
  if (winPercentLoss <= 10) return 'inaccuracy';
  if (winPercentLoss <= 20) return 'mistake';
  return 'blunder';
}

/** Parse a UCI info line and normalize cp/mate to White's perspective. */
export function parseUciScore(
  line: string,
  sideToMove: 'w' | 'b',
): { cp: number | null; mate: number | null; depth: number } | null {
  const depthMatch = /\bdepth (\d+)\b/.exec(line);
  const scoreMatch = /\bscore (cp|mate) (-?\d+)\b/.exec(line);
  if (!scoreMatch) return null;

  const sign = sideToMove === 'w' ? 1 : -1;
  const raw = parseInt(scoreMatch[2], 10) * sign;
  const depth = depthMatch ? parseInt(depthMatch[1], 10) : 0;

  if (scoreMatch[1] === 'cp') {
    return { cp: raw, mate: null, depth };
  }
  return { cp: null, mate: raw, depth };
}

/** Summarize accuracy and classification counts for one side. */
export function summarizeSide(
  moves: AnalyzedMove[],
  color: 'w' | 'b',
): SideSummary {
  const sideMoves = moves.filter((m) => m.color === color);
  const summary: SideSummary = {
    accuracy: 0,
    brilliant: 0,
    book: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };

  if (sideMoves.length === 0) return summary;

  let accSum = 0;
  for (const m of sideMoves) {
    accSum += m.accuracy;
    if (m.classification === 'brilliant') {
      summary.brilliant = (summary.brilliant ?? 0) + 1;
    } else {
      summary[m.classification] += 1;
    }
  }
  summary.accuracy = Number((accSum / sideMoves.length).toFixed(1));
  return summary;
}

/** Format White-perspective evaluation for Eval Bar & tooltips (e.g. "+1.4", "-3.2", "M3", "#"). */
export function formatEval(
  cp: number | null,
  mate: number | null,
): string {
  if (mate !== null) {
    if (mate === 0) return '#';
    const prefix = mate > 0 ? '+' : '-';
    return `${prefix}M${Math.abs(mate)}`;
  }
  if (cp === null) return '0.0';
  const pawns = cp / 100;
  const abs = Math.abs(pawns);
  const text = abs >= 10 ? abs.toFixed(0) : abs.toFixed(1);
  if (pawns > 0.05) return `+${text}`;
  if (pawns < -0.05) return `-${text}`;
  return '0.0';
}

export interface ClassificationMeta {
  label: string;
  symbol: string;
  color: string;
}

export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta> = {
  brilliant: { label: 'Brilliant', symbol: '!!', color: 'var(--move-brilliant)' },
  book: { label: 'Book', symbol: 'B', color: 'var(--move-book)' },
  best: { label: 'Best', symbol: '★', color: 'var(--move-best)' },
  excellent: { label: 'Excellent', symbol: '!', color: 'var(--move-excellent)' },
  good: { label: 'Good', symbol: '✓', color: 'var(--move-good)' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: 'var(--move-inaccuracy)' },
  mistake: { label: 'Mistake', symbol: '?', color: 'var(--move-mistake)' },
  blunder: { label: 'Blunder', symbol: '??', color: 'var(--move-blunder)' },
};

const START_PIECE_COUNTS: Record<'p' | 'n' | 'b' | 'r' | 'q', number> = {
  q: 1,
  r: 2,
  b: 2,
  n: 2,
  p: 8,
};

const PIECE_VALUES: Record<'p' | 'n' | 'b' | 'r' | 'q', number> = {
  q: 9,
  r: 5,
  b: 3,
  n: 3,
  p: 1,
};

export interface MaterialState {
  whiteCaptured: ('q' | 'r' | 'b' | 'n' | 'p')[]; // Black pieces captured by White
  blackCaptured: ('q' | 'r' | 'b' | 'n' | 'p')[]; // White pieces captured by Black
  whiteAdvantage: number; // >0 White ahead, <0 Black ahead
}

/** Calculate captured pieces and material advantage from a FEN string. */
export function getCapturedMaterial(fen: string): MaterialState {
  const chess = new Chess(fen);
  const board = chess.board();
  const remaining: Record<'w' | 'b', Record<'p' | 'n' | 'b' | 'r' | 'q', number>> = {
    w: { q: 0, r: 0, b: 0, n: 0, p: 0 },
    b: { q: 0, r: 0, b: 0, n: 0, p: 0 },
  };

  for (const row of board) {
    for (const sq of row) {
      if (sq && sq.type !== 'k') {
        remaining[sq.color][sq.type] += 1;
      }
    }
  }

  const order: ('q' | 'r' | 'b' | 'n' | 'p')[] = ['q', 'r', 'b', 'n', 'p'];
  const whiteCaptured: ('q' | 'r' | 'b' | 'n' | 'p')[] = [];
  const blackCaptured: ('q' | 'r' | 'b' | 'n' | 'p')[] = [];
  let whiteMat = 0;
  let blackMat = 0;

  for (const type of order) {
    whiteMat += remaining.w[type] * PIECE_VALUES[type];
    blackMat += remaining.b[type] * PIECE_VALUES[type];

    const missingBlack = Math.max(0, START_PIECE_COUNTS[type] - remaining.b[type]);
    for (let i = 0; i < missingBlack; i++) whiteCaptured.push(type);

    const missingWhite = Math.max(0, START_PIECE_COUNTS[type] - remaining.w[type]);
    for (let i = 0; i < missingWhite; i++) blackCaptured.push(type);
  }

  return {
    whiteCaptured,
    blackCaptured,
    whiteAdvantage: whiteMat - blackMat,
  };
}
