// Teen Patti dealer. No dependencies: run `node server.js`.
// The deck and all hands stay on the server; each phone is only sent cards it may see.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = 10;
const NEXT_DEAL_MS = 5000; // how long the winner is shown before the next round
const PAGE = path.join(__dirname, 'index.html');

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['S', 'H', 'D', 'C'];

// player: { id, token, name, hand: [card], status: 'waiting' | 'blind' | 'seen' | 'packed' }
let players = [];
let round = 0;
let phase = 'lobby'; // 'lobby' | 'playing' | 'ended'
let revealed = false; // true once a show has turned the remaining hands over
let winnerId = null; // set only when everyone else has packed; a show is judged at the table
let nextDeal = null; // { at, timer } while the next round is counting down
let handSize = 3; // cards each: 3 is the classic game, 2 and 4 are variations
let withMiddle = false; // the 3 + 2 variation: two shared cards in the middle
let middle = []; // the shared cards dealt this round
let middleOpen = false;
const streams = new Set(); // { res, token }

function shuffledDeck() {
  const deck = SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const active = () => players.filter((p) => p.status === 'blind' || p.status === 'seen');

function updateRound() {
  if (phase !== 'playing') return;
  if (active().length > 1) {
    // The middle cards open once nobody still in the round is blind.
    if (active().every((p) => p.status === 'seen')) middleOpen = true;
    return;
  }
  phase = 'ended';
  winnerId = active()[0]?.id ?? null;
  if (players.length < 2) return;
  const timer = setTimeout(() => {
    dealRound();
    broadcast();
  }, NEXT_DEAL_MS);
  nextDeal = { at: Date.now() + NEXT_DEAL_MS, timer };
}

function cancelNextDeal() {
  clearTimeout(nextDeal?.timer);
  nextDeal = null;
}

function dealRound() {
  cancelNextDeal();
  const deck = shuffledDeck();
  for (const p of players) Object.assign(p, { hand: [], status: 'blind', sawCards: false });
  // One card at a time around the table.
  for (let i = 0; i < handSize; i++) for (const p of players) p.hand.push(deck.pop());
  middle = withMiddle ? [deck.pop(), deck.pop()] : [];
  middleOpen = false;
  round++;
  phase = 'playing';
  revealed = false;
  winnerId = null;
}

// The table clears only when everyone at it has asked for a reset.
function resetIfAllAgree() {
  if (!players.every((p) => p.wantsReset)) return;
  cancelNextDeal();
  winnerId = null;
  players = [];
  round = 0;
  handSize = 3;
  withMiddle = false;
  middle = [];
  middleOpen = false;
  phase = 'lobby';
  revealed = false;
}

function lanUrls() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((n) => n.family === 'IPv4' && !n.internal)
    .map((n) => `http://${n.address}:${PORT}`);
}

function viewFor(token) {
  const me = players.find((p) => p.token === token);
  if (!me) return { me: null };
  return {
    me: me.id,
    round,
    phase,
    revealed,
    handSize,
    withMiddle,
    middle: middle.length ? { cardCount: middle.length, cards: middleOpen ? middle : null } : null,
    winnerId,
    nextDealIn: nextDeal ? Math.max(0, nextDeal.at - Date.now()) : null,
    players: players.map((p) => {
      const mine = p === me && p.hand.length > 0 && (p.status === 'seen' || p.sawCards || phase === 'ended');
      const shown = revealed && p.status !== 'packed';
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        wantsReset: p.wantsReset,
        cardCount: p.hand.length,
        cards: mine || shown ? p.hand : null,
      };
    }),
  };
}

function broadcast() {
  for (const s of streams) s.res.write(`data: ${JSON.stringify(viewFor(s.token))}\n\n`);
}

class UserError extends Error {}

const actions = {
  join(_, { name }) {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 16);
    if (!clean) throw new UserError('Enter a name to join.');
    if (players.length >= MAX_PLAYERS) throw new UserError('The table is full.');
    if (players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
      throw new UserError(`${clean} is already at the table. Pick another name.`);
    }
    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      name: clean,
      hand: [],
      status: 'waiting',
      sawCards: false,
      wantsReset: false,
    };
    players.push(player);
    return { token: player.token };
  },

  variation(_, { cards, middle: wantsMiddle }) {
    if (phase === 'playing') throw new UserError('You can change this after the round.');
    if (![2, 3, 4].includes(cards)) throw new UserError('Choose 2, 3 or 4 cards.');
    handSize = cards;
    withMiddle = cards === 3 && wantsMiddle === true;
  },

  deal() {
    if (phase === 'playing') throw new UserError('This round is still being played.');
    if (players.length < 2) throw new UserError('You need at least 2 players.');
    for (const p of players) p.wantsReset = false;
    dealRound();
  },

  see(me) {
    if (phase !== 'playing' || me.status !== 'blind') return;
    me.status = 'seen';
    me.sawCards = true;
    updateRound();
  },

  pack(me) {
    if (phase !== 'playing' || (me.status !== 'blind' && me.status !== 'seen')) return;
    me.status = 'packed';
    updateRound();
  },

  show(me) {
    if (phase !== 'playing' || !active().includes(me)) return;
    if (active().length !== 2) throw new UserError('A show needs exactly 2 players left.');
    revealed = true;
    middleOpen = true;
    phase = 'ended';
  },

  remove(_, { id }) {
    players = players.filter((p) => p.id !== id);
    updateRound();
    if (players.length < 2) cancelNextDeal();
    resetIfAllAgree();
  },

  reset(me, { want }) {
    me.wantsReset = want === true;
    resetIfAllAgree();
  },
};

function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 10_000) throw new UserError('Request too large.');
  }
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new UserError('Bad request.');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(fs.readFileSync(PAGE));
  }

  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    const stream = { res, token: url.searchParams.get('token') };
    streams.add(stream);
    req.on('close', () => streams.delete(stream));
    return res.write(`retry: 1000\ndata: ${JSON.stringify(viewFor(stream.token))}\n\n`);
  }

  const name = url.pathname.slice(1);
  if (req.method === 'POST' && Object.hasOwn(actions, name)) {
    try {
      const body = await readJson(req);
      const me = players.find((p) => p.token === body.token);
      if (!me && name !== 'join') throw new UserError('You are not at the table. Join again.');
      const result = actions[name](me, body);
      broadcast();
      return sendJson(res, 200, result ?? {});
    } catch (err) {
      if (!(err instanceof UserError)) console.error(err);
      return sendJson(res, 400, { error: err instanceof UserError ? err.message : 'Something went wrong.' });
    }
  }

  res.writeHead(404).end('Not found');
});

// Keeps phone connections from being dropped while nobody is tapping anything.
setInterval(() => streams.forEach((s) => s.res.write(': ping\n\n')), 20_000).unref();

server.listen(PORT, () => {
  console.log(`Teen Patti is running.\n  This computer:  http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  Same Wi-Fi:     ${u}`);
});
