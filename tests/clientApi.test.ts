import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchLeaderboard, submitSolution } from '../src/client/api.ts';
import { generateDailyPuzzle, getUtcDateString } from '../src/shared/puzzleEngine.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('ChronoTile Client API fallback & score invariants', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('throws on HTTP 401 server rejection instead of forging a local subreddit rank', async () => {
    const today = getUtcDateString();
    const puzzle = generateDailyPuzzle(today);
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', {
      location: { hostname: 'chronotile-daily.devvit.net', protocol: 'https:' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ accepted: false, error: 'Authentication required' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    await expect(submitSolution(today, puzzle.optimalMoves, 12)).rejects.toThrow(
      /Authentication required/
    );
    expect(storage.length).toBe(0);
  });

  it('preserves the best local leaderboard score when replayed in standalone mode', async () => {
    const today = getUtcDateString();
    const puzzle = generateDailyPuzzle(today);
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', {
      location: { hostname: 'alphonshhhomenicmtu.github.io', protocol: 'https:' },
    });

    const first = await submitSolution(today, puzzle.optimalMoves, 10);
    expect(first.accepted).toBe(true);
    expect(first.rank).toBe(1);

    // Slower replay with identical move count must not overwrite the faster 10s record.
    const second = await submitSolution(today, puzzle.optimalMoves, 42);
    expect(second.accepted).toBe(true);

    const rows = await fetchLeaderboard(today);
    expect(rows).toHaveLength(1);
    expect(rows[0].moves).toBe(puzzle.par);
    expect(rows[0].elapsedSeconds).toBe(10);
  });
});
