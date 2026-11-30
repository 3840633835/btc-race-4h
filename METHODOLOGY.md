# METHODOLOGY — BTC Scalp Race (btc-race-4h-20261129-1500)

## The competition

- 1-minute cbBTC/USDC bars, bars-replay/v1, NDJSON on stdin/stdout.
- Start $1,000 USDC paper, long only, no shorts or leverage.
- Every order fills at the NEXT bar's open (60 s latency). Costs: 4 bps fee
  + 2 bps slippage each side, plus pool price impact — about 15 bps per
  full round trip at $110 size, ~26 bps at full $1,000 size.
- Dev gate: net PnL > 0 on the frozen 24 h dev window (1,440 bars).
- Race: 4 h (23:15–03:15 CST, 2026-11-30). Guardrails: ≥ 20 filled trades
  AND max drawdown ≤ 25%, else no prize. Ranked by race net PnL, top 50 paid.
- Deterministic: two runs must produce byte-identical action logs.

## What the data says

Measured on the kit's dev window (1,440 bars, BTC $59,284 → $59,900,
+1.04% over the day; buy-and-hold nets +$6.39 after costs):

- 1-min return stdev 5.7 bps; 30% of bars are flat (440/1,440). 30-min
  return stdev 31.5 bps. 1-min autocorrelation +0.093 (weak momentum).
- Per quarter, buy-and-hold: Q1 −0.08%, Q2 +0.13%, Q3 −1.10%, Q4 +2.12%.
  Q4 is where the money is; Q3 is a slow bleed.
- The strongest short-horizon signal found: a 30-min return in [+30, +100)
  bps is followed by +18–19 bps over the next 30 min. 5–10-min dip signals
  have a gross edge of ~+15 bps per round trip — almost exactly the ~15 bps
  round-trip cost at $100–$110 size, so pure scalping is ~breakeven.
- Worst open(t+1) vs close(t) gap in the dev data is 25.8 bps, so
  `max_slippage_bps = 100` never binds in practice.

## Strategy families that lose (measured on the real local grader)

All five were graded with the kit's `grade-local` on the full dev window:

| family | net PnL | trades | why it loses |
| --- | --- | --- | --- |
| EMA cross | −$91.37 | 55 | whipsaws: every cross pays 15 bps, edge ~0 |
| ADX momentum | −$43.26 | 31 | momentum chases the move after it happened |
| RSI / Bollinger | −$41.12 | 20 | mean-reversion against a trending day |
| Donchian breakout | negative | — | same latency problem: fills one bar late |
| momentum buys (5-bar rise) | −$0.58 (as a leg) | 170 | never fired in real grading — the dip layer already bought the same bars; the smaller core it came with cost −$3.15 |

The lesson: at 1-min resolution with a 1-bar fill latency and ~15 bps
round-trip cost, almost every signal's gross edge is smaller than the cost.
The only layer that earns money is a slow core that rides the day's trend.

## The final bot: "Core + Dip"

