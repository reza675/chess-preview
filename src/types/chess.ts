export type MoveClassification =
  | 'brilliant'
  | 'book'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export type AnalysisDepth = 12 | 15 | 18;

export interface AnalyzedMove {
  ply: number; // 1-based half-move number
  san: string; // e.g. "Nf3", "O-O"
  uci: string; // e.g. "g1f3", "e7e8q"
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  color: 'w' | 'b';
  evalBeforeCp: number | null; // White perspective (centipawns)
  evalAfterCp: number | null; // White perspective (centipawns)
  mateBefore: number | null; // White perspective (+N = White mates in N, -N = Black mates in N)
  mateAfter: number | null; // White perspective
  bestMoveUci: string; // Stockfish best move on fenBefore
  bestMoveSan: string; // SAN version of bestMoveUci on fenBefore
  pvBeforeSan?: string[]; // Best continuation from fenBefore (up to 4 plies)
  pvAfterSan?: string[]; // Opponent's strongest reply/refutation from fenAfter (up to 4 plies)
  winPercentBefore: number; // White perspective (0-100)
  winPercentAfter: number; // White perspective (0-100)
  winPercentLoss: number; // Mover's win% drop (>= 0)
  accuracy: number; // Move accuracy (0-100)
  classification: MoveClassification;
}

export interface SideSummary {
  accuracy: number;
  brilliant?: number;
  book: number;
  best: number;
  excellent: number;
  good: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface GamePlayer {
  username: string;
  rating: number | null;
  result: string;
}

export interface GameSummary {
  id: string;
  pgn: string;
  url?: string;
  white: GamePlayer;
  black: GamePlayer;
  timeClass: string;
  timeControl: string;
  endTime: number; // Unix timestamp in seconds
  resultText: string; // e.g. "1-0", "0-1", "1/2-1/2"
  userColor?: 'w' | 'b';
  userOutcome?: 'win' | 'loss' | 'draw';
}

export interface AnalyzedGame {
  id: string;
  depth: AnalysisDepth;
  analyzedAt: number;
  game: GameSummary;
  initialFen: string;
  initialEvalCp: number | null;
  initialMate: number | null;
  initialWinPercent: number;
  moves: AnalyzedMove[];
  whiteSummary: SideSummary;
  blackSummary: SideSummary;
}

export interface EvaluationResult {
  cp: number | null; // Normalized to White perspective
  mate: number | null; // Normalized to White perspective
  bestMove: string;
  pv?: string[]; // Principal variation in UCI format
  depth: number;
}

export interface AiCoachConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}
