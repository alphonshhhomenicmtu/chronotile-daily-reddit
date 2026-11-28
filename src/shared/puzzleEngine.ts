export const GRID_SIZE = 6;
export const TIME_LIMIT_SECONDS = 60;
export const TEMPORAL_FLIP_INTERVAL = 2;

export type Direction = 0 | 1 | 2 | 3; // 0: N, 1: E, 2: S, 3: W
export type TileType = 'source' | 'sink' | 'straight' | 'corner' | 'tee' | 'cross' | 'block';

export interface Tile {
  row: number;
  col: number;
  type: TileType;
  /** Base rotation in 90-degree clockwise steps (0..3). */
  rotation: number;
  fixed: boolean;
  isRelay: boolean;
  /** When true, effective rotation shifts +1 (90 deg CW) during temporal phase 1. */
  temporalFlip: boolean;
}

export interface MoveAction {
  row: number;
  col: number;
}

export interface DailyPuzzle {
  date: string; // YYYY-MM-DD (UTC)
  puzzleNumber: number;
  seed: number;
  gridSize: number;
  tiles: Tile[]; // length = GRID_SIZE * GRID_SIZE
  par: number;
  optimalMoves: MoveAction[];
  sourcePos: { row: number; col: number };
  sinkPos: { row: number; col: number };
  relayPositions: Array<{ row: number; col: number }>;
}

export interface CircuitEvaluation {
  solved: boolean;
  energizedIndices: Set<number>;
  relaysPowered: number;
  totalRelays: number;
  sinkPowered: boolean;
  temporalPhase: 0 | 1;
}

export interface ReplayVerification {
  valid: boolean;
  solved: boolean;
  moves: number;
  reason?: string;
}

export type EfficiencyTier = 'Par' | 'Gold' | 'Silver' | 'Cleared';

const DIRS: Array<{ dr: number; dc: number; opp: Direction }> = [
  { dr: -1, dc: 0, opp: 2 }, // 0: North
  { dr: 0, dc: 1, opp: 3 },  // 1: East
  { dr: 1, dc: 0, opp: 0 },  // 2: South
  { dr: 0, dc: -1, opp: 1 }, // 3: West
];

const BASE_PORTS: Record<TileType, Direction[]> = {
  source: [1],          // East at rotation 0
  sink: [3],            // West at rotation 0
  straight: [0, 2],     // N-S at rotation 0
  corner: [0, 1],       // N-E at rotation 0
  tee: [0, 1, 3],       // N-E-W at rotation 0
  cross: [0, 1, 2, 3],  // All 4
  block: [],
};

/** Returns UTC date string YYYY-MM-DD. */
export function getUtcDateString(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** True only when `date` is a real UTC calendar day. `2026-02-31` does not roll into March. */
export function isStrictUtcDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(utc.getTime())) return false;
  return getUtcDateString(utc) === date;
}

/** Playable daily dates are real calendar days on or before `todayUtc`. */
export function isPlayableUtcDate(date: string, todayUtc: string): boolean {
  return isStrictUtcDate(date) && isStrictUtcDate(todayUtc) && date <= todayUtc;
}

/** Returns puzzle number (days since 2026-01-01 UTC). */
export function getPuzzleNumber(dateStr: string): number {
  const epoch = Date.UTC(2026, 0, 1);
  const target = Date.parse(`${dateStr}T00:00:00Z`);
  return Math.floor((target - epoch) / 86_400_000) + 1;
}

/** Deterministic FNV-1a 32-bit hash. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 deterministic PRNG. */
export function createPrng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTemporalPhase(moveCount: number): 0 | 1 {
  return (Math.floor(moveCount / TEMPORAL_FLIP_INTERVAL) % 2) as 0 | 1;
}

export function getRotationPeriod(type: TileType): number {
  if (type === 'straight') return 2;
  if (type === 'corner' || type === 'tee') return 4;
  return 1;
}

export function getEffectiveRotation(tile: Tile, moveCount: number): number {
  const phase = tile.temporalFlip ? getTemporalPhase(moveCount) : 0;
  return (tile.rotation + phase) % 4;
}

export function getPortsForRotation(type: TileType, effectiveRot: number): Direction[] {
  const base = BASE_PORTS[type];
  if (base.length === 0 || type === 'cross') return base;
  const r = ((effectiveRot % 4) + 4) % 4;
  return base.map((d) => ((d + r) % 4) as Direction);
}

