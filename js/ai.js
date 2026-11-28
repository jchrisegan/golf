// Computer players. They only ever look at what a person at the table could
// see: face-up cards, the discard pile, and the card in hand.
import { buildDeck, cardValue, partnerOf, scoreHand, COLUMNS } from './engine.js';

const CASUAL_GUESS = 5;

// Average value of every card the table has not seen yet.
function unseenAverage(state) {
  const cfg = state.config;
  const seen = new Set();
  for (const hand of state.hands) for (const c of hand) if (c.up) seen.add(c.card.id);
  for (const c of state.discard) seen.add(c.id);
  if (state.drawn) seen.add(state.drawn.card.id);
  let sum = 0;
  let n = 0;
  for (const c of buildDeck(cfg)) {
    if (seen.has(c.id)) continue;
    sum += cardValue(c, cfg);
    n += 1;
  }
  return n ? sum / n : CASUAL_GUESS;
}

// Expected score of a hand, counting each hidden card as `guess`.
function estimate(hand, cfg, guess) {
  let total = 0;
  for (let c = 0; c < COLUMNS; c++) {
    const a = hand[c];
    const b = hand[c + COLUMNS];
    if (a.up && b.up && a.card.r === b.card.r) continue;
    total += a.up ? cardValue(a.card, cfg) : guess;
    total += b.up ? cardValue(b.card, cfg) : guess;
  }
  return total;
}

function withCard(hand, index, card) {
  const next = hand.slice();
  next[index] = { card, up: true };
  return next;
}

// Would throwing this card away hand the next player a pair worth having?
function feedsNextPlayer(state, player, card) {
  const cfg = state.config;
  if (cardValue(card, cfg) < 4) return false;
  const hand = state.hands[(player + 1) % state.players.length];
  return hand.some((c, i) => {
    if (!c.up || c.card.r !== card.r) return false;
    const other = hand[partnerOf(i)];
    return !(other.up && other.card.r === card.r);
  });
}

function safeToGoOut(state, player, finalHand, guess) {
  const cfg = state.config;
  const n = state.players.length;
  // Never stall a hole forever.
  if (state.turnCount > 14 * n) return true;
  const mine = scoreHand(finalHand, cfg);
  let bestRival = Infinity;
  state.hands.forEach((hand, p) => {
    if (p !== player) bestRival = Math.min(bestRival, estimate(hand, cfg, guess));
  });
  const margin = cfg.outPenalty ? -2 : 1;
  return mine <= bestRival + margin;
}

function bestPlacement(state, player, card, level, rng) {
  const cfg = state.config;
  const hand = state.hands[player];
  const sharp = level === 'sharp';
  const guess = sharp ? unseenAverage(state) : CASUAL_GUESS;
  const before = estimate(hand, cfg, guess);
  let best = { index: -1, gain: -Infinity };
  for (let i = 0; i < hand.length; i++) {
    const next = withCard(hand, i, card);
    let gain = before - estimate(next, cfg, guess);
    if (sharp) {
      const goesOut = state.closer === null && next.every((c) => c.up);
      if (goesOut && !safeToGoOut(state, player, next, guess)) continue;
      if (!hand[i].up) gain += 0.3;
      else if (feedsNextPlayer(state, player, hand[i].card)) gain -= 1.5;
    } else {
      gain += (rng() - 0.5) * 4;
    }
    if (gain > best.gain) best = { index: i, gain };
  }
  return best;
}

export function chooseInitialFlip(state, player, level, rng = Math.random) {
  const hand = state.hands[player];
  const down = hand.flatMap((c, i) => (c.up ? [] : [i]));
  if (level === 'sharp') {
    // Open two different columns to keep the most pairing chances alive.
    const fresh = down.filter((i) => !hand[partnerOf(i)].up);
    if (fresh.length) return fresh[Math.floor(rng() * fresh.length)];
  }
  return down[Math.floor(rng() * down.length)];
}

export function chooseDraw(state, player, level, rng = Math.random) {
  const cfg = state.config;
  const top = state.discard[state.discard.length - 1];
  if (!top) return 'stock';
  const best = bestPlacement(state, player, top, level, rng);
  if (best.index < 0) return 'stock';
  if (level === 'sharp') {
    const lowCard = cardValue(top, cfg) <= 1;
    return best.gain >= 3.5 || (lowCard && best.gain > 0.5) ? 'discard' : 'stock';
  }
  if (rng() < 0.1) return 'stock';
  return best.gain >= 2.5 ? 'discard' : 'stock';
}

export function choosePlay(state, player, level, rng = Math.random) {
  const { card, from } = state.drawn;
  const best = bestPlacement(state, player, card, level, rng);
  if (from === 'discard') {
    // A card taken from the discard pile has to be kept.
    if (best.index >= 0) return { type: 'swap', index: best.index };
    const hand = state.hands[player];
    const up = hand.findIndex((c) => c.up);
    return { type: 'swap', index: up >= 0 ? up : 0 };
  }
  if (best.index < 0) return { type: 'discard' };
  if (level === 'sharp') {
    const floor = feedsNextPlayer(state, player, card) ? -1 : 1;
    return best.gain >= floor ? { type: 'swap', index: best.index } : { type: 'discard' };
  }
  return best.gain > 0.5 ? { type: 'swap', index: best.index } : { type: 'discard' };
}

export function chooseFlip(state, player, level, rng = Math.random) {
  const down = state.hands[player].flatMap((c, i) => (c.up ? [] : [i]));
  return down[Math.floor(rng() * down.length)];
}
