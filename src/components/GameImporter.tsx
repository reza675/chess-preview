import { useEffect, useState } from 'react';
import {
  Clock,
  Database,
  FileText,
  Loader2,
  Search,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import {
  fetchArchives,
  fetchMonthGames,
  parseManualPgn,
  type ArchiveMonth,
} from '../services/chessComApi';
import {
  deleteCachedAnalysis,
  hasCachedAnalysis,
  listCachedAnalyses,
  loadUsername,
  saveUsername,
} from '../services/storage';
import type { AnalysisDepth, AnalyzedGame, GameSummary } from '../types/chess';

interface GameImporterProps {
  depth: AnalysisDepth;
  onDepthChange: (depth: AnalysisDepth) => void;
  onSelectGame: (game: GameSummary, cached?: AnalyzedGame) => void;
}

const DEPTH_OPTIONS: { value: AnalysisDepth; label: string }[] = [
  { value: 12, label: 'Cepat (D12)' },
  { value: 15, label: 'Standar (D15)' },
  { value: 18, label: 'Mendalam (D18)' },
];

function formatShortDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
  });
}

function outcomeAccent(outcome?: 'win' | 'loss' | 'draw'): string {
  if (outcome === 'win') return 'bg-[var(--move-best)]';
  if (outcome === 'loss') return 'bg-[var(--move-blunder)]';
  return 'bg-[var(--text-muted)]';
}

function outcomeLetter(outcome?: 'win' | 'loss' | 'draw'): string {
  if (outcome === 'win') return 'W';
  if (outcome === 'loss') return 'L';
  return 'D';
}

