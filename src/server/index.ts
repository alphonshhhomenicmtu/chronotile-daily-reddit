import express, { type Request, type Response } from 'express';
import { createServer, context, getServerPort, redis } from '@devvit/web/server';
import {
  TIME_LIMIT_SECONDS,
  generateDailyPuzzle,
  getEfficiencyTier,
  getUtcDateString,
  verifySolutionReplay,
  type EfficiencyTier,
  type MoveAction,
} from '../shared/puzzleEngine.js';

export interface KvStore {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<unknown>;
}

export interface LeaderboardEntry {
  userId: string;
  username: string;
  moves: number;
  elapsedSeconds: number;
  tier: EfficiencyTier;
  submittedAt: string;
}

export interface StreakRecord {
  streak: number;
  bestStreak: number;
  lastSolvedDate: string | null;
  totalSolved: number;
}

export function createMemoryStore(): KvStore {
  const map = new Map<string, string>();
  return {
    async get(key: string) {
      return map.get(key) ?? null;
    },
    async set(key: string, value: string) {
      map.set(key, value);
    },
  };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isPreviousUtcDay(prev: string, current: string): boolean {
  const t1 = Date.parse(`${prev}T00:00:00Z`);
  const t2 = Date.parse(`${current}T00:00:00Z`);
  return t2 - t1 === 86_400_000;
}

export function sortLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (a.moves !== b.moves) return a.moves - b.moves;
    if (a.elapsedSeconds !== b.elapsedSeconds) return a.elapsedSeconds - b.elapsedSeconds;
    return a.submittedAt.localeCompare(b.submittedAt);
  });
}

export interface AppDependencies {
  store: KvStore;
  getUser: () => { userId: string; username: string };
}

