import { Chess, type PieceSymbol, type Square } from 'chess.js';
import { formatEval } from './math';
import type { DetectedOpening } from './openings';
import type { AnalyzedMove } from '../types/chess';

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_NAMES_ID: Record<PieceSymbol, string> = {
  p: 'pion',
  n: 'kuda',
  b: 'gajah',
  r: 'benteng',
  q: 'menteri',
  k: 'raja',
};

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5', 'c4', 'c5', 'f4', 'f5']);

export interface MoveExplanation {
  summary: string;
  betterIdea?: string;
  lineLabel?: string;
  lineMoves?: string;
}

function materialBalance(chess: Chess, perspective: 'w' | 'b'): number {
  let score = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      const val = PIECE_VALUES[sq.type];
      score += sq.color === perspective ? val : -val;
    }
  }
  return score;
}

export interface SacrificeInfo {
  piece: PieceSymbol;
  square: string;
  indirect: boolean;
}

/**
 * Inspect whether a move leaves a valuable piece (N/B/R/Q) sacrificed directly
 * on its destination square OR indirectly elsewhere on the board.
 */
function findMaterialSacrifice(
  fenBefore: string,
  uci: string,
): SacrificeInfo | null {
  if (uci.length < 4) return null;

  try {
    const chess = new Chess(fenBefore);
    const moved = chess.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci[4] as PieceSymbol | undefined,
    });
    if (!moved) return null;

    const capturedValue = moved.captured ? PIECE_VALUES[moved.captured] : 0;

    // 1. Direct sacrifice: the piece we just moved can be captured for net material loss >= 2
    const movedValue = PIECE_VALUES[moved.piece];
    if (movedValue >= 3) {
      const oppTakesOnTo = chess
        .moves({ verbose: true })
        .filter((m) => m.to === moved.to && m.captured)
        .sort((a, b) => PIECE_VALUES[a.piece] - PIECE_VALUES[b.piece]);

      if (oppTakesOnTo.length > 0) {
        const cheapest = oppTakesOnTo[0];
        const attackerValue = PIECE_VALUES[cheapest.piece];
        const probe = new Chess(chess.fen());
        probe.move(cheapest);
        const ourRecaptures = probe
          .moves({ verbose: true })
          .filter((m) => m.to === moved.to && m.captured);

        const netLoss =
          ourRecaptures.length === 0
            ? movedValue - capturedValue
            : movedValue - capturedValue - attackerValue;

        if (netLoss >= 2) {
          return { piece: moved.piece, square: moved.to, indirect: false };
        }
      }
    }

    // 2. Indirect sacrifice: moving leaves another N/B/R/Q en prise (bait/counterattack)
    const oppOtherTakes = chess
      .moves({ verbose: true })
      .filter(
        (m) =>
          m.to !== moved.to &&
          m.captured &&
          PIECE_VALUES[m.captured] >= 3,
      )
      .sort(
        (a, b) =>
          PIECE_VALUES[b.captured!] -
          PIECE_VALUES[b.piece] -
          (PIECE_VALUES[a.captured!] - PIECE_VALUES[a.piece]),
      );

    for (const take of oppOtherTakes) {
      const targetPiece = take.captured!;
      const targetValue = PIECE_VALUES[targetPiece];
      const attackerValue = PIECE_VALUES[take.piece];
      const probe = new Chess(chess.fen());
      probe.move(take);
      const ourRecaptures = probe
        .moves({ verbose: true })
        .filter((m) => m.to === take.to && m.captured);

      const oppNetGain =
        ourRecaptures.length === 0
          ? targetValue - capturedValue
          : targetValue - attackerValue - capturedValue;

      if (oppNetGain >= 2) {
        return { piece: targetPiece, square: take.to, indirect: true };
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Detect whether a sound move sacrifices material tactically (Brilliant !!).
 * Matches Chess.com-style rules: allows both direct & indirect sacrifices,
 * including sound non-#1 moves that keep a strong/equal position.
 */
export function isBrilliantSacrifice(
  fenBefore: string,
  uci: string,
  winBeforeMover: number,
  winAfterMover: number,
  mateAfterForMover = false,
): boolean {
  if (uci.length < 4) return false;
  // Must stay at least playable/equal after the sacrifice (never reward blunders)
  if (winAfterMover < 48) return false;
  // Avoid flagging pointless sacrifices when already crushing, unless forcing mate
  if (winBeforeMover >= 95 && !mateAfterForMover) return false;

  return findMaterialSacrifice(fenBefore, uci) !== null;
}

interface SimulatedLine {
  played: string[];
  firstMove: ReturnType<Chess['move']> | null;
  materialDelta: number;
  lostPieces: { piece: PieceSymbol; square: string }[];
  gainedPieces: { piece: PieceSymbol; square: string }[];
  hasPromotion: boolean;
}

function replaySanLine(
  startFen: string,
  sanMoves: string[],
  perspective: 'w' | 'b',
): SimulatedLine {
  const chess = new Chess(startFen);
  const startMat = materialBalance(chess, perspective);
  const played: string[] = [];
  let firstMove: ReturnType<Chess['move']> | null = null;
  const lostPieces: { piece: PieceSymbol; square: string }[] = [];
  const gainedPieces: { piece: PieceSymbol; square: string }[] = [];
  let hasPromotion = false;

  for (const san of sanMoves.slice(0, 4)) {
    try {
      const m = chess.move(san);
      if (!m) break;
      if (!firstMove) firstMove = m;
      played.push(m.san);
      if (m.promotion) hasPromotion = true;
      if (m.captured) {
        if (m.color === perspective) {
          gainedPieces.push({ piece: m.captured, square: m.to });
        } else {
          lostPieces.push({ piece: m.captured, square: m.to });
        }
      }
    } catch {
      break;
    }
  }

  return {
    played,
    firstMove,
    materialDelta: materialBalance(chess, perspective) - startMat,
    lostPieces,
    gainedPieces,
    hasPromotion,
  };
}

/** Find valuable opponent pieces (value >= 3) attacked by the piece on `square`. */
function getAttackedTargets(
  fen: string,
  square: Square,
  attackerColor: 'w' | 'b',
): { piece: PieceSymbol; square: string }[] {
  try {
    const parts = fen.split(' ');
    parts[1] = attackerColor;
    parts[3] = '-';
    const probe = new Chess(parts.join(' '));
    const attacks = probe
      .moves({ square, verbose: true })
      .filter((m) => m.captured && PIECE_VALUES[m.captured] >= 3);

    const seen = new Set<string>();
    const targets: { piece: PieceSymbol; square: string }[] = [];
    for (const m of attacks) {
      if (m.captured && !seen.has(m.to)) {
        seen.add(m.to);
        targets.push({ piece: m.captured, square: m.to });
      }
    }
    return targets.sort((a, b) => PIECE_VALUES[b.piece] - PIECE_VALUES[a.piece]);
  } catch {
    return [];
  }
}

/** Check if the move rescued a valuable piece that was directly attacked before. */
function findSavedPiece(
  fenBefore: string,
  movedFrom: Square,
  movedPiece: PieceSymbol,
  moverColor: 'w' | 'b',
): boolean {
  if (PIECE_VALUES[movedPiece] < 3) return false;
  try {
    const parts = fenBefore.split(' ');
    parts[1] = moverColor === 'w' ? 'b' : 'w';
    parts[3] = '-';
    const probe = new Chess(parts.join(' '));
    return probe
      .moves({ verbose: true })
      .some((m) => m.to === movedFrom && Boolean(m.captured));
  } catch {
    return false;
  }
}

/** Describe the concrete chess purpose of a recommended move (e.g. bestMoveUci on fenBefore). */
export function describeRecommendedIdea(
  fenBefore: string,
  uci: string,
  san: string,
  forHint = false,
): string {
  const lead = forHint ? 'Coba' : 'Seharusnya';
  if (!uci || uci.length < 4) return san ? `${lead} mainkan ${san}.` : '';
  try {
    const chess = new Chess(fenBefore);
    const m = chess.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci[4] as PieceSymbol | undefined,
    });
    if (!m) return `${lead} mainkan ${san}.`;

    const backRank = m.color === 'w' ? '1' : '8';
    if (m.isKingsideCastle() || m.isQueensideCastle()) {
      return `${lead} ${m.san} untuk mengamankan raja lewat rokade.`;
    }
    if (m.promotion) {
      return `${lead} ${m.san} untuk promosi pion menjadi ${PIECE_NAMES_ID[m.promotion]}.`;
    }
    if (m.san.includes('+')) {
      return `${lead} ${m.san} untuk memberi tekanan skak langsung pada raja lawan.`;
    }
    if (m.captured && PIECE_VALUES[m.captured] >= 3) {
      return `${lead} ${m.san} untuk merebut ${PIECE_NAMES_ID[m.captured]} lawan di ${m.to}.`;
    }
    if (m.captured) {
      return `${lead} ${m.san} untuk merebut pion di ${m.to} dan membuka posisi.`;
    }
    if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === backRank) {
      return `${lead} ${m.san} untuk mengembangkan ${PIECE_NAMES_ID[m.piece]} ke petak aktif ${m.to}.`;
    }
    const targets = getAttackedTargets(chess.fen(), m.to as Square, m.color);
    if (targets.length >= 2) {
      return `${lead} ${m.san} untuk menyerang ${PIECE_NAMES_ID[targets[0].piece]} (${targets[0].square}) dan ${PIECE_NAMES_ID[targets[1].piece]} (${targets[1].square}) sekaligus.`;
    }
    if (targets.length === 1) {
      return `${lead} ${m.san} untuk menekan ${PIECE_NAMES_ID[targets[0].piece]} lawan di ${targets[0].square}.`;
    }
    if (m.piece === 'p' && CENTER_SQUARES.has(m.to)) {
      return `${lead} ${m.san} untuk memperkuat kendali di pusat papan (${m.to}).`;
    }
    return forHint
      ? `Saran terbaik: ${m.san} untuk menjaga koordinasi dan tekanan.`
      : `Pilihan terbaik adalah ${m.san} untuk menjaga koordinasi bidak.`;
  } catch {
    return san ? `${lead} mainkan ${san}.` : '';
  }
}

