import type { AiCoachConfig, AnalysisDepth, AnalyzedGame } from '../types/chess';

const USERNAME_KEY = 'lcr:username';
const DEPTH_KEY = 'lcr:depth';
const AI_COACH_KEY = 'lcr:ai-coach';
const CACHE_INDEX_KEY = 'lcr:cache-index';
const CACHE_PREFIX = 'lcr:game:';
const MAX_CACHED_GAMES = 40;

function cacheKey(gameId: string, depth: AnalysisDepth): string {
  return `${CACHE_PREFIX}${gameId}:d${depth}`;
}

export function loadUsername(): string {
  try {
    return localStorage.getItem(USERNAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveUsername(username: string): void {
  try {
    localStorage.setItem(USERNAME_KEY, username.trim());
  } catch {
    // Ignore storage unavailability
  }
}

export function loadDefaultDepth(): AnalysisDepth {
  try {
    const raw = Number(localStorage.getItem(DEPTH_KEY));
    if (raw === 12 || raw === 15 || raw === 18) return raw;
  } catch {
    // Ignore
  }
  return 12;
}

export function saveDefaultDepth(depth: AnalysisDepth): void {
  try {
    localStorage.setItem(DEPTH_KEY, String(depth));
  } catch {
    // Ignore
  }
}

export function loadAiCoachConfig(): AiCoachConfig {
  try {
    const raw = localStorage.getItem(AI_COACH_KEY);
    if (!raw) return { baseUrl: '', apiKey: '', model: '' };
    const parsed = JSON.parse(raw) as Partial<AiCoachConfig>;
    return {
      baseUrl: parsed.baseUrl ?? '',
      apiKey: parsed.apiKey ?? '',
      model: parsed.model ?? '',
    };
  } catch {
    return { baseUrl: '', apiKey: '', model: '' };
  }
}

export function saveAiCoachConfig(config: AiCoachConfig): void {
  try {
    localStorage.setItem(AI_COACH_KEY, JSON.stringify(config));
  } catch {
    // Ignore
  }
}

export function isAiCoachConfigured(config: AiCoachConfig): boolean {
  return Boolean(
    config.baseUrl.trim() && config.apiKey.trim() && config.model.trim(),
  );
}

function readCacheIndex(): string[] {
  try {
    const raw = localStorage.getItem(CACHE_INDEX_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function writeCacheIndex(keys: string[]): void {
  try {
    localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(keys));
  } catch {
    // Ignore
  }
}

export function getCachedAnalysis(
  gameId: string,
  depth?: AnalysisDepth,
): AnalyzedGame | null {
  try {
    if (depth) {
      const raw = localStorage.getItem(cacheKey(gameId, depth));
      if (raw) return JSON.parse(raw) as AnalyzedGame;
      return null;
    }
    // Check highest depth first when opening a previously analyzed game
    for (const d of [18, 15, 12] as const) {
      const raw = localStorage.getItem(cacheKey(gameId, d));
      if (raw) return JSON.parse(raw) as AnalyzedGame;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasCachedAnalysis(gameId: string): AnalysisDepth | null {
  try {
    for (const d of [18, 15, 12] as const) {
      if (localStorage.getItem(cacheKey(gameId, d)) !== null) return d;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedAnalysis(analyzed: AnalyzedGame): void {
  const key = cacheKey(analyzed.id, analyzed.depth);
  const serialized = JSON.stringify(analyzed);

  let index = readCacheIndex().filter((k) => k !== key);
  index.unshift(key);

  while (index.length > MAX_CACHED_GAMES) {
    const evicted = index.pop();
    if (evicted) {
      try {
        localStorage.removeItem(evicted);
      } catch {
        // Ignore
      }
    }
  }

  // Evict oldest entries if storage quota is tight
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      localStorage.setItem(key, serialized);
      writeCacheIndex(index);
      return;
    } catch {
      const evicted = index.pop();
      if (!evicted || evicted === key) return;
      try {
        localStorage.removeItem(evicted);
      } catch {
        return;
      }
    }
  }
}

export function listCachedAnalyses(): AnalyzedGame[] {
  const keys = readCacheIndex();
  const results: AnalyzedGame[] = [];
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) results.push(JSON.parse(raw) as AnalyzedGame);
    } catch {
      // Skip malformed entry
    }
  }
  return results;
}

export function deleteCachedAnalysis(gameId: string, depth: AnalysisDepth): void {
  const key = cacheKey(gameId, depth);
  try {
    localStorage.removeItem(key);
    const next = readCacheIndex().filter((k) => k !== key);
    writeCacheIndex(next);
  } catch {
    // Ignore
  }
}
