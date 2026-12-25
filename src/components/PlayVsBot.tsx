import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol, type Square as ChessJsSquare } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import type { Arrow, CustomSquareStyles, Square } from 'react-chessboard/dist/chessboard/types';
import {
  BarChart3,
  BookOpen,
  Bot,
  Flag,
  FlipVertical2,
  GraduationCap,
  Lightbulb,
  Loader2,
  Play,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { uciPvToSan, uciToSan, type ParsedPly } from '../engine/analyzer';
import {
  describeRecommendedIdea,
  explainMoveLocally,
  type MoveExplanation,
} from '../engine/explainer';
import {
  CLASSIFICATION_META,
  classifyMove,
  evalToWinPercent,
  formatEval,
  getCapturedMaterial,
  getWinPercentLoss,
  moveAccuracy,
} from '../engine/math';
import { detectOpening } from '../engine/openings';
import {
  AbortError,
  BOT_PRESETS,
  StockfishEngine,
  type BotLevelId,
} from '../engine/stockfishWorker';
import { buildBotGameSummary } from '../services/chessComApi';
import { loadUsername } from '../services/storage';
import type { AnalyzedMove, EvaluationResult, GameSummary } from '../types/chess';

interface PlayVsBotProps {
  engine: StockfishEngine;
  onReviewGame: (summary: GameSummary) => void;
}

interface PlayMoveRecord extends ParsedPly {
  analyzed?: AnalyzedMove;
}

interface PreTurnEval {
  fen: string;
  cp: number | null;
  mate: number | null;
  winPercent: number;
  bestMove: string;
  pv: string[];
}

interface HintState {
  fen: string;
  uci: string;
  san: string;
  text: string;
}

interface GameOverState {
  title: string;
  subtitle: string;
  resultText: '1-0' | '0-1' | '1/2-1/2';
}

const START_FEN = new Chess().fen();
const COACH_DEPTH = 11;

const PIECE_GLYPHS: Record<'q' | 'r' | 'b' | 'n' | 'p', string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

function getSquareBadgePosition(
  square: string,
  orientation: 'white' | 'black',
): { left: string; top: string } {
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return {
    left: `${((col + 1) / 8) * 100}%`,
    top: `${(row / 8) * 100}%`,
  };
}

function checkGameOver(
  chess: Chess,
  playerColor: 'w' | 'b',
): GameOverState | null {
  if (chess.isCheckmate()) {
    const winner: 'w' | 'b' = chess.turn() === 'w' ? 'b' : 'w';
    const playerWon = winner === playerColor;
    return {
      title: playerWon ? 'Menang! Skakmat' : 'Kalah — Skakmat',
      subtitle: playerWon
        ? 'Anda berhasil menskakmat Bot.'
        : 'Raja Anda terkena skakmat.',
      resultText: winner === 'w' ? '1-0' : '0-1',
    };
  }
  if (chess.isStalemate()) {
    return {
      title: 'Remis — Pat (Stalemate)',
      subtitle: 'Tidak ada langkah legal yang tersisa.',
      resultText: '1/2-1/2',
    };
  }
  if (chess.isThreefoldRepetition()) {
    return {
      title: 'Remis — Pengulangan 3×',
      subtitle: 'Posisi yang sama berulang tiga kali.',
      resultText: '1/2-1/2',
    };
  }
  if (chess.isInsufficientMaterial()) {
    return {
      title: 'Remis — Materi Tidak Cukup',
      subtitle: 'Kedua sisi tidak memiliki bidak cukup untuk skakmat.',
      resultText: '1/2-1/2',
    };
  }
  if (chess.isDraw()) {
    return {
      title: 'Remis (Aturan 50 Langkah)',
      subtitle: 'Permainan berakhir imbang.',
      resultText: '1/2-1/2',
    };
  }
  return null;
}

export function PlayVsBot({ engine, onReviewGame }: PlayVsBotProps) {
  const [phase, setPhase] = useState<'setup' | 'playing' | 'ended'>('setup');
  const [colorChoice, setColorChoice] = useState<'w' | 'b' | 'random'>('w');
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>('w');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [botLevelId, setBotLevelId] = useState<BotLevelId>('intermediate');
  const [coachEnabled, setCoachEnabled] = useState(true);

  const [moves, setMoves] = useState<PlayMoveRecord[]>([]);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [hintLoading, setHintLoading] = useState(false);
  const [coachEvaluating, setCoachEvaluating] = useState(false);
  const [hintState, setHintState] = useState<HintState | null>(null);
  const [coachFeedback, setCoachFeedback] = useState<{
    move: AnalyzedMove;
    explanation: MoveExplanation;
  } | null>(null);
  const [evalDisplay, setEvalDisplay] = useState({
    winPercent: 50,
    label: '0.0',
  });
  const [gameOver, setGameOver] = useState<GameOverState | null>(null);

  const [boardSize, setBoardSize] = useState(520);
  const [isDesktop, setIsDesktop] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true),
  );
  const arenaRef = useRef<HTMLDivElement | null>(null);
  const moveListEndRef = useRef<HTMLDivElement | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const preEvalRef = useRef<PreTurnEval | null>(null);
  const sessionRef = useRef(0);

  const botPreset = useMemo(
    () => BOT_PRESETS.find((b) => b.id === botLevelId) ?? BOT_PRESETS[1],
    [botLevelId],
  );
  const playerName = useMemo(() => loadUsername() || 'Anda', []);

  const currentFen =
    moves.length === 0 ? START_FEN : moves[moves.length - 1].fenAfter;
  const currentTurn: 'w' | 'b' = currentFen.split(' ')[1] === 'b' ? 'b' : 'w';
  const isPlayerTurn =
    phase === 'playing' && currentTurn === playerColor && !botThinking;

  const opening = useMemo(() => detectOpening(moves), [moves]);

  // Responsive board sizing matching ReviewBoard
  useEffect(() => {
    const updateSize = () => {
      const containerWidth = arenaRef.current?.clientWidth ?? 640;
      const desktop = window.innerWidth >= 1024;
      setIsDesktop(desktop);
      const maxHeightBound = desktop
        ? Math.floor(window.innerHeight * 0.72)
        : Math.floor(window.innerHeight * 0.54);
      const reservedEvalBar = desktop && coachEnabled ? 36 : 0;
      const availableWidth = Math.max(260, containerWidth - reservedEvalBar);
      setBoardSize(Math.max(260, Math.min(640, maxHeightBound, availableWidth)));
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (arenaRef.current) ro.observe(arenaRef.current);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, [coachEnabled]);

  useEffect(() => {
    moveListEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [moves.length]);

  useEffect(() => {
    return () => {
      sessionRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  /** Silently pre-evaluate player's turn so Hint & post-move Coach feedback are instant. */
  const preEvaluateTurn = useCallback(
    async (fen: string, sessionId: number, signal: AbortSignal) => {
      if (!coachEnabled) return;
      try {
        const res = await engine.evaluateFen(fen, COACH_DEPTH, { signal });
        if (sessionRef.current !== sessionId || signal.aborted) return;
        const winPercent = evalToWinPercent(res.cp, res.mate);
        preEvalRef.current = {
          fen,
          cp: res.cp,
          mate: res.mate,
          winPercent,
          bestMove: res.bestMove,
          pv: res.pv ?? [],
        };
        setEvalDisplay({ winPercent, label: formatEval(res.cp, res.mate) });
      } catch (err) {
        if (err instanceof AbortError) return;
      }
    },
    [coachEnabled, engine],
  );

  /** Ask Stockfish bot to play a reply move from `fen`. */
  const triggerBotReply = useCallback(
    async (
      fen: string,
      historySoFar: PlayMoveRecord[],
      activePlayerColor: 'w' | 'b',
      sessionId: number,
      signal: AbortSignal,
    ) => {
      setBotThinking(true);
      try {
        const uci = await engine.pickBotMove(fen, botPreset, signal);
        if (sessionRef.current !== sessionId || signal.aborted || !uci) return;

        const chess = new Chess(fen);
        const applied = chess.move({
          from: uci.slice(0, 2) as ChessJsSquare,
          to: uci.slice(2, 4) as ChessJsSquare,
          promotion: (uci[4] as PieceSymbol | undefined) ?? 'q',
        });
        if (!applied) return;

        const nextFen = chess.fen();
        const botRecord: PlayMoveRecord = {
          ply: historySoFar.length + 1,
          san: applied.san,
          uci: `${applied.from}${applied.to}${applied.promotion ?? ''}`,
          from: applied.from,
          to: applied.to,
          color: applied.color,
          fenBefore: fen,
          fenAfter: nextFen,
        };

        const updatedMoves = [...historySoFar, botRecord];
        setMoves(updatedMoves);
        setBotThinking(false);

        const ended = checkGameOver(chess, activePlayerColor);
        if (ended) {
          setGameOver(ended);
          setPhase('ended');
          return;
        }

        // Pre-evaluate next player turn in background
        void preEvaluateTurn(nextFen, sessionId, signal);
      } catch (err) {
        if (err instanceof AbortError) return;
        setBotThinking(false);
      }
    },
    [botPreset, engine, preEvaluateTurn],
  );

  const startNewGame = useCallback(
    (overrideColor?: 'w' | 'b' | 'random') => {
      sessionRef.current += 1;
      const mySession = sessionRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const pick = overrideColor ?? colorChoice;
      const resolvedColor: 'w' | 'b' =
        pick === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : pick;

      setPlayerColor(resolvedColor);
      setOrientation(resolvedColor === 'w' ? 'white' : 'black');
      setMoves([]);
      setSelectedSquare(null);
      setHintState(null);
      setCoachFeedback(null);
      setGameOver(null);
      setBotThinking(false);
      setCoachEvaluating(false);
      setEvalDisplay({ winPercent: 50, label: '0.0' });
      preEvalRef.current = null;
      setPhase('playing');

      void (async () => {
        try {
          await engine.init();
          await engine.newGame();
          if (sessionRef.current !== mySession) return;
          if (resolvedColor === 'b') {
            await triggerBotReply(
              START_FEN,
              [],
              resolvedColor,
              mySession,
              controller.signal,
            );
          } else {
            void preEvaluateTurn(START_FEN, mySession, controller.signal);
          }
        } catch {
          // Ignore startup abort
        }
      })();
    },
    [colorChoice, engine, preEvaluateTurn, triggerBotReply],
  );

  /** Handle player moving a piece (supports drag-drop and click-to-move). */
  const handlePlayerMove = useCallback(
    (sourceSquare: Square, targetSquare: Square): boolean => {
      if (phase === 'ended' || botThinking) return false;

      // Allow instant start as White if player drags a White piece from setup state
      let activePlayerColor = playerColor;
      if (phase === 'setup') {
        activePlayerColor = 'w';
        setPlayerColor('w');
        setOrientation('white');
        setPhase('playing');
      }

      if (currentTurn !== activePlayerColor) return false;

      const chess = new Chess(currentFen);
      let applied: ReturnType<Chess['move']> | null = null;
      try {
        applied = chess.move({
          from: sourceSquare,
          to: targetSquare,
          promotion: 'q',
        });
      } catch {
        return false;
      }
      if (!applied) return false;

      // Cancel any old background pre-eval and start a fresh turn pipeline
      sessionRef.current += 1;
      const mySession = sessionRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setSelectedSquare(null);
      setHintState(null);

      const fenBefore = currentFen;
      const fenAfter = chess.fen();
      const ply = moves.length + 1;
      const uci = `${applied.from}${applied.to}${applied.promotion ?? ''}`;
      const record: PlayMoveRecord = {
        ply,
        san: applied.san,
        uci,
        from: applied.from,
        to: applied.to,
        color: applied.color,
        fenBefore,
        fenAfter,
      };

      const nextMoves = [...moves, record];
      setMoves(nextMoves);

      const ended = checkGameOver(chess, activePlayerColor);
      if (ended) {
        setGameOver(ended);
        setPhase('ended');
      }

      const cachedPre =
        preEvalRef.current?.fen === fenBefore ? preEvalRef.current : null;
      preEvalRef.current = null;

      void (async () => {
        try {
          if (coachEnabled) {
            setCoachEvaluating(true);
            let beforeEval: PreTurnEval;
            if (cachedPre) {
              beforeEval = cachedPre;
            } else {
              const resBefore = await engine.evaluateFen(fenBefore, COACH_DEPTH, {
                signal: controller.signal,
              });
              beforeEval = {
                fen: fenBefore,
                cp: resBefore.cp,
                mate: resBefore.mate,
                winPercent: evalToWinPercent(resBefore.cp, resBefore.mate),
                bestMove: resBefore.bestMove,
                pv: resBefore.pv ?? [],
              };
            }

            if (sessionRef.current !== mySession) return;

            let afterEval: EvaluationResult;
            let winAfter: number;
            if (chess.isCheckmate()) {
              afterEval = { cp: null, mate: 0, bestMove: '', pv: [], depth: 0 };
              winAfter = applied.color === 'w' ? 100 : 0;
            } else if (chess.isDraw()) {
              afterEval = { cp: 0, mate: null, bestMove: '', pv: [], depth: 0 };
              winAfter = 50;
            } else {
              afterEval = await engine.evaluateFen(fenAfter, COACH_DEPTH, {
                signal: controller.signal,
              });
              winAfter = evalToWinPercent(afterEval.cp, afterEval.mate);
            }

            if (sessionRef.current !== mySession) return;

            const winPercentLoss = getWinPercentLoss(
              beforeEval.winPercent,
              winAfter,
              applied.color,
            );
            const accuracy = moveAccuracy(winPercentLoss);
            const bestMoveUci = beforeEval.bestMove;
            const bestMoveSan = uciToSan(fenBefore, bestMoveUci);
            const classification = classifyMove({
              ply,
              uci,
              bestMoveUci,
              winPercentLoss,
              evalAfterCp: afterEval.cp,
              mateBefore: beforeEval.mate,
              mateAfter: afterEval.mate,
              fenBefore,
              color: applied.color,
              winPercentBefore: beforeEval.winPercent,
              winPercentAfter: winAfter,
            });

            const analyzed: AnalyzedMove = {
              ply,
              san: applied.san,
              uci,
              from: applied.from,
              to: applied.to,
              fenBefore,
              fenAfter,
              color: applied.color,
              evalBeforeCp: beforeEval.cp,
              evalAfterCp: afterEval.cp,
              mateBefore: beforeEval.mate,
              mateAfter: afterEval.mate,
              bestMoveUci,
              bestMoveSan,
              pvBeforeSan: uciPvToSan(fenBefore, beforeEval.pv, 4),
              pvAfterSan: uciPvToSan(fenAfter, afterEval.pv, 4),
              winPercentBefore: beforeEval.winPercent,
              winPercentAfter: winAfter,
              winPercentLoss,
              accuracy,
              classification,
            };

            const nextOpening = detectOpening(nextMoves);
            const explanation = explainMoveLocally(analyzed, nextOpening);

            setEvalDisplay({
              winPercent: winAfter,
              label: formatEval(afterEval.cp, afterEval.mate),
            });
            setCoachFeedback({ move: analyzed, explanation });
            setMoves((prev) =>
              prev.map((m) => (m.ply === ply ? { ...m, analyzed } : m)),
            );
            setCoachEvaluating(false);
          }

          if (!ended && sessionRef.current === mySession) {
            await triggerBotReply(
              fenAfter,
              nextMoves,
              activePlayerColor,
              mySession,
              controller.signal,
            );
          }
        } catch (err) {
          if (err instanceof AbortError) return;
          setCoachEvaluating(false);
        }
      })();

      return true;
    },
    [
      phase,
      botThinking,
      playerColor,
      currentTurn,
      currentFen,
      moves,
      coachEnabled,
      engine,
      triggerBotReply,
    ],
  );

  const handleSquareClick = useCallback(
    (square: Square) => {
      if (phase === 'ended' || botThinking) return;
      if (selectedSquare && selectedSquare !== square) {
        if (handlePlayerMove(selectedSquare, square)) return;
      }
      const chess = new Chess(currentFen);
      const piece = chess.get(square as ChessJsSquare);
      const allowedColor = phase === 'setup' ? 'w' : playerColor;
      if (piece && piece.color === chess.turn() && piece.color === allowedColor) {
        setSelectedSquare(square === selectedSquare ? null : square);
      } else {
        setSelectedSquare(null);
      }
    },
    [phase, botThinking, selectedSquare, currentFen, playerColor, handlePlayerMove],
  );

  /** Request an on-demand Coach Hint (green arrow + tactical reason). */
  const handleRequestHint = useCallback(async () => {
    if (!isPlayerTurn || hintLoading) return;

    const cached = preEvalRef.current;
    if (cached && cached.fen === currentFen && cached.bestMove) {
      const san = uciToSan(currentFen, cached.bestMove);
      setHintState({
        fen: currentFen,
        uci: cached.bestMove,
        san,
        text: describeRecommendedIdea(currentFen, cached.bestMove, san, true),
      });
      return;
    }

    setHintLoading(true);
    const mySession = sessionRef.current;
    try {
      const res = await engine.evaluateFen(currentFen, COACH_DEPTH, {
        signal: abortRef.current?.signal,
      });
      if (sessionRef.current !== mySession || !res.bestMove) return;
      const winPercent = evalToWinPercent(res.cp, res.mate);
      preEvalRef.current = {
        fen: currentFen,
        cp: res.cp,
        mate: res.mate,
        winPercent,
        bestMove: res.bestMove,
        pv: res.pv ?? [],
      };
      setEvalDisplay({ winPercent, label: formatEval(res.cp, res.mate) });
      const san = uciToSan(currentFen, res.bestMove);
      setHintState({
        fen: currentFen,
        uci: res.bestMove,
        san,
        text: describeRecommendedIdea(currentFen, res.bestMove, san, true),
      });
    } catch (err) {
      if (!(err instanceof AbortError)) {
        // Ignore transient hint errors
      }
    } finally {
      setHintLoading(false);
    }
  }, [isPlayerTurn, hintLoading, currentFen, engine]);

  /** Undo back to player's previous turn so they can retry a mistake/blunder. */
  const handleUndo = useCallback(() => {
    if (moves.length === 0) return;

    sessionRef.current += 1;
    const mySession = sessionRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    // Pop back to player's turn (if player is Black and only 1 move played, don't pop White's opening)
    let targetLen = moves.length;
    if (currentTurn === playerColor) {
      targetLen = Math.max(playerColor === 'b' ? 1 : 0, moves.length - 2);
    } else {
      targetLen = Math.max(0, moves.length - 1);
    }

    const trimmed = moves.slice(0, targetLen);
    const nextFen =
      trimmed.length === 0 ? START_FEN : trimmed[trimmed.length - 1].fenAfter;

    setMoves(trimmed);
    setBotThinking(false);
    setCoachEvaluating(false);
    setSelectedSquare(null);
    setHintState(null);
    setCoachFeedback(null);
    setGameOver(null);
    setPhase('playing');
    preEvalRef.current = null;

    void preEvaluateTurn(nextFen, mySession, controller.signal);
  }, [moves, currentTurn, playerColor, preEvaluateTurn]);

  const handleResign = useCallback(() => {
    if (phase !== 'playing') return;
    sessionRef.current += 1;
    abortRef.current?.abort();
    setBotThinking(false);
    setCoachEvaluating(false);
    setHintState(null);
    setGameOver({
      title: 'Anda Menyerah',
      subtitle: 'Anda bisa langsung meninjau permainan ini di Game Review.',
      resultText: playerColor === 'w' ? '0-1' : '1-0',
    });
    setPhase('ended');
  }, [phase, playerColor]);

  const handleOpenInReview = useCallback(() => {
    if (moves.length === 0) return;
    sessionRef.current += 1;
    abortRef.current?.abort();

    const parsedElo = parseInt(botPreset.eloLabel.replace(/\D/g, ''), 10);
    const summary = buildBotGameSummary({
      sanMoves: moves.map((m) => m.san),
      playerName,
      playerColor,
      botLabel: `Stockfish ${botPreset.label}`,
      botElo: Number.isNaN(parsedElo) ? null : parsedElo,
      resultText: gameOver?.resultText ?? '*',
    });
    onReviewGame(summary);
  }, [moves, botPreset, playerName, playerColor, gameOver, onReviewGame]);

  // Square highlights (last move + legal click targets)
  const customSquareStyles = useMemo<CustomSquareStyles>(() => {
    const styles: CustomSquareStyles = {};
    const last = moves[moves.length - 1];
    if (last) {
      styles[last.from as Square] = {
        backgroundColor: 'var(--board-highlight-from)',
      };
      styles[last.to as Square] = {
        backgroundColor: 'var(--board-highlight-to)',
      };
    }

    if (selectedSquare) {
      styles[selectedSquare] = {
        ...styles[selectedSquare],
        boxShadow: 'inset 0 0 0 2px var(--accent-primary)',
      };
      try {
        const chess = new Chess(currentFen);
        const legal = chess.moves({
          square: selectedSquare as ChessJsSquare,
          verbose: true,
        });
        for (const m of legal) {
          styles[m.to as Square] = {
            ...styles[m.to as Square],
            background:
              'radial-gradient(circle, rgba(59,130,246,0.45) 22%, transparent 25%)',
          };
        }
      } catch {
        // Ignore
      }
    }
    return styles;
  }, [moves, selectedSquare, currentFen]);

  // Green hint arrow OR best-move arrow after a mistake/blunder
  const customArrows = useMemo<Arrow[]>(() => {
    if (hintState && hintState.fen === currentFen && hintState.uci.length >= 4) {
      return [
        [
          hintState.uci.slice(0, 2) as Square,
          hintState.uci.slice(2, 4) as Square,
          'rgba(34, 197, 94, 0.85)',
        ],
      ];
    }
    return [];
  }, [hintState, currentFen]);

  const material = useMemo(() => getCapturedMaterial(currentFen), [currentFen]);

  const botDisplayName = `Stockfish ${botPreset.label}`;
  const topIsBot =
    (orientation === 'white' && playerColor === 'w') ||
    (orientation === 'black' && playerColor === 'b');
  const topColor: 'w' | 'b' = orientation === 'white' ? 'b' : 'w';
  const bottomColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';

  const whiteBarPercent = Math.max(4, Math.min(96, evalDisplay.winPercent));
  const whiteAhead = evalDisplay.winPercent >= 50;
  const desktopWhiteFromBottom = orientation === 'white';

  // Show destination square badge for player's last move if coach evaluated it
  const lastMove = moves[moves.length - 1];
  const badgeMove =
    coachEnabled && lastMove?.analyzed ? lastMove.analyzed : null;
  const badgePos = badgeMove
    ? getSquareBadgePosition(badgeMove.to, orientation)
    : null;
  const badgeMeta = badgeMove
    ? CLASSIFICATION_META[badgeMove.classification]
    : null;

  // Group moves into pairs for the move list
  const moveRows: {
    moveNumber: number;
    white?: PlayMoveRecord;
    black?: PlayMoveRecord;
  }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    moveRows.push({
      moveNumber: Math.floor(i / 2) + 1,
      white: moves[i],
      black: moves[i + 1],
    });
  }

  const canUndo =
    moves.length > 0 && !(playerColor === 'b' && moves.length <= 1);

  const feedbackIsError =
    coachFeedback &&
    (coachFeedback.move.classification === 'mistake' ||
      coachFeedback.move.classification === 'blunder');

  return (
    <div className="flex flex-col pb-[56px] lg:h-[calc(100vh-52px)] lg:flex-row lg:overflow-hidden lg:pb-0">
      {/* LEFT COLUMN: Play Arena */}
      <div
        ref={arenaRef}
        className="flex flex-1 flex-col items-center justify-center px-3 py-2 lg:px-6 lg:py-4"
      >
        <div
          className="flex flex-col"
          style={{
            width: boardSize + (coachEnabled && isDesktop ? 36 : 0),
          }}
        >
          {/* Mobile horizontal Eval Bar (when Coach Mode ON) */}
          {coachEnabled && (
            <div className="mb-2 flex h-5 w-full overflow-hidden rounded-[4px] border border-[var(--border-subtle)] bg-[var(--eval-black)] lg:hidden">
              <div
                className="flex h-full items-center bg-[var(--eval-white)] px-1.5 transition-[width] duration-300 ease-out"
                style={{ width: `${whiteBarPercent}%` }}
              >
                {whiteAhead && (
                  <span className="font-mono-tabular text-[11px] font-bold text-[#141517]">
                    {evalDisplay.label}
                  </span>
                )}
              </div>
              {!whiteAhead && (
                <div className="flex flex-1 items-center justify-end px-1.5">
                  <span className="font-mono-tabular text-[11px] font-bold text-[var(--text-primary)]">
                    {evalDisplay.label}
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="flex items-stretch gap-3">
            {/* Desktop Vertical Eval Bar (when Coach Mode ON) */}
            {coachEnabled && (
              <div
                className="relative hidden w-6 shrink-0 overflow-hidden rounded-[4px] border border-[var(--border-subtle)] bg-[var(--eval-black)] lg:flex lg:flex-col"
                style={{ height: boardSize, marginTop: 36 }}
                title={`Evaluasi Putih: ${evalDisplay.label}`}
              >
                <div
                  className="absolute left-0 right-0 bg-[var(--eval-white)] transition-[height] duration-300 ease-out"
                  style={{
                    height: `${whiteBarPercent}%`,
                    bottom: desktopWhiteFromBottom ? 0 : undefined,
                    top: desktopWhiteFromBottom ? undefined : 0,
                  }}
                />
                <span
                  className={`font-mono-tabular pointer-events-none absolute left-0 right-0 z-10 text-center text-[10px] font-bold leading-none ${
                    whiteAhead
                      ? desktopWhiteFromBottom
                        ? 'bottom-1.5 text-[#141517]'
                        : 'top-1.5 text-[#141517]'
                      : desktopWhiteFromBottom
                        ? 'top-1.5 text-[var(--text-primary)]'
                        : 'bottom-1.5 text-[var(--text-primary)]'
                  }`}
                >
                  {evalDisplay.label}
                </span>
              </div>
            )}

            {/* Board + Player Bars */}
            <div style={{ width: boardSize }}>
              {/* Top Player Bar */}
              <div className="flex items-center justify-between gap-2 py-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border text-xs font-bold ${
                      topColor === 'w'
                        ? 'border-[var(--border-strong)] bg-[var(--eval-white)] text-[#141517]'
                        : 'border-[var(--border-strong)] bg-[var(--eval-black)] text-[var(--text-primary)]'
                    }`}
                  >
                    {topIsBot ? (
                      <Bot className="h-3.5 w-3.5" />
                    ) : (
                      playerName[0].toUpperCase()
                    )}
                  </span>
                  <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {topIsBot ? botDisplayName : playerName}
                  </span>
                  {topIsBot && (
                    <span className="font-mono-tabular rounded-[4px] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                      {botPreset.eloLabel}
                    </span>
                  )}
                  {topIsBot && botThinking && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-primary)]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      berpikir...
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  {(topColor === 'w'
                    ? material.whiteCaptured
                    : material.blackCaptured
                  ).length > 0 && (
                    <span className="tracking-[-0.12em] text-sm leading-none opacity-80">
                      {(topColor === 'w'
                        ? material.whiteCaptured
                        : material.blackCaptured
                      ).map((p, idx) => (
                        <span key={`${p}-${idx}`}>{PIECE_GLYPHS[p]}</span>
                      ))}
                    </span>
                  )}
                  {(topColor === 'w'
                    ? material.whiteAdvantage
                    : -material.whiteAdvantage) > 0 && (
                    <span className="font-mono-tabular text-[11px] font-semibold text-[var(--text-primary)]">
                      +
                      {topColor === 'w'
                        ? material.whiteAdvantage
                        : -material.whiteAdvantage}
                    </span>
                  )}
                </div>
              </div>

              {/* Chessboard */}
              <div
                className={`relative overflow-hidden rounded-[6px] ${
                  hintState
                    ? 'ring-2 ring-[var(--move-best)]'
                    : 'ring-1 ring-[var(--border-subtle)]'
                }`}
                style={{ width: boardSize, height: boardSize }}
              >
                <Chessboard
                  id="local-chess-play-board"
                  position={currentFen}
                  boardWidth={boardSize}
                  boardOrientation={orientation}
                  animationDuration={180}
                  arePiecesDraggable={phase !== 'ended' && !botThinking}
                  onPieceDrop={(src, dst) => handlePlayerMove(src, dst)}
                  onSquareClick={handleSquareClick}
                  customDarkSquareStyle={{ backgroundColor: '#5e7363' }}
                  customLightSquareStyle={{ backgroundColor: '#d8d9d2' }}
                  customSquareStyles={customSquareStyles}
                  customArrows={customArrows}
                />

                {badgePos && badgeMeta && (
                  <div
                    className="font-mono-tabular pointer-events-none absolute z-20 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold text-[#141517] shadow-sm"
                    style={{
                      left: badgePos.left,
                      top: badgePos.top,
                      transform: 'translate(-92%, 8%)',
                      backgroundColor: badgeMeta.color,
                    }}
                  >
                    {badgeMeta.symbol}
                  </div>
                )}
              </div>

              {/* Bottom Player Bar */}
              <div className="flex items-center justify-between gap-2 py-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border text-xs font-bold ${
                      bottomColor === 'w'
                        ? 'border-[var(--border-strong)] bg-[var(--eval-white)] text-[#141517]'
                        : 'border-[var(--border-strong)] bg-[var(--eval-black)] text-[var(--text-primary)]'
                    }`}
                  >
                    {!topIsBot ? (
                      <Bot className="h-3.5 w-3.5" />
                    ) : (
                      playerName[0].toUpperCase()
                    )}
                  </span>
                  <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {!topIsBot ? botDisplayName : playerName}
                  </span>
                  {!topIsBot && (
                    <span className="font-mono-tabular rounded-[4px] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
                      {botPreset.eloLabel}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  {(bottomColor === 'w'
                    ? material.whiteCaptured
                    : material.blackCaptured
                  ).length > 0 && (
                    <span className="tracking-[-0.12em] text-sm leading-none opacity-80">
                      {(bottomColor === 'w'
                        ? material.whiteCaptured
                        : material.blackCaptured
                      ).map((p, idx) => (
                        <span key={`${p}-${idx}`}>{PIECE_GLYPHS[p]}</span>
                      ))}
                    </span>
                  )}
                  {(bottomColor === 'w'
                    ? material.whiteAdvantage
                    : -material.whiteAdvantage) > 0 && (
                    <span className="font-mono-tabular text-[11px] font-semibold text-[var(--text-primary)]">
                      +
                      {bottomColor === 'w'
                        ? material.whiteAdvantage
                        : -material.whiteAdvantage}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Guided Play Setup, Coach Panel & Move List */}
      <aside className="flex w-full shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:w-[420px] lg:border-t-0 lg:border-l">
        {/* Compact Game Settings Header */}
        <div className="border-b border-[var(--border-subtle)] px-3.5 py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Bot className="h-4 w-4 text-[var(--accent-primary)]" />
              Main vs Stockfish
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={coachEnabled}
                onChange={(e) => {
                  setCoachEnabled(e.target.checked);
                  if (!e.target.checked) setHintState(null);
                }}
                className="accent-[var(--accent-primary)] cursor-pointer"
              />
              <GraduationCap className="h-3.5 w-3.5 text-[var(--move-best)]" />
              <span>Mode Panduan</span>
            </label>
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <select
              value={botLevelId}
              onChange={(e) => setBotLevelId(e.target.value as BotLevelId)}
              aria-label="Pilih level Bot"
              className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none cursor-pointer"
            >
              {BOT_PRESETS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label} ({b.eloLabel})
                </option>
              ))}
            </select>

            <div className="flex items-center rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
              {(
                [
                  { id: 'w', label: 'Putih' },
                  { id: 'b', label: 'Hitam' },
                  { id: 'random', label: 'Acak' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setColorChoice(opt.id)}
                  className={`rounded-[3px] px-2 py-1 font-semibold transition-colors cursor-pointer ${
                    colorChoice === opt.id
                      ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => startNewGame()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] cursor-pointer"
          >
            {phase === 'setup' ? (
              <>
                <Play className="h-3.5 w-3.5" />
                Mulai Pertandingan
              </>
            ) : (
              <>
                <RotateCcw className="h-3.5 w-3.5" />
                Mulai Game Baru
              </>
            )}
          </button>
        </div>

        {/* Detected Opening Bar */}
        {opening && (
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 px-3.5 py-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-primary)]">
              <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--move-book)]" />
              <span className="truncate font-medium">{opening.name}</span>
            </div>
            {opening.eco && (
              <span className="font-mono-tabular shrink-0 rounded-[3px] bg-[var(--bg-surface-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                {opening.eco}
              </span>
            )}
          </div>
        )}

        {/* Game Over Card + Direct Review Handoff */}
        {gameOver && (
          <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {gameOver.title}
                </div>
                <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {gameOver.subtitle}
                </div>
              </div>
              <span className="font-mono-tabular rounded-[4px] bg-[var(--bg-canvas)] px-2 py-1 text-xs font-bold text-[var(--text-primary)]">
                {gameOver.resultText}
              </span>
            </div>
            {moves.length > 0 && (
              <button
                type="button"
                onClick={handleOpenInReview}
                className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-[var(--move-best)] px-3 py-1.5 text-xs font-bold text-[#141517] transition-opacity hover:opacity-90 cursor-pointer"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Review Game Ini Secara Lengkap
              </button>
            )}
          </div>
        )}

        {/* Live Coach Guidance / Hint Card */}
        {coachEnabled && (
          <div className="border-b border-[var(--border-subtle)] px-3.5 py-3">
            {hintState && hintState.fen === currentFen ? (
              <div className="rounded-[6px] border border-[var(--move-best)]/40 bg-[var(--bg-canvas)] p-3">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--move-best)]">
                  <Lightbulb className="h-4 w-4 shrink-0" />
                  <span>
                    Hint:{' '}
                    <span className="font-mono-tabular text-[13px] text-[var(--text-primary)]">
                      {hintState.san}
                    </span>
                  </span>
                </div>
                <p className="mt-1.5 mb-0 text-[13px] leading-[1.5] text-[#e6e9ee]">
                  {hintState.text}
                </p>
              </div>
            ) : coachFeedback ? (
              (() => {
                const meta =
                  CLASSIFICATION_META[coachFeedback.move.classification];
                const evalBefore = formatEval(
                  coachFeedback.move.evalBeforeCp,
                  coachFeedback.move.mateBefore,
                );
                const evalAfter = formatEval(
                  coachFeedback.move.evalAfterCp,
                  coachFeedback.move.mateAfter,
                );
                const moveLabel = `${Math.ceil(coachFeedback.move.ply / 2)}.${coachFeedback.move.color === 'w' ? '' : '..'} ${coachFeedback.move.san}`;
                return (
                  <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="font-mono-tabular flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-[#141517]"
                          style={{ backgroundColor: meta.color }}
                        >
                          {meta.symbol}
                        </span>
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
                      <span className="font-mono-tabular shrink-0 rounded-[4px] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        {evalBefore} →{' '}
                        <strong className="text-[var(--text-primary)]">
                          {evalAfter}
                        </strong>
                      </span>
                    </div>

                    <p className="mt-2 mb-0 text-[13px] leading-[1.55] text-[#e6e9ee]">
                      {coachFeedback.explanation.summary}
                    </p>
                    {coachFeedback.explanation.betterIdea && (
                      <p className="mt-1 mb-0 text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                        {coachFeedback.explanation.betterIdea}
                      </p>
                    )}

                    {feedbackIsError && canUndo && phase === 'playing' && (
                      <div className="mt-2.5 border-t border-[var(--border-subtle)]/70 pt-2">
                        <button
                          type="button"
                          onClick={handleUndo}
                          className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--move-mistake)] px-2.5 py-1 text-[11px] font-semibold text-[#141517] transition-opacity hover:opacity-90 cursor-pointer"
                        >
                          <Undo2 className="h-3 w-3" />
                          Undo &amp; Coba Langkah Lebih Baik
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                {coachEvaluating ? (
                  <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-primary)]" />
                    Coach sedang mengevaluasi langkah Anda...
                  </span>
                ) : phase === 'setup' ? (
                  'Pilih level Bot & warna lalu klik Mulai Pertandingan — atau langsung gerakkan bidak Putih di papan.'
                ) : (
                  'Mode Panduan aktif. Setiap langkah Anda akan langsung dinilai & dijelaskan, atau klik Hint saat butuh saran.'
                )}
              </div>
            )}
          </div>
        )}

        {/* Move List */}
        <div className="flex min-h-[160px] flex-1 flex-col overflow-y-auto px-3 py-2 lg:min-h-0">
          {moveRows.length === 0 ? (
            <div className="m-auto text-center text-xs text-[var(--text-muted)]">
              Belum ada langkah.
            </div>
          ) : (
            <div className="space-y-0.5">
              {moveRows.map((row) => (
                <div
                  key={row.moveNumber}
                  className="grid grid-cols-[30px_1fr_1fr] items-center gap-1.5"
                >
                  <span className="font-mono-tabular select-none pr-1.5 text-right text-[11px] text-[var(--text-muted)]">
                    {row.moveNumber}.
                  </span>
                  {[row.white, row.black].map((cell, idx) => {
                    if (!cell) return <span key={idx} />;
                    const meta =
                      coachEnabled && cell.analyzed
                        ? CLASSIFICATION_META[cell.analyzed.classification]
                        : null;
                    const isLatest = cell.ply === moves.length;
                    return (
                      <div
                        key={cell.ply}
                        className={`font-mono-tabular flex items-center justify-between rounded-[4px] px-2 py-1 text-[13px] font-medium ${
                          isLatest
                            ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                            : 'text-[var(--text-primary)]/90'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          {meta && (
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: meta.color }}
                            />
                          )}
                          <span>{cell.san}</span>
                        </span>
                        {meta && (
                          <span
                            className="text-[11px] font-bold"
                            style={{ color: meta.color }}
                            title={meta.label}
                          >
                            {meta.symbol}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
              <div ref={moveListEndRef} />
            </div>
          )}
        </div>

        {/* Bottom Play Control Bar: fixed thumb bar on mobile, docked on desktop */}
        <div className="fixed bottom-0 left-0 right-0 z-30 flex h-[56px] shrink-0 items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 px-3 backdrop-blur-sm lg:static lg:h-[52px] lg:bg-[var(--bg-canvas)] lg:backdrop-blur-none">
          <div className="flex items-center gap-1.5">
            {coachEnabled && (
              <button
                type="button"
                disabled={!isPlayerTurn || hintLoading}
                onClick={() => void handleRequestHint()}
                title="Tampilkan saran langkah terbaik"
                className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--move-best)] hover:text-[var(--move-best)] disabled:opacity-40 cursor-pointer"
              >
                {hintLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Lightbulb className="h-3.5 w-3.5" />
                )}
                Hint
              </button>
            )}

            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              title="Mundur 1 giliran"
              className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {moves.length >= 2 && phase === 'playing' && (
              <button
                type="button"
                onClick={handleResign}
                title="Menyerah & akhiri game"
                className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--move-blunder)] hover:text-[var(--move-blunder)] cursor-pointer"
              >
                <Flag className="h-3.5 w-3.5" />
                Menyerah
              </button>
            )}

            {moves.length >= 2 && (
              <button
                type="button"
                onClick={handleOpenInReview}
                title="Buka di Game Review"
                className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Review
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setOrientation((o) => (o === 'white' ? 'black' : 'white'))
              }
              aria-label="Putar papan"
              title="Putar Papan"
              className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <FlipVertical2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
