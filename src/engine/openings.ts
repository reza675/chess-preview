import type { ParsedPly } from './analyzer';

export interface DetectedOpening {
  eco: string;
  name: string;
  matchedPlies: number;
}

interface OpeningEntry {
  eco: string;
  name: string;
  moves: string; // Space-separated SAN prefix
}

// Curated standard ECO opening book covering major classical, hypermodern, and popular club lines.
// Ordered lookup picks the deepest matching prefix so specific variations beat broad families.
const OPENING_BOOK: OpeningEntry[] = [
  // 1. e4 openings
  { eco: 'B00', name: "King's Pawn Opening", moves: 'e4' },
  { eco: 'C20', name: "King's Pawn Game", moves: 'e4 e5' },
  { eco: 'C21', name: 'Center Game', moves: 'e4 e5 d4' },
  { eco: 'C23', name: "Bishop's Opening", moves: 'e4 e5 Bc4' },
  { eco: 'C20', name: 'Wayward Queen Attack', moves: 'e4 e5 Qh5' },
  { eco: 'C25', name: 'Vienna Game', moves: 'e4 e5 Nc3' },
  { eco: 'C29', name: 'Vienna Gambit', moves: 'e4 e5 Nc3 Nf6 f4' },
  { eco: 'C30', name: "King's Gambit", moves: 'e4 e5 f4' },
  { eco: 'C33', name: "King's Gambit Accepted", moves: 'e4 e5 f4 exf4' },
  { eco: 'C30', name: "King's Gambit Declined", moves: 'e4 e5 f4 Bc5' },
  { eco: 'C40', name: "King's Knight Opening", moves: 'e4 e5 Nf3' },
  { eco: 'C41', name: 'Philidor Defense', moves: 'e4 e5 Nf3 d6' },
  { eco: 'C42', name: "Petrov's Defense", moves: 'e4 e5 Nf3 Nf6' },
  { eco: 'C44', name: 'Scotch Game', moves: 'e4 e5 Nf3 Nc6 d4' },
  { eco: 'C45', name: 'Scotch Game', moves: 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4' },
  { eco: 'C46', name: 'Three Knights Opening', moves: 'e4 e5 Nf3 Nc6 Nc3' },
  { eco: 'C47', name: 'Four Knights Game', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6' },
  { eco: 'C48', name: 'Four Knights: Spanish', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5' },
  { eco: 'C47', name: 'Four Knights: Scotch', moves: 'e4 e5 Nf3 Nc6 Nc3 Nf6 d4' },
  { eco: 'C50', name: 'Italian Game', moves: 'e4 e5 Nf3 Nc6 Bc4' },
  { eco: 'C53', name: 'Italian Game: Giuoco Piano', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5' },
  { eco: 'C54', name: 'Italian Game: Giuoco Pianissimo', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3' },
  { eco: 'C51', name: 'Evans Gambit', moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4' },
  { eco: 'C55', name: 'Italian Game: Two Knights Defense', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6' },
  { eco: 'C57', name: 'Italian Game: Fried Liver Attack', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7' },
  { eco: 'C57', name: 'Italian Game: Knight Attack', moves: 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5' },
  { eco: 'C60', name: 'Ruy Lopez', moves: 'e4 e5 Nf3 Nc6 Bb5' },
  { eco: 'C65', name: 'Ruy Lopez: Berlin Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 Nf6' },
  { eco: 'C70', name: 'Ruy Lopez: Morphy Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 a6' },
  { eco: 'C68', name: 'Ruy Lopez: Exchange Variation', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6' },
  { eco: 'C78', name: 'Ruy Lopez: Closed', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O' },
  { eco: 'C84', name: 'Ruy Lopez: Closed Defense', moves: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7' },

  // Semi-open 1. e4 responses
  { eco: 'B01', name: 'Scandinavian Defense', moves: 'e4 d5' },
  { eco: 'B01', name: 'Scandinavian Defense: Main Line', moves: 'e4 d5 exd5 Qxd5' },
  { eco: 'B01', name: 'Scandinavian Defense: Modern', moves: 'e4 d5 exd5 Nf6' },
  { eco: 'B02', name: "Alekhine's Defense", moves: 'e4 Nf6' },
  { eco: 'B06', name: 'Modern Defense', moves: 'e4 g6' },
  { eco: 'B07', name: 'Pirc Defense', moves: 'e4 d6 d4 Nf6' },
  { eco: 'B07', name: 'Pirc Defense', moves: 'e4 d6' },
  { eco: 'B10', name: 'Caro-Kann Defense', moves: 'e4 c6' },
  { eco: 'B12', name: 'Caro-Kann Defense', moves: 'e4 c6 d4 d5' },
  { eco: 'B12', name: 'Caro-Kann: Advance Variation', moves: 'e4 c6 d4 d5 e5' },
  { eco: 'B13', name: 'Caro-Kann: Exchange Variation', moves: 'e4 c6 d4 d5 exd5 cxd5' },
  { eco: 'B18', name: 'Caro-Kann: Classical Variation', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5' },
  { eco: 'B15', name: 'Caro-Kann: Tartakower / Two Knights', moves: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6' },
  { eco: 'C00', name: 'French Defense', moves: 'e4 e6' },
  { eco: 'C00', name: 'French Defense', moves: 'e4 e6 d4 d5' },
  { eco: 'C01', name: 'French Defense: Exchange Variation', moves: 'e4 e6 d4 d5 exd5 exd5' },
  { eco: 'C02', name: 'French Defense: Advance Variation', moves: 'e4 e6 d4 d5 e5' },
  { eco: 'C03', name: 'French Defense: Tarrasch Variation', moves: 'e4 e6 d4 d5 Nd2' },
  { eco: 'C10', name: 'French Defense: Classical / Rubinstein', moves: 'e4 e6 d4 d5 Nc3' },
  { eco: 'C15', name: 'French Defense: Winawer Variation', moves: 'e4 e6 d4 d5 Nc3 Bb4' },
  { eco: 'C11', name: 'French Defense: Classical', moves: 'e4 e6 d4 d5 Nc3 Nf6' },
  { eco: 'B20', name: 'Sicilian Defense', moves: 'e4 c5' },
  { eco: 'B22', name: 'Sicilian Defense: Alapin Variation', moves: 'e4 c5 c3' },
  { eco: 'B23', name: 'Sicilian Defense: Closed', moves: 'e4 c5 Nc3' },
  { eco: 'B21', name: 'Sicilian Defense: Smith-Morra Gambit', moves: 'e4 c5 d4 cxd4 c3' },
  { eco: 'B30', name: 'Sicilian Defense: Rossolimo', moves: 'e4 c5 Nf3 Nc6 Bb5' },
  { eco: 'B32', name: 'Sicilian Defense: Open', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4' },
  { eco: 'B33', name: 'Sicilian Defense: Sveshnikov', moves: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5' },
  { eco: 'B40', name: 'Sicilian Defense: French / Kan', moves: 'e4 c5 Nf3 e6' },
  { eco: 'B50', name: 'Sicilian Defense', moves: 'e4 c5 Nf3 d6' },
  { eco: 'B54', name: 'Sicilian Defense: Open', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4' },
  { eco: 'B70', name: 'Sicilian Defense: Dragon Variation', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6' },
  { eco: 'B90', name: 'Sicilian Defense: Najdorf Variation', moves: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6' },

  // 1. d4 openings (including London System & move orders)
  { eco: 'A40', name: "Queen's Pawn Opening", moves: 'd4' },
  { eco: 'D00', name: "Queen's Pawn Game", moves: 'd4 d5' },
  { eco: 'D00', name: 'London System', moves: 'd4 d5 Bf4' },
  { eco: 'D02', name: 'London System', moves: 'd4 d5 Nf3 Nf6 Bf4' },
  { eco: 'A45', name: 'London System', moves: 'd4 Nf6 Bf4' },
  { eco: 'A48', name: 'London System', moves: 'd4 Nf6 Nf3 g6 Bf4' },
  { eco: 'D02', name: 'London System', moves: 'd4 Nf6 Nf3 d5 Bf4' },
  { eco: 'A46', name: 'London System', moves: 'd4 Nf6 Nf3 e6 Bf4' },
  { eco: 'D00', name: 'Jobava London System', moves: 'd4 d5 Nc3 Nf6 Bf4' },
  { eco: 'D00', name: 'Jobava London System', moves: 'd4 d5 Bf4 Nf6 Nc3' },
  { eco: 'D00', name: 'Blackmar-Diemer Gambit', moves: 'd4 d5 e4' },
  { eco: 'D05', name: 'Colle System', moves: 'd4 d5 Nf3 Nf6 e3 e6 Bd3' },
  { eco: 'A45', name: 'Trompowsky Attack', moves: 'd4 Nf6 Bg5' },
  { eco: 'D06', name: "Queen's Gambit", moves: 'd4 d5 c4' },
  { eco: 'D20', name: "Queen's Gambit Accepted", moves: 'd4 d5 c4 dxc4' },
  { eco: 'D30', name: "Queen's Gambit Declined", moves: 'd4 d5 c4 e6' },
  { eco: 'D35', name: "Queen's Gambit Declined: Exchange", moves: 'd4 d5 c4 e6 Nc3 Nf6 cxd5 exd5' },
  { eco: 'D10', name: 'Slav Defense', moves: 'd4 d5 c4 c6' },
  { eco: 'D43', name: 'Semi-Slav Defense', moves: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6' },
  { eco: 'E00', name: 'Catalan Opening', moves: 'd4 Nf6 c4 e6 g3' },
  { eco: 'E01', name: 'Catalan Opening', moves: 'd4 Nf6 c4 e6 g3 d5 Bg2' },
  { eco: 'E20', name: 'Nimzo-Indian Defense', moves: 'd4 Nf6 c4 e6 Nc3 Bb4' },
  { eco: 'E12', name: "Queen's Indian Defense", moves: 'd4 Nf6 c4 e6 Nf3 b6' },
  { eco: 'E60', name: "King's Indian Defense", moves: 'd4 Nf6 c4 g6' },
  { eco: 'E61', name: "King's Indian Defense", moves: 'd4 Nf6 c4 g6 Nc3 Bg7' },
  { eco: 'D80', name: 'Grünfeld Defense', moves: 'd4 Nf6 c4 g6 Nc3 d5' },
  { eco: 'A60', name: 'Benoni Defense', moves: 'd4 Nf6 c4 c5 d5' },
  { eco: 'A57', name: 'Benko Gambit', moves: 'd4 Nf6 c4 c5 d5 b5' },
  { eco: 'A80', name: 'Dutch Defense', moves: 'd4 f5' },

  // Flank openings
  { eco: 'A10', name: 'English Opening', moves: 'c4' },
  { eco: 'A20', name: 'English Opening: Reversed Sicilian', moves: 'c4 e5' },
  { eco: 'A30', name: 'English Opening: Symmetrical', moves: 'c4 c5' },
  { eco: 'A04', name: 'Réti Opening', moves: 'Nf3' },
  { eco: 'A09', name: 'Réti Opening', moves: 'Nf3 d5 c4' },
  { eco: 'A07', name: "King's Indian Attack", moves: 'Nf3 d5 g3' },
  { eco: 'A02', name: "Bird's Opening", moves: 'f4' },
  { eco: 'A01', name: "Nimzowitsch-Larsen Attack", moves: 'b3' },
];

function extractOpeningFromPgn(pgn: string): DetectedOpening | null {
  const ecoMatch = /\[ECO\s+"([^"]+)"\]/.exec(pgn);
  const openingMatch = /\[Opening\s+"([^"]+)"\]/.exec(pgn);
  const ecoUrlMatch = /\[ECOUrl\s+"https?:\/\/[^"]+\/openings\/([^"]+)"\]/.exec(pgn);

  const eco = ecoMatch?.[1] ?? '';
  if (openingMatch?.[1]) {
    return { eco, name: openingMatch[1], matchedPlies: 0 };
  }
  if (ecoUrlMatch?.[1]) {
    // Convert Chess.com ECOUrl slug like "London-System-2...e6-3.e3" into "London System"
    const slug = ecoUrlMatch[1].replace(/-\d+\.{1,3}.*$/, '');
    const readable = slug.replace(/-/g, ' ').trim();
    if (readable) {
      return { eco, name: readable, matchedPlies: 0 };
    }
  }
  return null;
}

/**
 * Identify the chess opening name & ECO code for a game using the deepest
 * matching SAN prefix in our curated book, falling back to PGN headers if present.
 */
export function detectOpening(
  plies: ParsedPly[],
  pgn = '',
): DetectedOpening | null {
  const gameSans = plies.slice(0, 14).map((p) => p.san);
  let best: DetectedOpening | null = null;

  for (const entry of OPENING_BOOK) {
    const seq = entry.moves.split(' ');
    if (seq.length > gameSans.length) continue;

    let matches = true;
    for (let i = 0; i < seq.length; i++) {
      if (gameSans[i] !== seq[i]) {
        matches = false;
        break;
      }
    }

    if (matches && (!best || seq.length > best.matchedPlies)) {
      best = {
        eco: entry.eco,
        name: entry.name,
        matchedPlies: seq.length,
      };
    }
  }

  // Prefer PGN's explicit opening name if our book only matched a 1-move generic family
  if (!best || best.matchedPlies <= 1) {
    const fromPgn = extractOpeningFromPgn(pgn);
    if (fromPgn) {
      return {
        eco: fromPgn.eco || best?.eco || '',
        name: fromPgn.name,
        matchedPlies: best?.matchedPlies ?? 0,
      };
    }
  }

  return best;
}
