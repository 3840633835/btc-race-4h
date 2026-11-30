// BTC scalp race — "Core + Dip" bot (btc-race-4h-20261129-1500).
//
// One asset (CBBTC/USDC), $1,000 paper, long only, 1-bar fill latency.
// Every order fills at the next bar's open and pays ~15 bps round-trip at
// $110 (4 bps fee + 2 bps slippage each side, plus pool impact), so the bot
// does NOT try to scalp every wiggle: it earns its money from a slow core
// position and uses small dip lots only to stay active.
//
// Structure (all numbers in quote units, 1 USDC = 1_000_000):
//   CORE  — buy 60% of cash on bar 2; sell everything when the 120-bar
//           return falls below -0.50% (a real regime break, not noise);
//           re-enter 60% when the 30-bar return turns above +0.50%.
//           On the dev window this dodges the slow Q3 bleed and rides the
//           Q4 rally: core alone nets about +$6.
//   DIP   — $110 lots (never below the $100 min notional, with headroom:
//           a lot is still worth >= $100 after a -9% move), at most 2
//           open at once. Enter when the 10-bar return is below -0.12%
//           (a sharp dip — the one short-horizon signal with a positive
//           gross edge in the dev data, about +15 bps per round trip
//           before costs). Exit at +0.80% take-profit, -1.50% stop, or
//           after 30 bars. By itself this layer is roughly breakeven.
//   PACE  — a guardrail floor, not a signal: the race needs >= 20 filled
//           trades per 240 bars. If filled trades fall behind the pace of
//           one trade per 12 bars (by more than 2), the bot may also buy
//           $110 lots on a 5-bar dip below -0.05%, at most 2 open, exited
//           at +0.15% / -0.30% / 10 bars. These are real trades with real
//           risk and the same size as the dip lots; they only fire when the
//           bot is behind pace, and cost ~$0.10 each when they lose.
//
// Deterministic: no clock, no randomness, no environment. All decisions
// come from the closes the harness sent. Every order carries a fresh
// client id from a per-run counter, so two executions on the same data
// produce byte-identical replies.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, Fill, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// ---- parameters (see METHODOLOGY.md for how each was chosen) ----
const CORE_FRACTION_BPS = 6000; // core buys 60% of cash (leaves room for 3 lots)
const CORE_EXIT_120 = -0.005; // sell all when 120-bar return below -0.50%
const CORE_ENTER_30 = 0.005; // re-enter when 30-bar return above +0.50%
const DIP_SIZE = 110_000_000n; // $110 per lot, in quote units
const DIP_MAX_OPEN = 2;
const DIP_LOOK = 10;
const DIP_ENTRY = -0.0012; // enter on a 10-bar dip below -0.12%
const DIP_TP = 0.008; // +0.80%
const DIP_SL = -0.015; // -1.50%
const DIP_MAX_BARS = 30;
const PACE_PER_BARS = 12; // one trade per 12 bars keeps the 20/240 guardrail
const PACE_LAG = 2; // only catch up when behind by more than 2 trades
const CATCH_SIZE = 110_000_000n;
const CATCH_MAX_OPEN = 2;
const CATCH_LOOK = 5;
const CATCH_ENTRY = -0.0005; // 5-bar dip below -0.05%
const CATCH_TP = 0.0015;
const CATCH_SL = -0.003;
const CATCH_MAX_BARS = 10;
const MAX_SLIPPAGE_BPS = 100; // worst open-vs-close gap in dev data is 26 bps

type Kind = 'core' | 'dip' | 'catch';
interface Lot {
  qty: bigint;
  entryPx: number; // USD per BTC, from the fill price
  bornSeq: number;
  kind: Kind;
}

const closes: number[] = []; // CBBTC closes in USD, oldest first
const lots = new Map<string, Lot>(); // keyed by the buy order's client id
const selling = new Map<string, string>(); // sell order id -> lot id (in flight)
const pendingSellLots = new Set<string>(); // lot ids with a sell in flight
let orderNo = 0;
let filledTrades = 0;
let coreBought = false;
let coreIn = false;
let coreExiting: string | null = null;

function ret(look: number): number | null {
  const n = closes.length;
  if (n <= look) return null;
  const now = closes[n - 1];
  const then = closes[n - 1 - look];
  if (then <= 0) return null;
  return now / then - 1;
}

function openDipLots(kind: Kind): string[] {
  const out: string[] = [];
  for (const [id, lot] of lots) {
    if (lot.kind === kind && !pendingSellLots.has(id)) out.push(id);
  }
  return out;
}

function nextId(prefix: string): string {
  orderNo += 1;
  return `${prefix}${orderNo}`;
}

