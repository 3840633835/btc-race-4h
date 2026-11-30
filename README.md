# BTC Scalp Race — Core + Dip Bot

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/3840633835/btc-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/3840633835/btc-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A paper-trading bot for the BTC scalp race on 1-minute cbBTC/USDC bars.
It holds a slow 60% core position (buy on bar 2, exit only on a real
120-bar regime break, re-enter on a 30-bar turn), and trades $110 dip lots
on sharp 10-bar dips with a +0.80% take-profit, −1.50% stop and a 30-bar
timeout. A pace floor keeps filled trades on track for the race's
≥20-trades-per-240-bars guardrail: whenever the bot falls behind one trade
per 12 bars it may also buy $110 lots on a 5-bar dip, exited quickly
(+0.15% / −0.30% / 10 bars).

**Dev window (24h frozen, 1,440 bars): net PnL +$2.12, 130 trades,
max drawdown 1.62%, fees $6.76, win rate 13.6%.**
Per 6h quarter: −$5.81 / −$1.28 / −$2.94 / +$12.16 — the profit is
concentrated in the Q4 rally; see METHODOLOGY.md for the honest caveats,
including the trade-count guardrail risk.

## Run it

```sh
node main.ts
```

`main.ts` is the entrypoint and `vendor/makefun-bars.ts` is the kit's own
protocol shim (vendored, as the kit instructs). Node 22+ runs the
TypeScript directly — no build step, no dependencies, no network. The bot
reads hello/batch/done JSON lines on stdin and replies one JSON line per
batch. It is fully deterministic: same input, byte-identical action log.

## Test it

```sh
./test_determinism.sh
```

Grades the bot twice on the frozen dev window with the kit's local grader
and diffs the two action logs (must be byte-identical).

See [METHODOLOGY.md](METHODOLOGY.md) for how the strategy was found —
including the strategy families that lose money on this data and why — and
the full dev-window numbers.

---

<sub>Entered on [make.fun](https://make.fun/?ref=brisk-lark-63-4025&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