export function getTilePorts(tile: Tile, moveCount: number): Direction[] {
  return getPortsForRotation(tile.type, getEffectiveRotation(tile, moveCount));
}

export function idx(row: number, col: number): number {
  return row * GRID_SIZE + col;
}

/** Evaluates power propagation from Source across all connected tiles. */
export function evaluateCircuit(tiles: Tile[], moveCount: number): CircuitEvaluation {
  const sourceIndex = tiles.findIndex((t) => t.type === 'source');
  const sinkIndex = tiles.findIndex((t) => t.type === 'sink');
  const relayIndices = tiles
    .map((t, i) => (t.isRelay ? i : -1))
    .filter((i) => i >= 0);

  const energizedIndices = new Set<number>();
  if (sourceIndex >= 0) {
    const queue: number[] = [sourceIndex];
    energizedIndices.add(sourceIndex);

    while (queue.length > 0) {
      const currIdx = queue.shift()!;
      const curr = tiles[currIdx];
      const ports = getTilePorts(curr, moveCount);

      for (const dir of ports) {
        const { dr, dc, opp } = DIRS[dir];
        const nr = curr.row + dr;
        const nc = curr.col + dc;
        if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
        const nextIdx = idx(nr, nc);
        if (energizedIndices.has(nextIdx)) continue;

        const neighbor = tiles[nextIdx];
        const neighborPorts = getTilePorts(neighbor, moveCount);
        if (neighborPorts.includes(opp)) {
          energizedIndices.add(nextIdx);
          queue.push(nextIdx);
        }
      }
    }
  }

  let relaysPowered = 0;
  for (const rIdx of relayIndices) {
    if (energizedIndices.has(rIdx)) relaysPowered++;
  }
  const sinkPowered = sinkIndex >= 0 && energizedIndices.has(sinkIndex);
  const solved = sinkPowered && relaysPowered === relayIndices.length;

  return {
    solved,
    energizedIndices,
    relaysPowered,
    totalRelays: relayIndices.length,
    sinkPowered,
    temporalPhase: getTemporalPhase(moveCount),
  };
}

/** Applies a single player click (rotate 90 deg CW) on a non-fixed tile. */
export function rotateTileAt(tiles: Tile[], row: number, col: number): Tile[] | null {
  if (row < 0 || row >= GRID_SIZE || col < 0 || col >= GRID_SIZE) return null;
  const targetIdx = idx(row, col);
  const target = tiles[targetIdx];
  if (!target || target.fixed || target.type === 'block' || target.type === 'cross') {
    return null;
  }
  const next = tiles.map((t, i) =>
    i === targetIdx ? { ...t, rotation: (t.rotation + 1) % 4 } : t
  );
  return next;
}

/** Finds the minimum rotation matching a pair of required directions in a given phase. */
function minClicksForPorts(
  tile: Tile,
  requiredDirs: Direction[],
  phase: 0 | 1
): number | null {
  if (tile.type === 'block') return null;
  const period = getRotationPeriod(tile.type);
  const phaseOffset = tile.temporalFlip ? phase : 0;

  if (tile.fixed) {
    const eff = (tile.rotation + phaseOffset) % 4;
    const ports = getPortsForRotation(tile.type, eff);
    return requiredDirs.every((d) => ports.includes(d)) ? 0 : null;
  }

  let best: number | null = null;
  for (let clicks = 0; clicks < period; clicks++) {
    const eff = (tile.rotation + clicks + phaseOffset) % 4;
    const ports = getPortsForRotation(tile.type, eff);
    if (requiredDirs.every((d) => ports.includes(d))) {
      if (best === null || clicks < best) best = clicks;
    }
  }
  return best;
}

interface SearchResult {
  par: number;
  moves: MoveAction[];
}

/**
 * Exact optimal Par solver using 576-state Dijkstra over (cell, inDir, relayMask)
 * across both temporal phases (0 and 1), verified with replay.
 */
