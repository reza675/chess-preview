import { formatEval } from '../engine/math';
import type { AiCoachConfig, AnalyzedMove } from '../types/chess';

/** Request a concise tactical explanation for a move from an OpenAI-compatible endpoint. */
export async function explainMoveWithAi(
  config: AiCoachConfig,
  move: AnalyzedMove,
): Promise<string> {
  const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const evalBefore = formatEval(move.evalBeforeCp, move.mateBefore);
  const evalAfter = formatEval(move.evalAfterCp, move.mateAfter);
  const side = move.color === 'w' ? 'Putih' : 'Hitam';

  const payload = {
    model: config.model.trim(),
    temperature: 0.3,
    max_tokens: 240,
    messages: [
      {
        role: 'system',
        content:
          'Kamu adalah pelatih catur ringkas berbahasa Indonesia. Jelaskan posisi secara tajam dalam maksimal 3 kalimat pendek: mengapa langkah pemain diklasifikasikan demikian dan apa ide utama langkah terbaik Stockfish.',
      },
      {
        role: 'user',
        content: JSON.stringify({
          fenBefore: move.fenBefore,
          mover: side,
          playedMove: move.san,
          classification: move.classification,
          bestMove: move.bestMoveSan || move.bestMoveUci,
          evalBefore,
          evalAfter,
          winPercentLoss: Number(move.winPercentLoss.toFixed(1)),
        }),
      },
    ],
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `AI Coach gagal (HTTP ${res.status})${errText ? `: ${errText.slice(0, 120)}` : ''}`,
    );
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('AI Coach mengembalikan respons kosong.');
  return text;
}
