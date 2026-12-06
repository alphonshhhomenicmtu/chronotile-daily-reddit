import {
  TIME_LIMIT_SECONDS,
  generateDailyPuzzle,
  getEfficiencyTier,
  getUtcDateString,
  verifySolutionReplay,
  type DailyPuzzle,
  type EfficiencyTier,
  type MoveAction,
  type Tile,
} from '../shared/puzzleEngine.ts';

export interface StreakInfo {
  streak: number;
  bestStreak: number;
  lastSolvedDate: string | null;
  totalSolved: number;
}

export interface DailyPayload {
  date: string;
  puzzleNumber: number;
  gridSize: number;
  par: number;
  timeLimitSeconds: number;
  tiles: Tile[];
  sourcePos: { row: number; col: number };
  sinkPos: { row: number; col: number };
  relayPositions: Array<{ row: number; col: number }>;
  streak: StreakInfo;
  puzzleRef?: DailyPuzzle;
}

export interface LeaderboardRow {
  rank: number;
  username: string;
  moves: number;
  elapsedSeconds: number;
  tier: EfficiencyTier;
}

export interface SubmitResult {
  accepted: boolean;
  moves: number;
  par: number;
  tier: EfficiencyTier;
  elapsedSeconds: number;
  rank: number | null;
  streak: StreakInfo;
}

const LOCAL_STREAK_KEY = 'chronotile_local_streak_v1';
const LOCAL_LB_PREFIX = 'chronotile_local_lb_v1_';

function readLocalStreak(): StreakInfo {
  try {
    const raw = localStorage.getItem(LOCAL_STREAK_KEY);
    if (raw) return JSON.parse(raw) as StreakInfo;
  } catch {
    // ignore storage errors
  }
  return { streak: 0, bestStreak: 0, lastSolvedDate: null, totalSolved: 0 };
}

function writeLocalStreak(date: string): StreakInfo {
  const rec = readLocalStreak();
  const today = getUtcDateString();
  if (date === today && rec.lastSolvedDate !== today) {
    const prevTime = rec.lastSolvedDate ? Date.parse(`${rec.lastSolvedDate}T00:00:00Z`) : 0;
    const todayTime = Date.parse(`${today}T00:00:00Z`);
    rec.streak = todayTime - prevTime === 86_400_000 ? rec.streak + 1 : 1;
    rec.bestStreak = Math.max(rec.bestStreak, rec.streak);
    rec.lastSolvedDate = today;
    rec.totalSolved += 1;
    try {
      localStorage.setItem(LOCAL_STREAK_KEY, JSON.stringify(rec));
    } catch {
      // ignore
    }
  }
  return rec;
}

function readLocalLeaderboard(date: string): LeaderboardRow[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_LB_PREFIX}${date}`);
    if (raw) return JSON.parse(raw) as LeaderboardRow[];
  } catch {
    // ignore
  }
  return [];
}

function writeLocalLeaderboard(
  date: string,
  moves: number,
  elapsedSeconds: number,
  tier: EfficiencyTier
): number {
  const existing = readLocalLeaderboard(date);
  const prevIdx = existing.findIndex((r) => r.username === 'u/LocalPlayer');
  const nextRow: LeaderboardRow = {
    rank: 0,
    username: 'u/LocalPlayer',
    moves,
    elapsedSeconds,
    tier,
  };
  if (prevIdx >= 0) {
    const prev = existing[prevIdx];
    const isBetter =
      nextRow.moves < prev.moves ||
      (nextRow.moves === prev.moves && nextRow.elapsedSeconds < prev.elapsedSeconds);
    if (isBetter) {
      existing[prevIdx] = nextRow;
    }
  } else {
    existing.push(nextRow);
  }
  existing.sort((a, b) => a.moves - b.moves || a.elapsedSeconds - b.elapsedSeconds);
  const ranked = existing.slice(0, 10).map((r, i) => ({ ...r, rank: i + 1 }));
  try {
    localStorage.setItem(`${LOCAL_LB_PREFIX}${date}`, JSON.stringify(ranked));
  } catch {
    // ignore
  }
  return ranked.find((r) => r.username === 'u/LocalPlayer')?.rank ?? 1;
}

function isStaticHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('github.io') || window.location.protocol === 'file:')
  );
}

export async function fetchDailyPuzzle(date: string): Promise<DailyPayload> {
  if (!isStaticHost()) {
    try {
      const res = await fetch(`/api/daily?date=${encodeURIComponent(date)}`);
      if (res.ok) {
        const data = (await res.json()) as DailyPayload;
        if (data && Array.isArray(data.tiles)) return data;
      }
    } catch {
      // Standalone static fallback
    }
  }

  const puzzle = generateDailyPuzzle(date);
  return {
    date: puzzle.date,
    puzzleNumber: puzzle.puzzleNumber,
    gridSize: puzzle.gridSize,
    par: puzzle.par,
    timeLimitSeconds: TIME_LIMIT_SECONDS,
    tiles: puzzle.tiles,
    sourcePos: puzzle.sourcePos,
    sinkPos: puzzle.sinkPos,
    relayPositions: puzzle.relayPositions,
    streak: readLocalStreak(),
    puzzleRef: puzzle,
  };
}

export async function submitSolution(
  date: string,
  moves: MoveAction[],
  elapsedSeconds: number
): Promise<SubmitResult> {
  if (!isStaticHost()) {
    let res: Response | null = null;
    try {
      res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, moves, elapsedSeconds }),
      });
    } catch {
      // Network error -> standalone static fallback below
    }
    if (res) {
      if (res.ok) {
        return (await res.json()) as SubmitResult;
      }
      // Only fall back to localStorage when no /api backend is mounted (404).
      // Explicit server rejections (400/401/403/5xx) must not forge a local subreddit rank.
      if (res.status !== 404) {
        let errMsg = `Submission rejected (HTTP ${res.status})`;
        try {
          const errBody = (await res.json()) as { error?: string };
          if (typeof errBody?.error === 'string' && errBody.error.trim()) {
            errMsg = errBody.error;
          }
        } catch {
          // ignore non-JSON error body
        }
        throw new Error(errMsg);
      }
    }
  }

  const puzzle = generateDailyPuzzle(date);
  const replay = verifySolutionReplay(puzzle.tiles, moves);
  if (!replay.valid || !replay.solved) {
    throw new Error(replay.reason ?? 'Invalid solution');
  }
  const tier = getEfficiencyTier(replay.moves, puzzle.par);
  const rounded = Math.round(elapsedSeconds);
  const rank = writeLocalLeaderboard(date, replay.moves, rounded, tier);
  const streak = writeLocalStreak(date);
  return {
    accepted: true,
    moves: replay.moves,
    par: puzzle.par,
    tier,
    elapsedSeconds: rounded,
    rank,
    streak,
  };
}

export async function fetchLeaderboard(date: string): Promise<LeaderboardRow[]> {
  if (!isStaticHost()) {
    try {
      const res = await fetch(`/api/leaderboard?date=${encodeURIComponent(date)}`);
      if (res.ok) {
        const data = (await res.json()) as { entries: LeaderboardRow[] };
        if (Array.isArray(data.entries)) return data.entries;
      }
    } catch {
      // Standalone static fallback
    }
  }
  return readLocalLeaderboard(date);
}