/**
 * Generate a concrete Indonesian tactical/positional explanation for an analyzed move.
 * Works 100% locally (including backward-compatibly on cached games without PV arrays).
 */
export function explainMoveLocally(
  move: AnalyzedMove,
  opening?: DetectedOpening | null,
): MoveExplanation {
  const evalBefore = formatEval(move.evalBeforeCp, move.mateBefore);
  const evalAfter = formatEval(move.evalAfterCp, move.mateAfter);
  const moverWinBefore =
    move.color === 'w' ? move.winPercentBefore : 100 - move.winPercentBefore;
  const moverWinAfter =
    move.color === 'w' ? move.winPercentAfter : 100 - move.winPercentAfter;

  const pvAfter = move.pvAfterSan ?? [];
  const pvBefore = move.pvBeforeSan ?? [];
  const bestSan = move.bestMoveSan || move.bestMoveUci;

  let playedPiece: PieceSymbol = 'p';
  let capturedPiece: PieceSymbol | undefined;
  let promotedPiece: PieceSymbol | undefined;
  let isCastle = false;
  const isCheck = move.san.includes('+') || move.san.includes('#');

  try {
    const pre = new Chess(move.fenBefore);
    const details = pre.move({
      from: move.from as Square,
      to: move.to as Square,
      promotion: move.uci[4] as PieceSymbol | undefined,
    });
    if (details) {
      playedPiece = details.piece;
      capturedPiece = details.captured;
      promotedPiece = details.promotion;
      isCastle = details.isKingsideCastle() || details.isQueensideCastle();
    }
  } catch {
    // Fallback
  }

  // 1. Delivered checkmate
  if (move.mateAfter === 0) {
    return {
      summary: `Skakmat! ${move.san} menutup seluruh jalan keluar raja lawan dan mengakhiri permainan.`,
    };
  }

  const moverSign = move.color === 'w' ? 1 : -1;
  const hadForcedMate =
    move.mateBefore !== null && move.mateBefore * moverSign > 0;
  const hasForcedMateNow =
    move.mateAfter !== null && move.mateAfter * moverSign > 0;
  const allowsOpponentMate =
    move.mateAfter !== null && move.mateAfter * moverSign < 0;
  const alreadyGettingMated =
    move.mateBefore !== null && move.mateBefore * moverSign < 0;

  // 2. Mate-related explanations
  if (allowsOpponentMate && !alreadyGettingMated && move.mateAfter !== null) {
    const mateIn = Math.abs(move.mateAfter);
    return {
      summary: `Blunder fatal — ${move.san} membuka jalan skakmat paksa dalam ${mateIn} langkah bagi lawan.`,
      betterIdea: bestSan
        ? describeRecommendedIdea(move.fenBefore, move.bestMoveUci, bestSan)
        : undefined,
      lineLabel: pvAfter.length > 0 ? 'Jalur skakmat lawan' : undefined,
      lineMoves: pvAfter.length > 0 ? pvAfter.join(' ') : undefined,
    };
  }

  if (hadForcedMate && !hasForcedMateNow && move.mateBefore !== null) {
    const mateIn = Math.abs(move.mateBefore);
    return {
      summary: `Melewatkan skakmat paksa dalam ${mateIn} langkah!`,
      betterIdea: bestSan
        ? `Jalur kemenangannya dimulai dengan ${bestSan}.`
        : undefined,
      lineLabel: pvBefore.length > 0 ? 'Jalur skakmat' : undefined,
      lineMoves: pvBefore.length > 0 ? pvBefore.join(' ') : undefined,
    };
  }

  if (hasForcedMateNow && move.mateAfter !== null) {
    const mateIn = Math.abs(move.mateAfter);
    const prefix =
      move.classification === 'brilliant'
        ? `Pengorbanan brilian! ${move.san} `
        : `${move.san} `;
    return {
      summary: `${prefix}memaksa skakmat dalam ${mateIn} langkah.`,
      lineLabel: pvAfter.length > 0 ? 'Kelanjutan' : undefined,
      lineMoves: pvAfter.length > 0 ? pvAfter.join(' ') : undefined,
    };
  }

  // 3. Brilliant move
  if (move.classification === 'brilliant') {
    const sac = findMaterialSacrifice(move.fenBefore, move.uci);
    const detail = sac?.indirect
      ? `sengaja membiarkan ${PIECE_NAMES_ID[sac.piece]} di ${sac.square} sebagai umpan untuk merebut inisiatif`
      : `berani menawarkan ${PIECE_NAMES_ID[sac?.piece ?? playedPiece]} di ${sac?.square ?? move.to} untuk menghancurkan pertahanan lawan dan merebut inisiatif`;
    return {
      summary: `Pengorbanan brilian! ${move.san} ${detail}.`,
      lineLabel: pvAfter.length > 0 ? 'Kelanjutan engine' : undefined,
      lineMoves: pvAfter.length > 0 ? pvAfter.join(' ') : undefined,
    };
  }

  // 4. Book move (now naming the exact detected opening!)
  if (move.classification === 'book') {
    const openingTag = opening
      ? `${opening.name}${opening.eco ? ` (${opening.eco})` : ''}`
      : 'pembukaan standar';
    const backRank = move.color === 'w' ? '1' : '8';
    let detail = 'menjaga struktur solid di awal permainan.';
    if (isCastle) {
      detail = 'mengamankan raja dan menghubungkan benteng.';
    } else if ((playedPiece === 'n' || playedPiece === 'b') && move.from[1] === backRank) {
      detail = `mengembangkan ${PIECE_NAMES_ID[playedPiece]} ke petak aktif ${move.to}.`;
    } else if (playedPiece === 'p' && CENTER_SQUARES.has(move.to)) {
      detail = `menguasai pusat papan lewat petak ${move.to}.`;
    }
    return {
      summary: `Teori ${openingTag} — ${detail}`,
    };
  }

  // 5. Errors: Inaccuracy, Mistake, Blunder
  if (
    move.classification === 'blunder' ||
    move.classification === 'mistake' ||
    move.classification === 'inaccuracy'
  ) {
    const afterSim =
      pvAfter.length > 0
        ? replaySanLine(move.fenAfter, pvAfter, move.color)
        : null;
    const beforeSim =
      pvBefore.length > 0
        ? replaySanLine(move.fenBefore, pvBefore, move.color)
        : null;
    const betterIdea = bestSan
      ? describeRecommendedIdea(move.fenBefore, move.bestMoveUci, bestSan)
      : undefined;

    // 5a. Opponent immediately captures the piece we just moved to move.to
    if (
      afterSim?.firstMove &&
      afterSim.firstMove.captured &&
      afterSim.firstMove.to === move.to &&
      afterSim.materialDelta <= -2
    ) {
      const verb =
        capturedPiece && PIECE_VALUES[capturedPiece] < PIECE_VALUES[playedPiece]
          ? `menukar ${PIECE_NAMES_ID[playedPiece]} secara merugikan dengan ${PIECE_NAMES_ID[capturedPiece]} lawan`
          : `menaruh ${PIECE_NAMES_ID[playedPiece]} di ${move.to} tanpa perlindungan cukup`;
      return {
        summary: `${move.san} ${verb} — lawan langsung memakannya lewat ${afterSim.firstMove.san}.`,
        betterIdea,
        lineLabel: 'Hukuman lawan',
        lineMoves: afterSim.played.join(' '),
      };
    }

    // 5b. Opponent immediately captures ANOTHER hanging piece of ours
    if (
      afterSim?.firstMove &&
      afterSim.firstMove.captured &&
      afterSim.materialDelta <= -2
    ) {
      const lostPiece = PIECE_NAMES_ID[afterSim.firstMove.captured];
      return {
        summary: `${move.san} membiarkan ${lostPiece} di ${afterSim.firstMove.to} tidak terjaga — lawan langsung merebutnya lewat ${afterSim.firstMove.san}.`,
        betterIdea,
        lineLabel: 'Hukuman lawan',
        lineMoves: afterSim.played.join(' '),
      };
    }

    // 5c. Opponent's immediate reply is a Fork / Double Attack (Garpu)
    if (afterSim?.firstMove) {
      try {
        const afterReply = new Chess(move.fenAfter);
        const reply = afterReply.move(afterSim.firstMove.san);
        if (reply) {
          const oppColor = move.color === 'w' ? 'b' : 'w';
          const forkTargets = getAttackedTargets(
            afterReply.fen(),
            reply.to as Square,
            oppColor,
          );
          if (forkTargets.length >= 2) {
            const t1 = `${PIECE_NAMES_ID[forkTargets[0].piece]} (${forkTargets[0].square})`;
            const t2 = `${PIECE_NAMES_ID[forkTargets[1].piece]} (${forkTargets[1].square})`;
            return {
              summary: `${move.san} membuka peluang garpu (fork) lawan lewat ${reply.san} yang mengancam ${t1} dan ${t2} sekaligus.`,
              betterIdea,
              lineLabel: 'Hukuman lawan',
              lineMoves: afterSim.played.join(' '),
            };
          }
          if (reply.san.includes('+') && forkTargets.length >= 1) {
            const t1 = `${PIECE_NAMES_ID[forkTargets[0].piece]} di ${forkTargets[0].square}`;
            return {
              summary: `${move.san} terkena garpu skak lewat ${reply.san} yang menyerang raja sekaligus ${t1}.`,
              betterIdea,
              lineLabel: 'Hukuman lawan',
              lineMoves: afterSim.played.join(' '),
            };
          }
        }
      } catch {
        // Ignore
      }
    }

    // 5d. Opponent promotes a pawn in the refutation
    if (afterSim?.hasPromotion) {
      return {
        summary: `${move.san} gagal menghentikan pion bebas lawan yang segera promosi.`,
        betterIdea,
        lineLabel: 'Hukuman lawan',
        lineMoves: afterSim.played.join(' '),
      };
    }

    // 5e. Refutation line wins material tactically (naming the highest lost piece)
    if (afterSim && afterSim.materialDelta <= -2) {
      const biggestLost = afterSim.lostPieces
        .slice()
        .sort((a, b) => PIECE_VALUES[b.piece] - PIECE_VALUES[a.piece])[0];
      const lostText = biggestLost
        ? `kehilangan ${PIECE_NAMES_ID[biggestLost.piece]} (~${Math.abs(afterSim.materialDelta)} poin materi)`
        : `kalah ~${Math.abs(afterSim.materialDelta)} poin materi`;
      return {
        summary: `${move.san} membuat posisi ${lostText} setelah balasan taktis lawan.`,
        betterIdea,
        lineLabel: 'Hukuman lawan',
        lineMoves: afterSim.played.join(' '),
      };
    }

    // 5f. Opponent punishes with a sharp check that drops eval steeply
    if (
      afterSim?.firstMove &&
      afterSim.firstMove.san.includes('+') &&
      move.winPercentLoss >= 10
    ) {
      return {
        summary: `${move.san} melemahkan keamanan raja — lawan langsung merebut inisiatif dengan skak ${afterSim.firstMove.san}.`,
        betterIdea,
        lineLabel: 'Hukuman lawan',
        lineMoves: afterSim.played.join(' '),
      };
    }

    // 5g. Fallback check for hanging piece when PV wasn't saved (old cache)
    if (!afterSim) {
      try {
        const post = new Chess(move.fenAfter);
        const directTakes = post
          .moves({ verbose: true })
          .filter(
            (m) =>
              m.to === move.to &&
              m.captured &&
              PIECE_VALUES[m.captured] >= 3 &&
              PIECE_VALUES[m.piece] <= PIECE_VALUES[m.captured],
          )
          .sort((a, b) => PIECE_VALUES[a.piece] - PIECE_VALUES[b.piece]);
        const directTake = directTakes[0];
        if (directTake) {
          return {
            summary: `${move.san} menaruh ${PIECE_NAMES_ID[playedPiece]} di ${move.to} dalam posisi terancam (${directTake.san}).`,
            betterIdea,
          };
        }
      } catch {
        // Ignore
      }
    }

    // 5h. Missed a concrete tactical win on fenBefore (naming what piece could be won)
    if (beforeSim && beforeSim.materialDelta >= 2) {
      const biggestGain = beforeSim.gainedPieces
        .slice()
        .sort((a, b) => PIECE_VALUES[b.piece] - PIECE_VALUES[a.piece])[0];
      const gainText = biggestGain
        ? `merebut ${PIECE_NAMES_ID[biggestGain.piece]} di ${biggestGain.square}`
        : `memenangkan ~${beforeSim.materialDelta} poin materi`;
      return {
        summary: `Melewatkan peluang taktis untuk ${gainText} lewat ${bestSan}.`,
        lineLabel: 'Jalur terbaik',
        lineMoves: beforeSim.played.join(' '),
      };
    }

    // 5i. Positional / tempo / structure drop with concrete recommended reason
    const swing =
      moverWinBefore >= 70 && moverWinAfter <= 56
        ? `Melepaskan keunggulan besar (${evalBefore} → ${evalAfter}).`
        : moverWinBefore >= 45 && moverWinAfter <= 28
          ? `Membuat posisi yang semula imbang menjadi tertekan (${evalBefore} → ${evalAfter}).`
          : `Langkah pasif yang melemahkan posisi (${evalBefore} → ${evalAfter}).`;

    return {
      summary: swing,
      betterIdea,
      lineLabel:
        pvAfter.length > 0
          ? 'Balasan terkuat lawan'
          : pvBefore.length > 0
            ? 'Jalur terbaik'
            : undefined,
      lineMoves:
        pvAfter.length > 0
          ? pvAfter.join(' ')
          : pvBefore.length > 0
            ? pvBefore.join(' ')
            : undefined,
    };
  }

  // 6. Positive moves: Best, Excellent, Good — concrete board-grounded reasons!
  const backRank = move.color === 'w' ? '1' : '8';
  const attackedTargets = getAttackedTargets(
    move.fenAfter,
    move.to as Square,
    move.color,
  );
  const altHint =
    move.classification !== 'best' && bestSan && bestSan !== move.san
      ? `Alternatif utama engine: ${bestSan}.`
      : undefined;

  if (isCastle) {
    return {
      summary: `Mengamankan raja lewat rokade sambil mengaktifkan benteng ke jalur tengah.`,
      betterIdea: altHint,
    };
  }

  if (promotedPiece) {
    return {
      summary: `Promosi pion menjadi ${PIECE_NAMES_ID[promotedPiece]} — langsung mendominasi permainan.`,
    };
  }

  if (attackedTargets.length >= 2) {
    const t1 = `${PIECE_NAMES_ID[attackedTargets[0].piece]} (${attackedTargets[0].square})`;
    const t2 = `${PIECE_NAMES_ID[attackedTargets[1].piece]} (${attackedTargets[1].square})`;
    return {
      summary: `Serangan ganda! ${move.san} mengancam ${t1} dan ${t2} sekaligus.`,
      betterIdea: altHint,
    };
  }

  if (capturedPiece && PIECE_VALUES[capturedPiece] >= 3) {
    return {
      summary: `Menangkap ${PIECE_NAMES_ID[capturedPiece]} lawan di ${move.to} dengan bersih.`,
      betterIdea: altHint,
    };
  }

  if (findSavedPiece(move.fenBefore, move.from as Square, playedPiece, move.color)) {
    return {
      summary: `Menyelamatkan ${PIECE_NAMES_ID[playedPiece]} dari ancaman ke petak aman ${move.to}.`,
      betterIdea: altHint,
    };
  }

  if (isCheck) {
    return {
      summary: `Skak tajam dengan ${move.san} yang membatasi ruang gerak raja lawan.`,
      betterIdea: altHint,
    };
  }

  // Opening/middlegame minor piece development (e.g. 4. Bd3 in London System!)
  if ((playedPiece === 'n' || playedPiece === 'b') && move.from[1] === backRank) {
    const targetPhrase =
      attackedTargets.length === 1
        ? ` sambil menekan ${PIECE_NAMES_ID[attackedTargets[0].piece]} lawan di ${attackedTargets[0].square}`
        : move.ply <= 14
          ? ' dan menyiapkan rokade'
          : '';
    return {
      summary: `Mengembangkan ${PIECE_NAMES_ID[playedPiece]} ke petak aktif ${move.to}${targetPhrase}.`,
      betterIdea: altHint,
    };
  }

  if (attackedTargets.length === 1) {
    return {
      summary: `Langkah aktif — ${move.san} menekan ${PIECE_NAMES_ID[attackedTargets[0].piece]} lawan di ${attackedTargets[0].square}.`,
      betterIdea: altHint,
    };
  }

  if (playedPiece === 'p' && CENTER_SQUARES.has(move.to)) {
    return {
      summary: `Menguasai petak pusat ${move.to} dan memperluas ruang gerak bidak.`,
      betterIdea: altHint,
    };
  }

  if (capturedPiece === 'p') {
    return {
      summary: `Merebut pion di ${move.to} untuk membuka jalur serangan.`,
      betterIdea: altHint,
    };
  }

  if (move.classification === 'best') {
    return {
      summary: `Pilihan terbaik Stockfish — menjaga koordinasi bidak dan tekanan di posisi ini.`,
    };
  }

  if (move.classification === 'excellent') {
    return {
      summary: `Langkah sangat akurat untuk memperbaiki koordinasi ${PIECE_NAMES_ID[playedPiece]} di ${move.to}.`,
      betterIdea: altHint,
    };
  }

  return {
    summary: `Langkah solid yang menjaga stabilitas posisi.`,
    betterIdea: altHint,
  };
}
