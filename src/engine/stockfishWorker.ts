import { parseUciScore } from './math';
import type { EvaluationResult } from '../types/chess';

const STOCKFISH_SCRIPT = 'stockfish/stockfish-17.1-lite-single-03e3232.js';

export interface EvaluateOptions {
  signal?: AbortSignal;
  onUpdate?: (partial: EvaluationResult) => void;
}

export class AbortError extends Error {
  constructor() {
    super('Analisis dibatalkan');
    this.name = 'AbortError';
  }
}

export type BotLevelId = 'beginner' | 'intermediate' | 'club' | 'master' | 'max';

export interface BotPreset {
  id: BotLevelId;
  label: string;
  eloLabel: string;
  skillLevel: number;
  limitStrength: boolean;
  uciElo?: number;
  depth: number;
}

export const BOT_PRESETS: BotPreset[] = [
  {
    id: 'beginner',
    label: 'Pemula',
    eloLabel: '~800',
    skillLevel: 0,
    limitStrength: false,
    depth: 1,
  },
  {
    id: 'intermediate',
    label: 'Menengah',
    eloLabel: '~1200',
    skillLevel: 3,
    limitStrength: false,
    depth: 4,
  },
  {
    id: 'club',
    label: 'Klub',
    eloLabel: '1600',
    skillLevel: 12,
    limitStrength: true,
    uciElo: 1600,
    depth: 8,
  },
  {
    id: 'master',
    label: 'Master',
    eloLabel: '2100',
    skillLevel: 18,
    limitStrength: true,
    uciElo: 2100,
    depth: 11,
  },
  {
    id: 'max',
    label: 'Stockfish Penuh',
    eloLabel: '2800+',
    skillLevel: 20,
    limitStrength: false,
    depth: 14,
  },
];

/**
 * Wraps single-threaded Stockfish WASM running in a dedicated Web Worker.
 * Serializes UCI commands and normalizes all scores to White's perspective.
 */
export class StockfishEngine {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private lineListeners = new Set<(line: string) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private strengthModified = false;