export function solveOptimalPar(tiles: Tile[]): SearchResult {
  const sourceIdx = tiles.findIndex((t) => t.type === 'source');
  const sinkIdx = tiles.findIndex((t) => t.type === 'sink');
  const relayIndices = tiles
    .map((t, i) => (t.isRelay ? i : -1))
    .filter((i) => i >= 0);
  const allRelaysMask = (1 << relayIndices.length) - 1;
  const relayBit = new Map<number, number>();
  relayIndices.forEach((cellIdx, b) => relayBit.set(cellIdx, 1 << b));

  // Find a safe rotatable tile for parity padding if needed
  const rotatableIndices = tiles
    .map((t, i) => (!t.fixed && t.type !== 'block' && t.type !== 'cross' ? i : -1))
    .filter((i) => i >= 0);

  let bestGlobal: SearchResult | null = null;

  for (const phase of [0, 1] as const) {
    // State key: (cellIdx * 4 + inDir) * 4 + mask  (inDir = 0..3; for source we start from its neighbor)
    const totalStates = GRID_SIZE * GRID_SIZE * 4 * 4;
    const dist = new Int32Array(totalStates).fill(1e9);
    const parentState = new Int32Array(totalStates).fill(-1);
    const parentTileIdx = new Int32Array(totalStates).fill(-1);
    const parentCellClicks = new Int32Array(totalStates).fill(0);

    const queue: Array<{ state: number; cost: number }> = [];

    const sourceTile = tiles[sourceIdx];
    const sourcePorts = getPortsForRotation(
      sourceTile.type,
      (sourceTile.rotation + (sourceTile.temporalFlip ? phase : 0)) % 4
    );

    for (const outDir of sourcePorts) {
      const { dr, dc, opp } = DIRS[outDir];
      const nr = sourceTile.row + dr;
      const nc = sourceTile.col + dc;
      if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
      const nIdx = idx(nr, nc);
      const nTile = tiles[nIdx];
      if (nTile.type === 'block') continue;

      const mask = relayBit.get(nIdx) ?? 0;
      // If neighbor is sink immediately (unlikely), handle it; otherwise wait for outDir
      if (nIdx === sinkIdx) {
        const c = minClicksForPorts(nTile, [opp], phase);
        if (c !== null && mask === allRelaysMask) {
          const s = (nIdx * 4 + opp) * 4 + mask;
          dist[s] = c;
          parentCellClicks[s] = c;
          queue.push({ state: s, cost: c });
        }
        continue;
      }

      const s = (nIdx * 4 + opp) * 4 + mask;
      if (dist[s] > 0) {
        dist[s] = 0;
        queue.push({ state: s, cost: 0 });
      }
    }

    let bestGoalState = -1;
    let bestGoalCost = 1e9;

    while (queue.length > 0) {
      // Pop min cost
      let minI = 0;
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].cost < queue[minI].cost) minI = i;
      }
      const { state, cost } = queue[minI];
      queue.splice(minI, 1);

      if (cost > dist[state] || cost >= bestGoalCost) continue;

      const mask = state & 3;
      const tmp = state >> 2;
      const inDir = (tmp & 3) as Direction;
      const cellIdx = tmp >> 2;
      const cell = tiles[cellIdx];

      if (cellIdx === sinkIdx) {
        if (mask === allRelaysMask && cost < bestGoalCost) {
          bestGoalCost = cost;
          bestGoalState = state;
        }
        continue;
      }

      for (let outDir = 0 as Direction; outDir < 4; outDir = (outDir + 1) as Direction) {
        if (outDir === inDir) continue;
        const clickCost = minClicksForPorts(cell, [inDir, outDir], phase);
        if (clickCost === null) continue;

        const { dr, dc, opp } = DIRS[outDir];
        const nr = cell.row + dr;
        const nc = cell.col + dc;
        if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;

        const nIdx = idx(nr, nc);
        const nTile = tiles[nIdx];
        if (nIdx === sourceIdx || nTile.type === 'block') continue;

        const nextMask = mask | (relayBit.get(nIdx) ?? 0);
        let extraSinkCost = 0;
        if (nIdx === sinkIdx) {
          const sc = minClicksForPorts(nTile, [opp], phase);
          if (sc === null || nextMask !== allRelaysMask) continue;
          extraSinkCost = sc;
        }

        const nextCost = cost + clickCost + extraSinkCost;
        const nextState = (nIdx * 4 + opp) * 4 + nextMask;
        if (nextCost < dist[nextState]) {
          dist[nextState] = nextCost;
          parentState[nextState] = state;
          parentTileIdx[nextState] = cellIdx;
          parentCellClicks[nextState] = clickCost;
          queue.push({ state: nextState, cost: nextCost });
        }
      }
    }

    if (bestGoalState >= 0) {
      // Reconstruct move list
      const pathCells = new Set<number>();
      const rawMoves: MoveAction[] = [];
      let cur = bestGoalState;
      while (cur !== -1) {
        const tmp = cur >> 2;
        pathCells.add(tmp >> 2);
        const pIdx = parentTileIdx[cur];
        const clicks = parentCellClicks[cur];
        if (pIdx >= 0 && clicks > 0) {
          pathCells.add(pIdx);
          const t = tiles[pIdx];
          for (let k = 0; k < clicks; k++) {
            rawMoves.push({ row: t.row, col: t.col });
          }
        }
        cur = parentState[cur];
      }

      // Check if rawMoves.length lands on the required temporal phase
      const moves = [...rawMoves];
      if (getTemporalPhase(moves.length) !== phase) {
        // Prefer an unused rotatable decoy tile, or any straight tile (period 2)
        const decoyIdx = rotatableIndices.find((i) => !pathCells.has(i));
        const padIdx = decoyIdx ?? rotatableIndices.find((i) => tiles[i].type === 'straight');
        if (padIdx !== undefined) {
          const pt = tiles[padIdx];
          while (getTemporalPhase(moves.length) !== phase) {
            moves.push({ row: pt.row, col: pt.col });
          }
          // Ensure straight tile ends back in same orientation if on path
          if (decoyIdx === undefined && moves.length % 2 !== rawMoves.length % 2) {
            // If straight tile needs even clicks, add 1 more if needed
            if (getTemporalPhase(moves.length) !== phase) {
              moves.push({ row: pt.row, col: pt.col });
            }
          }
        }
      }

      const check = verifySolutionReplay(tiles, moves);
      if (check.valid && check.solved) {
        if (!bestGlobal || moves.length < bestGlobal.par) {
          bestGlobal = { par: moves.length, moves };
        }
      }
    }
  }

  return bestGlobal ?? { par: -1, moves: [] };
}

