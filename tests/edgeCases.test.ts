import { describe, expect, it } from 'vitest';
import {
  TEMPORAL_FLIP_INTERVAL,
  createPrng,
  evaluateCircuit,
  generateDailyPuzzle,
  getPortsForRotation,
  hashString,
  idx,
  rotateTileAt,
  solveOptimalPar,
  verifySolutionReplay,
} from '../src/shared/puzzleEngine.js';

describe('ChronoTile Edge Cases & Solver Guarantees', () => {
  it('hashString produces consistent 32-bit unsigned integers', () => {
    const h1 = hashString('chronotile:2026-12-08');
    const h2 = hashString('chronotile:2026-12-08');
    const h3 = hashString('chronotile:2026-12-09');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toBeGreaterThanOrEqual(0);
    expect(h1).toBeLessThanOrEqual(0xffffffff);
  });

  it('createPrng produces values strictly in [0, 1)', () => {
    const rand = createPrng(123456);
    for (let i = 0; i < 100; i++) {
      const v = rand();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('idx maps (row, col) to linear index 0..35', () => {
    expect(idx(0, 0)).toBe(0);
    expect(idx(0, 5)).toBe(5);
    expect(idx(5, 5)).toBe(35);
  });

  it('cross and block port tables are invariant under rotation', () => {
    for (let r = 0; r < 4; r++) {
      expect(getPortsForRotation('cross', r)).toEqual([0, 1, 2, 3]);
      expect(getPortsForRotation('block', r)).toEqual([]);
    }
  });

  it('rotateTileAt does not mutate input tile array', () => {
    const puzzle = generateDailyPuzzle('2026-12-08');
    const rotatable = puzzle.tiles.find((t) => !t.fixed && t.type !== 'block')!;
    const before = rotatable.rotation;
    const next = rotateTileAt(puzzle.tiles, rotatable.row, rotatable.col)!;
    expect(puzzle.tiles[idx(rotatable.row, rotatable.col)].rotation).toBe(before);
    expect(next[idx(rotatable.row, rotatable.col)].rotation).toBe((before + 1) % 4);
  });

  it('every generated puzzle contains at least one temporalFlip tile', () => {
    for (const date of ['2026-11-27', '2026-12-01', '2026-12-08', '2027-01-01']) {
      const puzzle = generateDailyPuzzle(date);
      const temporalCount = puzzle.tiles.filter((t) => t.temporalFlip).length;
      expect(temporalCount).toBeGreaterThanOrEqual(2);
    }
  });

  it('optimalMoves length matches puzzle.par and reaches solved state', () => {
    const puzzle = generateDailyPuzzle('2026-12-04');
    expect(puzzle.optimalMoves.length).toBe(puzzle.par);
    const solved = solveOptimalPar(puzzle.tiles);
    expect(solved.par).toBe(puzzle.par);
    const replay = verifySolutionReplay(puzzle.tiles, puzzle.optimalMoves);
    expect(replay.valid).toBe(true);
    expect(replay.solved).toBe(true);
  });

  it('evaluateCircuit tracks energized tiles accurately across temporal flip interval', () => {
    expect(TEMPORAL_FLIP_INTERVAL).toBe(2);
    const puzzle = generateDailyPuzzle('2026-12-08');
    const e0 = evaluateCircuit(puzzle.tiles, 0);
    expect(e0.temporalPhase).toBe(0);
    expect(e0.energizedIndices.has(idx(puzzle.sourcePos.row, puzzle.sourcePos.col))).toBe(true);
    const e2 = evaluateCircuit(puzzle.tiles, 2);
    expect(e2.temporalPhase).toBe(1);
  });
});
