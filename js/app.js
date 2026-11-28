// Golf — screens, table, turns and animation. Rules live in engine.js.
import * as G from './engine.js';
import * as AI from './ai.js';
import { sfx, setSoundEnabled, unlockAudio } from './sound.js';

const VERSION = '1.1';
const SAVE_VERSION = 1;
const COLORS = ['#5ab0ff', '#ff7aa8', '#5fe6b5', '#ffd166'];
const BOT_NAMES = ['Birdie', 'Bogey', 'Caddie', 'Mulligan'];
const EDGE_NAMES = ['Bottom', 'Left', 'Top', 'Right'];
const POS_ANGLE = [0, 90, 180, -90];

const $ = (sel, root = document) => root.querySelector(sel);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signed = (n) => (n < 0 ? `−${Math.abs(n)}` : String(n));

function el(tag, cls, html) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html != null) node.innerHTML = html;
  return node;
}

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(`golf.${key}`);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`golf.${key}`, JSON.stringify(value));
    } catch { /* storage full or blocked: the game still plays */ }
  },
  del(key) {
    try {
      localStorage.removeItem(`golf.${key}`);
    } catch { /* nothing to remove */ }
  },
};

function defaultSetup() {
  return {
    mode: 'table',
    holes: 9,
    guide: true,
    rules: { jokers: false, twosNegative: true, flipOnDiscard: false, outPenalty: false },
    seats: [
      { kind: 'human', name: 'Player 1', level: 'sharp' },
      { kind: 'bot', name: 'Player 2', level: 'casual' },
      { kind: 'bot', name: 'Player 3', level: 'sharp' },
      { kind: 'bot', name: 'Player 4', level: 'casual' },
    ],
  };
}

function loadSetup() {
  const base = defaultSetup();
  const saved = store.get('setup', null);
  if (!saved || !Array.isArray(saved.seats) || saved.seats.length !== 4) return base;
  return { ...base, ...saved, rules: { ...base.rules, ...saved.rules } };
}

const app = {
  mode: 'table',
  game: null,
  viewer: 0,
  busy: false,
  handing: false,
  flipDone: false,
  outAnnounced: false,
  epoch: 0,
  clusterAng: 0,
  seatEls: [],
  hint: null,
  flash: {},
  flashMark: {},
  settings: { sound: true, hints: true, ...store.get('settings', {}) },
  setup: loadSetup(),
};
setSoundEnabled(app.settings.sound);

// ---------- Cards ----------

const faceClass = (card) => (card.r === 'JK' ? 'joker' : card.s === 'H' || card.s === 'D' ? 'red' : 'black');

function faceHTML(card, cfg) {
  const pv = `<span class="pv">${signed(G.cardValue(card, cfg))}</span>`;
  if (card.r === 'JK') return `<span class="rk">★</span><svg class="big"><use href="#s-JK"/></svg>${pv}`;
  return `<span class="rk">${card.r}</span><svg class="st"><use href="#s-${card.s}"/></svg><svg class="big"><use href="#s-${card.s}"/></svg>${pv}`;
}

function cardHTML(card, up, cfg) {
  return `<div class="card${up ? ' up' : ''}"><div class="face back"></div><div class="face front ${faceClass(card)}">${faceHTML(card, cfg)}</div></div>`;
}

function setFace(cardEl, card, cfg) {
  if (cardEl.dataset.id === card.id) return;
  const front = $('.front', cardEl);
  front.className = `face front ${faceClass(card)}`;
  front.innerHTML = faceHTML(card, cfg);
  cardEl.dataset.id = card.id;
}

// ---------- Screens ----------

function show(name) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === name));
}

function isIosBrowserTab() {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  return ios && !standalone;
}

function renderHome() {
  const save = loadSave();
  const cfg = G.DEFAULT_CONFIG;
  const fan = [{ r: 'K', s: 'H', id: 'KH' }, { r: 'A', s: 'S', id: 'AS' }, { r: '2', s: 'D', id: '2D' }];
  const resume = save
    ? `<button class="btn" data-act="resume">Resume game <small>Hole ${save.game.hole} of ${save.game.config.holes}</small></button>`
    : '';
  const tip = isIosBrowserTab() ? 'For full screen, tap Share, then Add to Home Screen.' : `Version ${VERSION}`;
  $('#home').innerHTML = `
    <div class="home-wrap">
      <div class="hero">
        <div class="fan">${fan.map((c) => `<div class="slot">${cardHTML(c, true, cfg)}</div>`).join('')}</div>
        <h1>Golf</h1>
        <p>Six cards. Lowest score wins.</p>
      </div>
      <div class="menu glass">
        <button class="btn primary" data-act="new">New game</button>
        ${resume}
        <button class="btn" data-act="rules">How to play</button>
        <button class="btn" data-act="board">Leaderboard</button>
      </div>
      <div class="foot">${tip}</div>
    </div>`;
  show('home');
}

$('#home').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  unlockAudio();
  sfx.tap();
  const act = btn.dataset.act;
  if (act === 'new') renderSetup();
  else if (act === 'resume') resumeSaved();
  else if (act === 'rules') openRules(app.setup.rules);
  else if (act === 'board') openBoard();
});

// ---------- Setup ----------

const RULES = [
  ['jokers', 'Jokers', `Add two jokers, worth ${signed(G.JOKER_VALUE)} each.`],
  ['twosNegative', 'Twos are −2', 'Off: a two counts as 2.'],
  ['flipOnDiscard', 'Discard, then flip', 'Throwing back a drawn card means turning one of yours over.'],
  ['outPenalty', 'Penalty for going out high', 'Go out without the lowest score and take 10 extra.'],
];

