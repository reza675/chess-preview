import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square as ChessJsSquare } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import type { Arrow, CustomSquareStyles, Square } from 'react-chessboard/dist/chessboard/types';
import {
  BookOpen,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Compass,
  FlipVertical2,
  Loader2,
  RefreshCw,
  Undo2,
  X,
} from 'lucide-react';
import {
  CLASSIFICATION_META,
  evalToWinPercent,
  formatEval,
  getCapturedMaterial,
  getWinPercentLoss,
} from '../engine/math';
import { detectOpening } from '../engine/openings';
import {
  extractGamePlies,
  uciToSan,
  type AnalyzeProgress,
} from '../engine/analyzer';
import { AbortError, StockfishEngine } from '../engine/stockfishWorker';
import { EvalGraph } from './EvalGraph';
import { MoveList } from './MoveList';
import { RetryModalBanner, type RetryState } from './RetryModalBanner';
import { SummaryPanel } from './SummaryPanel';
import type {
  AiCoachConfig,
  AnalysisDepth,
  AnalyzedGame,
  AnalyzedMove,
  GamePlayer,
  GameSummary,
} from '../types/chess';

interface ReviewBoardProps {
  game: GameSummary;
  analyzedGame: AnalyzedGame | null;
  depth: AnalysisDepth;
  isAnalyzing: boolean;
  progress: AnalyzeProgress | null;
  analysisError: string | null;
  engine: StockfishEngine;
  aiConfig: AiCoachConfig;
  onCancelAnalysis: () => void;
  onReanalyze: (depth: AnalysisDepth, force?: boolean) => void;
}

interface ExplorationState {
  active: boolean;
  fen: string;
  historySan: string[];
  lastFrom?: string;
  lastTo?: string;
  evalCp: number | null;
  evalMate: number | null;
  winPercent: number;
  bestMoveUci: string;
  evaluating: boolean;
}

const PIECE_GLYPHS: Record<'q' | 'r' | 'b' | 'n' | 'p', string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
};

