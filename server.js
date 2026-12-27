// Teen Patti dealer. No dependencies: run `node server.js`.
// The deck and all hands stay on the server; each phone is only sent cards it may see.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { RANKS, bestHands } = require('./ranking.js');

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS = 10;
const PAGE = path.join(__dirname, 'index.html');

const SUITS = ['S', 'H', 'D', 'C'];

// player: { id, token, name, hand: [card], status: 'waiting' | 'blind' | 'seen' | 'packed' }
let players = [];
let round = 0;
let phase = 'lobby'; // 'lobby' | 'playing' | 'ended'
let revealed = false; // true once a show has turned the remaining hands over
let winnerIds = []; // more than one when equal hands share a 3 Rounds show
let tied = false; // true when a show was between equal hands
let handSize = 3; // cards each: 3 is the classic game, 2 and 4 are variations
let chosen = true; // false after a round, until someone picks the next game
let withMiddle = false; // the 3 + 2 variation: two shared cards in the middle
let threeRounds = false; // the 3 Rounds game: one card at a time, no blind play, everyone shows
let cardsDealt = 0; // cards dealt so far in a 3 Rounds game, 0 in any other game
let deck = [];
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
  endRound();
  winnerIds = active().map((p) => p.id);
}

// Turns over every hand still in and picks the winner. When one player asked
// for the show, equal hands go to the other player.
function finishShow(asker) {
  const inHand = active();
  let best = bestHands(inHand.map((p) => [...p.hand, ...middle])).map((i) => inHand[i]);
  tied = best.length > 1;
  if (tied && asker) best = best.filter((p) => p !== asker);
  winnerIds = best.map((p) => p.id);
  revealed = true;
  middleOpen = true;
  endRound();
}

function endRound() {
  phase = 'ended';
  chosen = false;
}

function dealRound() {
  deck = shuffledDeck();
  cardsDealt = threeRounds ? 1 : 0;
  for (const p of players) Object.assign(p, { hand: [], status: threeRounds ? 'seen' : 'blind', sawCards: threeRounds });
  // One card at a time around the table.
  for (let i = 0; i < (threeRounds ? 1 : handSize); i++) for (const p of players) p.hand.push(deck.pop());
  middle = withMiddle ? [deck.pop(), deck.pop()] : [];
  middleOpen = false;
  round++;
  phase = 'playing';
  revealed = false;
  winnerIds = [];
  tied = false;
}

// Starts fresh once the last player has been removed.
function clearIfEmpty() {
  if (players.length > 0) return;
  winnerIds = [];
  tied = false;
  round = 0;
  handSize = 3;
  chosen = true;
  withMiddle = false;
  threeRounds = false;
  cardsDealt = 0;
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
    chosen,
    withMiddle,
    threeRounds,
    cardsDealt,
    middle: middle.length ? { cardCount: middle.length, cards: middleOpen ? middle : null } : null,
    winnerIds,
    tied,
    players: players.map((p) => {
      const mine = p === me && p.hand.length > 0 && (p.status === 'seen' || p.sawCards || phase === 'ended');
      const shown = revealed && p.status !== 'packed';
      return {
        id: p.id,
        name: p.name,
        status: p.status,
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
    };
    players.push(player);
    return { token: player.token };
  },

  variation(_, { cards, middle: wantsMiddle, rounds }) {
    if (phase === 'playing') throw new UserError('You can change this after the round.');
    if (![2, 3, 4].includes(cards)) throw new UserError('Choose 2, 3 or 4 cards.');
    handSize = cards;
    chosen = true;
    withMiddle = cards === 3 && wantsMiddle === true;
    threeRounds = cards === 3 && !withMiddle && rounds === true;
  },

  deal() {
    if (phase === 'playing') throw new UserError('This round is still being played.');
    if (players.length < 2) throw new UserError('You need at least 2 players.');
    if (!chosen) throw new UserError('Choose the next game first.');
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

  // 3 Rounds: betting is done, so deal the next card, or show after the third.
  // The phone says which card it was looking at, so two people tapping at once count as one.
  next(me, { round: seenRound, card }) {
    if (phase !== 'playing' || !cardsDealt || !active().includes(me)) return;
    if (seenRound !== round || card !== cardsDealt) return;
    if (cardsDealt < 3) {
      cardsDealt++;
      for (const p of active()) p.hand.push(deck.pop());
    } else {
      finishShow();
    }
  },

  show(me) {
    if (phase !== 'playing' || !active().includes(me)) return;
    if (cardsDealt) throw new UserError('Everyone shows after the third card.');
    if (active().length !== 2) throw new UserError('A show needs exactly 2 players left.');
    finishShow(me);
  },

  remove(_, { id }) {
    players = players.filter((p) => p.id !== id);
    updateRound();
    clearIfEmpty();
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
