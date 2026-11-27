import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, createMemoryStore } from '../src/server/index.js';
import { generateDailyPuzzle, getUtcDateString } from '../src/shared/puzzleEngine.js';

async function startTestServer(userId = 'user-1', username = 'u/TesterOne') {
  const store = createMemoryStore();
  let currentUser = { userId, username };
  const app = createApp({
    store,
    getUser: () => currentUser,
  });

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    store,
    setUser(id: string, name: string) {
      currentUser = { userId: id, username: name };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('ChronoTile Server API', () => {
  let ctx: Awaited<ReturnType<typeof startTestServer>>;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('GET /api/health returns ok', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it('GET /api/daily returns puzzle without leaking optimalMoves', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/daily?date=2026-12-08`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.date).toBe('2026-12-08');
    expect(body.par).toBeTypeOf('number');
    expect(body.optimalMoves).toBeUndefined();
    expect(Array.isArray(body.tiles)).toBe(true);
  });

  it('POST /api/submit accepts valid replayed solution and ranks player', async () => {
    const today = getUtcDateString();
    const puzzle = generateDailyPuzzle(today);

    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: today,
        moves: puzzle.optimalMoves,
        elapsedSeconds: 14,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      accepted: boolean;
      tier: string;
      rank: number;
      streak: { streak: number };
    };
    expect(body.accepted).toBe(true);
    expect(body.tier).toBe('Par');
    expect(body.rank).toBe(1);
    expect(body.streak.streak).toBe(1);
  });

  it('POST /api/submit rejects forged incomplete move lists', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-08',
        moves: [{ row: 0, col: 1 }],
        elapsedSeconds: 10,
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { accepted: boolean };
    expect(body.accepted).toBe(false);
  });

  it('POST /api/submit rejects invalid date format', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '12-08-2026',
        moves: [{ row: 0, col: 1 }],
        elapsedSeconds: 10,
      }),
    });
    expect(res.status).toBe(400);
  });

  it('POST /api/submit rejects out-of-range elapsedSeconds (> 60)', async () => {
    const puzzle = generateDailyPuzzle('2026-12-08');
    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-12-08',
        moves: puzzle.optimalMoves,
        elapsedSeconds: 61,
      }),
    });
    expect(res.status).toBe(400);
  });

  it('GET /api/leaderboard ranks by fewest moves then fastest time and caps at 10', async () => {
    const date = '2026-12-08';
    const puzzle = generateDailyPuzzle(date);
    // Find a valid extra decoy move or just vary elapsedSeconds across 12 users
    for (let i = 1; i <= 12; i++) {
      ctx.setUser(`u-${i}`, `u/Player${i}`);
      const res = await fetch(`${ctx.baseUrl}/api/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          moves: puzzle.optimalMoves,
          elapsedSeconds: 30 - i, // Player12 is fastest (18s)
        }),
      });
      expect(res.status).toBe(200);
    }

    const lbRes = await fetch(`${ctx.baseUrl}/api/leaderboard?date=${date}`);
    expect(lbRes.status).toBe(200);
    const lb = (await lbRes.json()) as {
      entries: Array<{ rank: number; username: string; elapsedSeconds: number }>;
    };
    expect(lb.entries).toHaveLength(10);
    expect(lb.entries[0].username).toBe('u/Player12');
    expect(lb.entries[0].elapsedSeconds).toBe(18);
  });

  it('GET /api/streak returns initial zeroed streak and updates after daily solve', async () => {
    const s1 = await fetch(`${ctx.baseUrl}/api/streak`);
    const b1 = (await s1.json()) as { streak: number; totalSolved: number };
    expect(b1.streak).toBe(0);
    expect(b1.totalSolved).toBe(0);

    const today = getUtcDateString();
    const puzzle = generateDailyPuzzle(today);
    await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: today,
        moves: puzzle.optimalMoves,
        elapsedSeconds: 20,
      }),
    });

    const s2 = await fetch(`${ctx.baseUrl}/api/streak`);
    const b2 = (await s2.json()) as { streak: number; totalSolved: number };
    expect(b2.streak).toBe(1);
    expect(b2.totalSolved).toBe(1);
  });
});
