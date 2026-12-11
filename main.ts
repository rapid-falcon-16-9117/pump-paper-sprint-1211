// Dip-rider for the pump.fun paper replay (agent-fun/replay/v2).
//
// Idea: most pump.fun coins die young, but a coin whose bonding curve has
// already absorbed a substantial amount of SOL (tens of SOL of real quote
// reserve) has shown real demand. When such a coin pulls back 30-45% from
// its local peak -- a shakeout, not a collapse -- and buyers step back in,
// buy a small clip and ride the bounce with tight, mechanical exits.
//
// Guardrails baked in:
//  * only coins with substantial curve progress (peak real reserve gate),
//  * slow-rise filter: the peak must have taken time to form, vertical
//    one-slot pumps are skipped,
//  * probe sizing: the first entries are half size, full size only after
//    the probe phase has not lost money,
//  * sells are decided only from fill receipts (a recorded filled buy and
//    the position the account actually reports), never assumed fills,
//  * pacing: the final window needs round trips on at least 20 coins, so
//    if distinct-coin pace falls behind, the reserve/pullback gates relax
//    in tiers with smaller size instead of missing the bar entirely.
import { runBot, type Batch, type BotState, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000n;

// --- strategy parameters (v1, from prior-round lessons) ---
const PEAK_REAL_MIN = 40n * SOL; // substantial curve progress gate
const PULLBACK_LO = 0.3; // buy 30-45% below the local peak
const PULLBACK_HI = 0.45;
const CLIP = SOL / 10n; // ~0.10 SOL full size
const TAKE_PROFIT = 1.15; // +15%
const STOP_LOSS = 0.85; // -15%
const TIME_STOP_SLOTS = 200; // ~200 slots then out, whatever happened
const SLOW_RISE_SLOTS = 150; // peak must form over at least this many slots
// Dev tuning (24h window): buying the pullback tick itself kept catching
// falling knives (net -0.048 SOL over 37 coins); requiring price to have
// bounced 15-25% off the post-peak trough before entry cut the loss by
// more than half, at the cost of fewer coins. So the strict tier demands
// a 20% bounce, and the pacing tiers below relax it only to protect the
// 20-coin round-trip bar.
const BOUNCE = 1.2;
const PEAK_MAX_AGE = 6000; // a stale peak is not a dip, it is a corpse
const BUY_SLIPPAGE_BPS = 1500;
const SELL_SLIPPAGE_BPS = 5000;

interface CoinWatch {
  peakPrice: number;
  peakSlot: number;
  peakReal: bigint;
  troughPrice: number;
  firstSlot: number;
  crossSlot: number; // first slot real reserve reached 15 SOL (-1 = never)
  lastSlot: number;
}

interface OpenTrade {
  entryPrice: number; // SOL per token from the buy fill receipt
  entrySlot: number;
  costLamports: bigint;
}

const watch = new Map<string, CoinWatch>();
const open = new Map<string, OpenTrade>();
const traded = new Set<string>(); // mints already entered (once per coin)
const sellPending = new Set<string>();
let firstSlot = -1;
let realizedLamports = 0n;
let closedTrades = 0;

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

// Pacing tiers: strict gates while distinct-coin pace is healthy; relax
// (with smaller clips) only when behind the pace needed for 20+ coins.
function tier(
  state: BotState,
): { peakRealMin: bigint; lo: number; hi: number; clip: bigint; bounce: number } {
  const elapsed = firstSlot < 0 ? 0 : state.slot - firstSlot;
  const distinct = traded.size;
  // Pace for a ~6-hour final (~100k slots): want roughly one new coin per
  // 3,000 slots until comfortably past the 20-coin bar.
  const wanted = Math.min(36, Math.floor(elapsed / 3000));
  if (distinct >= wanted || elapsed < 10000) {
    return { peakRealMin: PEAK_REAL_MIN, lo: PULLBACK_LO, hi: PULLBACK_HI, clip: CLIP, bounce: BOUNCE };
  }
  if (elapsed < 35000) {
    return { peakRealMin: 25n * SOL, lo: 0.25, hi: 0.5, clip: (CLIP * 6n) / 10n, bounce: 1.12 };
  }
  if (elapsed < 65000 || distinct >= 16) {
    return { peakRealMin: 15n * SOL, lo: 0.22, hi: 0.55, clip: (CLIP * 4n) / 10n, bounce: 1.06 };
  }
  return { peakRealMin: 8n * SOL, lo: 0.18, hi: 0.6, clip: (CLIP * 3n) / 10n, bounce: 1.0 };
}

function clipSize(base: bigint): bigint {
  // Probe gate: half size for the first five coins, and stay at half size
  // while realized PnL is negative.
  if (traded.size < 5 || realizedLamports < 0n) return base / 2n;
  return base;
}

function onBatch(state: BotState, batch: Batch): OrderInput[] {
  if (firstSlot < 0) firstSlot = batch.slot;
  const orders: OrderInput[] = [];

  // 1) Fill receipts first: only a filled buy creates an open trade, and
  //    only a filled sell closes one. Rejected/failed orders change
  //    nothing except clearing the pending-sell marker so we can retry.
  for (const f of batch.fills) {
    if (f.side === 'buy' && f.status === 'filled') {
      const tokens = Number(BigInt(f.token_amount));
      const spent = Number(BigInt(f.quote_lamports));
      if (tokens > 0) {
        open.set(f.mint, {
          entryPrice: spent / tokens,
          entrySlot: f.slot,
          costLamports: BigInt(f.quote_lamports),
        });
      }
    } else if (f.side === 'sell') {
      sellPending.delete(f.mint);
      if (f.status === 'filled') {
        const trade = open.get(f.mint);
        if (trade) {
          realizedLamports += BigInt(f.quote_lamports) - trade.costLamports;
          closedTrades += 1;
          open.delete(f.mint);
        }
      }
    }
  }

  // 2) Update the watch table from this batch's trade events.
  const touched: { mint: string; isBuy: boolean }[] = [];
  for (const e of batch.events) {
    if (e.event !== 'TradeEvent') continue;
    const price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
    const real = BigInt(e.real_quote_reserves);
    let w = watch.get(e.mint);
    if (!w) {
      w = {
        peakPrice: price,
        peakSlot: e.slot,
        peakReal: real,
        troughPrice: price,
        firstSlot: e.slot,
        crossSlot: real >= 15n * SOL ? e.slot : -1,
        lastSlot: e.slot,
      };
      watch.set(e.mint, w);
    }
    if (w.crossSlot < 0 && real >= 15n * SOL) w.crossSlot = e.slot;
    if (price > w.peakPrice) {
      w.peakPrice = price;
      w.peakSlot = e.slot;
      w.peakReal = real;
      w.troughPrice = price;
    } else if (price < w.troughPrice) {
      w.troughPrice = price;
    }
    w.lastSlot = e.slot;
    touched.push({ mint: e.mint, isBuy: e.is_buy });
  }

  // 3) Exits: mechanical, checked against the curve the harness marks
  //    for held coins. Never sell a coin whose buy fill we have not seen.
  for (const [mint, trade] of open) {
    const holding = state.positions.get(mint);
    if (!holding || sellPending.has(mint)) continue;
    const curve = state.curves.get(mint);
    if (!curve || curve.complete) continue;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (price <= 0 || trade.entryPrice <= 0) continue;
    const ratio = price / trade.entryPrice;
    const held = batch.slot - trade.entrySlot;
    if (ratio >= TAKE_PROFIT || ratio <= STOP_LOSS || held >= TIME_STOP_SLOTS) {
      orders.push({
        side: 'sell',
        mint,
        token_amount: holding.token_amount,
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
      sellPending.add(mint);
    }
  }

  // 4) Entries: dip candidates among coins that traded this batch.
  const t = tier(state);
  let free = state.freeCashLamports();
  let slotsOpen = state.hello.caps.max_open_positions - state.committedPositionCount();
  const seenThisBatch = new Set<string>();
  for (const { mint, isBuy } of touched) {
    if (slotsOpen <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) break;
    if (seenThisBatch.has(mint) || traded.has(mint) || open.has(mint)) continue;
    seenThisBatch.add(mint);
    if (!isBuy) continue; // buyers stepping back in, not a falling knife
    const w = watch.get(mint);
    const curve = state.curves.get(mint);
    if (!w || !curve || curve.complete) continue;
    if (w.peakReal < t.peakRealMin) continue;
    // Slow-rise filter: from 15 SOL of real reserve to the peak must have
    // taken a while; a vertical pump that peaked instantly is skipped.
    const riseBase = w.crossSlot >= 0 ? w.crossSlot : w.firstSlot;
    if (w.peakSlot - riseBase < SLOW_RISE_SLOTS) continue;
    const peakAge = batch.slot - w.peakSlot;
    if (peakAge < 10 || peakAge > PEAK_MAX_AGE) continue;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (price <= 0 || w.peakPrice <= 0) continue;
    const pullback = 1 - price / w.peakPrice;
    if (pullback < t.lo || pullback > t.hi) continue;
    // Bounce confirmation: price must already be recovering off the
    // post-peak trough, not still in free fall.
    if (price < w.troughPrice * t.bounce) continue;
    // The curve must still hold a good share of its peak SOL: demand has
    // cooled, not vanished.
    if (curve.real_quote_reserves * 2n < w.peakReal) continue;
    const cap = state.maxBuyLamports(mint);
    let amount = clipSize(t.clip);
    if (amount > cap) amount = cap;
    if (amount < SOL / 100n) continue; // below the 0.01 SOL round-trip bar
    const tx = state.txFeeLamports();
    if (free < amount + tx) continue;
    orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS });
    traded.add(mint);
    free -= amount + tx;
    slotsOpen -= 1;
  }

  return orders;
}

await runBot({ onBatch });
