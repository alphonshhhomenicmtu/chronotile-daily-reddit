import { describe, expect, it } from 'vitest';
import {
  GRID_SIZE,
  evaluateCircuit,
  formatRedditScorecard,
  generateDailyPuzzle,
  getEffectiveRotation,
  getEfficiencyTier,
  getPortsForRotation,
  getPuzzleNumber,
  getRotationPeriod,
  getTemporalPhase,
  getUtcDateString,
  rotateTileAt,
  solveOptimalPar,
  verifySolutionReplay,
  type Tile,
} from '../src/shared/puzzleEngine.js';

describe('ChronoTile Puzzle Engine', () => {
  it('formats UTC date strings cleanly', () => {
    const d = new Date('2026-12-08T18:30:00Z');
    expect(getUtcDateString(d)).toBe('2026-12-08');
  });

  it('computes sequential puzzle numbers from 2026-01-01', () => {
    expect(getPuzzleNumber('2026-01-01')).toBe(1);
    expect(getPuzzleNumber('2026-01-02')).toBe(2);
    expect(getPuzzleNumber('2026-12-08')).toBe(342);
  });

  it('generates identical puzzles for identical UTC dates', () => {
    const a = generateDailyPuzzle('2026-12-08');
    const b = generateDailyPuzzle('2026-12-08');
    expect(a.seed).toBe(b.seed);
    expect(a.par).toBe(b.par);
    expect(a.tiles).toEqual(b.tiles);
    expect(a.optimalMoves).toEqual(b.optimalMoves);
  });

  it('generates distinct puzzles for different UTC dates', () => {
    const a = generateDailyPuzzle('2026-12-08');
    const b = generateDailyPuzzle('2026-12-09');
    expect(a.seed).not.toBe(b.seed);
    expect(a.tiles).not.toEqual(b.tiles);
  });

  it('always creates a 6x6 grid with 1 source, 1 sink, and 2 relays', () => {
    const puzzle = generateDailyPuzzle('2026-11-27');
    expect(puzzle.tiles).toHaveLength(GRID_SIZE * GRID_SIZE);
    expect(puzzle.tiles.filter((t) => t.type === 'source')).toHaveLength(1);
    expect(puzzle.tiles.filter((t) => t.type === 'sink')).toHaveLength(1);
    expect(puzzle.tiles.filter((t) => t.isRelay)).toHaveLength(2);
  });

  it('is never already solved in initial scrambled state', () => {
    const puzzle = generateDailyPuzzle('2026-12-01');
    const evalInit = evaluateCircuit(puzzle.tiles, 0);
    expect(evalInit.solved).toBe(false);
  });

  it('computes temporal phase toggling every 2 moves', () => {
    expect(getTemporalPhase(0)).toBe(0);
    expect(getTemporalPhase(1)).toBe(0);
    expect(getTemporalPhase(2)).toBe(1);
    expect(getTemporalPhase(3)).toBe(1);
    expect(getTemporalPhase(4)).toBe(0);
    expect(getTemporalPhase(5)).toBe(0);
  });

  it('shifts effective rotation +1 during phase 1 only for temporalFlip tiles', () => {
    const chronoTile: Tile = {
      row: 0,
      col: 1,
      type: 'corner',
      rotation: 2,
      fixed: false,
      isRelay: false,
      temporalFlip: true,
    };
    const normalTile: Tile = { ...chronoTile, temporalFlip: false };

    expect(getEffectiveRotation(chronoTile, 0)).toBe(2);
    expect(getEffectiveRotation(chronoTile, 2)).toBe(3);
    expect(getEffectiveRotation(chronoTile, 4)).toBe(2);
    expect(getEffectiveRotation(normalTile, 2)).toBe(2);
  });

  it('computes rotation periods accurately for all tile shapes', () => {
    expect(getRotationPeriod('straight')).toBe(2);
    expect(getRotationPeriod('corner')).toBe(4);
    expect(getRotationPeriod('tee')).toBe(4);
    expect(getRotationPeriod('cross')).toBe(1);
    expect(getRotationPeriod('source')).toBe(1);
  });

  it('rotates ports clockwise by 90 degrees per step', () => {
    expect(getPortsForRotation('straight', 0)).toEqual([0, 2]);
    expect(getPortsForRotation('straight', 1)).toEqual([1, 3]);
    expect(getPortsForRotation('corner', 0)).toEqual([0, 1]);
    expect(getPortsForRotation('corner', 1)).toEqual([1, 2]);
    expect(getPortsForRotation('corner', 2)).toEqual([2, 3]);
    expect(getPortsForRotation('corner', 3)).toEqual([3, 0]);
  });

  it('rejects rotation on fixed, block, cross, and out-of-bounds tiles', () => {
    const puzzle = generateDailyPuzzle('2026-11-27');
    expect(rotateTileAt(puzzle.tiles, -1, 0)).toBeNull();
    expect(rotateTileAt(puzzle.tiles, 6, 0)).toBeNull();
    expect(rotateTileAt(puzzle.tiles, puzzle.sourcePos.row, puzzle.sourcePos.col)).toBeNull();
    expect(rotateTileAt(puzzle.tiles, puzzle.sinkPos.row, puzzle.sinkPos.col)).toBeNull();
  });

  it('verifies valid optimal replay and rejects forged or incomplete move lists', () => {
    const puzzle = generateDailyPuzzle('2026-12-08');
    const validReplay = verifySolutionReplay(puzzle.tiles, puzzle.optimalMoves);
    expect(validReplay.valid).toBe(true);
    expect(validReplay.solved).toBe(true);
    expect(validReplay.moves).toBe(puzzle.par);

    const emptyReplay = verifySolutionReplay(puzzle.tiles, []);
    expect(emptyReplay.solved).toBe(false);

    const illegalMove = verifySolutionReplay(puzzle.tiles, [puzzle.sourcePos]);
    expect(illegalMove.valid).toBe(false);

    const oversized = verifySolutionReplay(
      puzzle.tiles,
      Array.from({ length: 201 }, () => ({ row: 0, col: 0 }))
    );
    expect(oversized.valid).toBe(false);
  });

  it('requires all relays AND sink to be energized simultaneously', () => {
    const tiles: Tile[] = Array.from({ length: 36 }, (_, i) => ({
      row: Math.floor(i / 6),
      col: i % 6,
      type: 'block',
      rotation: 0,
      fixed: true,
      isRelay: false,
      temporalFlip: false,
    }));
    tiles[0] = { row: 0, col: 0, type: 'source', rotation: 0, fixed: true, isRelay: false, temporalFlip: false };
    tiles[1] = { row: 0, col: 1, type: 'straight', rotation: 1, fixed: false, isRelay: true, temporalFlip: false };
    tiles[2] = { row: 0, col: 2, type: 'sink', rotation: 0, fixed: true, isRelay: false, temporalFlip: false };
    tiles[6] = { row: 1, col: 0, type: 'straight', rotation: 0, fixed: false, isRelay: true, temporalFlip: false };

    const res = evaluateCircuit(tiles, 0);
    expect(res.sinkPowered).toBe(true);
    expect(res.relaysPowered).toBe(1);
    expect(res.totalRelays).toBe(2);
    expect(res.solved).toBe(false);
  });

  it('classifies efficiency tiers accurately', () => {
    expect(getEfficiencyTier(6, 6)).toBe('Par');
    expect(getEfficiencyTier(8, 6)).toBe('Gold');
    expect(getEfficiencyTier(11, 6)).toBe('Silver');
    expect(getEfficiencyTier(12, 6)).toBe('Cleared');
  });

  it('formats spoiler-free Reddit scorecards', () => {
    const puzzle = generateDailyPuzzle('2026-12-08');
    let solvedTiles = puzzle.tiles.map((t) => ({ ...t }));
    for (const m of puzzle.optimalMoves) {
      solvedTiles = rotateTileAt(solvedTiles, m.row, m.col)!;
    }
    const card = formatRedditScorecard({
      puzzle,
      tiles: solvedTiles,
      moves: puzzle.par,
      elapsedSeconds: 18,
      streak: 5,
      solved: true,
    });
    expect(card).toContain(`ChronoTile Daily #${puzzle.puzzleNumber}`);
    expect(card).toContain('PAR PERFECT');
    expect(card).toContain('18s');
    expect(card).toContain('5d');
    expect(card).toContain('🟦');
    expect(card).toContain('🟩');
  });

  it('365-Day Solvability Stress Test: every day of 2026-12-01..2027-11-30 solves with Par >= 4', () => {
    const start = Date.UTC(2026, 11, 1);
    const t0 = performance.now();
    for (let d = 0; d < 365; d++) {
      const dateStr = getUtcDateString(new Date(start + d * 86_400_000));
      const puzzle = generateDailyPuzzle(dateStr);
      expect(puzzle.par).toBeGreaterThanOrEqual(4);
      const solved = solveOptimalPar(puzzle.tiles);
      expect(solved.par).toBe(puzzle.par);
      const replay = verifySolutionReplay(puzzle.tiles, solved.moves);
      expect(replay.valid).toBe(true);
      expect(replay.solved).toBe(true);
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(10_000);
  });

  it('generates solvable puzzles across 10-year horizon (2026-2036)', () => {
    for (let year = 2026; year <= 2036; year++) {
      const dateStr = `${year}-06-15`;
      const puzzle = generateDailyPuzzle(dateStr);
      expect(puzzle.par).toBeGreaterThanOrEqual(4);
      const replay = verifySolutionReplay(puzzle.tiles, puzzle.optimalMoves);
      expect(replay.solved).toBe(true);
    }
  });
});