/** Replays a player's move sequence from initial board state to prevent forged scores. */
export function verifySolutionReplay(
  initialTiles: Tile[],
  moves: MoveAction[]
): ReplayVerification {
  if (!Array.isArray(moves) || moves.length > 200) {
    return { valid: false, solved: false, moves: 0, reason: 'Invalid move list length' };
  }

  let current = initialTiles.map((t) => ({ ...t }));
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (
      typeof m?.row !== 'number' ||
      typeof m?.col !== 'number' ||
      !Number.isInteger(m.row) ||
      !Number.isInteger(m.col)
    ) {
      return { valid: false, solved: false, moves: i, reason: 'Invalid move coordinates' };
    }
    const next = rotateTileAt(current, m.row, m.col);
    if (!next) {
      return {
        valid: false,
        solved: false,
        moves: i,
        reason: `Illegal move on fixed/blocked tile at (${m.row},${m.col})`,
      };
    }
    current = next;
  }

  const evalResult = evaluateCircuit(current, moves.length);
  return {
    valid: true,
    solved: evalResult.solved,
    moves: moves.length,
    reason: evalResult.solved ? undefined : 'Circuit not fully energized',
  };
}

/** Carves a guaranteed simple path from Source (col 0) to Sink (col 5). */
function carveRandomPath(rand: () => number): Array<{ row: number; col: number }> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const startRow = Math.floor(rand() * GRID_SIZE);
    const endRow = Math.floor(rand() * GRID_SIZE);
    const path: Array<{ row: number; col: number }> = [{ row: startRow, col: 0 }];
    const visited = new Set<number>([idx(startRow, 0)]);

    const targetLen = 10 + Math.floor(rand() * 5); // 10..14 cells

    const dfs = (r: number, c: number): boolean => {
      if (r === endRow && c === GRID_SIZE - 1) {
        return path.length >= targetLen;
      }
      if (path.length >= 16) return false;

      const neighbors = DIRS.map((d) => ({ nr: r + d.dr, nc: c + d.dc }))
        .filter(
          ({ nr, nc }) =>
            nr >= 0 &&
            nr < GRID_SIZE &&
            nc >= 0 &&
            nc < GRID_SIZE &&
            !visited.has(idx(nr, nc))
        )
        .sort(() => rand() - 0.5);

      for (const { nr, nc } of neighbors) {
        // Avoid touching sink early unless ready
        if (nr === endRow && nc === GRID_SIZE - 1 && path.length + 1 < targetLen) {
          continue;
        }
        visited.add(idx(nr, nc));
        path.push({ row: nr, col: nc });
        if (dfs(nr, nc)) return true;
        path.pop();
        visited.delete(idx(nr, nc));
      }
      return false;
    };

    if (dfs(startRow, 0)) return path;
  }

  // Deterministic fallback snake path (always valid)
  return [
    { row: 1, col: 0 },
    { row: 1, col: 1 },
    { row: 1, col: 2 },
    { row: 2, col: 2 },
    { row: 3, col: 2 },
    { row: 3, col: 3 },
    { row: 3, col: 4 },
    { row: 2, col: 4 },
    { row: 2, col: 5 },
  ];
}