function renderSetup() {
  const s = app.setup;
  const seg = (items, current, attr) =>
    items.map(([value, label]) => `<button ${attr}="${value}" class="${value === current ? 'on' : ''}">${label}</button>`).join('');
  const seatRow = (seat, i) => {
    let last = '<span class="seat-empty">No one here</span>';
    if (seat.kind === 'human') {
      last = `<input class="field" data-name="${i}" maxlength="12" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Name" value="${esc(seat.name || '')}">`;
    } else if (seat.kind === 'bot') {
      last = `<div class="seg" data-seat="${i}">${seg([['casual', 'Casual'], ['sharp', 'Sharp']], seat.level, 'data-level')}</div>`;
    }
    const tag = s.mode === 'table' ? EDGE_NAMES[i] : `Seat ${i + 1}`;
    return `
      <div class="seat-row" style="--pc:${COLORS[i]}">
        <div class="seat-tag"><span class="dot"></span>${tag}</div>
        <div class="seg" data-seat="${i}">${seg([['human', 'Person'], ['bot', 'Computer'], ['none', 'Empty']], seat.kind, 'data-kind')}</div>
        ${last}
      </div>`;
  };
  const optRow = (key, on, title, sub) => `
        <button class="toggle-row ${on ? 'on' : ''}" data-opt="${key}" role="switch" aria-checked="${!!on}">
          <div><b>${title}</b><span>${sub}</span></div><i class="switch"></i>
        </button>`;
  const modeNote = s.mode === 'table'
    ? 'Lay the iPad flat in the middle. Each hand faces the edge its player sits at.'
    : 'Hand the iPad around. The player whose turn it is gets the big hand at the bottom.';
  $('#setup').innerHTML = `
    <div class="setup-wrap">
      <div class="setup-head"><h2>New game</h2><button class="btn slim" data-act="back">Back</button></div>
      <div class="panel glass">
        <h3>How you're playing</h3>
        <div class="seg mode-seg">
          <button data-mode="table" class="${s.mode === 'table' ? 'on' : ''}"><svg><use href="#i-table"/></svg>Table</button>
          <button data-mode="pass" class="${s.mode === 'pass' ? 'on' : ''}"><svg><use href="#i-pass"/></svg>Pass and play</button>
        </div>
        <p class="note">${modeNote}</p>
      </div>
      <div class="panel glass">
        <h3>Players</h3>
        ${s.seats.map(seatRow).join('')}
      </div>
      <div class="panel glass">
        <h3>Holes</h3>
        <div class="seg">${seg([[3, '3 · quick'], [9, '9 · classic'], [18, '18 · full round']], s.holes, 'data-holes')}</div>
      </div>
      <div class="panel glass">
        <h3>Help</h3>
        ${optRow('guide', s.guide, 'Guided first hole', 'Gold rings show what to tap during hole one.')}
        ${optRow('hints', app.settings.hints, 'Hint button', 'A lightbulb by your name suggests a move when you ask.')}
      </div>
      <div class="panel glass">
        <h3>House rules</h3>
        ${RULES.map(([key, title, sub]) => `
          <button class="toggle-row ${s.rules[key] ? 'on' : ''}" data-rule="${key}" role="switch" aria-checked="${!!s.rules[key]}">
            <div><b>${title}</b><span>${sub}</span></div><i class="switch"></i>
          </button>`).join('')}
      </div>
      <div class="setup-go">
        <div class="warn"></div>
        <button class="btn primary" data-act="start">Deal the cards</button>
      </div>
    </div>`;
  show('setup');
}

$('#setup').addEventListener('input', (e) => {
  const i = e.target.dataset.name;
  if (i == null) return;
  app.setup.seats[+i].name = e.target.value;
  store.set('setup', app.setup);
});

$('#setup').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  unlockAudio();
  const s = app.setup;
  const d = btn.dataset;
  const seatBox = btn.closest('[data-seat]');
  if (d.act === 'back') { sfx.tap(); return renderHome(); }
  if (d.act === 'start') return startFromSetup();
  if (d.mode) s.mode = d.mode;
  else if (d.holes) s.holes = +d.holes;
  else if (d.rule) s.rules[d.rule] = !s.rules[d.rule];
  else if (d.opt === 'guide') s.guide = !s.guide;
  else if (d.opt === 'hints') {
    app.settings.hints = !app.settings.hints;
    store.set('settings', app.settings);
  }
  else if (d.kind && seatBox) s.seats[+seatBox.dataset.seat].kind = d.kind;
  else if (d.level && seatBox) s.seats[+seatBox.dataset.seat].level = d.level;
  else return;
  sfx.tap();
  store.set('setup', s);
  const scroll = $('#setup').scrollTop;
  renderSetup();
  $('#setup').scrollTop = scroll;
});

function startFromSetup() {
  const s = app.setup;
  const players = [];
  s.seats.forEach((seat, i) => {
    if (seat.kind === 'none') return;
    const human = seat.kind === 'human';
    players.push({
      name: human ? (seat.name || '').trim() || `Player ${i + 1}` : BOT_NAMES[i],
      kind: seat.kind,
      level: seat.level,
      pos: i,
      color: COLORS[i],
    });
  });
  if (players.length < 2) {
    $('#setup .warn').textContent = 'Golf needs at least two players.';
    return;
  }
  sfx.tap();
  startMatch(players, { ...s.rules, holes: s.holes }, s.mode, s.guide);
}

// ---------- Match lifecycle ----------

const isHuman = (p) => app.game.players[p].kind === 'human';
const humans = () => app.game.players.flatMap((pl, p) => (pl.kind === 'human' ? [p] : []));

function turnOrderFrom(start) {
  const n = app.game.players.length;
  return Array.from({ length: n }, (_, k) => (start + k) % n);
}

function save() {
  if (!app.game) return;
  store.set('save', { v: SAVE_VERSION, game: app.game, mode: app.mode, viewer: app.viewer });
}

function loadSave() {
  const s = store.get('save', null);
  if (!s || s.v !== SAVE_VERSION || !s.game || !Array.isArray(s.game.players)) return null;
  return s;
}

function startMatch(players, config, mode, coach = false) {
  app.game = G.newMatch(players, config);
  app.game.coach = coach && players.some((pl) => pl.kind === 'human');
  app.mode = mode;
  app.viewer = -1;
  save();
  show('game');
  enterTable(true);
  if (app.game.coach) openCoachIntro();
}

function resumeSaved() {
  const s = loadSave();
  if (!s) return renderHome();
  app.game = s.game;
  app.mode = s.mode === 'pass' ? 'pass' : 'table';
  app.viewer = s.viewer ?? -1;
  show('game');
  enterTable(false);
}

function leaveGame() {
  app.epoch += 1;
  app.busy = false;
  app.handing = false;
  releaseWakeLock();
  renderHome();
}

// Build the table for the current state and pick the game up from wherever it is.
function enterTable(dealing) {
  const g = app.game;
  app.epoch += 1;
  app.busy = false;
  app.handing = false;
  app.flipDone = g.phase !== 'flip';
  app.outAnnounced = g.closer !== null;
  app.clusterAng = 0;
  app.hint = null;
  app.flash = {};
  app.flashMark = {};
  chooseViewer();
  buildTable(dealing);
  layout();
  sync();
  requestWakeLock();
  if (g.phase === 'flip') runFlipPhase();
  else if (g.phase === 'play') nextTurn();
}

