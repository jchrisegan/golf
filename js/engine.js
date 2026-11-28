// Rules for six-card Golf. Pure logic: no DOM, no storage, no timers.
// A hand is six slots laid out as two rows of three:
//   0 1 2
//   3 4 5
// Slots i and i+3 share a column.

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['S', 'H', 'D', 'C'];
export const HAND_SIZE = 6;
export const COLUMNS = 3;

export const DEFAULT_CONFIG = Object.freeze({
  holes: 9,
  jokers: false,
  twosNegative: true,
  flipOnDiscard: false,
  outPenalty: false,
});

export const OUT_PENALTY = 10;
export const JOKER_VALUE = -5;

export function cardValue(card, cfg = DEFAULT_CONFIG) {
  switch (card.r) {
    case 'JK': return JOKER_VALUE;
    case 'K': return 0;
    case 'A': return 1;
    case 'J':
    case 'Q': return 10;
    case '2': return cfg.twosNegative ? -2 : 2;
    default: return Number(card.r);
  }
}

export function buildDeck(cfg = DEFAULT_CONFIG) {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ r, s, id: r + s });
  if (cfg.jokers) {
    deck.push({ r: 'JK', s: null, id: 'JK1' });
    deck.push({ r: 'JK', s: null, id: 'JK2' });
  }
  return deck;
}

export function shuffle(cards, rng = Math.random) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

// Small deterministic generator so tests and simulations can be replayed.
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const partnerOf = (i) => (i < COLUMNS ? i + COLUMNS : i - COLUMNS);

// Score a hand. With onlyUp, face-down cards count for nothing and a pair
// only cancels once both of its cards are showing.
export function scoreHand(hand, cfg = DEFAULT_CONFIG, onlyUp = false) {
  let total = 0;
  for (let c = 0; c < COLUMNS; c++) {
    const a = hand[c];
    const b = hand[c + COLUMNS];
    const countA = !onlyUp || a.up;
    const countB = !onlyUp || b.up;
    if (countA && countB && a.card.r === b.card.r) continue;
    if (countA) total += cardValue(a.card, cfg);
    if (countB) total += cardValue(b.card, cfg);
  }
  return total;
}

export function pairedColumns(hand) {
  const out = [];
  for (let c = 0; c < COLUMNS; c++) {
    const a = hand[c];
    const b = hand[c + COLUMNS];
    out.push(a.up && b.up && a.card.r === b.card.r);
  }
  return out;
}

export const faceDownCount = (hand) => hand.reduce((n, c) => n + (c.up ? 0 : 1), 0);

function fail(msg) {
  throw new Error(msg);
}

export function newMatch(players, config = {}, rng = Math.random) {
  if (players.length < 2 || players.length > 4) fail('Golf needs 2 to 4 players');
  const state = {
    config: { ...DEFAULT_CONFIG, ...config },
    players: players.map((p) => ({ ...p })),
    scores: players.map(() => []),
    hole: 0,
    dealer: players.length - 1,
    phase: 'flip',
    stock: [],
    discard: [],
    hands: [],
    flipsLeft: [],
    turn: 0,
    turnCount: 0,
    drawn: null,
    mustFlip: false,
    closer: null,
    finalTurnsLeft: 0,
    lastHole: null,
  };
  dealHole(state, rng);
  return state;
}

function dealHole(state, rng) {
  const n = state.players.length;
  const deck = shuffle(buildDeck(state.config), rng);
  state.hole += 1;
  state.hands = state.players.map(() => []);
  for (let i = 0; i < HAND_SIZE; i++) {
    for (let p = 0; p < n; p++) state.hands[p].push({ card: deck.pop(), up: false });
  }
  state.discard = [deck.pop()];
  state.stock = deck;
  state.phase = 'flip';
  state.flipsLeft = state.players.map(() => 2);
  state.turn = (state.dealer + 1) % n;
  state.turnCount = 0;
  state.drawn = null;
  state.mustFlip = false;
  state.closer = null;
  state.finalTurnsLeft = 0;
  state.lastHole = null;
}

// Opening flips: every player turns over two cards, in any order.
export function flipInitial(state, player, index) {
  if (state.phase !== 'flip') fail('Not the opening flip');
  if (state.flipsLeft[player] <= 0) fail('No flips left');
  const slot = state.hands[player][index];
  if (!slot || slot.up) fail('Card already face up');
  slot.up = true;
  state.flipsLeft[player] -= 1;
  if (state.flipsLeft.every((f) => f === 0)) state.phase = 'play';
}

