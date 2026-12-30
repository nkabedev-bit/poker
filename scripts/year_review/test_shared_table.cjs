const assert = require('node:assert/strict');
const {sharedTableCopy: copy} = require('./shared_table.cjs');
assert.equal(copy(1, null).sentence, '1 турнир за одним столом.');
assert.equal(copy(5, {minutes: 0}).value, undefined);
const timed = copy(3, {minutes: 120, tableGames: 3, archiveGames: 0});
assert.equal(timed.unit, 'часа за одним столом');
assert.equal(timed.sentence, '3 турнира за одним столом.');
const mixed = copy(11, {minutes: 1789, tableMinutes: 1571, tableGames: 11,
  archiveMinutes: 218, archiveGames: 2, earlyMinutes: 60});
assert.equal(mixed.value, 30);
assert.equal(mixed.unit, 'часов вместе в игре');
assert.match(mixed.breakdown, /26 часов/);
assert.match(mixed.breakdown, /2 игры/);
assert.match(mixed.detail, /первый час/);
assert.equal(copy(1, {minutes: 21, tableGames: 1}).unit, 'минута за одним столом');