// Pass and play needs someone at the bottom of the screen. Keep the current
// person if they are still valid, otherwise the next person due to act.
function chooseViewer() {
  const g = app.game;
  const people = humans();
  if (!people.length) { app.viewer = 0; return; }
  if (people.includes(app.viewer)) return;
  const order = turnOrderFrom(g.turn);
  app.viewer = order.find((p) => isHuman(p)) ?? people[0];
}

function buildTable(dealing) {
  const g = app.game;
  const table = $('#table');
  table.className = `mode-${app.mode}${dealing ? ' dealing' : ''}`;
  table.innerHTML = '';
  app.seatEls = g.players.map((pl, p) => {
    const seat = el('div', `seat pos-${pl.pos}`);
    seat.dataset.seat = p;
    seat.style.setProperty('--pc', pl.color);
    const slots = Array.from({ length: G.HAND_SIZE }, (_, i) => `
      <button class="slot${i < G.COLUMNS ? ' top' : ''}" data-seat="${p}" data-i="${i}" style="--d:${p * 2 + i}" aria-label="${esc(pl.name)} card ${i + 1}">
        <div class="card"><div class="face back"></div><div class="face front"></div></div>
      </button>`).join('');
    seat.innerHTML = `
      <div class="tray glass"><div class="grid">${slots}</div></div>
      <div class="pill glass"><span class="dot"></span><span class="nm">${esc(pl.name)}</span><span class="sc"></span><span class="hint"></span><button class="tip" aria-label="Hint" hidden><svg><use href="#i-bulb"/></svg></button></div>`;
    return seat;
  });
  const center = el('div', 'center', `
    <div class="cluster glass">
      <button class="pile" id="stock" aria-label="Draw pile"><div class="card"><div class="face back"></div></div><span class="count"></span></button>
      <button class="pile" id="discard" aria-label="Discard pile"><div class="empty"></div><div class="card up snap"><div class="face back"></div><div class="face front"></div></div></button>
      <div class="held off" id="held"><div class="card up"><div class="face back"></div><div class="face front"></div></div></div>
      <button class="btn primary" id="scoresBtn">See scores</button>
    </div>`);
  if (app.mode === 'table') {
    table.append(...app.seatEls, center);
  } else {
    table.append(el('div', 'minis'), center, el('div', 'mainseat'));
    placeSeats();
  }
  if (dealing) setTimeout(() => table.classList.remove('dealing'), 1400);
}

function placeSeats() {
  if (app.mode !== 'pass') return;
  const n = app.game.players.length;
  $('.mainseat').append(app.seatEls[app.viewer]);
  for (let k = 1; k < n; k++) $('.minis').append(app.seatEls[(app.viewer + k) % n]);
}

// Size the cards so every seat fits whatever screen and orientation we have.
function layout() {
  const g = app.game;
  const table = $('#table');
  if (!g || !table.clientWidth) return;
  const W = table.clientWidth;
  const H = table.clientHeight;
  if (app.mode === 'table') {
    const pos = g.players.map((pl) => pl.pos);
    const vertical = pos.includes(0) || pos.includes(2);
    const sideways = pos.includes(1) || pos.includes(3);
    let h = Math.min(
      vertical ? (H - 124) / 6.45 : (H - 40) / 2.5,
      sideways ? (W - 124) / 6.45 : (W - 40) / 2.5,
    );
    if (vertical && sideways) h = Math.min(h, Math.max((W - 102) / 7.06, (H - 102) / 7.06));
    table.style.setProperty('--ch', `${clamp(h, 40, 190)}px`);
  } else {
    const rivals = g.players.length - 1;
    const h = clamp(Math.min((H - 158) / 4.52, (W - 28) / 2.45), 60, 230);
    const hm = Math.min(h * 0.45, ((W - 16 - (rivals - 1) * 12) / rivals - 4) / 2.45);
    table.style.setProperty('--ch', `${h}px`);
    table.style.setProperty('--chm', `${Math.max(hm, 30)}px`);
    table.style.setProperty('--chp', `${h * 0.8}px`);
    table.classList.toggle('tight', W < 700);
  }
}

window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 250));

// ---------- Rendering the table from game state ----------

const slotEl = (p, i) => $(`.slot[data-i="${i}"]`, app.seatEls[p]);
const mayAct = (p) => !app.busy && isHuman(p) && (app.mode === 'table' || p === app.viewer);

function hintFor(p) {
  const g = app.game;
  const bot = !isHuman(p);
  if (g.phase === 'flip') {
    if (g.flipsLeft[p] === 0) return 'Ready';
    if (bot) return '';
    if (app.mode === 'pass' && p !== app.viewer) return 'Waiting';
    return g.flipsLeft[p] === 2 ? 'Flip two cards' : 'Flip one more';
  }
  if (g.phase === 'play') {
    if (g.closer === p) return 'Out';
    if (g.turn !== p) return '';
    if (bot) return 'Thinking…';
    if (g.mustFlip) return 'Flip a card';
    const last = g.closer !== null ? 'Last turn · ' : '';
    if (!g.drawn) return `${last}Draw a card`;
    return g.drawn.from === 'stock' ? `${last}Swap it or discard it` : `${last}Pick a card to swap`;
  }
  const lh = g.lastHole;
  if (!lh) return '';
  if (lh.penalized === p) return `+${G.OUT_PENALTY} penalty`;
  if (lh.final[p] === Math.min(...lh.final)) return 'Low score';
  return lh.closer === p ? 'Went out' : '';
}

// ---------- Hints and the guided first hole ----------

const RANK_WORDS = { A: 'ace', J: 'jack', Q: 'queen', K: 'king', JK: 'joker' };
const cardWord = (card) => RANK_WORDS[card.r] || card.r;
const guided = () => !!app.game.coach && app.game.hole === 1;

function isActing(p) {
  const g = app.game;
  return g.phase === 'flip' ? g.flipsLeft[p] > 0 : g.phase === 'play' && g.turn === p;
}

// Changes whenever the table does, so a hint never outlives the moment it was for.
function stateSig() {
  const g = app.game;
  return [g.hole, g.turnCount, g.phase, g.drawn ? g.drawn.card.id : '', g.mustFlip, g.flipsLeft.join('')].join('|');
}