  private spawn(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        const scriptUrl = new URL(
          `${import.meta.env.BASE_URL}${STOCKFISH_SCRIPT}`,
          window.location.href,
        );
        const worker = new Worker(scriptUrl);
        this.worker = worker;

        let uciOk = false;

        const onInitMessage = (line: string) => {
          if (line === 'uciok' && !uciOk) {
            uciOk = true;
            worker.postMessage('isready');
          } else if (line === 'readyok') {
            this.lineListeners.delete(onInitMessage);
            resolve();
          }
        };

        this.lineListeners.add(onInitMessage);

        worker.onmessage = (event: MessageEvent<string>) => {
          const text = typeof event.data === 'string' ? event.data : String(event.data);
          for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) continue;
            for (const listener of this.lineListeners) {
              listener(line);
            }
          }
        };

        worker.onerror = (err) => {
          this.lineListeners.delete(onInitMessage);
          this.readyPromise = null;
          reject(new Error(err.message || 'Gagal memuat Stockfish Web Worker'));
        };

        worker.postMessage('uci');
      } catch (err) {
        this.readyPromise = null;
        reject(err);
      }
    });

    return this.readyPromise;
  }

  async init(): Promise<void> {
    await this.spawn();
  }

  /** Reset engine hash between unrelated games. */
  async newGame(): Promise<void> {
    await this.spawn();
    if (!this.worker) return;
    await this.enqueue(
      () =>
        new Promise<void>((resolve) => {
          const onReady = (line: string) => {
            if (line === 'readyok') {
              this.lineListeners.delete(onReady);
              resolve();
            }
          };
          this.lineListeners.add(onReady);
          this.worker?.postMessage('ucinewgame');
          this.worker?.postMessage('isready');
        }),
    );
  }

  /** Stop any in-flight search immediately. */
  stop(): void {
    this.worker?.postMessage('stop');
  }

  private waitReady(worker: Worker): Promise<void> {
    return new Promise<void>((resolve) => {
      const onReady = (line: string) => {
        if (line === 'readyok') {
          this.lineListeners.delete(onReady);
          resolve();
        }
      };
      this.lineListeners.add(onReady);
      worker.postMessage('isready');
    });
  }

  /** Pick a move at a chosen bot strength, then restore full strength for analysis. */
  pickBotMove(
    fen: string,
    preset: BotPreset,
    signal?: AbortSignal,
  ): Promise<string> {
    return this.enqueue(async () => {
      if (signal?.aborted) throw new AbortError();
      await this.spawn();
      if (signal?.aborted) throw new AbortError();

      const worker = this.worker;
      if (!worker) throw new Error('Stockfish worker tidak aktif.');

      this.strengthModified = true;
      worker.postMessage(
        `setoption name UCI_LimitStrength value ${preset.limitStrength ? 'true' : 'false'}`,
      );
      if (preset.limitStrength && preset.uciElo) {
        worker.postMessage(`setoption name UCI_Elo value ${preset.uciElo}`);
      } else {
        worker.postMessage(`setoption name Skill Level value ${preset.skillLevel}`);
      }
      await this.waitReady(worker);
      if (signal?.aborted) throw new AbortError();

      return new Promise<string>((resolve, reject) => {
        let settled = false;

        const cleanup = () => {
          this.lineListeners.delete(onLine);
          signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          worker.postMessage('stop');
          cleanup();
          reject(new AbortError());
        };

        const onLine = (line: string) => {
          if (line.startsWith('bestmove ')) {
            if (settled) return;
            settled = true;
            cleanup();
            const parts = line.split(/\s+/);
            resolve(parts[1] && parts[1] !== '(none)' ? parts[1] : '');
          }
        };

        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        this.lineListeners.add(onLine);
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go depth ${preset.depth}`);
      });
    });
  }

  /** Evaluate a single FEN position to the requested depth (White-perspective scores). */
  evaluateFen(
    fen: string,
    depth: number,
    options: EvaluateOptions = {},
  ): Promise<EvaluationResult> {
    return this.enqueue(async () => {
      if (options.signal?.aborted) throw new AbortError();
      await this.spawn();
      if (options.signal?.aborted) throw new AbortError();

      const worker = this.worker;
      if (!worker) throw new Error('Stockfish worker tidak aktif.');

      // Always restore full engine strength before analysis/coach evaluation
      if (this.strengthModified) {
        worker.postMessage('setoption name UCI_LimitStrength value false');
        worker.postMessage('setoption name Skill Level value 20');
        await this.waitReady(worker);
        this.strengthModified = false;
        if (options.signal?.aborted) throw new AbortError();
      }

      const sideToMove: 'w' | 'b' = fen.split(' ')[1] === 'b' ? 'b' : 'w';

      return new Promise<EvaluationResult>((resolve, reject) => {
        let bestCp: number | null = 0;
        let bestMate: number | null = null;
        let bestDepth = 0;
        let latestPv: string[] = [];
        let settled = false;

        const cleanup = () => {
          this.lineListeners.delete(onLine);
          options.signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          worker.postMessage('stop');
          cleanup();
          reject(new AbortError());
        };

        const onLine = (line: string) => {
          if (line.startsWith('info ')) {
            // Skip lowerbound/upperbound aspirational lines unless we have no score yet
            const isBound =
              line.includes(' upperbound') || line.includes(' lowerbound');
            const parsed = parseUciScore(line, sideToMove);
            if (parsed && (!isBound || bestDepth === 0)) {
              if (parsed.depth >= bestDepth) {
                bestCp = parsed.cp;
                bestMate = parsed.mate;
                bestDepth = parsed.depth;
                const pvMatch = /\bpv (.+)$/.exec(line);
                if (pvMatch) {
                  latestPv = pvMatch[1]
                    .trim()
                    .split(/\s+/)
                    .filter((m) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m))
                    .slice(0, 6);
                }

                options.onUpdate?.({
                  cp: bestCp,
                  mate: bestMate,
                  bestMove: latestPv[0] ?? '',
                  pv: latestPv,
                  depth: bestDepth,
                });
              }
            }
          } else if (line.startsWith('bestmove ')) {
            if (settled) return;
            settled = true;
            cleanup();
            const parts = line.split(/\s+/);
            const move = parts[1] && parts[1] !== '(none)' ? parts[1] : '';
            resolve({
              cp: bestCp,
              mate: bestMate,
              bestMove: move,
              pv: latestPv,
              depth: bestDepth,
            });
          }
        };

        if (options.signal) {
          options.signal.addEventListener('abort', onAbort, { once: true });
        }

        this.lineListeners.add(onLine);
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage(`go depth ${depth}`);
      });
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  terminate(): void {
    this.lineListeners.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.readyPromise = null;
  }
}