function assertCanDraw(state) {
  if (state.phase !== 'play') fail('Hole is not in play');
  if (state.drawn) fail('Already holding a card');
  if (state.mustFlip) fail('Flip a card first');
}

export function drawStock(state, rng = Math.random) {
  assertCanDraw(state);
  if (state.stock.length === 0) {
    const top = state.discard.pop();
    state.stock = shuffle(state.discard, rng);
    state.discard = [top];
  }
  if (state.stock.length === 0) fail('No cards left to draw');
  state.drawn = { card: state.stock.pop(), from: 'stock' };
}

export function takeDiscard(state) {
  assertCanDraw(state);
  if (state.discard.length === 0) fail('Discard pile is empty');
  state.drawn = { card: state.discard.pop(), from: 'discard' };
}

// Changing your mind is allowed for the discard only: its card was already public.
export function undoTake(state) {
  if (!state.drawn || state.drawn.from !== 'discard') fail('Nothing to put back');
  state.discard.push(state.drawn.card);
  state.drawn = null;
}

export function swap(state, index) {
  if (state.phase !== 'play' || !state.drawn) fail('Draw a card first');
  const hand = state.hands[state.turn];
  const old = hand[index];
  if (!old) fail('No such card');
  hand[index] = { card: state.drawn.card, up: true };
  state.discard.push(old.card);
  state.drawn = null;
  endTurn(state);
}

export function discardDrawn(state) {
  if (state.phase !== 'play' || !state.drawn) fail('Draw a card first');
  if (state.drawn.from !== 'stock') fail('A card taken from the discard pile must be swapped');
  state.discard.push(state.drawn.card);
  state.drawn = null;
  // House rule: discarding costs you a flip, unless that would force you out.
  if (state.config.flipOnDiscard && faceDownCount(state.hands[state.turn]) > 1) {
    state.mustFlip = true;
  } else {
    endTurn(state);
  }
}

export function flipAfterDiscard(state, index) {
  if (state.phase !== 'play' || !state.mustFlip) fail('No flip owed');
  const slot = state.hands[state.turn][index];
  if (!slot || slot.up) fail('Card already face up');
  slot.up = true;
  state.mustFlip = false;
  endTurn(state);
}

function endTurn(state) {
  const n = state.players.length;
  const p = state.turn;
  state.turnCount += 1;
  if (state.closer === null) {
    if (state.hands[p].every((c) => c.up)) {
      state.closer = p;
      state.finalTurnsLeft = n - 1;
    }
  } else {
    state.finalTurnsLeft -= 1;
  }
  if (state.closer !== null && state.finalTurnsLeft === 0) {
    finishHole(state);
  } else {
    state.turn = (p + 1) % n;
  }
}

function finishHole(state) {
  const cfg = state.config;
  for (const hand of state.hands) for (const c of hand) c.up = true;
  const raw = state.hands.map((h) => scoreHand(h, cfg));
  const final = raw.slice();
  let penalized = null;
  if (cfg.outPenalty && state.closer !== null) {
    const beaten = raw.some((s, p) => p !== state.closer && s <= raw[state.closer]);
    if (beaten) {
      penalized = state.closer;
      final[state.closer] += OUT_PENALTY;
    }
  }
  final.forEach((s, p) => state.scores[p].push(s));
  state.lastHole = { raw, final, penalized, closer: state.closer };
  state.phase = state.hole >= cfg.holes ? 'matchOver' : 'holeOver';
}

export function nextHole(state, rng = Math.random) {
  if (state.phase !== 'holeOver') fail('Hole is not finished');
  state.dealer = (state.dealer + 1) % state.players.length;
  dealHole(state, rng);
}

export const totals = (state) => state.scores.map((s) => s.reduce((a, b) => a + b, 0));

export function winners(state) {
  const t = totals(state);
  const best = Math.min(...t);
  return t.flatMap((s, p) => (s === best ? [p] : []));
}

// Finishing places, 1 = best. Players on the same total share a place.
export function places(state) {
  const t = totals(state);
  return t.map((s) => 1 + t.filter((o) => o < s).length);
}