// The note and gold ring for a seat: always during a guided hole, otherwise
// only after that player taps the lightbulb.
function tipFor(p) {
  if (!mayAct(p) || !isActing(p)) return null;
  const asked = app.hint && app.hint.seat === p && app.hint.sig === stateSig();
  if (!asked && !guided()) return null;
  return buildTip(AI.advise(app.game, p), p);
}

function buildTip(a, p) {
  const g = app.game;
  const last = g.closer !== null ? 'Last turn. ' : '';
  if (a.step === 'open') {
    return { text: g.flipsLeft[p] === 2 ? 'Tap two cards to turn them over. Different columns is best.' : 'Now one more, in a different column.' };
  }
  if (a.step === 'flip') return { text: 'Tap a face-down card to turn it over.' };
  const name = a.card ? cardWord(a.card) : '';
  if (a.step === 'draw') {
    if (a.pick === 'stock') {
      return { text: `${last}${a.card ? `The ${name} showing won't help. ` : ''}Tap the draw pile.`, target: { kind: 'stock' } };
    }
    let why = `It is only worth ${signed(G.cardValue(a.card, g.config))}.`;
    if (a.why === 'pair') why = 'It pairs with yours and that column scores zero.';
    else if (a.why === 'replaceUp') why = `It beats your ${cardWord(a.old)} by ${a.saves}.`;
    return { text: `${last}Take the ${name}. ${why}`, target: { kind: 'discard' } };
  }
  if (a.type === 'discard') {
    const text = a.why === 'holdBack'
      ? 'Throw it back. Going out now would leave you behind.'
      : 'Not worth keeping. Tap the discard pile to throw it back.';
    return { text, target: { kind: 'discard' } };
  }
  let text = `Swap it for your ${a.old ? cardWord(a.old) : ''}. Throwing it back would help the next player.`;
  if (a.why === 'pair') text = `Put it with your other ${name}. A matching column scores zero.`;
  else if (a.why === 'replaceDown') text = `${g.drawn?.from === 'stock' ? 'Worth keeping. ' : ''}Swap it for the ringed face-down card.`;
  else if (a.saves > 0) text = `Swap it for your ${cardWord(a.old)} and save ${a.saves}.`;
  return { text, target: { kind: 'slot', index: a.index } };
}

// A short note on a seat's name pill that clears itself.
function flashOn(p, text, ms = 3600) {
  const mark = {};
  app.flash[p] = text;
  app.flashMark[p] = mark;
  sync();
  setTimeout(() => {
    if (app.flashMark[p] !== mark) return;
    delete app.flash[p];
    sync();
  }, ms);
}

function sync() {
  const g = app.game;
  if (!g || !app.seatEls.length) return;
  const cfg = g.config;
  const over = g.phase === 'holeOver' || g.phase === 'matchOver';
  const targets = [];

  g.hands.forEach((hand, p) => {
    const seat = app.seatEls[p];
    const pairs = G.pairedColumns(hand);
    const can = mayAct(p);
    hand.forEach((c, i) => {
      const slot = slotEl(p, i);
      const cardEl = slot.firstElementChild;
      if (c.up) setFace(cardEl, c.card, cfg);
      else cardEl.dataset.id = '';
      cardEl.classList.toggle('up', c.up);
      slot.classList.toggle('paired', pairs[i % G.COLUMNS]);
      let tappable = false;
      if (can && g.phase === 'flip') tappable = g.flipsLeft[p] > 0 && !c.up;
      else if (can && g.phase === 'play' && g.turn === p) tappable = g.mustFlip ? !c.up : !!g.drawn;
      slot.classList.toggle('can', tappable);
    });
    const active = g.phase === 'play'
      ? g.turn === p
      : g.phase === 'flip' && g.flipsLeft[p] > 0 && isHuman(p) && (app.mode === 'table' || p === app.viewer);
    seat.classList.toggle('active', active);
    $('.sc', seat).textContent = signed(over && g.lastHole ? g.lastHole.final[p] : G.scoreHand(hand, cfg, true));
    const tip = tipFor(p);
    const flash = app.flash[p];
    if (tip?.target) targets.push({ p, ...tip.target });
    $('.pill', seat).classList.toggle('coach', !!(tip || flash));
    $('.hint', seat).textContent = flash || (tip ? tip.text : hintFor(p));
    $('.tip', seat).hidden = !(app.settings.hints && !tip && !flash && isActing(p) && mayAct(p));
  });

  const cluster = $('.cluster');
  const stock = $('#stock');
  const discard = $('#discard');
  const held = $('#held');
  const turnCan = g.phase === 'play' && mayAct(g.turn);
  cluster.style.setProperty('--pc', g.players[g.turn].color);
  cluster.classList.toggle('over', over && !app.busy);
  $('#scoresBtn').textContent = g.phase === 'matchOver' ? 'See results' : 'See scores';

  $('.count', stock).textContent = g.stock.length;
  stock.classList.toggle('low', g.stock.length < 4);
  stock.firstElementChild.style.visibility = g.stock.length ? '' : 'hidden';
  stock.classList.toggle('can', turnCan && !g.drawn && !g.mustFlip);

  const top = g.discard[g.discard.length - 1];
  const discardCard = $('.card', discard);
  discardCard.style.visibility = top ? '' : 'hidden';
  if (top) setFace(discardCard, top, cfg);
  discard.classList.toggle('can', turnCan && !g.mustFlip);

  if (g.drawn) {
    held.classList.remove('off');
    held.classList.toggle('over-stock', g.drawn.from === 'stock');
    held.classList.toggle('over-discard', g.drawn.from === 'discard');
    setFace(held.firstElementChild, g.drawn.card, cfg);
    held.firstElementChild.classList.add('up');
  } else {
    held.classList.add('off');
  }

  document.querySelectorAll('#table .hinted').forEach((node) => node.classList.remove('hinted'));
  for (const t of targets) (t.kind === 'slot' ? slotEl(t.p, t.index) : $(`#${t.kind}`)).classList.add('hinted');

  if (app.mode === 'table') {
    const want = over ? 0 : POS_ANGLE[g.players[g.turn].pos];
    app.clusterAng += shortestTurn(want - app.clusterAng);
    cluster.style.transform = `rotate(${app.clusterAng}deg)`;
  } else {
    cluster.style.transform = '';
  }

  $('#holeBtn span').textContent = `Hole ${g.hole} of ${cfg.holes}`;
}

function shortestTurn(delta) {
  return ((((delta + 180) % 360) + 360) % 360) - 180;
}

// ---------- Flying cards ----------

function centerOf(node) {
  const r = node.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function angleOf(node) {
  if (app.mode !== 'table') return 0;
  const seat = node.closest('.seat');
  return seat ? POS_ANGLE[app.game.players[+seat.dataset.seat].pos] : app.clusterAng;
}

async function fly({ card, from, to, startUp = true, endUp = true, delay = 0 }) {
  const cfg = app.game.config;
  const a = centerOf(from);
  const b = centerOf(to);
  const h0 = from.offsetHeight || 100;
  const scale = (to.offsetHeight || h0) / h0;
  const a0 = angleOf(from);
  const a1 = a0 + shortestTurn(angleOf(to) - a0);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const flyer = el('div', 'flyer', cardHTML(card, startUp, cfg));
  flyer.style.cssText = `--ch:${h0}px;left:${a.x}px;top:${a.y}px;transform:translate(-50%,-50%) rotate(${a0}deg)`;
  $('#fx').append(flyer);
  if (startUp !== endUp) {
    requestAnimationFrame(() => requestAnimationFrame(() => flyer.firstElementChild.classList.toggle('up', endUp)));
  }
  const frame = (t, lift) =>
    `translate(calc(-50% + ${dx * t}px), calc(-50% + ${dy * t}px)) rotate(${a0 + (a1 - a0) * t}deg) scale(${(1 + (scale - 1) * t) * lift})`;
  const anim = flyer.animate(
    [{ transform: frame(0, 1) }, { transform: frame(0.5, 1.14), offset: 0.5 }, { transform: frame(1, 1) }],
    { duration: 470, delay, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)', fill: 'both' },
  );
  try {
    await anim.finished;
  } catch { /* animation cancelled: carry on */ }
  return flyer;
}

// Reveal face-down cards one after another when a hole ends.
function staggerReveal() {
  let k = 0;
  document.querySelectorAll('#table .slot .card:not(.up)').forEach((cardEl) => {
    cardEl.style.transitionDelay = `${k++ * 90}ms`;
    setTimeout(() => { cardEl.style.transitionDelay = ''; }, 2600);
  });
}

function settle(slot) {
  const g = app.game;
  const cardEl = slot.firstElementChild;
  if (g.phase !== 'play') staggerReveal();
  cardEl.classList.add('snap');
  cardEl.style.transitionDelay = '';
  sync();
  void cardEl.offsetWidth;
  cardEl.classList.remove('snap');
  slot.classList.remove('away');
}

// ---------- Actions (shared by people and computer players) ----------

async function performDraw(source) {
  const g = app.game;
  const was = app.busy;
  app.busy = true;
  if (source === 'stock') G.drawStock(g);
  else G.takeDiscard(g);
  save();
  sfx.draw();
  const held = $('#held');
  const cardEl = held.firstElementChild;
  held.classList.add('pre');
  sync();
  if (source === 'stock') {
    cardEl.classList.add('snap');
    cardEl.classList.remove('up');
    void cardEl.offsetWidth;
    cardEl.classList.remove('snap');
    cardEl.classList.add('up');
  }
  void held.offsetWidth;
  held.classList.remove('pre');
  await wait(380);
  app.busy = was;
  sync();
}

async function performSwap(index) {
  const g = app.game;
  const p = g.turn;
  const was = app.busy;
  app.busy = true;
  const slot = slotEl(p, index);
  const held = $('#held');
  const old = g.hands[p][index];
  const drawn = g.drawn.card;
  const hadPair = G.pairedColumns(g.hands[p])[index % G.COLUMNS];
  const flights = [
    fly({ card: drawn, from: held, to: slot }),
    fly({ card: old.card, from: slot, to: $('#discard'), startUp: old.up, endUp: true, delay: 70 }),
  ];
  G.swap(g, index);
  save();
  held.classList.add('off');
  slot.classList.add('away');
  slot.classList.remove('can');
  sfx.place();
  const flyers = await Promise.all(flights);
  app.busy = was;
  settle(slot);
  flyers.forEach((f) => f.remove());
  if (!hadPair && G.pairedColumns(g.hands[p])[index % G.COLUMNS]) {
    sfx.pair();
    for (const i of [index, G.partnerOf(index)]) {
      const s = slotEl(p, i);
      s.classList.add('pop');
      setTimeout(() => s.classList.remove('pop'), 750);
    }
    if (guided() && isHuman(p)) flashOn(p, 'Pair. That column now scores zero.');
  }
}

async function performDiscard() {
  const g = app.game;
  const was = app.busy;
  app.busy = true;
  const held = $('#held');
  const flight = fly({ card: g.drawn.card, from: held, to: $('#discard') });
  G.discardDrawn(g);
  save();
  held.classList.add('off');
  sfx.place();
  const flyer = await flight;
  app.busy = was;
  if (g.phase !== 'play') staggerReveal();
  sync();
  flyer.remove();
}

async function performFlip(p, index) {
  const g = app.game;
  const was = app.busy;
  app.busy = true;
  G.flipAfterDiscard(g, index);
  save();
  sfx.flip();
  if (g.phase !== 'play') staggerReveal();
  sync();
  await wait(480);
  app.busy = was;
  sync();
}

// ---------- Taps ----------

$('#table').addEventListener('click', (e) => {
  unlockAudio();
  if (!app.game) return;
  const tipBtn = e.target.closest('.tip');
  if (tipBtn) {
    const p = +tipBtn.closest('.seat').dataset.seat;
    if (!mayAct(p)) return;
    app.hint = { seat: p, sig: stateSig() };
    sfx.tap();
    sync();
    return;
  }
  const slot = e.target.closest('.slot');
  if (slot) return void onCardTap(+slot.dataset.seat, +slot.dataset.i);
  const pile = e.target.closest('.pile');
  if (pile) return void (pile.id === 'stock' ? onStockTap() : onDiscardTap());
  if (e.target.closest('#scoresBtn')) {
    sfx.tap();
    openScores();
  }
});

async function onCardTap(p, i) {
  const g = app.game;
  const my = app.epoch;
  if (!mayAct(p)) return;
  const slot = g.hands[p][i];
  if (g.phase === 'flip') {
    if (g.flipsLeft[p] > 0 && !slot.up) flipOpening(p, i);
    return;
  }
  if (g.phase !== 'play' || g.turn !== p) return;
  if (g.mustFlip) {
    if (slot.up) return;
    await performFlip(p, i);
  } else if (g.drawn) {
    await performSwap(i);
  } else {
    nudgePiles();
    return;
  }
  if (my === app.epoch) afterTurn();
}

async function onStockTap() {
  const g = app.game;
  if (g.phase !== 'play' || !mayAct(g.turn) || g.drawn || g.mustFlip) return;
  await performDraw('stock');
}

async function onDiscardTap() {
  const g = app.game;
  const my = app.epoch;
  if (g.phase !== 'play' || !mayAct(g.turn) || g.mustFlip) return;
  if (!g.drawn) {
    await performDraw('discard');
  } else if (g.drawn.from === 'discard') {
    G.undoTake(g);
    save();
    sfx.place();
    sync();
  } else {
    await performDiscard();
    if (my === app.epoch && !g.mustFlip) afterTurn();
  }
}

function nudgePiles() {
  const cluster = $('.cluster');
  cluster.animate(
    [{ scale: '1' }, { scale: '1.06' }, { scale: '1' }],
    { duration: 320, easing: 'ease-out' },
  );
}

// ---------- Turn flow ----------

function flipOpening(p, i) {
  const g = app.game;
  G.flipInitial(g, p, i);
  save();
  sfx.flip();
  sync();
  checkFlipPhase();
}

async function runFlipPhase() {
  const g = app.game;
  const my = app.epoch;
  if (app.mode === 'pass') await seatNextFlipper(false);
  for (let p = 0; p < g.players.length; p++) {
    if (isHuman(p)) continue;
    while (g.flipsLeft[p] > 0) {
      await wait(420);
      if (my !== app.epoch) return;
      flipOpening(p, AI.chooseInitialFlip(g, p, g.players[p].level));
    }
  }
}

async function checkFlipPhase() {
  const g = app.game;
  const my = app.epoch;
  if (g.phase === 'play') {
    if (app.flipDone) return;
    app.flipDone = true;
    app.busy = true;
    sync();
    await wait(700);
    if (my !== app.epoch) return;
    app.busy = false;
    nextTurn();
    return;
  }
  if (app.mode === 'pass' && isHuman(app.viewer) && g.flipsLeft[app.viewer] === 0) seatNextFlipper(true);
}

// Pass and play: bring the next person who still has cards to flip to the front.
async function seatNextFlipper(pause) {
  const g = app.game;
  const my = app.epoch;
  if (app.handing) return;
  const next = turnOrderFrom(g.turn).find((p) => isHuman(p) && g.flipsLeft[p] > 0);
  if (next == null || next === app.viewer) return;
  app.handing = true;
  if (pause) await wait(650);
  if (my !== app.epoch) return;
  await handoff(next, 'Flip two of your cards to start.');
}

function handoff(seat, line = "It's your turn.") {
  const pl = app.game.players[seat];
  app.handing = true;
  app.busy = true;
  sync();
  return new Promise((resolve) => {
    openSheet(`
      <div class="avatar">${esc(pl.name.charAt(0).toUpperCase())}</div>
      <h2>Pass to ${esc(pl.name)}</h2>
      <p>${line}</p>
      <div class="stack"><button class="btn primary" data-act="go">I'm ${esc(pl.name)}</button></div>`,
    {
      cls: 'center',
      style: `--pc:${pl.color}`,
      onAct: (act, close) => {
        close();
        app.viewer = seat;
        app.handing = false;
        app.busy = false;
        placeSeats();
        layout();
        sync();
        save();
        resolve();
      },
    });
  });
}

function afterTurn() {
  const g = app.game;
  save();
  if (g.phase !== 'play') return void holeEnded();
  if (g.closer !== null && !app.outAnnounced) {
    app.outAnnounced = true;
    sfx.out();
    if (guided()) flashOn(g.closer, `${g.players[g.closer].name} is out. Everyone else gets one last turn.`, 4500);
  }
  nextTurn();
}

async function nextTurn() {
  const g = app.game;
  const my = app.epoch;
  sync();
  if (!isHuman(g.turn)) return void botTurn();
  if (app.mode === 'pass' && app.viewer !== g.turn) {
    app.busy = true;
    sync();
    await wait(750);
    if (my !== app.epoch) return;
    await handoff(g.turn, g.closer !== null ? 'This is your last turn of the hole.' : "It's your turn.");
    if (my !== app.epoch) return;
  }
  sfx.turn();
}

async function botTurn() {
  const g = app.game;
  const my = app.epoch;
  const p = g.turn;
  const level = g.players[p].level;
  const alive = () => my === app.epoch && app.game === g;
  app.busy = true;
  sync();
  if (!g.drawn && !g.mustFlip) {
    await wait(800);
    if (!alive()) return;
    await performDraw(AI.chooseDraw(g, p, level));
    if (!alive()) return;
  }
  if (g.drawn) {
    await wait(900);
    if (!alive()) return;
    const play = AI.choosePlay(g, p, level);
    if (play.type === 'swap') await performSwap(play.index);
    else await performDiscard();
    if (!alive()) return;
  }
  if (g.phase === 'play' && g.mustFlip && g.turn === p) {
    await wait(500);
    if (!alive()) return;
    await performFlip(p, AI.chooseFlip(g, p, level));
    if (!alive()) return;
  }
  app.busy = false;
  afterTurn();
}

async function holeEnded() {
  const g = app.game;
  const my = app.epoch;
  app.busy = true;
  sync();
  sfx.reveal();
  await wait(1900);
  if (my !== app.epoch) return;
  if (g.phase === 'matchOver') recordMatch(g);
  if (g.coach) {
    // The guide covers one hole. Remember that this device has seen it.
    g.coach = false;
    g.coachWrap = true;
    app.setup.guide = false;
    store.set('setup', app.setup);
    save();
  }
  app.busy = false;
  sync();
  if (g.phase === 'matchOver') {
    await wait(500);
    if (my === app.epoch) openScores();
  }
}

// ---------- Sheets ----------

function openSheet(html, { cls = '', style = '', onAct, dismiss = false } = {}) {
  const wrap = el('div', 'sheet-wrap', `<div class="sheet glass ${cls}" style="${style}" role="dialog" aria-modal="true">${html}</div>`);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    unlockAudio();
    const btn = e.target.closest('[data-act]');
    if (btn) {
      sfx.tap();
      if (onAct) onAct(btn.dataset.act, close, btn);
      else close();
    } else if (dismiss && e.target === wrap) {
      close();
    }
  });
  $('#sheets').append(wrap);
  return { wrap, close };
}

