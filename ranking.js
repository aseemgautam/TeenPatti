// Teen Patti hand ranking. A score is a list of numbers compared left to right.
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

function scoreHand(cards) {
  if (cards.length > 3) {
    // Best three count, for 4 cards and for 3 + 2.
    return cards
      .map((_, skip) => scoreHand(cards.filter((_, i) => i !== skip)))
      .reduce((best, next) => (compareScores(next, best) > 0 ? next : best));
  }
  const v = cards.map((c) => RANKS.indexOf(c.rank) + 2).sort((a, b) => b - a);
  const color = cards.every((c) => c.suit === cards[0].suit);
  // A-2-3 (or A-2) ranks just below A-K-Q (or A-K).
  const aceLow = v.join() === (v.length === 3 ? '14,3,2' : '14,2');
  const run = aceLow || v.every((n, i) => i === 0 || v[i - 1] - n === 1);
  const top = aceLow ? 13.5 : v[0];

  if (v.length === 3 && v[0] === v[2]) return [6, v[0]]; // trail
  if (v.length === 2 && v[0] === v[1]) return [6, v[0]]; // a pair is the best two-card hand
  if (run && color) return [5, top]; // pure sequence
  if (run) return [4, top]; // sequence
  if (color) return [3, ...v];
  // Sorted, so the middle card is always part of the pair.
  if (v.length === 3 && (v[0] === v[1] || v[1] === v[2])) return [2, v[1], v[0] === v[1] ? v[2] : v[0]];
  return [1, ...v]; // high card
}

function compareScores(a, b) {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i === -1 ? 0 : a[i] - b[i];
}

// Indexes of the best hands; more than one when they are equal.
function bestHands(hands) {
  const scores = hands.map(scoreHand);
  const best = scores.reduce((a, b) => (compareScores(b, a) > 0 ? b : a));
  return scores.flatMap((s, i) => (compareScores(s, best) === 0 ? [i] : []));
}

module.exports = { RANKS, bestHands };
