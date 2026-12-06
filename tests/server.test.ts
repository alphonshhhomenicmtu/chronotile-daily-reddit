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
    const today = getUtcDateString();
    const res = await fetch(`${ctx.baseUrl}/api/daily?date=${today}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.date).toBe(today);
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
        date: '2026-11-01',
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
    const today = getUtcDateString();
    const puzzle = generateDailyPuzzle(today);
    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: today,
        moves: puzzle.optimalMoves,
        elapsedSeconds: 61,
      }),
    });
    expect(res.status).toBe(400);
  });

  it('GET /api/leaderboard ranks by fewest moves then fastest time and caps at 10', async () => {
    const date = getUtcDateString();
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

  it('rejects overflow calendar dates instead of rolling them forward', async () => {
    for (const date of ['2026-02-31', '2026-11-31', '2026-13-01']) {
      const daily = await fetch(`${ctx.baseUrl}/api/daily?date=${date}`);
      expect(daily.status).toBe(400);
      const dailyBody = (await daily.json()) as { date?: string };
      expect(dailyBody.date).toBeUndefined();

      const submit = await fetch(`${ctx.baseUrl}/api/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          moves: [{ row: 0, col: 0 }],
          elapsedSeconds: 10,
        }),
      });
      expect(submit.status).toBe(400);
      expect(await ctx.store.get(`leaderboard:${date}`)).toBeNull();
      expect(await ctx.store.get('leaderboard:2026-03-03')).toBeNull();
      expect(await ctx.store.get('leaderboard:2026-12-01')).toBeNull();
    }
  });

  it('rejects dates after today UTC', async () => {
    const today = getUtcDateString();
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const puzzle = generateDailyPuzzle(tomorrow);

    const daily = await fetch(`${ctx.baseUrl}/api/daily?date=${tomorrow}`);
    expect(daily.status).toBe(400);

    const submit = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: tomorrow,
        moves: puzzle.optimalMoves,
        elapsedSeconds: 12,
      }),
    });
    expect(submit.status).toBe(400);
    expect(await ctx.store.get(`leaderboard:${tomorrow}`)).toBeNull();

    const board = await fetch(`${ctx.baseUrl}/api/leaderboard?date=${tomorrow}`);
    expect(board.status).toBe(400);
  });

  it('does not write a shared anon-player row when Devvit userId is missing', async () => {
    ctx.setUser('   ', 'u/ChronoPlayer');
    const today = getUtcDateString();
    const puzzle = generateDailyPuzzle(today);

    const submit = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: today,
        moves: puzzle.optimalMoves,
        elapsedSeconds: 15,
      }),
    });
    expect(submit.status).toBe(401);
    const body = (await submit.json()) as { accepted: boolean };
    expect(body.accepted).toBe(false);
    expect(await ctx.store.get(`leaderboard:${today}`)).toBeNull();
    expect(await ctx.store.get('streak:anon-player')).toBeNull();
    expect(await ctx.store.get('streak:')).toBeNull();

    const streak = await fetch(`${ctx.baseUrl}/api/streak`);
    expect(streak.status).toBe(200);
    const streakBody = (await streak.json()) as { streak: number; totalSolved: number };
    expect(streakBody.streak).toBe(0);
    expect(streakBody.totalSolved).toBe(0);
    expect(await ctx.store.get('streak:anon-player')).toBeNull();
  });

  it('returns 401 before replaying moves for unauthenticated callers (no solution oracle)', async () => {
    ctx.setUser('', '');
    const today = getUtcDateString();
    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: today,
        moves: [{ row: 0, col: 0 }],
        elapsedSeconds: 10,
      }),
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { accepted: boolean; error: string };
    expect(body.accepted).toBe(false);
  });

  it('returns 400 on malformed non-object JSON bodies instead of 500', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(['not', 'an', 'object']),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { accepted: boolean };
    expect(body.accepted).toBe(false);
  });
});
