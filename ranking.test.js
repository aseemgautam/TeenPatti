const test = require('node:test');
const assert = require('node:assert');
const { bestHands } = require('./ranking.js');

const hand = (text) => text.split(' ').map((c) => ({ rank: c.slice(0, -1), suit: c.slice(-1) }));
const best = (...hands) => bestHands(hands.map(hand));

function assertOrder(order) {
  for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
    assert.deepEqual(best(order[j], order[i]), [1], `${order[i]} beats ${order[j]}`);
  }
}

test('three cards, strongest first', () => assertOrder([
  'AS AH AD', '2S 2H 2D',
  'AS KS QS', '3S AS 2S', 'KS QS JS', '4S 3S 2S',
  'AS KH QS', '3S AH 2S', 'KS QH JS', '4S 3H 2S',
  'AS KS JS', '5S 3S 2S',
  'AS AH KD', 'AS AH 2D', 'KS KH AD', '2S 2H 3D',
  'AS KH JD', 'KS AH 2D', 'KS QH 10D', '5S 3H 2D',
]));

test('two cards, strongest first', () => assertOrder([
  'AS AH', '2S 2H', 'AS KS', 'AS 2S', 'KS QS', '3S 2S', 'AS KH', '2H AS', 'KS QH', 'AS QS', '4S 2S', 'AS QH', '4S 2H',
]));

test('four and five cards use the best three', () => {
  assert.deepEqual(best('2D KS KH KD', 'AS KC QS JS'), [0]);
  assert.deepEqual(best('9S 9H 2D KC', '9D 9C 3D QC'), [0]);
  assert.deepEqual(best('9H JS QH 10D KC', 'AS AH 4C 10D KC'), [0]); // K-Q-J sequence beats a pair of aces
  assert.deepEqual(best('2S 7D 4H KH KC', 'KD 3S 5C KH KC'), [1]); // trail made with the middle cards
});

test('equal hands tie, including when the middle cards decide', () => {
  assert.deepEqual(best('AS KH JD', '5S 5H 2D', '5D 5C 2H'), [1, 2]);
  assert.deepEqual(best('2S 7D 4H AC AD', '3S 6D 4C AC AD'), [0]);
  assert.deepEqual(best('2S 7D 4H AC AD', '3S 7C 4S AC AD'), [0, 1]);
});