function confirmSheet(title, body, okLabel, danger = false) {
  return new Promise((resolve) => {
    openSheet(`
      <h2>${title}</h2><p>${body}</p>
      <div class="actions">
        <button class="btn" data-act="no">Cancel</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-act="yes">${okLabel}</button>
      </div>`,
    { onAct: (act, close) => { close(); resolve(act === 'yes'); } });
  });
}

function scorecardHTML(g) {
  const holes = g.config.holes;
  const done = g.scores[0].length;
  const totals = G.totals(g);
  const places = G.places(g);
  const over = g.phase === 'holeOver' || g.phase === 'matchOver';
  const lowOf = (h) => Math.min(...g.scores.map((s) => s[h]));
  const head = Array.from({ length: holes }, (_, h) => `<th>${h + 1}</th>`).join('');
  const rows = g.players.map((pl, p) => {
    const cells = Array.from({ length: holes }, (_, h) => {
      if (h >= done) return '<td></td>';
      const cls = [
        g.scores[p][h] === lowOf(h) ? 'low' : '',
        over && h === done - 1 ? 'now' : '',
        over && h === done - 1 && g.lastHole?.penalized === p ? 'pen' : '',
      ].filter(Boolean).join(' ');
      return `<td class="${cls}">${signed(g.scores[p][h])}</td>`;
    }).join('');
    const lead = done > 0 && places[p] === 1 ? 'lead' : '';
    const rank = done > 0 ? `<span class="rank">${places[p]}</span>` : '';
    return `<tr class="${lead}"><td><span class="who" style="--pc:${pl.color}">${rank}<i></i>${esc(pl.name)}</span></td>${cells}<td>${done ? signed(totals[p]) : '–'}</td></tr>`;
  }).join('');
  const penalty = over && g.lastHole?.penalized != null
    ? `<p class="fine">${esc(g.players[g.lastHole.penalized].name)} went out without the lowest score: +${G.OUT_PENALTY}.</p>`
    : '';
  return `<div class="card-scroll"><table class="sc"><thead><tr><th>Player</th>${head}<th>Total</th></tr></thead><tbody>${rows}</tbody></table></div>${penalty}`;
}

