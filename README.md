# ChronoTile Daily

**ChronoTile Daily** is a 60-second daily spatial circuit-routing and temporal-flip logic puzzle built on **Reddit Devvit Web** (`@devvit/web`).

Every player worldwide receives the exact same deterministic 6x6 daily circuit puzzle keyed by UTC date. Rotate neon conduit tiles to route power from the **Source** through both **Gold Relay Cores** into the **Sink** before the 60-second timer expires—while accounting for **Chrono-Lock** tiles that automatically shift +90° every 2 moves.

## Live Demo & Docs

- **Live Playable Demo (GitHub Pages)**: [https://alphonshhhomenicmtu.github.io/chronotile-daily-reddit/](https://alphonshhhomenicmtu.github.io/chronotile-daily-reddit/)
- **8-Slide Architecture & Game Design Deck (PDF)**: [chronotile-deck.pdf](https://alphonshhhomenicmtu.github.io/chronotile-daily-reddit/chronotile-deck.pdf) ([local copy](./docs/chronotile-deck.pdf))
- **Devvit Deployment Guide**: [DEVVIT_DEPLOY_CHECKLIST.md](./DEVVIT_DEPLOY_CHECKLIST.md)
- **Verification**: `33/33` Vitest tests passing (including `365-day` & `10-year` solvability check in `~830ms`), `tsc --noEmit` clean, `0` Chrome runtime errors.

## Key Features

- **Deterministic Daily Puzzle Engine (`src/shared/puzzleEngine.ts`)**: Seeded FNV-1a + Mulberry32 generator ensures every UTC date produces an identical global puzzle.
- **Exact Optimal Par Solver (`solveOptimalPar`)**: A 576-state Dijkstra solver across both temporal phases guarantees 100% solvability (`Par >= 4` moves) for every daily puzzle over a 10-year horizon (`2026-2036`).
- **Temporal-Flip Strategy**: Purple Chrono-Lock (`⏱`) tiles toggle between Phase A (`0°`) and Phase B (`+90°`) every 2 player moves, rewarding move-parity planning.
- **Anti-Cheat Server Replay Verification (`src/server/index.ts`)**: `POST /api/submit` replays the submitted move list from the initial daily board on the server before recording any score to Devvit Redis.
- **1-Click Reddit Scorecard (`formatRedditScorecard`)**: Generates a spoiler-free emoji grid with Move Efficiency (`Par` / `Gold` / `Silver`), Time, and Streak ready to paste into Reddit post comments.
- **7-Day Practice Archive & Top-10 Subreddit Leaderboard**: Play past puzzles or compete for #1 on the daily subreddit leaderboard.
- **Dual-Mode Runtime**: Runs natively inside Reddit Devvit Web (`@devvit/web/server` + Redis) and falls back cleanly to standalone Express or static browser play (`localStorage`) for local QA and GitHub Pages demos.

## Project Structure

```text
reddit-2026-chronotile/
├── devvit.json                  # Devvit Web app configuration (client, server, redis)
├── package.json                 # Scripts & dependencies (@devvit/web, React, Express, Vitest)
├── vite.config.ts               # Vite client build (base: './', outputs to dist/client)
├── vitest.config.ts             # Vitest test configuration
├── src/
│   ├── shared/
│   │   └── puzzleEngine.ts      # Deterministic generator, circuit evaluator, Par solver, scorecard
│   ├── server/
│   │   └── index.ts             # Express API (/api/daily, /api/submit, /api/leaderboard, /api/streak)
│   └── client/
│       ├── index.html           # Entry HTML with inline SVG favicon
│       ├── main.tsx             # React root
│       ├── api.ts               # API client with standalone localStorage fallback
│       ├── styles.css           # Responsive neon-arcade dark theme
│       └── App.tsx              # Interactive 6x6 board, HUD, archive, modals
└── tests/
    ├── puzzleEngine.test.ts     # Core engine + 365-day solvability stress test
    ├── server.test.ts           # Express API & anti-cheat replay tests
    └── edgeCases.test.ts        # Edge-case & solver guarantee tests
```

## Quick Start

```bash
npm install
npm test        # Runs Vitest suite including 365-day solvability stress test
npm run build   # Typechecks, builds Vite client (dist/client) and CJS server (dist/server/index.cjs)
```

See [DEVVIT_DEPLOY_CHECKLIST.md](./DEVVIT_DEPLOY_CHECKLIST.md) for the 3-minute Reddit Devvit deployment steps.