export function GameImporter({
  depth,
  onDepthChange,
  onSelectGame,
}: GameImporterProps) {
  const [tab, setTab] = useState<'chesscom' | 'pgn'>('chesscom');
  const [username, setUsername] = useState(() => loadUsername());
  const [archives, setArchives] = useState<ArchiveMonth[]>([]);
  const [selectedArchive, setSelectedArchive] = useState('');
  const [games, setGames] = useState<GameSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);

  const [pgnText, setPgnText] = useState('');
  const [pgnError, setPgnError] = useState<string | null>(null);

  const [cachedGames, setCachedGames] = useState<AnalyzedGame[]>(() =>
    listCachedAnalyses(),
  );

  // Auto-load saved username on initial visit for instant access
  useEffect(() => {
    const saved = loadUsername();
    if (saved) {
      void loadUserArchives(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadUserArchives(targetUser: string) {
    const clean = targetUser.trim();
    if (!clean) {
      setError('Masukkan username Chess.com terlebih dahulu.');
      return;
    }

    setLoading(true);
    setError(null);
    setInfoNote(null);
    saveUsername(clean);

    try {
      const list = await fetchArchives(clean);
      setArchives(list);
      if (list.length === 0) {
        setGames([]);
        setSelectedArchive('');
        setError(`Tidak ada arsip pertandingan untuk "${clean}".`);
        return;
      }

      // If newest archive is empty (commonly because Chess.com excludes private bot games from PubAPI),
      // fall back to the most recent non-empty archive within the last few months.
      let chosen = list[0];
      let monthGames = await fetchMonthGames(chosen.url, clean);
      const skippedNewest = monthGames.length === 0 ? chosen.label : null;

      if (monthGames.length === 0) {
        for (let i = 1; i < Math.min(list.length, 4); i++) {
          const candidate = list[i];
          const found = await fetchMonthGames(candidate.url, clean);
          if (found.length > 0) {
            chosen = candidate;
            monthGames = found;
            break;
          }
        }
      }

      setSelectedArchive(chosen.url);
      setGames(monthGames);
      if (monthGames.length === 0) {
        setError(
          'Tidak ada game publik pada arsip terbaru. Game lawan Bot bersifat privat di Chess.com API — gunakan tab Paste PGN untuk me-review game Bot.',
        );
      } else if (skippedNewest) {
        setInfoNote(
          `Arsip ${skippedNewest} tidak berisi game publik di Chess.com API (game lawan Bot bersifat privat). Menampilkan ${chosen.label}.`,
        );
      }
    } catch (err) {
      setGames([]);
      setArchives([]);
      setError(err instanceof Error ? err.message : 'Gagal memuat data Chess.com.');
    } finally {
      setLoading(false);
    }
  }

  async function handleArchiveChange(archiveUrl: string) {
    setSelectedArchive(archiveUrl);
    if (!archiveUrl) return;
    setLoading(true);
    setError(null);
    setInfoNote(null);
    try {
      const monthGames = await fetchMonthGames(archiveUrl, username);
      setGames(monthGames);
      if (monthGames.length === 0) {
        setError(
          'Tidak ada game publik di bulan ini (game lawan Bot tidak dikirim oleh Chess.com Public API — gunakan tab Paste PGN).',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat bulan arsip.');
    } finally {
      setLoading(false);
    }
  }

  function handlePgnFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPgnText(reader.result);
        setPgnError(null);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  function handleAnalyzePgn() {
    setPgnError(null);
    try {
      const summary = parseManualPgn(pgnText);
      onSelectGame(summary);
    } catch (err) {
      setPgnError(err instanceof Error ? err.message : 'PGN tidak valid.');
    }
  }

  function handleDeleteCached(item: AnalyzedGame) {
    deleteCachedAnalysis(item.id, item.depth);
    setCachedGames(listCachedAnalyses());
  }

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 py-6 sm:px-6">
      {/* Mode tabs + depth selector */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex items-center gap-1 rounded-[6px] bg-[var(--bg-surface)] p-1 border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setTab('chesscom')}
            className={`flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'chesscom'
                ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Chess.com
          </button>
          <button
            type="button"
            onClick={() => setTab('pgn')}
            className={`flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'pgn'
                ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Paste PGN
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <Zap className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span>Kedalaman:</span>
          <select
            value={depth}
            onChange={(e) => onDepthChange(Number(e.target.value) as AnalysisDepth)}
            className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none cursor-pointer"
          >
            {DEPTH_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {tab === 'chesscom' ? (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadUserArchives(username);
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Username Chess.com (mis. hikaru, magnuscarlsen)"
              aria-label="Username Chess.com"
              className="flex-1 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
            />
            {archives.length > 0 && (
              <select
                value={selectedArchive}
                onChange={(e) => void handleArchiveChange(e.target.value)}
                aria-label="Pilih bulan arsip"
                className="font-mono-tabular rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none cursor-pointer"
              >
                {archives.map((a) => (
                  <option key={a.url} value={a.url}>
                    {a.label}
                  </option>
                ))}
              </select>
            )}
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 cursor-pointer"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Cari Game
            </button>
          </form>

          {error && (
            <div className="rounded-[6px] border border-[var(--move-blunder)]/40 bg-[var(--move-blunder)]/10 px-3 py-2 text-xs text-[var(--text-primary)]">
              {error}
            </div>
          )}

          {infoNote && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              <span>{infoNote}</span>
              <button
                type="button"
                onClick={() => setTab('pgn')}
                className="shrink-0 font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                Buka Paste PGN →
              </button>
            </div>
          )}

          {games.length > 0 && (
            <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
              {games.map((g) => {
                const cachedDepth = hasCachedAnalysis(g.id);
                return (
                  <div
                    key={g.id}
                    className="group relative flex min-h-[56px] items-center justify-between gap-3 pl-3 pr-3 py-2 transition-colors hover:bg-[var(--bg-surface-elevated)]"
                  >
                    <span
                      className={`absolute left-0 top-0 bottom-0 w-1 ${outcomeAccent(g.userOutcome)}`}
                      aria-hidden="true"
                    />

                    <div className="flex min-w-0 flex-1 items-center gap-3 pl-1">
                      <span
                        className={`font-mono-tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[11px] font-bold ${
                          g.userOutcome === 'win'
                            ? 'bg-[var(--move-best)]/15 text-[var(--move-best)]'
                            : g.userOutcome === 'loss'
                              ? 'bg-[var(--move-blunder)]/15 text-[var(--move-blunder)]'
                              : 'bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {outcomeLetter(g.userOutcome)}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                          <span className="truncate font-semibold text-[var(--text-primary)]">
                            {g.white.username}
                          </span>
                          {g.white.rating !== null && (
                            <span className="font-mono-tabular rounded-[3px] bg-[var(--bg-canvas)] px-1 py-0.2 text-[11px] text-[var(--text-secondary)]">
                              {g.white.rating}
                            </span>
                          )}
                          <span className="text-xs text-[var(--text-muted)]">vs</span>
                          <span className="truncate font-semibold text-[var(--text-primary)]">
                            {g.black.username}
                          </span>
                          {g.black.rating !== null && (
                            <span className="font-mono-tabular rounded-[3px] bg-[var(--bg-canvas)] px-1 py-0.2 text-[11px] text-[var(--text-secondary)]">
                              {g.black.rating}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1 capitalize">
                            <Clock className="h-3 w-3 text-[var(--text-muted)]" />
                            {g.timeClass}
                          </span>
                          <span className="text-[var(--text-muted)]">•</span>
                          <span className="font-mono-tabular">
                            {formatShortDate(g.endTime)}
                          </span>
                          <span className="text-[var(--text-muted)]">•</span>
                          <span className="font-mono-tabular">{g.resultText}</span>
                          {cachedDepth && (
                            <>
                              <span className="text-[var(--text-muted)]">•</span>
                              <span className="font-mono-tabular text-[var(--move-best)]">
                                Tersimpan D{cachedDepth}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectGame(g)}
                      className="shrink-0 rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-white cursor-pointer"
                    >
                      Review
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <textarea
            value={pgnText}
            onChange={(e) => {
              setPgnText(e.target.value);
              if (pgnError) setPgnError(null);
            }}
            rows={9}
            placeholder={'[Event "Live Chess"]\n[White "Player1"]\n[Black "Player2"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ...'}
            aria-label="Tempel teks PGN"
            className="font-mono-tabular w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />

          {pgnError && (
            <div className="rounded-[6px] border border-[var(--move-blunder)]/40 bg-[var(--move-blunder)]/10 px-3 py-2 text-xs text-[var(--text-primary)]">
              {pgnError}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              Muat File .pgn
              <input
                type="file"
                accept=".pgn,.txt"
                onChange={handlePgnFileUpload}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={handleAnalyzePgn}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] cursor-pointer"
            >
              Analyze PGN
            </button>
          </div>
        </div>
      )}

      {/* Cached local analyses */}
      {cachedGames.length > 0 && (
        <div className="mt-7">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            <Database className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            Riwayat Analisis Lokal ({cachedGames.length})
          </div>
          <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
            {cachedGames.map((item) => (
              <div
                key={`${item.id}-${item.depth}`}
                className="flex min-h-[52px] items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-[var(--bg-surface-elevated)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {item.game.white.username}{' '}
                    <span className="text-xs text-[var(--text-muted)]">vs</span>{' '}
                    {item.game.black.username}
                  </div>
                  <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span>W {item.whiteSummary.accuracy.toFixed(1)}%</span>
                    <span className="text-[var(--text-muted)]">•</span>
                    <span>B {item.blackSummary.accuracy.toFixed(1)}%</span>
                    <span className="text-[var(--text-muted)]">•</span>
                    <span>Depth {item.depth}</span>
                    <span className="text-[var(--text-muted)]">•</span>
                    <span>{item.moves.length} ply</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectGame(item.game, item)}
                    className="rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-white cursor-pointer"
                  >
                    Buka
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCached(item)}
                    aria-label="Hapus dari cache lokal"
                    title="Hapus dari cache lokal"
                    className="rounded-[4px] p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-canvas)] hover:text-[var(--move-blunder)] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
