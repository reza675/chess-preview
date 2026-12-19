import { Chess } from 'chess.js';
import type { GameSummary } from '../types/chess';

interface ChessComRawPlayer {
  username: string;
  rating?: number;
  result: string;
}

interface ChessComRawGame {
  url: string;
  pgn?: string;
  time_control?: string;
  time_class?: string;
  end_time?: number;
  rules?: string;
  white: ChessComRawPlayer;
  black: ChessComRawPlayer;
}

export interface ArchiveMonth {
  url: string;
  label: string; // e.g. "2026-12"
}

function normalizeResult(result: string): 'win' | 'loss' | 'draw' {
  if (result === 'win') return 'win';
  const drawCodes = new Set([
    'agreed',
    'repetition',
    'stalemate',
    'insufficient',
    '50move',
    'timevsinsufficient',
  ]);
  return drawCodes.has(result) ? 'draw' : 'loss';
}

function resultTextFromPlayers(
  whiteRes: string,
  blackRes: string,
): string {
  if (whiteRes === 'win') return '1-0';
  if (blackRes === 'win') return '0-1';
  return '1/2-1/2';
}

/** Deterministic short hash for generating stable cache IDs from manual PGNs. */
function hashString(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}

/** Fetch list of monthly archive URLs for a Chess.com username (newest first). */
export async function fetchArchives(username: string): Promise<ArchiveMonth[]> {
  const clean = username.trim().toLowerCase();
  if (!clean) throw new Error('Masukkan username Chess.com terlebih dahulu.');

  const res = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(clean)}/games/archives`,
  );

  if (res.status === 404) {
    throw new Error(`Username "${username}" tidak ditemukan di Chess.com.`);
  }
  if (!res.ok) {
    throw new Error(`Gagal menghubungi Chess.com API (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as { archives?: string[] };
  const urls = data.archives ?? [];

  return urls
    .slice()
    .reverse()
    .map((url) => {
      const parts = url.split('/');
      const month = parts.pop() ?? '';
      const year = parts.pop() ?? '';
      return { url, label: `${year}-${month}` };
    });
}

