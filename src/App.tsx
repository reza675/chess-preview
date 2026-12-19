import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, Search, Settings } from 'lucide-react';
import { GameImporter } from './components/GameImporter';
import { PlayVsBot } from './components/PlayVsBot';
import { ReviewBoard } from './components/ReviewBoard';
import { SettingsModal } from './components/SettingsModal';
import { analyzeGame, type AnalyzeProgress } from './engine/analyzer';
import { AbortError, StockfishEngine } from './engine/stockfishWorker';
import {
  getCachedAnalysis,
  isAiCoachConfigured,
  loadAiCoachConfig,
  loadDefaultDepth,
  saveAiCoachConfig,
  saveCachedAnalysis,
  saveDefaultDepth,
} from './services/storage';
import type {
  AiCoachConfig,
  AnalysisDepth,
  AnalyzedGame,
  GameSummary,
} from './types/chess';

export function App() {
  const [mode, setMode] = useState<'review' | 'play'>('review');
  const [depth, setDepth] = useState<AnalysisDepth>(() => loadDefaultDepth());
  const [activeGame, setActiveGame] = useState<GameSummary | null>(null);
  const [analyzedGame, setAnalyzedGame] = useState<AnalyzedGame | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState<AnalyzeProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [aiConfig, setAiConfig] = useState<AiCoachConfig>(() =>
    loadAiCoachConfig(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);

  const engineRef = useRef<StockfishEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new StockfishEngine();
  }
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      engineRef.current?.terminate();
    };
  }, []);

  const handleDepthChange = useCallback((next: AnalysisDepth) => {
    setDepth(next);
    saveDefaultDepth(next);
  }, []);

  const runAnalysis = useCallback(
    async (game: GameSummary, targetDepth: AnalysisDepth, force = false) => {
      abortRef.current?.abort();

      if (!force) {
        const cached = getCachedAnalysis(game.id, targetDepth);
        if (cached) {
          setAnalyzedGame(cached);
          setIsAnalyzing(false);
          setProgress(null);
          setAnalysisError(null);
          return;
        }
      }

      const controller = new AbortController();
      abortRef.current = controller;

      setAnalyzedGame(null);
      setIsAnalyzing(true);
      setProgress(null);
      setAnalysisError(null);

      try {
        const result = await analyzeGame(game, {
          depth: targetDepth,
          engine: engineRef.current!,
          signal: controller.signal,
          onProgress: (p) => setProgress(p),
        });
        saveCachedAnalysis(result);
        setAnalyzedGame(result);
      } catch (err) {
        if (err instanceof AbortError) {
          setAnalysisError('Analisis dibatalkan.');
        } else {
          setAnalysisError(
            err instanceof Error ? err.message : 'Gagal menjalankan Stockfish.',
          );
        }
      } finally {
        if (abortRef.current === controller) {
          setIsAnalyzing(false);
          setProgress(null);
        }
      }
    },
    [],
  );

  const handleSelectGame = useCallback(
    (game: GameSummary, cached?: AnalyzedGame) => {
      setMode('review');
      setActiveGame(game);
      if (cached) {
        abortRef.current?.abort();
        setDepth(cached.depth);
        setAnalyzedGame(cached);
        setIsAnalyzing(false);
        setProgress(null);
        setAnalysisError(null);
        return;
      }

      // Open immediately from local cache if already analyzed at selected depth or any depth
      const exact = getCachedAnalysis(game.id, depth);
      if (exact) {
        setAnalyzedGame(exact);
        setIsAnalyzing(false);
        setProgress(null);
        setAnalysisError(null);
        return;
      }

      const anyCached = getCachedAnalysis(game.id);
      if (anyCached) {
        setDepth(anyCached.depth);
        setAnalyzedGame(anyCached);
        setIsAnalyzing(false);
        setProgress(null);
        setAnalysisError(null);
        return;
      }

      void runAnalysis(game, depth);
    },
    [depth, runAnalysis],
  );

  const handleBackToImporter = useCallback(() => {
    abortRef.current?.abort();
    setIsAnalyzing(false);
    setProgress(null);
    setAnalysisError(null);
    setActiveGame(null);
    setAnalyzedGame(null);
  }, []);

  const handleCancelAnalysis = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleReanalyze = useCallback(
    (nextDepth: AnalysisDepth, force = false) => {
      handleDepthChange(nextDepth);
      if (activeGame) {
        void runAnalysis(activeGame, nextDepth, force);
      }
    },
    [activeGame, handleDepthChange, runAnalysis],
  );

  const handleSaveAiConfig = useCallback((next: AiCoachConfig) => {
    setAiConfig(next);
    saveAiCoachConfig(next);
  }, []);

  const handleSwitchMode = useCallback((nextMode: 'review' | 'play') => {
    abortRef.current?.abort();
    setIsAnalyzing(false);
    setProgress(null);
    setMode(nextMode);
  }, []);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Compact 52px Top Bar */}
      <header className="flex h-[52px] items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4">
        <div className="flex min-w-0 items-center gap-3">
          {mode === 'review' && activeGame && (
            <button
              type="button"
              onClick={handleBackToImporter}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Daftar Game
            </button>
          )}
          <div className="flex items-center gap-2 truncate">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] bg-[var(--board-dark)] ring-1 ring-[var(--board-light)]" />
            <h1 className="text-[16px] font-semibold tracking-tight text-[var(--text-primary)] sm:text-[18px]">
              Local Chess Review
            </h1>
          </div>
          {mode === 'review' && activeGame && (
            <span className="hidden truncate text-xs text-[var(--text-secondary)] md:inline">
              {activeGame.white.username} vs {activeGame.black.username}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Mode Switcher: Review vs Play with Coach */}
          <nav
            aria-label="Mode aplikasi"
            className="flex items-center gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
          >
            <button
              type="button"
              onClick={() => handleSwitchMode('review')}
              className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'review'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              Review
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('play')}
              className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'play'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              Main vs Bot
            </button>
          </nav>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Pengaturan AI Coach"
            title="Pengaturan AI Coach (Opsional)"
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">AI Coach</span>
            {isAiCoachConfigured(aiConfig) && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--move-best)]" />
            )}
          </button>
        </div>
      </header>

      <main>
        {mode === 'play' ? (
          <PlayVsBot
            engine={engineRef.current!}
            onReviewGame={handleSelectGame}
          />
        ) : activeGame ? (
          <ReviewBoard
            game={activeGame}
            analyzedGame={analyzedGame}
            depth={depth}
            isAnalyzing={isAnalyzing}
            progress={progress}
            analysisError={analysisError}
            engine={engineRef.current!}
            aiConfig={aiConfig}
            onCancelAnalysis={handleCancelAnalysis}
            onReanalyze={handleReanalyze}
          />
        ) : (
          <GameImporter
            depth={depth}
            onDepthChange={handleDepthChange}
            onSelectGame={handleSelectGame}
          />
        )}
      </main>

      {settingsOpen && (
        <SettingsModal
          config={aiConfig}
          onSave={handleSaveAiConfig}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
