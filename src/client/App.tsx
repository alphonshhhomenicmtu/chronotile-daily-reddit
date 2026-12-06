import { useEffect, useMemo, useState } from 'react';
import {
  TEMPORAL_FLIP_INTERVAL,
  TIME_LIMIT_SECONDS,
  evaluateCircuit,
  formatRedditScorecard,
  getEffectiveRotation,
  getEfficiencyTier,
  getUtcDateString,
  rotateTileAt,
  type DailyPuzzle,
  type MoveAction,
  type Tile,
} from '../shared/puzzleEngine.ts';
import {
  fetchDailyPuzzle,
  fetchLeaderboard,
  submitSolution,
  type DailyPayload,
  type LeaderboardRow,
} from './api.ts';

function getPast7DaysUtc(): string[] {
  const days: string[] = [];
  const now = Date.now();
  for (let i = 0; i < 7; i++) {
    days.push(getUtcDateString(new Date(now - i * 86_400_000)));
  }
  return days;
}

function TileSvg({ tile, energized, effectiveRot }: { tile: Tile; energized: boolean; effectiveRot: number }) {
  const stroke = energized
    ? tile.temporalFlip
      ? '#c084fc'
      : '#38bdf8'
    : '#475569';
  const coreColor = tile.type === 'source'
    ? '#38bdf8'
    : tile.type === 'sink'
    ? energized
      ? '#22c55e'
      : '#ef4444'
    : tile.isRelay
    ? energized
      ? '#facc15'
      : '#f97316'
    : stroke;

  const deg = effectiveRot * 90;

  return (
    <svg
      className="tile-svg"
      viewBox="0 0 64 64"
      style={{ transform: `rotate(${deg}deg)` }}
      aria-hidden="true"
    >
      {tile.type === 'source' && (
        <>
          <line x1="32" y1="32" x2="64" y2="32" stroke={coreColor} strokeWidth="10" strokeLinecap="round" />
          <circle cx="28" cy="32" r="14" fill="#0b1120" stroke={coreColor} strokeWidth="5" />
          <polygon points="24,24 37,32 24,40" fill={coreColor} />
        </>
      )}
      {tile.type === 'sink' && (
        <>
          <line x1="0" y1="32" x2="32" y2="32" stroke={coreColor} strokeWidth="10" strokeLinecap="round" />
          <rect x="20" y="18" width="24" height="28" rx="6" fill="#0b1120" stroke={coreColor} strokeWidth="5" />
          <circle cx="32" cy="32" r="5" fill={coreColor} />
        </>
      )}
      {tile.type === 'straight' && (
        <line x1="32" y1="0" x2="32" y2="64" stroke={stroke} strokeWidth="10" strokeLinecap="round" />
      )}
      {tile.type === 'corner' && (
        <path d="M32 0 L32 32 L64 32" fill="none" stroke={stroke} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {tile.type === 'tee' && (
        <path d="M0 32 L64 32 M32 0 L32 32" fill="none" stroke={stroke} strokeWidth="10" strokeLinecap="round" />
      )}
      {tile.type === 'cross' && (
        <path d="M0 32 L64 32 M32 0 L32 64" fill="none" stroke={stroke} strokeWidth="10" strokeLinecap="round" />
      )}
      {tile.isRelay && (
        <polygon
          points="32,19 45,32 32,45 19,32"
          fill="#0b1120"
          stroke={coreColor}
          strokeWidth="4"
        />
      )}
    </svg>
  );
}

export default function App() {
  const pastDates = useMemo(() => getPast7DaysUtc(), []);
  const [selectedDate, setSelectedDate] = useState<string>(pastDates[0]);
  const [payload, setPayload] = useState<DailyPayload | null>(null);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [moveHistory, setMoveHistory] = useState<MoveAction[]>([]);
  const [secondsLeft, setSecondsLeft] = useState<number>(TIME_LIMIT_SECONDS);
  const [timerActive, setTimerActive] = useState<boolean>(false);
  const [status, setStatus] = useState<'loading' | 'playing' | 'won' | 'lost'>('loading');
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [showLeaderboard, setShowLeaderboard] = useState<boolean>(false);
  const [showHelp, setShowHelp] = useState<boolean>(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [submitRank, setSubmitRank] = useState<number | null>(null);
  const [streakDays, setStreakDays] = useState<number>(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLeaderboard(false);
        setShowHelp(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setCopied('idle');
    setSubmitRank(null);
    fetchDailyPuzzle(selectedDate).then((data) => {
      if (cancelled) return;
      setPayload(data);
      setTiles(data.tiles.map((t) => ({ ...t })));
      setMoveHistory([]);
      setSecondsLeft(data.timeLimitSeconds);
      setTimerActive(false);
      setStreakDays(data.streak.streak);
      setStatus('playing');
    });
    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  useEffect(() => {
    if (!timerActive || status !== 'playing') return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerActive(false);
          setStatus('lost');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerActive, status]);

  const moveCount = moveHistory.length;
  const evaluation = useMemo(() => evaluateCircuit(tiles, moveCount), [tiles, moveCount]);
  const movesUntilFlip = TEMPORAL_FLIP_INTERVAL - (moveCount % TEMPORAL_FLIP_INTERVAL);

  const handleTileClick = async (row: number, col: number) => {
    if (status !== 'playing' || !payload) return;
    const nextTiles = rotateTileAt(tiles, row, col);
    if (!nextTiles) return;

    if (!timerActive) setTimerActive(true);
    const nextMoves = [...moveHistory, { row, col }];
    setTiles(nextTiles);
    setMoveHistory(nextMoves);

    const nextEval = evaluateCircuit(nextTiles, nextMoves.length);
    if (nextEval.solved) {
      setTimerActive(false);
      setStatus('won');
      const elapsed = TIME_LIMIT_SECONDS - secondsLeft;
      try {
        const res = await submitSolution(payload.date, nextMoves, elapsed);
        setSubmitRank(res.rank);
        setStreakDays(res.streak.streak);
      } catch {
        // Keep local victory even if offline
      }
    }
  };

  const handleReset = () => {
    if (!payload) return;
    setTiles(payload.tiles.map((t) => ({ ...t })));
    setMoveHistory([]);
    setSecondsLeft(payload.timeLimitSeconds);
    setTimerActive(false);
    setStatus('playing');
    setSubmitRank(null);
    setCopied('idle');
  };

  const handleUndo = () => {
    if (status !== 'playing' || moveHistory.length === 0 || !payload) return;
    const trimmed = moveHistory.slice(0, -1);
    let rebuilt = payload.tiles.map((t) => ({ ...t }));
    for (const m of trimmed) {
      rebuilt = rotateTileAt(rebuilt, m.row, m.col) ?? rebuilt;
    }
    setTiles(rebuilt);
    setMoveHistory(trimmed);
  };

  const openLeaderboard = async () => {
    const rows = await fetchLeaderboard(selectedDate);
    setLeaderboard(rows);
    setShowLeaderboard(true);
  };

  const scorecardText = useMemo(() => {
    if (!payload) return '';
    const puzzleStub: DailyPuzzle = {
      date: payload.date,
      puzzleNumber: payload.puzzleNumber,
      seed: 0,
      gridSize: payload.gridSize,
      tiles: payload.tiles,
      par: payload.par,
      optimalMoves: [],
      sourcePos: payload.sourcePos,
      sinkPos: payload.sinkPos,
      relayPositions: payload.relayPositions,
    };
    return formatRedditScorecard({
      puzzle: puzzleStub,
      tiles,
      moves: moveCount,
      elapsedSeconds: TIME_LIMIT_SECONDS - secondsLeft,
      streak: streakDays,
      solved: status === 'won',
    });
  }, [payload, tiles, moveCount, secondsLeft, streakDays, status]);

  const handleCopyScorecard = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(scorecardText);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = scorecardText;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    setCopied(ok ? 'copied' : 'failed');
    window.setTimeout(() => setCopied('idle'), 2000);
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <h1>
            ChronoTile Daily{' '}
            {payload && <span className="brand-tag">#{payload.puzzleNumber}</span>}
          </h1>
          <div className="subline">
            {selectedDate} UTC · {streakDays}d Streak
          </div>
        </div>
        <div className="top-actions">
          <button type="button" className="icon-btn" onClick={openLeaderboard}>
            Top 10
          </button>
          <button type="button" className="icon-btn" onClick={() => setShowHelp(true)}>
            ?
          </button>
        </div>
      </header>

      <section className="hud-grid" aria-label="Game status">
        <div className="hud-card">
          <div className="hud-label">Timer</div>
          <div className={`hud-value ${secondsLeft <= 10 ? 'urgent' : ''}`}>
            {secondsLeft}s
          </div>
        </div>
        <div className="hud-card">
          <div className="hud-label">Moves / Par</div>
          <div className="hud-value">
            {moveCount} / {payload?.par ?? '-'}
          </div>
        </div>
        <div className="hud-card">
          <div className="hud-label">Relays</div>
          <div className="hud-value">
            {evaluation.relaysPowered}/{evaluation.totalRelays}
          </div>
        </div>
        <div className="hud-card">
          <div className="hud-label">Phase</div>
          <div className={`hud-value phase-${evaluation.temporalPhase}`}>
            {evaluation.temporalPhase === 0 ? 'A (0°)' : 'B (+90°)'}
          </div>
        </div>
      </section>

      <div className="phase-banner">
        <span>Purple Chrono-Lock tiles auto-shift +90° every 2 moves</span>
        <strong>Flip in {movesUntilFlip}</strong>
      </div>

      <section className="board-wrap" aria-label="6 by 6 circuit board">
        {tiles.map((tile) => {
          const index = tile.row * 6 + tile.col;
          const energized = evaluation.energizedIndices.has(index);
          const effRot = getEffectiveRotation(tile, moveCount);
          const disabled =
            status !== 'playing' ||
            tile.fixed ||
            tile.type === 'block' ||
            tile.type === 'cross';

          const classes = [
            'tile-btn',
            tile.type === 'block' ? 'block' : '',
            energized ? 'energized' : '',
            tile.temporalFlip ? 'temporal' : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <button
              key={`${tile.row}-${tile.col}`}
              type="button"
              className={classes}
              disabled={disabled}
              data-row={tile.row}
              data-col={tile.col}
              aria-label={`Row ${tile.row + 1} Column ${tile.col + 1} ${tile.type}`}
              onClick={() => handleTileClick(tile.row, tile.col)}
            >
              {tile.type !== 'block' && (
                <TileSvg tile={tile} energized={energized} effectiveRot={effRot} />
              )}
              {tile.temporalFlip && <span className="tile-badge">⏱</span>}
            </button>
          );
        })}
      </section>

      <footer className="controls-row">
        <div className="btn-group">
          <button
            type="button"
            className="btn"
            onClick={handleUndo}
            disabled={status !== 'playing' || moveCount === 0}
          >
            Undo
          </button>
          <button type="button" className="btn" onClick={handleReset}>
            Reset
          </button>
        </div>
        <select
          className="archive-select"
          aria-label="Puzzle Archive"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
        >
          {pastDates.map((d, i) => (
            <option key={d} value={d}>
              {i === 0 ? `Today (${d})` : `Archive (${d})`}
            </option>
          ))}
        </select>
      </footer>

      {(status === 'won' || status === 'lost') && payload && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h2>
                {status === 'won'
                  ? `Circuit Cleared — ${getEfficiencyTier(moveCount, payload.par)}!`
                  : 'Time Expired'}
              </h2>
              <button type="button" className="icon-btn" onClick={handleReset}>
                Replay
              </button>
            </div>
            <p className="subline">
              Moves: {moveCount} (Par {payload.par}) · Time:{' '}
              {TIME_LIMIT_SECONDS - secondsLeft}s
              {status === 'won' && submitRank ? ` · Subreddit Rank #${submitRank}` : ''}
            </p>
            <pre className="scorecard-pre">{scorecardText}</pre>
            <div className="btn-group">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleCopyScorecard}
              >
                {copied === 'copied'
                  ? 'Copied Scorecard!'
                  : copied === 'failed'
                  ? 'Select Text Above to Copy'
                  : 'Copy Reddit Scorecard'}
              </button>
              <button type="button" className="btn" onClick={openLeaderboard}>
                Leaderboard
              </button>
            </div>
          </div>
        </div>
      )}

      {showLeaderboard && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h2>Daily Top 10 ({selectedDate})</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowLeaderboard(false)}
              >
                Close
              </button>
            </div>
            {leaderboard.length === 0 ? (
              <p className="subline">No verified clears yet today. Claim #1!</p>
            ) : (
              <table className="lb-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Redditor</th>
                    <th>Moves</th>
                    <th>Time</th>
                    <th>Tier</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((row) => (
                    <tr key={`${row.rank}-${row.username}`}>
                      <td>{row.rank}</td>
                      <td>{row.username}</td>
                      <td>{row.moves}</td>
                      <td>{row.elapsedSeconds}s</td>
                      <td>
                        <span className="tier-pill">{row.tier}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {showHelp && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h2>How to Play ChronoTile Daily</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowHelp(false)}
              >
                Got it
              </button>
            </div>
            <p className="subline" style={{ lineHeight: 1.55, color: '#cbd5e1' }}>
              Tap any conduit tile to rotate it 90° clockwise. Connect the{' '}
              <strong>Cyan Source</strong> through both{' '}
              <strong>Gold Diamond Relays</strong> into the{' '}
              <strong>Sink</strong> before the 60-second clock expires.
              <br />
              <br />
              <strong>Temporal Flip:</strong> Purple Chrono-Lock tiles (⏱)
              automatically shift +90° every 2 moves. Plan your move parity to
              match Par!
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