/** Fetch standard chess games for a specific archive month URL (newest first). */
export async function fetchMonthGames(
  archiveUrl: string,
  username: string,
): Promise<GameSummary[]> {
  const res = await fetch(archiveUrl);
  if (!res.ok) {
    throw new Error(`Gagal memuat arsip pertandingan (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as { games?: ChessComRawGame[] };
  const rawGames = data.games ?? [];
  const lowerUser = username.trim().toLowerCase();

  const summaries: GameSummary[] = [];

  for (const g of rawGames) {
    // Only standard chess with PGN can be reviewed by standard chess.js/Stockfish
    if ((g.rules && g.rules !== 'chess') || !g.pgn) continue;

    const isWhite = g.white.username.toLowerCase() === lowerUser;
    const isBlack = g.black.username.toLowerCase() === lowerUser;
    const userColor: 'w' | 'b' | undefined = isWhite
      ? 'w'
      : isBlack
        ? 'b'
        : undefined;
    const userOutcome = userColor
      ? normalizeResult(userColor === 'w' ? g.white.result : g.black.result)
      : undefined;

    summaries.push({
      id: g.url || `cc-${hashString(g.pgn)}`,
      pgn: g.pgn,
      url: g.url,
      white: {
        username: g.white.username,
        rating: g.white.rating ?? null,
        result: g.white.result,
      },
      black: {
        username: g.black.username,
        rating: g.black.rating ?? null,
        result: g.black.result,
      },
      timeClass: g.time_class ?? 'standard',
      timeControl: g.time_control ?? '',
      endTime: g.end_time ?? Math.floor(Date.now() / 1000),
      resultText: resultTextFromPlayers(g.white.result, g.black.result),
      userColor,
      userOutcome,
    });
  }

  return summaries.sort((a, b) => b.endTime - a.endTime);
}

/** Validate and parse a manual PGN string into a GameSummary. */
export function parseManualPgn(pgnInput: string): GameSummary {
  const trimmed = pgnInput.trim();
  if (!trimmed) {
    throw new Error('Teks PGN masih kosong. Tempel PGN pertandingan terlebih dahulu.');
  }

  const chess = new Chess();
  try {
    chess.loadPgn(trimmed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Format PGN tidak valid.';
    throw new Error(`PGN tidak valid: ${message}`);
  }

  const history = chess.history();
  if (history.length === 0) {
    throw new Error('PGN tidak berisi langkah catur yang valid.');
  }

  const headers = chess.header();
  const whiteName = headers.White || 'Putih';
  const blackName = headers.Black || 'Hitam';
  const whiteElo = headers.WhiteElo ? parseInt(headers.WhiteElo, 10) : null;
  const blackElo = headers.BlackElo ? parseInt(headers.BlackElo, 10) : null;
  const resultText = headers.Result || '*';

  let endTime = Math.floor(Date.now() / 1000);
  if (headers.UTCDate || headers.Date) {
    const rawDate = (headers.UTCDate || headers.Date || '').replace(/\./g, '-');
    const parsed = Date.parse(rawDate);
    if (!Number.isNaN(parsed)) endTime = Math.floor(parsed / 1000);
  }

  return {
    id: `pgn-${hashString(trimmed)}`,
    pgn: trimmed,
    white: {
      username: whiteName,
      rating: Number.isNaN(whiteElo) ? null : whiteElo,
      result: resultText === '1-0' ? 'win' : resultText === '0-1' ? 'loss' : 'draw',
    },
    black: {
      username: blackName,
      rating: Number.isNaN(blackElo) ? null : blackElo,
      result: resultText === '0-1' ? 'win' : resultText === '1-0' ? 'loss' : 'draw',
    },
    timeClass: headers.TimeControl ? 'custom' : 'pgn',
    timeControl: headers.TimeControl ?? '',
    endTime,
    resultText,
    userColor: 'w',
  };
}

/** Build a GameSummary (with valid PGN) from a completed or resigned local Bot game. */
export function buildBotGameSummary(params: {
  sanMoves: string[];
  playerName: string;
  playerColor: 'w' | 'b';
  botLabel: string;
  botElo: number | null;
  resultText: '1-0' | '0-1' | '1/2-1/2' | '*';
}): GameSummary {
  const { sanMoves, playerName, playerColor, botLabel, botElo, resultText } = params;
  const whiteName = playerColor === 'w' ? playerName : botLabel;
  const blackName = playerColor === 'b' ? playerName : botLabel;
  const whiteElo = playerColor === 'w' ? null : botElo;
  const blackElo = playerColor === 'b' ? null : botElo;

  const now = new Date();
  const dateTag = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, '0')}.${String(now.getUTCDate()).padStart(2, '0')}`;

  const movePairs: string[] = [];
  for (let i = 0; i < sanMoves.length; i += 2) {
    const moveNo = Math.floor(i / 2) + 1;
    const w = sanMoves[i];
    const b = sanMoves[i + 1];
    movePairs.push(b ? `${moveNo}. ${w} ${b}` : `${moveNo}. ${w}`);
  }

  const headers = [
    `[Event "Local Guided Game"]`,
    `[Date "${dateTag}"]`,
    `[White "${whiteName}"]`,
    `[Black "${blackName}"]`,
    ...(whiteElo ? [`[WhiteElo "${whiteElo}"]`] : []),
    ...(blackElo ? [`[BlackElo "${blackElo}"]`] : []),
    `[Result "${resultText}"]`,
  ];
  const pgn = `${headers.join('\n')}\n\n${movePairs.join(' ')} ${resultText}`.trim();

  const userOutcome: 'win' | 'loss' | 'draw' | undefined =
    resultText === '1/2-1/2'
      ? 'draw'
      : (resultText === '1-0' && playerColor === 'w') ||
          (resultText === '0-1' && playerColor === 'b')
        ? 'win'
        : resultText === '*'
          ? undefined
          : 'loss';

  return {
    id: `bot-${Date.now()}-${hashString(pgn)}`,
    pgn,
    white: {
      username: whiteName,
      rating: whiteElo,
      result: resultText === '1-0' ? 'win' : resultText === '0-1' ? 'loss' : 'draw',
    },
    black: {
      username: blackName,
      rating: blackElo,
      result: resultText === '0-1' ? 'win' : resultText === '1-0' ? 'loss' : 'draw',
    },
    timeClass: 'bot',
    timeControl: '',
    endTime: Math.floor(Date.now() / 1000),
    resultText,
    userColor: playerColor,
    userOutcome,
  };
}