export function createApp(deps?: Partial<AppDependencies>) {
  const fallbackStore = createMemoryStore();
  const store: KvStore = deps?.store ?? {
    async get(key: string) {
      try {
        return await redis.get(key);
      } catch {
        return fallbackStore.get(key);
      }
    },
    async set(key: string, value: string) {
      try {
        return await redis.set(key, value);
      } catch {
        return fallbackStore.set(key, value);
      }
    },
  };

  const getUser =
    deps?.getUser ??
    (() => {
      try {
        const userId = context.userId ?? 'anon-player';
        const username = context.username ?? 'u/ChronoPlayer';
        return { userId, username };
      } catch {
        return { userId: 'anon-player', username: 'u/ChronoPlayer' };
      }
    });

  const app = express();
  app.use(express.json({ limit: '64kb' }));

  const router = express.Router();

  router.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'chronotile-daily' });
  });

  router.get('/api/daily', async (req: Request, res: Response) => {
    try {
      const requestedDate =
        typeof req.query.date === 'string' && DATE_RE.test(req.query.date)
          ? req.query.date
          : getUtcDateString();

      const puzzle = generateDailyPuzzle(requestedDate);
      const { userId } = getUser();
      const rawStreak = await store.get(`streak:${userId}`);
      const streak: StreakRecord = rawStreak
        ? (JSON.parse(rawStreak) as StreakRecord)
        : { streak: 0, bestStreak: 0, lastSolvedDate: null, totalSolved: 0 };

      res.json({
        date: puzzle.date,
        puzzleNumber: puzzle.puzzleNumber,
        gridSize: puzzle.gridSize,
        par: puzzle.par,
        timeLimitSeconds: TIME_LIMIT_SECONDS,
        tiles: puzzle.tiles,
        sourcePos: puzzle.sourcePos,
        sinkPos: puzzle.sinkPos,
        relayPositions: puzzle.relayPositions,
        streak,
      });
    } catch (err) {
      console.error('GET /api/daily error:', err);
      res.status(500).json({ error: 'Failed to generate daily puzzle' });
    }
  });

  router.post('/api/submit', async (req: Request, res: Response) => {
    try {
      const { date, moves, elapsedSeconds } = req.body as {
        date?: string;
        moves?: MoveAction[];
        elapsedSeconds?: number;
      };

      if (!date || !DATE_RE.test(date)) {
        res.status(400).json({ error: 'Invalid or missing YYYY-MM-DD date' });
        return;
      }
      if (!Array.isArray(moves) || moves.length === 0) {
        res.status(400).json({ error: 'Missing move sequence' });
        return;
      }
      if (
        typeof elapsedSeconds !== 'number' ||
        !Number.isFinite(elapsedSeconds) ||
        elapsedSeconds < 0 ||
        elapsedSeconds > TIME_LIMIT_SECONDS
      ) {
        res.status(400).json({ error: 'Invalid elapsedSeconds' });
        return;
      }

      const puzzle = generateDailyPuzzle(date);
      const replay = verifySolutionReplay(puzzle.tiles, moves);
      if (!replay.valid || !replay.solved) {
        res.status(400).json({
          accepted: false,
          error: replay.reason ?? 'Solution replay verification failed',
        });
        return;
      }

      const { userId, username } = getUser();
      const tier = getEfficiencyTier(replay.moves, puzzle.par);
      const roundedTime = Math.round(elapsedSeconds);

      // Update daily leaderboard
      const lbKey = `leaderboard:${date}`;
      const rawLb = await store.get(lbKey);
      const entries: LeaderboardEntry[] = rawLb ? (JSON.parse(rawLb) as LeaderboardEntry[]) : [];

      const existingIdx = entries.findIndex((e) => e.userId === userId);
      const nextEntry: LeaderboardEntry = {
        userId,
        username,
        moves: replay.moves,
        elapsedSeconds: roundedTime,
        tier,
        submittedAt: new Date().toISOString(),
      };

      if (existingIdx >= 0) {
        const prev = entries[existingIdx];
        const isBetter =
          nextEntry.moves < prev.moves ||
          (nextEntry.moves === prev.moves && nextEntry.elapsedSeconds < prev.elapsedSeconds);
        if (isBetter) {
          entries[existingIdx] = nextEntry;
        }
      } else {
        entries.push(nextEntry);
      }

      const sorted = sortLeaderboard(entries).slice(0, 50);
      await store.set(lbKey, JSON.stringify(sorted));
      const rank = sorted.findIndex((e) => e.userId === userId) + 1;

      // Update streak if today's UTC puzzle
      const today = getUtcDateString();
      const streakKey = `streak:${userId}`;
      const rawStreak = await store.get(streakKey);
      const streakRec: StreakRecord = rawStreak
        ? (JSON.parse(rawStreak) as StreakRecord)
        : { streak: 0, bestStreak: 0, lastSolvedDate: null, totalSolved: 0 };

      if (date === today && streakRec.lastSolvedDate !== today) {
        if (streakRec.lastSolvedDate && isPreviousUtcDay(streakRec.lastSolvedDate, today)) {
          streakRec.streak += 1;
        } else {
          streakRec.streak = 1;
        }
        streakRec.bestStreak = Math.max(streakRec.bestStreak, streakRec.streak);
        streakRec.lastSolvedDate = today;
        streakRec.totalSolved += 1;
        await store.set(streakKey, JSON.stringify(streakRec));
      }

      res.json({
        accepted: true,
        date,
        moves: replay.moves,
        par: puzzle.par,
        tier,
        elapsedSeconds: roundedTime,
        rank: rank > 0 ? rank : null,
        streak: streakRec,
      });
    } catch (err) {
      console.error('POST /api/submit error:', err);
      res.status(500).json({ error: 'Failed to submit solution' });
    }
  });

  router.get('/api/leaderboard', async (req: Request, res: Response) => {
    try {
      const date =
        typeof req.query.date === 'string' && DATE_RE.test(req.query.date)
          ? req.query.date
          : getUtcDateString();
      const rawLb = await store.get(`leaderboard:${date}`);
      const entries: LeaderboardEntry[] = rawLb ? (JSON.parse(rawLb) as LeaderboardEntry[]) : [];
      const top10 = sortLeaderboard(entries)
        .slice(0, 10)
        .map((e, i) => ({
          rank: i + 1,
          username: e.username,
          moves: e.moves,
          elapsedSeconds: e.elapsedSeconds,
          tier: e.tier,
        }));

      res.json({ date, entries: top10 });
    } catch (err) {
      console.error('GET /api/leaderboard error:', err);
      res.status(500).json({ error: 'Failed to fetch leaderboard' });
    }
  });

  router.get('/api/streak', async (_req: Request, res: Response) => {
    try {
      const { userId } = getUser();
      const rawStreak = await store.get(`streak:${userId}`);
      const streak: StreakRecord = rawStreak
        ? (JSON.parse(rawStreak) as StreakRecord)
        : { streak: 0, bestStreak: 0, lastSolvedDate: null, totalSolved: 0 };
      res.json(streak);
    } catch (err) {
      console.error('GET /api/streak error:', err);
      res.status(500).json({ error: 'Failed to fetch streak' });
    }
  });

  app.use(router);
  return app;
}

// Start Devvit server when executed as entrypoint
const isTestEnv = typeof process !== 'undefined' && process.env.VITEST === 'true';
if (!isTestEnv) {
  const app = createApp();
  try {
    const port = getServerPort();
    const server = createServer(app);
    server.on('error', (err) => {
      console.error(`Server error: ${err.stack}`);
    });
    server.listen(port, () => {
      console.log(`ChronoTile Daily Devvit server listening on port ${port}`);
    });
  } catch {
    // Standalone local Node fallback (outside Devvit runtime)
    const port = Number(process.env.PORT ?? 3000);
    app.listen(port, () => {
      console.log(`ChronoTile Daily standalone server listening on http://localhost:${port}`);
    });
  }
}