function PlayerBar({
  player,
  color,
  captured,
  materialDiff,
}: {
  player: GamePlayer;
  color: 'w' | 'b';
  captured: ('q' | 'r' | 'b' | 'n' | 'p')[];
  materialDiff: number;
}) {
  const initial = (player.username[0] || '?').toUpperCase();
  return (
    <div className="flex items-center justify-between gap-2 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border text-xs font-bold ${
            color === 'w'
              ? 'border-[var(--border-strong)] bg-[var(--eval-white)] text-[#141517]'
              : 'border-[var(--border-strong)] bg-[var(--eval-black)] text-[var(--text-primary)]'
          }`}
        >
          {initial}
        </span>
        <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
          {player.username}
        </span>
        {player.rating !== null && (
          <span className="font-mono-tabular rounded-[4px] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
            {player.rating}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
        {captured.length > 0 && (
          <span className="tracking-[-0.12em] text-sm leading-none opacity-80">
            {captured.map((p, idx) => (
              <span key={`${p}-${idx}`}>{PIECE_GLYPHS[p]}</span>
            ))}
          </span>
        )}
        {materialDiff > 0 && (
          <span className="font-mono-tabular text-[11px] font-semibold text-[var(--text-primary)]">
            +{materialDiff}
          </span>
        )}
      </div>
    </div>
  );
}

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

export function ReviewBoard({
  game,
  analyzedGame,
  depth,
  isAnalyzing,
  progress,
  analysisError,
  engine,
  aiConfig,
  onCancelAnalysis,
  onReanalyze,
}: ReviewBoardProps) {
  const { initialFen, plies } = useMemo(
    () => extractGamePlies(game.pgn),
    [game.pgn],
  );
  const opening = useMemo(
    () => detectOpening(plies, game.pgn),
    [plies, game.pgn],
  );

  const [currentPly, setCurrentPly] = useState(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>(() =>
    game.userColor === 'b' ? 'black' : 'white',
  );
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [boardSize, setBoardSize] = useState(520);
  const [isDesktop, setIsDesktop] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true),
  );
  const arenaRef = useRef<HTMLDivElement | null>(null);

  const [retryState, setRetryState] = useState<RetryState>({
    active: false,
    targetMove: null,
    status: 'prompt',
  });

  const [exploration, setExploration] = useState<ExplorationState>({
    active: false,
    fen: initialFen,
    historySan: [],
    evalCp: 0,
    evalMate: null,
    winPercent: 50,
    bestMoveUci: '',
    evaluating: false,
  });

  const liveAbortRef = useRef<AbortController | null>(null);

  // Reset board view whenever a different game is loaded
  useEffect(() => {
    liveAbortRef.current?.abort();
    setCurrentPly(0);
    setOrientation(game.userColor === 'b' ? 'black' : 'white');
    setSelectedSquare(null);
    setRetryState({ active: false, targetMove: null, status: 'prompt' });
    setExploration({
      active: false,
      fen: initialFen,
      historySan: [],
      evalCp: 0,
      evalMate: null,
      winPercent: 50,
      bestMoveUci: '',
      evaluating: false,
    });
  }, [game.id, game.userColor, initialFen]);

  // Responsive board sizing fitting min(72vh, 640px) and container width
  useEffect(() => {
    const updateSize = () => {
      const containerWidth = arenaRef.current?.clientWidth ?? 640;
      const desktop = window.innerWidth >= 1024;
      setIsDesktop(desktop);
      const maxHeightBound = desktop
        ? Math.floor(window.innerHeight * 0.72)
        : Math.floor(window.innerHeight * 0.54);
      const reservedEvalBar = desktop ? 36 : 0;
      const availableWidth = Math.max(260, containerWidth - reservedEvalBar);
      const next = Math.max(260, Math.min(640, maxHeightBound, availableWidth));
      setBoardSize(next);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (arenaRef.current) ro.observe(arenaRef.current);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  const exitSpecialModes = useCallback(() => {
    liveAbortRef.current?.abort();
    setSelectedSquare(null);
    setRetryState({ active: false, targetMove: null, status: 'prompt' });
    setExploration((prev) => (prev.active ? { ...prev, active: false } : prev));
  }, []);

  const goToPly = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(plies.length, target));
      exitSpecialModes();
      setCurrentPly(clamped);
    },
    [plies.length, exitSpecialModes],
  );

  // Global keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToPly(currentPly - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToPly(currentPly + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'Home') {
        e.preventDefault();
        goToPly(0);
      } else if (e.key === 'ArrowDown' || e.key === 'End') {
        e.preventDefault();
        goToPly(plies.length);
      } else if (e.key === 'f' || e.key === 'F') {
        setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPly, plies.length, goToPly]);

  // Abort live exploration eval on unmount
  useEffect(() => {
    return () => {
      liveAbortRef.current?.abort();
    };
  }, []);

  const currentAnalyzedMove: AnalyzedMove | null =
    analyzedGame && currentPly > 0
      ? analyzedGame.moves[currentPly - 1] ?? null
      : null;

  const currentMainlineFen =
    currentPly === 0 ? initialFen : plies[currentPly - 1]?.fenAfter ?? initialFen;

  const displayedFen = retryState.active
    ? retryState.boardFen ?? retryState.targetMove?.fenBefore ?? currentMainlineFen
    : exploration.active
      ? exploration.fen
      : currentMainlineFen;

  // Eval bar values
  const evalDisplay = useMemo(() => {
    if (exploration.active) {
      return {
        winPercent: exploration.winPercent,
        label: formatEval(exploration.evalCp, exploration.evalMate),
      };
    }
    if (retryState.active && retryState.targetMove) {
      return {
        winPercent: retryState.targetMove.winPercentBefore,
        label: formatEval(
          retryState.targetMove.evalBeforeCp,
          retryState.targetMove.mateBefore,
        ),
      };
    }
    if (currentAnalyzedMove) {
      return {
        winPercent: currentAnalyzedMove.winPercentAfter,
        label: formatEval(
          currentAnalyzedMove.evalAfterCp,
          currentAnalyzedMove.mateAfter,
        ),
      };
    }
    if (analyzedGame && currentPly === 0) {
      return {
        winPercent: analyzedGame.initialWinPercent,
        label: formatEval(analyzedGame.initialEvalCp, analyzedGame.initialMate),
      };
    }
    return { winPercent: 50, label: '0.0' };
  }, [exploration, retryState, currentAnalyzedMove, analyzedGame, currentPly]);

  // Run live Stockfish evaluation during exploration mode
  const evaluateExplorationFen = useCallback(
    async (fen: string) => {
      liveAbortRef.current?.abort();
      const controller = new AbortController();
      liveAbortRef.current = controller;

      const chess = new Chess(fen);
      if (chess.isCheckmate()) {
        const whiteWon = chess.turn() === 'b';
        setExploration((prev) => ({
          ...prev,
          evalCp: null,
          evalMate: 0,
          winPercent: whiteWon ? 100 : 0,
          bestMoveUci: '',
          evaluating: false,
        }));
        return;
      }
      if (chess.isDraw()) {
        setExploration((prev) => ({
          ...prev,
          evalCp: 0,
          evalMate: null,
          winPercent: 50,
          bestMoveUci: '',
          evaluating: false,
        }));
        return;
      }

      setExploration((prev) => ({ ...prev, evaluating: true }));
      try {
        const res = await engine.evaluateFen(fen, 14, {
          signal: controller.signal,
          onUpdate: (partial) => {
            setExploration((prev) =>
              prev.active && prev.fen === fen
                ? {
                    ...prev,
                    evalCp: partial.cp,
                    evalMate: partial.mate,
                    winPercent: evalToWinPercent(partial.cp, partial.mate),
                    bestMoveUci: partial.bestMove || prev.bestMoveUci,
                  }
                : prev,
            );
          },
        });
        setExploration((prev) =>
          prev.active && prev.fen === fen
            ? {
                ...prev,
                evalCp: res.cp,
                evalMate: res.mate,
                winPercent: evalToWinPercent(res.cp, res.mate),
                bestMoveUci: res.bestMove,
                evaluating: false,
              }
            : prev,
        );
      } catch (err) {
        if (err instanceof AbortError) return;
        setExploration((prev) => ({ ...prev, evaluating: false }));
      }
    },
    [engine],
  );

  // Handle user move in Retry Mode or What-If Exploration Mode
  const attemptBoardMove = useCallback(
    (sourceSquare: Square, targetSquare: Square): boolean => {
      if (isAnalyzing) return false;
      if (
        retryState.active &&
        (retryState.status === 'checking' ||
          retryState.status === 'success' ||
          retryState.status === 'revealed')
      ) {
        return false;
      }

      const chess = new Chess(displayedFen);
      let moveResult: ReturnType<Chess['move']> | null = null;
      try {
        moveResult = chess.move({
          from: sourceSquare,
          to: targetSquare,
          promotion: 'q',
        });
      } catch {
        return false;
      }
      if (!moveResult) return false;

      setSelectedSquare(null);
      const nextFen = chess.fen();
      const triedUci = `${moveResult.from}${moveResult.to}${moveResult.promotion ?? ''}`;

      // Retry Mode verification
      if (retryState.active && retryState.targetMove) {
        const target = retryState.targetMove;
        if (triedUci === target.bestMoveUci) {
          setRetryState({
            active: true,
            targetMove: target,
            status: 'success',
            triedSan: moveResult.san,
            triedLoss: 0,
            boardFen: nextFen,
          });
          return true;
        }

        // Evaluate tried move with Stockfish (depth 12) to accept equally strong moves (<=3% loss)
        liveAbortRef.current?.abort();
        const controller = new AbortController();
        liveAbortRef.current = controller;

        setRetryState({
          active: true,
          targetMove: target,
          status: 'checking',
          triedSan: moveResult.san,
          boardFen: nextFen,
        });

        void (async () => {
          try {
            let winAfter: number;
            if (chess.isCheckmate()) {
              winAfter = target.color === 'w' ? 100 : 0;
            } else if (chess.isDraw()) {
              winAfter = 50;
            } else {
              const res = await engine.evaluateFen(nextFen, 12, {
                signal: controller.signal,
              });
              winAfter = evalToWinPercent(res.cp, res.mate);
            }
            const loss = getWinPercentLoss(
              target.winPercentBefore,
              winAfter,
              target.color,
            );
            setRetryState({
              active: true,
              targetMove: target,
              status: loss <= 3 ? 'success' : 'wrong',
              triedSan: moveResult.san,
              triedLoss: loss,
              boardFen: nextFen,
            });
          } catch (err) {
            if (err instanceof AbortError) return;
            setRetryState({
              active: true,
              targetMove: target,
              status: 'wrong',
              triedSan: moveResult.san,
              boardFen: nextFen,
            });
          }
        })();

        return true;
      }

      // Free Exploration (What-If) Mode
      setExploration((prev) => ({
        active: true,
        fen: nextFen,
        historySan: prev.active
          ? [...prev.historySan, moveResult.san]
          : [moveResult.san],
        lastFrom: moveResult.from,
        lastTo: moveResult.to,
        evalCp: prev.active ? prev.evalCp : evalDisplay.winPercent >= 50 ? 0 : 0,
        evalMate: null,
        winPercent: prev.active ? prev.winPercent : evalDisplay.winPercent,
        bestMoveUci: '',
        evaluating: true,
      }));
      void evaluateExplorationFen(nextFen);
      return true;
    },
    [
      isAnalyzing,
      retryState,
      displayedFen,
      engine,
      evalDisplay.winPercent,
      evaluateExplorationFen,
    ],
  );

  // Click-to-move support alongside drag-and-drop
  const handleSquareClick = useCallback(
    (square: Square) => {
      if (isAnalyzing) return;
      if (selectedSquare && selectedSquare !== square) {
        if (attemptBoardMove(selectedSquare, square)) return;
      }
      const chess = new Chess(displayedFen);
      const piece = chess.get(square as ChessJsSquare);
      if (piece && piece.color === chess.turn()) {
        setSelectedSquare(square === selectedSquare ? null : square);
      } else {
        setSelectedSquare(null);
      }
    },
    [isAnalyzing, selectedSquare, displayedFen, attemptBoardMove],
  );

  // Highlight last move squares & click-to-move legal targets
  const customSquareStyles = useMemo<CustomSquareStyles>(() => {
    const styles: CustomSquareStyles = {};

    if (exploration.active && exploration.lastFrom && exploration.lastTo) {
      styles[exploration.lastFrom as Square] = {
        backgroundColor: 'var(--board-highlight-from)',
      };
      styles[exploration.lastTo as Square] = {
        backgroundColor: 'var(--board-highlight-to)',
      };
    } else if (!retryState.active && currentPly > 0) {
      const ply = plies[currentPly - 1];
      if (ply) {
        styles[ply.from as Square] = {
          backgroundColor: 'var(--board-highlight-from)',
        };
        styles[ply.to as Square] = {
          backgroundColor: 'var(--board-highlight-to)',
        };
      }
    }

    if (selectedSquare) {
      styles[selectedSquare] = {
        ...styles[selectedSquare],
        boxShadow: 'inset 0 0 0 2px var(--accent-primary)',
      };
      try {
        const chess = new Chess(displayedFen);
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
        // Ignore invalid square lookup
      }
    }

    return styles;
  }, [exploration, retryState.active, currentPly, plies, selectedSquare, displayedFen]);

  // Best Move green arrow (rgba(34, 197, 94, 0.85))
  const customArrows = useMemo<Arrow[]>(() => {
    if (retryState.active) {
      if (
        (retryState.status === 'revealed' || retryState.status === 'success') &&
        retryState.targetMove?.bestMoveUci &&
        retryState.targetMove.bestMoveUci.length >= 4
      ) {
        const uci = retryState.targetMove.bestMoveUci;
        return [
          [uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, 'rgba(34, 197, 94, 0.85)'],
        ];
      }
      return [];
    }

    if (exploration.active) {
      if (exploration.bestMoveUci && exploration.bestMoveUci.length >= 4) {
        const uci = exploration.bestMoveUci;
        return [
          [uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, 'rgba(34, 197, 94, 0.85)'],
        ];
      }
      return [];
    }

    if (
      currentAnalyzedMove &&
      currentAnalyzedMove.bestMoveUci &&
      currentAnalyzedMove.bestMoveUci.length >= 4 &&
      currentAnalyzedMove.classification !== 'brilliant' &&
      currentAnalyzedMove.classification !== 'best' &&
      currentAnalyzedMove.classification !== 'book'
    ) {
      const uci = currentAnalyzedMove.bestMoveUci;
      return [
        [uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, 'rgba(34, 197, 94, 0.85)'],
      ];
    }

    return [];
  }, [retryState, exploration, currentAnalyzedMove]);

  const material = useMemo(() => getCapturedMaterial(displayedFen), [displayedFen]);

  const topPlayer = orientation === 'white' ? game.black : game.white;
  const bottomPlayer = orientation === 'white' ? game.white : game.black;
  const topColor: 'w' | 'b' = orientation === 'white' ? 'b' : 'w';
  const bottomColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';

  const boardBorderClass = retryState.active
    ? 'ring-2 ring-[var(--move-mistake)]'
    : exploration.active
      ? 'ring-2 ring-[var(--accent-primary)]'
      : 'ring-1 ring-[var(--border-subtle)]';

  const whiteBarPercent = Math.max(4, Math.min(96, evalDisplay.winPercent));
  const whiteAhead = evalDisplay.winPercent >= 50;
  // Flip eval bar fill direction when board orientation is black
  const desktopWhiteFromBottom = orientation === 'white';

  const badgeMove =
    !retryState.active && !exploration.active ? currentAnalyzedMove : null;
  const badgePos = badgeMove
    ? getSquareBadgePosition(badgeMove.to, orientation)
    : null;
  const badgeMeta = badgeMove
    ? CLASSIFICATION_META[badgeMove.classification]
    : null;

  return (
    <div className="flex flex-col pb-[56px] lg:h-[calc(100vh-52px)] lg:flex-row lg:overflow-hidden lg:pb-0">
      {/* LEFT COLUMN: Analysis Arena */}
      <div
        ref={arenaRef}
        className="flex flex-1 flex-col items-center justify-center px-3 py-2 lg:px-6 lg:py-4"
      >
        <div
          className="flex flex-col"
          style={{ width: boardSize + (isDesktop ? 36 : 0) }}
        >
          {/* Mobile horizontal Eval Bar above board */}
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

          <div className="flex items-stretch gap-3">
            {/* Desktop Vertical Eval Bar */}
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

            {/* Board + Player Bars */}
            <div style={{ width: boardSize }}>
              <PlayerBar
                player={topPlayer}
                color={topColor}
                captured={
                  topColor === 'w' ? material.whiteCaptured : material.blackCaptured
                }
                materialDiff={
                  topColor === 'w'
                    ? Math.max(0, material.whiteAdvantage)
                    : Math.max(0, -material.whiteAdvantage)
                }
              />

              <div
                className={`relative overflow-hidden rounded-[6px] ${boardBorderClass}`}
                style={{ width: boardSize, height: boardSize }}
              >
                <Chessboard
                  id="local-chess-review-board"
                  position={displayedFen}
                  boardWidth={boardSize}
                  boardOrientation={orientation}
                  animationDuration={180}
                  arePiecesDraggable={!isAnalyzing}
                  onPieceDrop={(src, dst) => attemptBoardMove(src, dst)}
                  onSquareClick={handleSquareClick}
                  customDarkSquareStyle={{ backgroundColor: '#5e7363' }}
                  customLightSquareStyle={{ backgroundColor: '#d8d9d2' }}
                  customSquareStyles={customSquareStyles}
                  customArrows={customArrows}
                />

                {/* Destination square classification badge */}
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

              <PlayerBar
                player={bottomPlayer}
                color={bottomColor}
                captured={
                  bottomColor === 'w'
                    ? material.whiteCaptured
                    : material.blackCaptured
                }
                materialDiff={
                  bottomColor === 'w'
                    ? Math.max(0, material.whiteAdvantage)
                    : Math.max(0, -material.whiteAdvantage)
                }
              />
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Data & Controls Panel */}
      <aside className="flex w-full shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:w-[420px] lg:border-t-0 lg:border-l">
        {/* Deterministic Analysis Progress Banner */}
        {isAnalyzing && (
          <div className="order-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-4 py-2.5 lg:order-none">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono-tabular flex items-center gap-2 font-medium text-[var(--text-primary)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-primary)]" />
                {progress
                  ? `Langkah ${Math.min(progress.current, plies.length)}/${plies.length} • Depth ${depth}`
                  : `Menyiapkan Stockfish • Depth ${depth}...`}
              </span>
              <button
                type="button"
                onClick={onCancelAnalysis}
                className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--move-blunder)] hover:text-[var(--move-blunder)] cursor-pointer"
              >
                <X className="h-3 w-3" />
                Batal
              </button>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
              <div
                className="h-full bg-[var(--accent-primary)] transition-[width] duration-150"
                style={{
                  width: progress
                    ? `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`
                    : '8%',
                }}
              />
            </div>
          </div>
        )}

        {analysisError && !isAnalyzing && (
          <div className="order-1 flex items-center justify-between gap-2 border-b border-[var(--move-blunder)]/40 bg-[var(--move-blunder)]/10 px-4 py-2 text-xs text-[var(--text-primary)] lg:order-none">
            <span>{analysisError}</span>
            <button
              type="button"
              onClick={() => onReanalyze(depth)}
              className="shrink-0 rounded-[4px] bg-[var(--accent-primary)] px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
            >
              Ulangi
            </button>
          </div>
        )}

        {/* Summary & Accuracy */}
        <div className="order-7 lg:order-none">
          <SummaryPanel
            whiteName={game.white.username}
            blackName={game.black.username}
            whiteSummary={analyzedGame?.whiteSummary ?? null}
            blackSummary={analyzedGame?.blackSummary ?? null}
          />
        </div>

        {/* Interactive Advantage Graph */}
        {analyzedGame && (
          <div className="order-6 lg:order-none">
            <EvalGraph
              initialWinPercent={analyzedGame.initialWinPercent}
              initialEvalCp={analyzedGame.initialEvalCp}
              initialMate={analyzedGame.initialMate}
              moves={analyzedGame.moves}
              currentPly={currentPly}
              onSelectPly={goToPly}
            />
          </div>
        )}

        {/* Detected Opening Bar */}
        {opening && (
          <div className="order-4 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 px-3.5 py-1.5 text-xs lg:order-none">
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

        {/* Exploration Mode Banner */}
        {exploration.active && (
          <div className="order-3 border-b border-[var(--border-subtle)] bg-[var(--accent-primary)]/12 px-3.5 py-2 text-xs lg:order-none">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--accent-primary)]">
                <Compass className="h-3.5 w-3.5" />
                Mode Eksplorasi Bebas
                {exploration.evaluating && (
                  <Loader2 className="h-3 w-3 animate-spin" />
                )}
              </div>
              <button
                type="button"
                onClick={exitSpecialModes}
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--accent-primary)] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[var(--accent-primary-hover)] cursor-pointer"
              >
                <Undo2 className="h-3 w-3" />
                Kembali ke Game
              </button>
            </div>
            <div className="font-mono-tabular mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-secondary)]">
              <span className="truncate text-[var(--text-primary)]">
                {exploration.historySan.join(' ')}
              </span>
              {exploration.bestMoveUci && (
                <span>
                  • Terbaik:{' '}
                  <strong className="text-[var(--move-best)]">
                    {uciToSan(exploration.fen, exploration.bestMoveUci)}
                  </strong>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Contextual Move Banner / Retry Mode / Optional AI Coach */}
        <div className="order-2 lg:order-none">
          <RetryModalBanner
            currentMove={currentAnalyzedMove}
            opening={opening}
            retryState={retryState}
            isExploring={exploration.active}
            isAnalyzing={isAnalyzing}
            aiConfig={aiConfig}
            onStartRetry={(move) => {
              liveAbortRef.current?.abort();
              setSelectedSquare(null);
              setRetryState({
                active: true,
                targetMove: move,
                status: 'prompt',
                boardFen: move.fenBefore,
              });
            }}
            onResetRetry={() => {
              liveAbortRef.current?.abort();
              setSelectedSquare(null);
              setRetryState((prev) => ({
                ...prev,
                status: 'prompt',
                triedSan: undefined,
                triedLoss: undefined,
                boardFen: prev.targetMove?.fenBefore,
              }));
            }}
            onRevealAnswer={() => {
              liveAbortRef.current?.abort();
              setRetryState((prev) => ({
                ...prev,
                status: 'revealed',
                boardFen: prev.targetMove?.fenBefore,
              }));
            }}
            onExitRetry={exitSpecialModes}
          />
        </div>

        {/* Move List */}
        <div className="order-5 flex min-h-[220px] flex-1 flex-col overflow-hidden lg:order-none lg:min-h-0">
          <MoveList
            plies={plies}
            analyzedMoves={analyzedGame?.moves ?? null}
            currentPly={currentPly}
            onSelectPly={goToPly}
          />
        </div>

        {/* Bottom Control Bar: fixed thumb bar on mobile, docked inside right panel on desktop */}
        <div className="fixed bottom-0 left-0 right-0 z-30 flex h-[56px] shrink-0 items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 px-3 backdrop-blur-sm lg:static lg:h-[52px] lg:bg-[var(--bg-canvas)] lg:px-2.5 lg:backdrop-blur-none">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => goToPly(0)}
              disabled={currentPly === 0 && !exploration.active && !retryState.active}
              aria-label="Ke awal permainan"
              title="Awal (Home)"
              className="rounded-[4px] p-2.5 text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-35 cursor-pointer lg:p-1.5"
            >
              <ChevronFirst className="h-5 w-5 lg:h-4 lg:w-4" />
            </button>
            <button
              type="button"
              onClick={() => goToPly(currentPly - 1)}
              disabled={currentPly === 0 && !exploration.active && !retryState.active}
              aria-label="Langkah sebelumnya"
              title="Sebelumnya (←)"
              className="rounded-[4px] p-2.5 text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-35 cursor-pointer lg:p-1.5"
            >
              <ChevronLeft className="h-5 w-5 lg:h-4 lg:w-4" />
            </button>
            <button
              type="button"
              onClick={() => goToPly(currentPly + 1)}
              disabled={currentPly >= plies.length && !exploration.active && !retryState.active}
              aria-label="Langkah berikutnya"
              title="Berikutnya (→)"
              className="rounded-[4px] p-2.5 text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-35 cursor-pointer lg:p-1.5"
            >
              <ChevronRight className="h-5 w-5 lg:h-4 lg:w-4" />
            </button>
            <button
              type="button"
              onClick={() => goToPly(plies.length)}
              disabled={currentPly >= plies.length && !exploration.active && !retryState.active}
              aria-label="Ke akhir permainan"
              title="Akhir (End)"
              className="rounded-[4px] p-2.5 text-[var(--text-primary)] hover:bg-[var(--bg-surface-elevated)] disabled:opacity-35 cursor-pointer lg:p-1.5"
            >
              <ChevronLast className="h-5 w-5 lg:h-4 lg:w-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {exploration.active && (
              <button
                type="button"
                onClick={exitSpecialModes}
                title="Kembali ke garis utama"
                className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--accent-primary)] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[var(--accent-primary-hover)] cursor-pointer"
              >
                <Undo2 className="h-3 w-3" />
                Game
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setOrientation((o) => (o === 'white' ? 'black' : 'white'))
              }
              aria-label="Putar papan"
              title="Flip Board (F)"
              className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <FlipVertical2 className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center gap-1">
              <select
                value={depth}
                disabled={isAnalyzing}
                onChange={(e) => onReanalyze(Number(e.target.value) as AnalysisDepth)}
                aria-label="Ubah kedalaman analisis"
                title="Kedalaman Stockfish"
                className="font-mono-tabular rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none disabled:opacity-50 cursor-pointer"
              >
                <option value={12}>D12</option>
                <option value={15}>D15</option>
                <option value={18}>D18</option>
              </select>
              {!isAnalyzing && (
                <button
                  type="button"
                  onClick={() => onReanalyze(depth, true)}
                  aria-label="Analisis ulang"
                  title="Analisis ulang posisi dengan Stockfish"
                  className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
