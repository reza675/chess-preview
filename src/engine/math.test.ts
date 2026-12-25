import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  cpToWinPercent,
  formatEval,
  getCapturedMaterial,
  getWinPercentLoss,
  mateToWinPercent,
  moveAccuracy,
  parseUciScore,
  summarizeSide,
} from './math';
import { analyzeGame, extractGamePlies, uciToSan } from './analyzer';
import {
  describeRecommendedIdea,
  explainMoveLocally,
  isBrilliantSacrifice,
} from './explainer';
import { detectOpening } from './openings';
import type { StockfishEngine } from './stockfishWorker';
import type { AnalyzedMove } from '../types/chess';
import { buildBotGameSummary, parseManualPgn } from '../services/chessComApi';

describe('chess evaluation math & normalization', () => {
  it('converts cp and mate to White win probability symmetrically', () => {
    expect(cpToWinPercent(0)).toBeCloseTo(50, 4);
    expect(cpToWinPercent(1000)).toBeGreaterThan(95);
    expect(cpToWinPercent(-1000)).toBeLessThan(5);
    expect(cpToWinPercent(2000)).toEqual(cpToWinPercent(1000));
    expect(mateToWinPercent(3)).toBe(100);
    expect(mateToWinPercent(-2)).toBe(0);
  });

  it('normalizes UCI scores strictly to White perspective regardless of side to move', () => {
    const whiteTurn = parseUciScore('info depth 12 score cp 145 pv e2e4', 'w');
    expect(whiteTurn).toEqual({ cp: 145, mate: null, depth: 12 });

    // When Black is to move and UCI says +145, Black is ahead => -145 from White perspective
    const blackTurn = parseUciScore('info depth 12 score cp 145 pv e7e5', 'b');
    expect(blackTurn).toEqual({ cp: -145, mate: null, depth: 12 });

    // When Black is to move and UCI says mate 3, Black mates in 3 => -3 from White perspective
    const blackMate = parseUciScore('info depth 15 score mate 3 pv d8h4', 'b');
    expect(blackMate).toEqual({ cp: null, mate: -3, depth: 15 });
  });

  it('computes Win% loss and accuracy from mover perspective', () => {
    // White drops from 60% to 35% -> 25% loss
    expect(getWinPercentLoss(60, 35, 'w')).toBeCloseTo(25, 4);
    // Black improves when White drops from 60% to 35% -> 0% loss for Black
    expect(getWinPercentLoss(60, 35, 'b')).toBe(0);
    // Black drops when White jumps from 40% to 75% -> 35% loss for Black
    expect(getWinPercentLoss(40, 75, 'b')).toBeCloseTo(35, 4);

    expect(moveAccuracy(0)).toBeCloseTo(100, 1);
    expect(moveAccuracy(25)).toBeLessThan(40);
    expect(moveAccuracy(100)).toBeGreaterThanOrEqual(0);
  });

  it('classifies moves accurately across all PRD buckets', () => {
    expect(
      classifyMove({
        ply: 2,
        uci: 'e7e5',
        bestMoveUci: 'e7e5',
        winPercentLoss: 0.5,
        evalAfterCp: 25,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('book');

    // Early blunder is NOT classified as book
    expect(
      classifyMove({
        ply: 4,
        uci: 'g7g5',
        bestMoveUci: 'g8f6',
        winPercentLoss: 45,
        evalAfterCp: null,
        mateBefore: null,
        mateAfter: 1,
      }),
    ).toBe('blunder');

    expect(
      classifyMove({
        ply: 12,
        uci: 'g1f3',
        bestMoveUci: 'g1f3',
        winPercentLoss: 1.2,
        evalAfterCp: 40,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('best');

    expect(
      classifyMove({
        ply: 12,
        uci: 'a2a3',
        bestMoveUci: 'g1f3',
        winPercentLoss: 2.0,
        evalAfterCp: 20,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('excellent');

    expect(
      classifyMove({
        ply: 12,
        uci: 'a2a3',
        bestMoveUci: 'g1f3',
        winPercentLoss: 4.5,
        evalAfterCp: 0,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('good');

    expect(
      classifyMove({
        ply: 12,
        uci: 'a2a3',
        bestMoveUci: 'g1f3',
        winPercentLoss: 8,
        evalAfterCp: -40,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('inaccuracy');

    expect(
      classifyMove({
        ply: 12,
        uci: 'a2a3',
        bestMoveUci: 'g1f3',
        winPercentLoss: 15,
        evalAfterCp: -180,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('mistake');

    expect(
      classifyMove({
        ply: 12,
        uci: 'a2a3',
        bestMoveUci: 'g1f3',
        winPercentLoss: 24,
        evalAfterCp: -450,
        mateBefore: null,
        mateAfter: null,
      }),
    ).toBe('blunder');
  });

  it('formats eval scores and computes captured material', () => {
    expect(formatEval(142, null)).toBe('+1.4');
    expect(formatEval(-325, null)).toBe('-3.3');
    expect(formatEval(0, null)).toBe('0.0');
    expect(formatEval(null, 3)).toBe('+M3');
    expect(formatEval(null, -2)).toBe('-M2');
    expect(formatEval(null, 0)).toBe('#');

    // After 1. e4 d5 2. exd5 (White captured a Black pawn)
    const mat = getCapturedMaterial(
      'rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2',
    );
    expect(mat.whiteCaptured).toEqual(['p']);
    expect(mat.blackCaptured).toEqual([]);
    expect(mat.whiteAdvantage).toBe(1);
  });

  it('parses manual PGN, extracts plies, converts UCI to SAN, and summarizes side', () => {
    const pgn = `[White "Alice"]
[Black "Bob"]
[WhiteElo "1500"]
[BlackElo "1480"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;

    const game = parseManualPgn(pgn);
    expect(game.white.username).toBe('Alice');
    expect(game.white.rating).toBe(1500);
    expect(game.resultText).toBe('1-0');

    const { initialFen, plies } = extractGamePlies(pgn);
    expect(plies).toHaveLength(7);
    expect(plies[6].san).toBe('Qxf7#');
    expect(uciToSan(initialFen, 'g1f3')).toBe('Nf3');

    const summary = summarizeSide([], 'w');
    expect(summary.accuracy).toBe(0);
  });

  it('rejects invalid manual PGN clearly', () => {
    expect(() => parseManualPgn('')).toThrow();
    expect(() => parseManualPgn('not a valid chess pgn 1. Zz9')).toThrow();
  });

  it('analyzes a full game end-to-end with terminal checkmate and blunder detection', async () => {
    const pgn = `[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;

    const game = parseManualPgn(pgn);
    const { initialFen, plies } = extractGamePlies(pgn);

    // Deterministic mock evaluations (already normalized to White perspective)
    const evalMap: Record<string, { cp: number | null; mate: number | null; bestMove: string }> = {
      [initialFen]: { cp: 20, mate: null, bestMove: 'e2e4' },
      [plies[0].fenAfter]: { cp: 20, mate: null, bestMove: 'e7e5' },
      [plies[1].fenAfter]: { cp: 25, mate: null, bestMove: 'g1f3' },
      [plies[2].fenAfter]: { cp: -40, mate: null, bestMove: 'b8c6' },
      [plies[3].fenAfter]: { cp: -35, mate: null, bestMove: 'f1c4' },
      [plies[4].fenAfter]: { cp: -30, mate: null, bestMove: 'g7g6' },
      // After 3...Nf6, White has mate in 1 (Qxf7#)
      [plies[5].fenAfter]: { cp: null, mate: 1, bestMove: 'h5f7' },
    };

    const mockEngine = {
      init: async () => {},
      newGame: async () => {},
      evaluateFen: async (fen: string) => ({
        ...(evalMap[fen] ?? { cp: 0, mate: null, bestMove: '' }),
        depth: 12,
      }),
    } as unknown as StockfishEngine;

    const progressSteps: number[] = [];
    const analyzed = await analyzeGame(game, {
      depth: 12,
      engine: mockEngine,
      onProgress: (p) => progressSteps.push(p.current),
    });

    expect(analyzed.moves).toHaveLength(7);
    expect(progressSteps[progressSteps.length - 1]).toBe(8);

    // 3...Nf6 (ply 6, index 5) allows M1 => blunder with best move g6
    const blunder = analyzed.moves[5];
    expect(blunder.san).toBe('Nf6');
    expect(blunder.classification).toBe('blunder');
    expect(blunder.bestMoveSan).toBe('g6');
    expect(blunder.mateAfter).toBe(1);

    // 4. Qxf7# (ply 7, index 6) delivers checkmate => best move, 100% White win
    const mateMove = analyzed.moves[6];
    expect(mateMove.san).toBe('Qxf7#');
    expect(mateMove.classification).toBe('best');
    expect(mateMove.winPercentAfter).toBe(100);
    expect(mateMove.mateAfter).toBe(0);

    expect(analyzed.blackSummary.blunder).toBe(1);
    expect(analyzed.whiteSummary.accuracy).toBeGreaterThan(80);
  });

  it('detects Brilliant tactical sacrifices and generates concrete explanations', () => {
    // Classic Greek Gift sacrifice position: White plays Bxh7+ (d3h7), Black king captures Kxh7
    const greekGiftFen =
      'r1bq1rk1/pppn1ppp/4pn2/3p4/3P4/2PBPN2/PP3PPP/R1BQ1RK1 w - - 0 9';

    expect(
      isBrilliantSacrifice(greekGiftFen, 'd3h7', 58, 76),
    ).toBe(true);

    // Non-sacrifice quiet move (h2h3) is NOT brilliant
    expect(
      isBrilliantSacrifice(greekGiftFen, 'h2h3', 55, 55),
    ).toBe(false);

    const brilliantClass = classifyMove({
      ply: 17,
      uci: 'd3h7',
      bestMoveUci: 'd3h7',
      winPercentLoss: 0,
      evalAfterCp: 240,
      mateBefore: null,
      mateAfter: null,
      fenBefore: greekGiftFen,
      color: 'w',
      winPercentBefore: 58,
      winPercentAfter: 76,
    });
    expect(brilliantClass).toBe('brilliant');

    // Sound Greek Gift sacrifice even when winPercentLoss is 7% (previously misclassified as ?!)
    const nonTopBrilliant = classifyMove({
      ply: 17,
      uci: 'd3h7',
      bestMoveUci: 'e3e4',
      winPercentLoss: 7,
      evalAfterCp: 160,
      mateBefore: null,
      mateAfter: null,
      fenBefore: greekGiftFen,
      color: 'w',
      winPercentBefore: 72,
      winPercentAfter: 65,
    });
    expect(nonTopBrilliant).toBe('brilliant');

    // Unsound sacrifice dropping into a worse position is NEVER brilliant
    const unsoundSac = classifyMove({
      ply: 17,
      uci: 'd3h7',
      bestMoveUci: 'e3e4',
      winPercentLoss: 8,
      evalAfterCp: -40,
      mateBefore: null,
      mateAfter: null,
      fenBefore: greekGiftFen,
      color: 'w',
      winPercentBefore: 53,
      winPercentAfter: 45,
    });
    expect(unsoundSac).toBe('inaccuracy');

    // Indirect sacrifice: White plays h2-h3, leaving the undefended rook on f2 en prise to Bxf2
    const hangingRookFen =
      '4k3/8/1b6/8/8/8/5R1P/7K w - - 0 20';
    expect(
      isBrilliantSacrifice(hangingRookFen, 'h2h3', 60, 62),
    ).toBe(true);
    // Still ensures simple quiet move with no hanging piece is NOT flagged
    const quietFen =
      'r1bqk2r/pppp1ppp/2n5/2b1n3/4P3/2N2N2/PPPPBPPP/R1BQ1RK1 w kq - 0 7';
    expect(
      isBrilliantSacrifice(quietFen, 'a2a3', 55, 55),
    ).toBe(false);

    const brilliantMove: AnalyzedMove = {
      ply: 17,
      san: 'Bxh7+',
      uci: 'd3h7',
      from: 'd3',
      to: 'h7',
      fenBefore: greekGiftFen,
      fenAfter:
        'r1bq1rk1/pppn1ppB/4pn2/3p4/3P4/2P1PN2/PP3PPP/R1BQ1RK1 b - - 0 9',
      color: 'w',
      evalBeforeCp: 80,
      evalAfterCp: 240,
      mateBefore: null,
      mateAfter: null,
      bestMoveUci: 'd3h7',
      bestMoveSan: 'Bxh7+',
      pvAfterSan: ['Kxh7', 'Ng5+'],
      winPercentBefore: 58,
      winPercentAfter: 76,
      winPercentLoss: 0,
      accuracy: 100,
      classification: 'brilliant',
    };
    const brilliantExp = explainMoveLocally(brilliantMove);
    expect(brilliantExp.summary).toContain('Pengorbanan brilian');
    expect(brilliantExp.lineMoves).toBe('Kxh7 Ng5+');

    // Blunder hanging queen: 1. e4 c6 2. Qh5 d5 3. Qxd5?? (taken by pawn c6xd5)
    const hangQueenBefore =
      'rnbqkbnr/pp2pppp/2p5/3p3Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 0 3';
    const hangQueenAfter =
      'rnbqkbnr/pp2pppp/2p5/3Q4/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 3';
    const hangMove: AnalyzedMove = {
      ply: 5,
      san: 'Qxd5',
      uci: 'h5d5',
      from: 'h5',
      to: 'd5',
      fenBefore: hangQueenBefore,
      fenAfter: hangQueenAfter,
      color: 'w',
      evalBeforeCp: 20,
      evalAfterCp: -750,
      mateBefore: null,
      mateAfter: null,
      bestMoveUci: 'e4d5',
      bestMoveSan: 'exd5',
      pvAfterSan: ['cxd5'],
      winPercentBefore: 52,
      winPercentAfter: 6,
      winPercentLoss: 46,
      accuracy: 10,
      classification: 'blunder',
    };
    const hangExp = explainMoveLocally(hangMove);
    expect(hangExp.summary).toContain('menteri');
    expect(hangExp.summary).toContain('cxd5');
    expect(hangExp.betterIdea).toContain('exd5');

    // Backward-compatible fallback when pvAfterSan is absent (old cached game)
    const legacyHangExp = explainMoveLocally({ ...hangMove, pvAfterSan: undefined });
    expect(legacyHangExp.summary).toContain('menteri');
    expect(legacyHangExp.summary).toContain('cxd5');
    expect(legacyHangExp.betterIdea).toContain('exd5');
  });

  it('detects major ECO openings and gives specific opening/development explanations', () => {
    const london = extractGamePlies('1. d4 d5 2. Bf4 e6 3. e3 Nc6 4. Bd3 Nf6');
    const detectedLondon = detectOpening(london.plies);
    expect(detectedLondon?.name).toBe('London System');
    expect(detectedLondon?.eco).toBe('D00');

    const french = extractGamePlies('1. e4 e6 2. d4 d5 3. Nc3 Bb4');
    expect(detectOpening(french.plies)?.name).toContain('French Defense');

    const ruy = extractGamePlies('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
    expect(detectOpening(ruy.plies)?.name).toContain('Ruy Lopez');

    // Book move in London System names the opening explicitly
    const bf4 = london.plies[2];
    const bookExp = explainMoveLocally(
      {
        ply: bf4.ply,
        san: bf4.san,
        uci: bf4.uci,
        from: bf4.from,
        to: bf4.to,
        fenBefore: bf4.fenBefore,
        fenAfter: bf4.fenAfter,
        color: bf4.color,
        evalBeforeCp: 20,
        evalAfterCp: 10,
        mateBefore: null,
        mateAfter: null,
        bestMoveUci: 'c2c4',
        bestMoveSan: 'c4',
        winPercentBefore: 52,
        winPercentAfter: 51,
        winPercentLoss: 1,
        accuracy: 96,
        classification: 'book',
      },
      detectedLondon,
    );
    expect(bookExp.summary).toContain('London System');
    expect(bookExp.summary).toContain('gajah');

    // 4. Bd3 explains bishop development concretely instead of a generic phrase
    const bd3 = london.plies[6];
    const devExp = explainMoveLocally(
      {
        ply: bd3.ply,
        san: bd3.san,
        uci: bd3.uci,
        from: bd3.from,
        to: bd3.to,
        fenBefore: bd3.fenBefore,
        fenAfter: bd3.fenAfter,
        color: bd3.color,
        evalBeforeCp: 40,
        evalAfterCp: 10,
        mateBefore: null,
        mateAfter: null,
        bestMoveUci: 'g1f3',
        bestMoveSan: 'Nf3',
        winPercentBefore: 54,
        winPercentAfter: 51,
        winPercentLoss: 2.2,
        accuracy: 91,
        classification: 'excellent',
      },
      detectedLondon,
    );
    expect(devExp.summary).toContain('Mengembangkan gajah');
    expect(devExp.summary).toContain('d3');
    expect(devExp.betterIdea).toContain('Nf3');
  });

  it('builds valid bot game PGN for review handoff and generates Hint ideas', () => {
    const startFen =
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const hint = describeRecommendedIdea(startFen, 'g1f3', 'Nf3', true);
    expect(hint).toContain('Coba Nf3');
    expect(hint).toContain('kuda');

    const botSummary = buildBotGameSummary({
      sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
      playerName: 'resyza',
      playerColor: 'w',
      botLabel: 'Stockfish Menengah',
      botElo: 1200,
      resultText: '1-0',
    });

    expect(botSummary.white.username).toBe('resyza');
    expect(botSummary.black.username).toBe('Stockfish Menengah');
    expect(botSummary.black.rating).toBe(1200);
    expect(botSummary.userOutcome).toBe('win');

    // Must round-trip cleanly into review parser & opening detector
    const parsed = parseManualPgn(botSummary.pgn);
    const { plies } = extractGamePlies(parsed.pgn);
    expect(plies).toHaveLength(6);
    expect(detectOpening(plies)?.name).toContain('Ruy Lopez');
  });
});