function openScores() {
  const g = app.game;
  if (!g) return;
  let head = '<h2>Scorecard</h2>';
  let actions = '<button class="btn primary" data-act="close">Keep playing</button>';
  if (g.phase === 'holeOver') {
    const low = Math.min(...g.lastHole.final);
    const best = g.players.filter((_, p) => g.lastHole.final[p] === low).map((pl) => esc(pl.name));
    const wrap = g.coachWrap
      ? `<p>That is how every hole goes. The gold rings stop here${app.settings.hints ? ', and the lightbulb by your name gives a hint whenever you want one' : ''}.</p>`
      : '';
    head = `<h2>Hole ${g.hole} complete</h2><p>${best.join(' and ')} took the hole with ${signed(low)}.</p>${wrap}`;
    actions = `<button class="btn" data-act="close">Look at the table</button><button class="btn primary" data-act="next">Deal hole ${g.hole + 1}</button>`;
  } else if (g.phase === 'matchOver') {
    const win = G.winners(g);
    const names = win.map((p) => esc(g.players[p].name));
    const total = signed(G.totals(g)[win[0]]);
    head = `
      <div class="avatar" style="--pc:${g.players[win[0]].color}">${esc(g.players[win[0]].name.charAt(0).toUpperCase())}</div>
      <div class="crown">${win.length > 1 ? 'Tied for the win' : 'Winner'}</div>
      <h2>${names.join(' and ')}</h2><p>${win.length > 1 ? 'Finished level' : 'Finished'} on ${total} after ${g.config.holes} holes.</p>`;
    actions = '<button class="btn" data-act="home">Home</button><button class="btn primary" data-act="again">Play again</button>';
    sfx.win();
    confetti();
  }
  openSheet(`${head}${scorecardHTML(g)}<div class="actions">${actions}</div>`, {
    cls: `wide${g.phase === 'matchOver' ? ' center' : ''}`,
    dismiss: g.phase !== 'matchOver',
    onAct: (act, close) => {
      close();
      if (act === 'next') {
        g.coachWrap = false;
        G.nextHole(g);
        save();
        enterTable(true);
      } else if (act === 'again') {
        startMatch(g.players, g.config, app.mode);
      } else if (act === 'home') {
        store.del('save');
        leaveGame();
      }
    },
  });
}