function directionBetween(
  a: { row: number; col: number },
  b: { row: number; col: number }
): Direction {
  if (b.row < a.row) return 0;
  if (b.col > a.col) return 1;
  if (b.row > a.row) return 2;
  return 3;
}

function findRotationForPorts(type: TileType, needed: Direction[]): number {
  for (let r = 0; r < 4; r++) {
    const ports = getPortsForRotation(type, r);
    if (needed.every((d) => ports.includes(d))) return r;
  }
  return 0;
}

/** Generates the deterministic Daily Puzzle for any UTC date string (YYYY-MM-DD). */
export function generateDailyPuzzle(dateStr: string): DailyPuzzle {
  const baseSeed = hashString(`chronotile:${dateStr}`);

  for (let salt = 0; salt < 40; salt++) {
    const seed = (baseSeed + salt * 7919) >>> 0;
    const rand = createPrng(seed);
    const path = carveRandomPath(rand);

    const tiles: Tile[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => ({
      row: Math.floor(i / GRID_SIZE),
      col: i % GRID_SIZE,
      type: 'block' as TileType,
      rotation: 0,
      fixed: true,
      isRelay: false,
      temporalFlip: false,
    }));

    const pathSet = new Set(path.map((p) => idx(p.row, p.col)));
    const relayIdx1 = Math.max(2, Math.floor(path.length * 0.35));
    const relayIdx2 = Math.min(path.length - 3, Math.floor(path.length * 0.7));

    // Place path tiles in solved orientation first
    const solvedRotations = new Map<number, number>();
    for (let i = 0; i < path.length; i++) {
      const cell = path[i];
      const cellIdx = idx(cell.row, cell.col);
      if (i === 0) {
        const outDir = directionBetween(cell, path[1]);
        const rot = findRotationForPorts('source', [outDir]);
        tiles[cellIdx] = {
          row: cell.row,
          col: cell.col,
          type: 'source',
          rotation: rot,
          fixed: true,
          isRelay: false,
          temporalFlip: false,
        };
        solvedRotations.set(cellIdx, rot);
      } else if (i === path.length - 1) {
        const inDir = directionBetween(cell, path[i - 1]);
        const rot = findRotationForPorts('sink', [inDir]);
        tiles[cellIdx] = {
          row: cell.row,
          col: cell.col,
          type: 'sink',
          rotation: rot,
          fixed: true,
          isRelay: false,
          temporalFlip: false,
        };
        solvedRotations.set(cellIdx, rot);
      } else {
        const d1 = directionBetween(cell, path[i - 1]);
        const d2 = directionBetween(cell, path[i + 1]);
        const isOpposite = (d1 + 2) % 4 === d2;
        const type: TileType = isOpposite
          ? rand() < 0.22
            ? 'tee'
            : 'straight'
          : rand() < 0.25
          ? 'tee'
          : 'corner';
        const rot = findRotationForPorts(type, [d1, d2]);
        const isRelay = i === relayIdx1 || i === relayIdx2;
        tiles[cellIdx] = {
          row: cell.row,
          col: cell.col,
          type,
          rotation: rot,
          fixed: false,
          isRelay,
          temporalFlip: false,
        };
        solvedRotations.set(cellIdx, rot);
      }
    }

    // Mark 2 intermediate non-straight-only or path tiles as Chrono-Lock (temporalFlip)
    const middleIndices = path
      .slice(1, path.length - 1)
      .map((p) => idx(p.row, p.col));
    const flipCandidates = [...middleIndices].sort(() => rand() - 0.5);
    for (const fc of flipCandidates.slice(0, 2)) {
      tiles[fc].temporalFlip = true;
    }

    // Populate off-path cells with decoys & blocks (ensure >= 3 decoy rotatable tiles)
    let decoyCount = 0;
    for (let i = 0; i < tiles.length; i++) {
      if (pathSet.has(i)) continue;
      const r = Math.floor(i / GRID_SIZE);
      const c = i % GRID_SIZE;
      const roll = rand();
      if (roll < 0.52 || decoyCount < 3) {
        const decoyTypes: TileType[] = ['straight', 'corner', 'tee'];
        const dt = decoyTypes[Math.floor(rand() * decoyTypes.length)];
        tiles[i] = {
          row: r,
          col: c,
          type: dt,
          rotation: Math.floor(rand() * 4),
          fixed: false,
          isRelay: false,
          temporalFlip: rand() < 0.15,
        };
        decoyCount++;
      }
    }

    // Scramble path tiles so Par >= 4
    const targetPhase: 0 | 1 = rand() < 0.5 ? 0 : 1;
    const scrambleOrder = [...middleIndices].sort(() => rand() - 0.5);
    const numToScramble = Math.min(middleIndices.length, 5 + Math.floor(rand() * 4));
    for (let k = 0; k < numToScramble; k++) {
      const cIdx = scrambleOrder[k];
      const t = tiles[cIdx];
      const period = getRotationPeriod(t.type);
      const shift = 1 + Math.floor(rand() * (period - 1));
      const baseSolved = solvedRotations.get(cIdx)!;
      const phaseAdj = t.temporalFlip && targetPhase === 1 ? -1 : 0;
      t.rotation = ((baseSolved + phaseAdj - shift) % 4 + 4) % 4;
    }

    // Ensure non-scrambled temporalFlip tiles also align with targetPhase
    for (let k = numToScramble; k < scrambleOrder.length; k++) {
      const cIdx = scrambleOrder[k];
      const t = tiles[cIdx];
      if (t.temporalFlip && targetPhase === 1) {
        t.rotation = (solvedRotations.get(cIdx)! + 3) % 4;
      }
    }

    const initialEval = evaluateCircuit(tiles, 0);
    if (initialEval.solved) continue;

    const solution = solveOptimalPar(tiles);
    if (solution.par >= 4) {
      return {
        date: dateStr,
        puzzleNumber: getPuzzleNumber(dateStr),
        seed,
        gridSize: GRID_SIZE,
        tiles,
        par: solution.par,
        optimalMoves: solution.moves,
        sourcePos: path[0],
        sinkPos: path[path.length - 1],
        relayPositions: [path[relayIdx1], path[relayIdx2]],
      };
    }
  }

  throw new Error(`Failed to generate valid puzzle for ${dateStr}`);
}