function applyFills(fills: Fill[], seq: number): void {
  for (const f of fills) {
    if (f.status === 'rejected') {
      // A rejected sell frees its lot to be retried next bar; a rejected
      // buy simply never became a lot. A rejected core exit leaves us in.
      if (f.side === 'sell') {
        const lotId = selling.get(f.client_id);
        if (lotId !== undefined) {
          pendingSellLots.delete(lotId);
          selling.delete(f.client_id);
        }
        if (f.client_id === coreExiting) coreExiting = null;
      }
      continue;
    }
    filledTrades += 1;
    if (f.side === 'buy') {
      const kind: Kind = f.client_id.startsWith('c') ? 'core'
        : f.client_id.startsWith('u') ? 'catch' : 'dip';
      lots.set(f.client_id, {
        qty: BigInt(f.qty),
        entryPx: Number(BigInt(f.price)) / 1e5,
        // NOTE: fill_bar/decided_bar are bar CLOSE TIMES in ms, not seqs.
        // The fill is reported in this batch, whose seq IS the fill bar.
        bornSeq: seq,
        kind,
      });
      if (kind === 'core') coreIn = true;
    } else if (f.client_id === coreExiting) {
      lots.clear();
      selling.clear();
      pendingSellLots.clear();
      coreExiting = null;
      coreIn = false;
    } else {
      const lotId = selling.get(f.client_id);
      if (lotId !== undefined) {
        lots.delete(lotId);
        pendingSellLots.delete(lotId);
        selling.delete(f.client_id);
      }
    }
  }
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    applyFills(batch.fills, batch.seq);

    // Reconcile: if the harness says we hold nothing, no lot is open.
    const pos = state.positions.get(SYMBOL);
    const heldQty = pos === undefined ? 0n : BigInt(pos.qty);
    if (heldQty === 0n && lots.size > 0) {
      lots.clear();
      selling.clear();
      pendingSellLots.clear();
    }

    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return []; // gap minute: no new information
    closes.push(Number(BigInt(bar.c)) / 1e5);

    if (state.warmingUp) return [];
    const barIndex = batch.seq - state.warmupBars;

    // ---- core regime exit: sell everything on a real break ----
    if (coreIn && coreExiting === null && heldQty > 0n) {
      const r120 = ret(120);
      if (r120 !== null && r120 < CORE_EXIT_120) {
        const id = nextId('x');
        coreExiting = id;
        return [{
          side: 'sell', symbol: SYMBOL, qty: heldQty,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id,
        } satisfies OrderInput];
      }
    }
    if (coreExiting !== null) return []; // wait for the exit fill

    const orders: OrderInput[] = [];
    let spent = 0n;
    const cash = state.cash;

    // ---- core entry: first buy on bar 2, re-entry on 30-bar strength ----
    if (!coreBought && barIndex === 2) {
      coreBought = true;
      const size = (cash * BigInt(CORE_FRACTION_BPS)) / 10000n;
      if (size >= 100_000_000n) {
        orders.push({
          side: 'buy', symbol: SYMBOL, notional_quote_units: size,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('c'),
        });
        spent += size;
      }
    } else if (!coreIn) {
      const r30 = ret(30);
      if (r30 !== null && r30 > CORE_ENTER_30) {
        const size = ((cash - spent) * BigInt(CORE_FRACTION_BPS)) / 10000n;
        if (size >= 100_000_000n) {
          orders.push({
            side: 'buy', symbol: SYMBOL, notional_quote_units: size,
            max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('c'),
          });
          spent += size;
        }
      }
    }

    // ---- lot exits (dip + catch-up lots) ----
    for (const [id, lot] of lots) {
      if (lot.kind === 'core' || pendingSellLots.has(id)) continue;
      const px = closes[closes.length - 1];
      const tp = lot.kind === 'dip' ? DIP_TP : CATCH_TP;
      const sl = lot.kind === 'dip' ? DIP_SL : CATCH_SL;
      const maxBars = lot.kind === 'dip' ? DIP_MAX_BARS : CATCH_MAX_BARS;
      const move = px / lot.entryPx - 1;
      if (move >= tp || move <= sl || batch.seq - lot.bornSeq >= maxBars) {
        const sellId = nextId('v');
        selling.set(sellId, id);
        pendingSellLots.add(id);
        orders.push({
          side: 'sell', symbol: SYMBOL, qty: lot.qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: sellId,
        });
      }
    }

    // ---- dip entries ----
    const r10 = ret(DIP_LOOK);
    if (
      r10 !== null && r10 < DIP_ENTRY
      && openDipLots('dip').length < DIP_MAX_OPEN
      && cash - spent >= DIP_SIZE
    ) {
      orders.push({
        side: 'buy', symbol: SYMBOL, notional_quote_units: DIP_SIZE,
        max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('s'),
      });
      spent += DIP_SIZE;
    }

    // ---- catch-up entries (pace floor for the 20-trade guardrail) ----
    const behindPace = filledTrades < barIndex / PACE_PER_BARS - PACE_LAG;
    if (behindPace) {
      const r5 = ret(CATCH_LOOK);
      if (
        r5 !== null && r5 < CATCH_ENTRY
        && openDipLots('catch').length < CATCH_MAX_OPEN
        && cash - spent >= CATCH_SIZE
      ) {
        orders.push({
          side: 'buy', symbol: SYMBOL, notional_quote_units: CATCH_SIZE,
          max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('u'),
        });
        spent += CATCH_SIZE;
      }
    }

    return orders;
  },
});