function recordMatch(g) {
  if (g.recorded) return;
  g.recorded = true;
  const board = store.get('board', {});
  const win = G.winners(g);
  const totals = G.totals(g);
  g.players.forEach((pl, p) => {
    if (pl.kind !== 'human') return;
    const key = pl.name.trim().toLowerCase();
    const row = board[key] || { name: pl.name, games: 0, wins: 0, holes: 0, strokes: 0, bestHole: null };
    const best = Math.min(...g.scores[p]);
    row.name = pl.name;
    row.games += 1;
    row.wins += win.includes(p) ? 1 : 0;
    row.holes += g.scores[p].length;
    row.strokes += totals[p];
    row.bestHole = row.bestHole == null ? best : Math.min(row.bestHole, best);
    board[key] = row;
  });
  store.set('board', board);
  save();
}

function openBoard() {
  const rows = Object.values(store.get('board', {}))
    .sort((a, b) => b.wins - a.wins || a.strokes / a.holes - b.strokes / b.holes);
  const body = rows.length
    ? `<div class="card-scroll"><table class="sc"><thead><tr><th>Player</th><th>Wins</th><th>Games</th><th>Per hole</th><th>Best hole</th></tr></thead><tbody>${
      rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.wins}</td><td>${r.games}</td><td>${(r.strokes / r.holes).toFixed(1)}</td><td>${signed(r.bestHole)}</td></tr>`).join('')
    }</tbody></table></div><p class="fine">Kept on this device only.</p>`
    : '<p>Finish a game and your family shows up here. Scores stay on this device.</p>';
  const reset = rows.length ? '<button class="btn danger" data-act="reset">Clear</button>' : '';
  openSheet(`<h2>Leaderboard</h2>${body}<div class="actions">${reset}<button class="btn primary" data-act="close">Done</button></div>`, {
    cls: rows.length ? 'wide' : '',
    dismiss: true,
    onAct: async (act, close) => {
      if (act !== 'reset') return close();
      if (await confirmSheet('Clear the leaderboard?', 'Every name, win and score on this device is removed.', 'Clear it', true)) {
        store.del('board');
        close();
        openBoard();
      }
    },
  });
}

function openRules(rules) {
  const cfg = { ...G.DEFAULT_CONFIG, ...rules };
  const v = (r) => signed(G.cardValue({ r }, cfg));
  const values = [
    ['Ace', v('A')], ['Two', v('2')], ['3 to 10', 'Face'], ['Jack, Queen', v('J')], ['King', v('K')],
    ...(cfg.jokers ? [['Joker', v('JK')]] : []),
    ['Matching column', '0'],
  ];
  const extras = [
    cfg.flipOnDiscard ? '<li><b>Discard, then flip.</b> Throw back a card from the draw pile and you turn one of yours face up, unless it is your last.</li>' : '',
    cfg.outPenalty ? `<li><b>Going out high.</b> Go out without the lowest score on the hole and you take ${G.OUT_PENALTY} extra.</li>` : '',
  ].join('');
  openSheet(`
    <h2>How to play</h2>
    <p>Finish each hole with the lowest score. Lowest total after the last hole wins.</p>
    <ol>
      <li><b>Deal.</b> Everyone gets six cards face down in two rows of three, and turns over any two.</li>
      <li><b>Your turn.</b> Tap the draw pile for a new card, or tap the discard pile to take the card showing.</li>
      <li><b>Swap or discard.</b> Tap one of your six cards to swap it out. A card from the draw pile can be thrown back instead by tapping the discard pile. A card taken from the discard pile has to be kept.</li>
      <li><b>Pairs.</b> Two cards of the same rank in one column cancel to zero.</li>
      <li><b>Going out.</b> When your last card is face up, everyone else gets one more turn. Then every card is turned over and scored.</li>
      ${extras}
    </ol>
    ${app.settings.hints ? '<p><b>Stuck?</b> Tap the lightbulb by your name and the game suggests a move.</p>' : ''}
    <h3>Card values</h3>
    <div class="values">${values.map(([k, n]) => `<div>${k}<b>${n}</b></div>`).join('')}</div>
    <div class="actions"><button class="btn primary" data-act="close">Got it</button></div>`,
  { dismiss: true });
}

function openCoachIntro() {
  const cfg = app.game.config;
  const after = app.settings.hints
    ? 'After this hole the rings stop. The lightbulb by your name gives a hint whenever you want one.'
    : 'After this hole the rings stop and you are on your own.';
  openSheet(`
    <h2>Your first hole, guided</h2>
    <ol>
      <li><b>Low score wins.</b> Kings are 0${cfg.twosNegative ? ', aces are 1 and twos are \u22122' : ' and aces are 1'}. Jacks and queens cost 10.</li>
      <li><b>Pairs cancel.</b> Two cards of the same rank in one column score zero.</li>
      <li><b>Follow the gold.</b> A gold ring shows what to tap, and the note by your name says why.</li>
    </ol>
    <p>${after}</p>
    <div class="actions">
      <button class="btn" data-act="skip">Skip the guide</button>
      <button class="btn primary" data-act="go">Start</button>
    </div>`,
  {
    onAct: (act, close) => {
      close();
      if (act !== 'skip') return;
      app.game.coach = false;
      app.setup.guide = false;
      store.set('setup', app.setup);
      save();
      sync();
    },
  });
}

function openMenu() {
  const g = app.game;
  const otherMode = app.mode === 'table' ? 'pass and play' : 'table mode';
  openSheet(`
    <h2>Paused</h2>
    <p>Hole ${g.hole} of ${g.config.holes}. The game saves itself as you play.</p>
    <div class="stack">
      <button class="btn primary" data-act="close">Keep playing</button>
      <button class="btn" data-act="scores">Scorecard</button>
      <button class="btn" data-act="rules">How to play</button>
      <button class="btn" data-act="mode">Switch to ${otherMode}</button>
      <button class="btn" data-act="sound">Sound: ${app.settings.sound ? 'on' : 'off'}</button>
      <button class="btn" data-act="hints">Hint button: ${app.settings.hints ? 'on' : 'off'}</button>
      <button class="btn" data-act="home">Save and exit</button>
      <button class="btn danger" data-act="quit">End this game</button>
    </div>`,
  {
    dismiss: true,
    onAct: async (act, close, btn) => {
      if (act === 'sound') {
        app.settings.sound = !app.settings.sound;
        setSoundEnabled(app.settings.sound);
        store.set('settings', app.settings);
        btn.textContent = `Sound: ${app.settings.sound ? 'on' : 'off'}`;
        sfx.tap();
        return;
      }
      if (act === 'hints') {
        app.settings.hints = !app.settings.hints;
        store.set('settings', app.settings);
        btn.textContent = `Hint button: ${app.settings.hints ? 'on' : 'off'}`;
        sync();
        return;
      }
      if (act === 'quit') {
        if (!(await confirmSheet('End this game?', 'The scores so far are thrown away.', 'End game', true))) return;
        close();
        store.del('save');
        return leaveGame();
      }
      close();
      if (act === 'scores') openScores();
      else if (act === 'rules') openRules(g.config);
      else if (act === 'mode') switchMode();
      else if (act === 'home') { save(); leaveGame(); }
    },
  });
}

function switchMode() {
  const g = app.game;
  app.mode = app.mode === 'table' ? 'pass' : 'table';
  // Whoever is holding the iPad made the switch, so seat the player due to act.
  if (app.mode === 'pass') {
    app.viewer = -1;
    if (g.phase === 'play' && isHuman(g.turn)) app.viewer = g.turn;
  }
  save();
  enterTable(false);
}

$('#menuBtn').addEventListener('click', () => { unlockAudio(); sfx.tap(); openMenu(); });
$('#holeBtn').addEventListener('click', () => { unlockAudio(); sfx.tap(); openScores(); });

function confetti() {
  const box = el('div', 'confetti');
  const colors = [...COLORS, '#ffffff'];
  for (let i = 0; i < 70; i++) {
    const bit = el('i');
    bit.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};--dx:${(Math.random() - 0.5) * 30}vw;--rot:${Math.random() * 1440 - 720}deg;animation-duration:${2.2 + Math.random() * 2}s;animation-delay:${Math.random() * 0.8}s`;
    box.append(bit);
  }
  $('#fx').append(box);
  setTimeout(() => box.remove(), 5600);
}

// ---------- Device niceties ----------

let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* not allowed right now: the screen may dim, nothing else changes */ }
}
function releaseWakeLock() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && $('#game').classList.contains('active')) requestWakeLock();
});

// Stop pinch and double-tap zoom so the table stays put under several hands.
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

renderHome();