export function getEfficiencyTier(moves: number, par: number): EfficiencyTier {
  if (moves <= par) return 'Par';
  if (moves <= par + 2) return 'Gold';
  if (moves <= par + 5) return 'Silver';
  return 'Cleared';
}

export interface ScorecardInput {
  puzzle: DailyPuzzle;
  tiles: Tile[];
  moves: number;
  elapsedSeconds: number;
  streak: number;
  solved: boolean;
}

/** Generates a crisp spoiler-free Reddit comment scorecard. */
export function formatRedditScorecard(input: ScorecardInput): string {
  const { puzzle, tiles, moves, elapsedSeconds, streak, solved } = input;
  const evalResult = evaluateCircuit(tiles, moves);
  const tier = solved ? getEfficiencyTier(moves, puzzle.par) : 'Timed Out';
  const badge =
    tier === 'Par'
      ? 'PAR PERFECT'
      : tier === 'Gold'
      ? 'GOLD'
      : tier === 'Silver'
      ? 'SILVER'
      : tier;

  const gridLines: string[] = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    let rowStr = '';
    for (let c = 0; c < GRID_SIZE; c++) {
      const i = idx(r, c);
      const t = tiles[i];
      if (t.type === 'source') rowStr += '🟦';
      else if (t.type === 'sink') rowStr += evalResult.sinkPowered ? '🟩' : '🟥';
      else if (t.isRelay) rowStr += evalResult.energizedIndices.has(i) ? '🟨' : '🟧';
      else if (t.type === 'block') rowStr += '⬛';
      else if (evalResult.energizedIndices.has(i)) rowStr += t.temporalFlip ? '🟪' : '🟦';
      else rowStr += '⬜';
    }
    gridLines.push(rowStr);
  }

  return [
    `ChronoTile Daily #${puzzle.puzzleNumber} (${puzzle.date})`,
    `Result: ${badge} | Moves: ${moves}/${puzzle.par} Par | Time: ${elapsedSeconds}s | Streak: ${streak}d`,
    '',
    ...gridLines,
    '',
    'Play in r/ChronoTileDaily!',
  ].join('\n');
}