All decisions come from closes the harness already sent. No clock, no
randomness, no environment. Every order carries a fresh client id from a
per-run counter (the harness rejects duplicate ids, and sells must not
reuse the buy's id).

- **CORE (60% of cash).** Buy 60% on bar 2. Sell everything when the
  120-bar return falls below −0.50% (a real regime break, not noise);
  re-enter 60% when the 30-bar return turns above +0.50%. On the dev
  window the core exits once (the Q3 bleed) and re-enters for the Q4
  rally. Core alone nets about +$6.
- **DIP lots ($110 each, max 2 open).** Enter when the 10-bar return is
  below −0.12% (the one short-horizon signal with a positive gross edge,
  ~+15 bps per round trip before costs). Exit at +0.80% take-profit,
  −1.50% stop, or after 30 bars. A sell is only sent when the lot is
  still worth ≥ $100.50 at the latest close (see the $100-lot lesson
  below). By itself this layer is roughly breakeven.
- **PACE (guardrail floor, not a signal).** The race needs ≥ 20 filled
  trades per 240 bars. If filled trades fall behind one trade per 12 bars
  (by more than 2), the bot may also buy $110 lots on a 5-bar dip below
  −0.05%, max 2 open, exited at +0.15% / −0.30% / 10 bars. These are real
  trades with real risk and the same size as the dip lots; they only fire
  when the bot is behind pace, and cost ~$0.10 each when they lose.
- **Why $110 lots, not $100.** A $100 lot that goes underwater is worth
  < $100, and a partial-position sell below the $100 minimum notional is
  refused by the harness — the bot then retries every bar and the lots
  pile up (an early $100-lot variant sent 3,445 orders, 3,370 rejected,
  for an illusory +$3.03). A $110 lot is still worth ≥ $100 after a −9%
  move, so exits are never refused. The final run sent 130 orders and all
  130 filled.
- **Why the lot birth uses the batch seq, not `fill_bar`.** `fill_bar` /
  `decided_bar` in the protocol are bar CLOSE TIMES in milliseconds, not
  sequence numbers. An early version used `fill_bar` as the lot's birth
  sequence, so the 30-bar timeouts never fired, lots sat forever, cash
  starved below the $110 minimum, and the bot went quiet for hundreds of
  bars (−$1.04). The fix — `bornSeq = batch.seq` of the batch delivering
  the fill — is in the final code.

## Dev-window results (kit `grade-local`, `--driver process`)

Final bot, graded twice — byte-identical action logs
(`ef0f3312b9008932b39726126c7b3c76315ab0706abbd3244ac64b06dda4a088`):

| metric | value |
| --- | --- |
| net PnL | **+$2.12** |
| trades (filled) | **130** (68 buys / 62 sells; 130 sent = 130 filled) |
| max drawdown | **1.62%** |
| fees | $6.76 |
| win rate | 13.6% |
| Sharpe | 0.005 |
| per 6 h quarter PnL | Q1 −$5.81, Q2 −$1.28, Q3 −$2.94, Q4 +$12.16 |
| per 240-bar block trades | [17, 22, 20, 22, 22, 27] |

## How the parameters were chosen (A/B on the real grader)

The offline Python simulator was used only for exploration — it
systematically overestimates PnL by ~$2–3 (it misses same-open CPMM
sequencing and integer effects), so every decision below was confirmed on
the real grader. Base = core 80%, pace 1/15 bars, dip thr −0.08%,
TP +0.8%, SL −1.5%, timeout 30, max 3 open lots: +$1.48 / 144 trades.

| variant | net PnL | trades |
| --- | --- | --- |
| TP +1.0% | +$1.77 | 144 |
| TP +0.6% | +$2.43 | 146 |
| core 85% | +$1.70 | 144 |
| timeout 40 | −$1.08 | 132 |
| dip thr −0.12% | +$3.50 | 113 |
| max open 2 | +$2.78 | 116 |
| max open 1 | +$1.15 | 95 |
| thr −0.12% + TP +0.6% | +$3.25 | 113 |
| thr −0.12% + max open 2 | +$4.26 | 99 |
| thr −0.12% + max open 2 + core 70% | **+$5.13** | 111 |
| thr −0.12% + max open 2 + core 65% | +$4.99 | 111 |
| thr −0.12% + max open 2 + timeout 20 | +$1.16 | 107 |
| thr −0.12% + max open 2 + core 70% + pace 1/12 | +$3.34 | 131 |
| thr −0.12% + max open 2 + core 60% | +$4.61 | 111 |
| **final: thr −0.12% + max open 2 + core 60% + pace 1/12** | **+$2.12** | **130** |

The highest-PnL variant (+$5.13, core 70%, pace 1/15) was NOT chosen.
It produced only 111 trades with contiguous 240-bar blocks of
[15, 17, 14, 18, 20, 27] — three blocks below the 20-trade guardrail.
The final config gives up $3.01 of dev PnL for a trade-count profile of
[17, 22, 20, 22, 22, 27]: every block ≥ 17, five of six ≥ 20. The dev
gate is binary (PnL > 0), but the race guardrail is also binary — and
failing it pays $0. Trading dev PnL for guardrail headroom is the right
exchange.

## Robustness and honest caveats

1. **PnL is concentrated in Q4.** Three of four quarters lose money
   (−$5.81 / −$1.28 / −$2.94); the whole +$2.12 comes from the Q4 rally
   (+$12.16). If the race window is flat or down, this bot likely loses
   money too. It is a trend-riding bot, not a market-neutral one.
2. **The dip layer is ~breakeven.** Its gross edge (~+15 bps) is eaten by
   the ~15 bps round-trip cost. Its job in this bot is activity (trades
   for the guardrail), not profit.
3. **The trade-count guardrail is the main race risk.** The final
   config's quietest comparable block is 17 trades (block 0,
   15:00–19:00 UTC — the same hours as the race window, 15:15–19:15 UTC,
   but on a Saturday). The race runs on a Monday US afternoon, when
   volume and volatility should exceed a Saturday afternoon, and the pace
   floor is designed to force the count to 20 — but a dead-quiet window
   could still leave the bot at 17–19 trades and below the guardrail.
   Timer-based trading (buying on a clock to force the count) was
   considered and rejected: it would bleed ~$0.15 per forced round trip
   and is gaming, not signal.
4. **Parameters were tuned on the dev window.** The dip threshold,
   take-profit, timeout and core fraction were all selected by A/B on the
   same 24 h that the gate is measured on, so there is overfitting risk.
   The mitigation is that the advantage comes mostly from the core
   (regime) leg and the pace floor, not from a knife-edge dip threshold:
   every dip-threshold variant from −0.08% to −0.12% stayed net positive,
   and the core exit rule is a coarse regime rule (−0.50% over 120 bars),
   not a fitted spike.
5. **The dev window is one Saturday.** The race is a Monday afternoon.
   Weekday behaviour may differ; nothing in the tuning accounts for that.
6. **Determinism verified:** two full `grade-local` runs produce
   byte-identical action logs (same sha256, see above). No clock, no
   randomness, no environment reads.

## Reproduce

```sh
# from the kit directory:
node cli/makefun.mjs grade-local --kit . --bot <path/to/bot> --driver process
./test_determinism.sh   # grades twice, diffs the action logs
```
