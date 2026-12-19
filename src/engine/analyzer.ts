import { Chess } from 'chess.js';
import {
  classifyMove,
  evalToWinPercent,
  getWinPercentLoss,
  moveAccuracy,
  summarizeSide,
} from './math';
import { AbortError, StockfishEngine } from './stockfishWorker';
import type {
  AnalysisDepth,
  AnalyzedGame,
  AnalyzedMove,
  EvaluationResult,
  GameSummary,
} from '../types/chess';

export interface AnalyzeProgress {
  current: number;
  total: number;
}

export interface AnalyzeOptions {
  depth: AnalysisDepth;
  engine: StockfishEngine;
  onProgress?: (progress: AnalyzeProgress) => void;
  signal?: AbortSignal;
}

export interface ParsedPly {
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  color: 'w' | 'b';
  fenBefore: string;
  fenAfter: string;
}

/** Extract initial FEN and every ply's before/after FEN from a PGN string. */
export function extractGamePlies(pgn: string): {
  initialFen: string;
  plies: ParsedPly[];
} {
  const full = new Chess();
  full.loadPgn(pgn);
  const verboseMoves = full.history({ verbose: true });

  const headers = full.header();
  const initialFen =
    headers.SetUp === '1' && headers.FEN
      ? headers.FEN
      : new Chess().fen();

  const replay = new Chess(initialFen);
  const plies: ParsedPly[] = [];

  for (let i = 0; i < verboseMoves.length; i++) {
    const m = verboseMoves[i];
    const fenBefore = replay.fen();
    const applied = replay.move({
      from: m.from,
      to: m.to,
      promotion: m.promotion,
    });
    const fenAfter = replay.fen();
    plies.push({
      ply: i + 1,
      san: applied.san,
      uci: `${applied.from}${applied.to}${applied.promotion ?? ''}`,
      from: applied.from,
      to: applied.to,
      color: applied.color,
      fenBefore,
      fenAfter,
    });
  }

  return { initialFen, plies };
}

/** Convert a UCI move (e.g. "g1f3", "e7e8q") into SAN on a given FEN. */
export function uciToSan(fen: string, uci: string): string {
  if (!uci || uci.length < 4) return '';
  try {
    const chess = new Chess(fen);
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    const result = chess.move({ from, to, promotion });
    return result ? result.san : uci;
  } catch {
    return uci;
  }
}

/** Convert a UCI PV sequence into SAN moves starting from a given FEN. */
export function uciPvToSan(fen: string, pv: string[] = [], limit = 4): string[] {
  if (pv.length === 0) return [];
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, limit)) {
    if (uci.length < 4) break;
    try {
      const m = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

interface PositionEval extends EvaluationResult {
  isCheckmate: boolean;
  isDraw: boolean;
  turn: 'w' | 'b';
}

function getTerminalEval(fen: string): PositionEval | null {
  const chess = new Chess(fen);
  const turn = chess.turn();
  if (chess.isCheckmate()) {
    return {
      cp: null,
      mate: 0,
      bestMove: '',
      depth: 0,
      isCheckmate: true,
      isDraw: false,
      turn,
    };
  }
  if (
    chess.isStalemate() ||
    chess.isInsufficientMaterial() ||
    chess.isDraw()
  ) {
    return {
      cp: 0,
      mate: null,
      bestMove: '',
      depth: 0,
      isCheckmate: false,
      isDraw: true,
      turn,
    };
  }
  return null;
}

function positionWinPercent(pos: PositionEval): number {
  if (pos.isCheckmate) {
    // Side to move is checkmated, so the opposite side won
    return pos.turn === 'b' ? 100 : 0;
  }
  if (pos.isDraw) return 50;
  return evalToWinPercent(pos.cp, pos.mate);
}

/** Orchestrate full-game evaluation, move classification, and accuracy calculation. */
export async function analyzeGame(
  game: GameSummary,
  options: AnalyzeOptions,
): Promise<AnalyzedGame> {
  const { depth, engine, onProgress, signal } = options;
  const { initialFen, plies } = extractGamePlies(game.pgn);

  if (signal?.aborted) throw new AbortError();

  await engine.init();
  await engine.newGame();

  // Evaluate each distinct position once (initialFen + each fenAfter)
  const fens = [initialFen, ...plies.map((p) => p.fenAfter)];
  const evals: PositionEval[] = [];
  const total = fens.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new AbortError();

    const fen = fens[i];
    const terminal = getTerminalEval(fen);
    if (terminal) {
      evals.push(terminal);
    } else {
      const res = await engine.evaluateFen(fen, depth, { signal });
      const turn: 'w' | 'b' = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      evals.push({
        ...res,
        isCheckmate: false,
        isDraw: false,
        turn,
      });
    }

    onProgress?.({ current: i + 1, total });
  }

  const moves: AnalyzedMove[] = plies.map((p, idx) => {
    const before = evals[idx];
    const after = evals[idx + 1];

    const winBefore = positionWinPercent(before);
    const winAfter = positionWinPercent(after);
    const winPercentLoss = getWinPercentLoss(winBefore, winAfter, p.color);
    const accuracy = moveAccuracy(winPercentLoss);
    const bestMoveUci = before.bestMove;
    const bestMoveSan = uciToSan(p.fenBefore, bestMoveUci);
    const pvBeforeSan = uciPvToSan(p.fenBefore, before.pv, 4);
    const pvAfterSan = uciPvToSan(p.fenAfter, after.pv, 4);

    const classification = classifyMove({
      ply: p.ply,
      uci: p.uci,
      bestMoveUci,
      winPercentLoss,
      evalAfterCp: after.cp,
      mateBefore: before.mate,
      mateAfter: after.mate,
      fenBefore: p.fenBefore,
      color: p.color,
      winPercentBefore: winBefore,
      winPercentAfter: winAfter,
    });

    return {
      ply: p.ply,
      san: p.san,
      uci: p.uci,
      from: p.from,
      to: p.to,
      fenBefore: p.fenBefore,
      fenAfter: p.fenAfter,
      color: p.color,
      evalBeforeCp: before.cp,
      evalAfterCp: after.cp,
      mateBefore: before.mate,
      mateAfter: after.mate,
      bestMoveUci,
      bestMoveSan,
      pvBeforeSan,
      pvAfterSan,
      winPercentBefore: winBefore,
      winPercentAfter: winAfter,
      winPercentLoss,
      accuracy,
      classification,
    };
  });

  const initialEval = evals[0];
  return {
    id: game.id,
    depth,
    analyzedAt: Date.now(),
    game,
    initialFen,
    initialEvalCp: initialEval.cp,
    initialMate: initialEval.mate,
    initialWinPercent: positionWinPercent(initialEval),
    moves,
    whiteSummary: summarizeSide(moves, 'w'),
    blackSummary: summarizeSide(moves, 'b'),
  };
}
