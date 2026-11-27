# Devvit Deployment Checklist (3-Minute Launch)

Follow these steps to publish **ChronoTile Daily** to your Reddit test subreddit (`< 200` members for hackathon testing).

## 1. Authenticate with Reddit Devvit

```bash
cd chronotile-daily-reddit
npx devvit login
```

Complete the browser OAuth prompt for your Reddit developer account.

## 2. Verify Clean Build & Tests

```bash
npm test && npm run build
```

Confirm:
- All Vitest tests pass (`0` failures).
- `dist/client/index.html` and `dist/server/index.cjs` are generated cleanly.

## 3. Upload & Install to Your Test Subreddit

```bash
npx devvit upload
npx devvit install r/<your_test_subreddit>
```

Replace `<your_test_subreddit>` with your private/test subreddit name.

## 4. Create an Interactive Post & Verify

1. Open `https://www.reddit.com/r/<your_test_subreddit>/` in your browser or Reddit mobile app.
2. Create a new **ChronoTile Daily** interactive post (or launch via Devvit playtest: `npx devvit playtest r/<your_test_subreddit>`).
3. Tap tiles to solve today's circuit, verify the **Top 10 Leaderboard** updates, and click **Copy Reddit Scorecard** to paste your spoiler-free grid into the post comments.
