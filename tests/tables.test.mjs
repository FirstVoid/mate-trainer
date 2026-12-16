// Точные таблицы раздела Endgames: подсказки ведут к мату, даже против самой упорной защиты.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Chess } from '../vendor/chess.js';
import { Line, uciParts } from '../js/core.js';
import { SETS, outcome, randomPosition } from '../js/endgames.js';
import { Tables, hintMove, partsOf, tableFile } from '../js/tablebase.js';

const open = (set) => new Tables(Object.fromEntries(partsOf(set.pieces)
  .map((x) => [x, gunzipSync(readFileSync(new URL(`../${tableFile(x)}`, import.meta.url)))])));
const tables = Object.fromEntries(SETS.map((s) => [s.id, open(s)]));

/** Самая упорная защита: ход, после которого до мата дальше всего. */
function longestDefence(t, game) {
  return game.moves({ verbose: true }).map((m) => ({
    move: m.from + m.to, mate: t.winningMoves(new Chess(m.after))[0]?.mate ?? Infinity,
  })).sort((a, b) => b.mate - a.mate)[0].move;
}

test('по подсказкам мат ставится всегда, ровно за обещанное число ходов и без повторений', () => {
  for (const set of SETS) {
    for (let i = 0; i < 40; i++) {
      const line = new Line(randomPosition(set));
      let left = tables[set.id].winningMoves(line.game)[0]?.mate;
      if (!left) continue;                       // редкая позиция, где фигуру не спасти
      assert.ok(left <= set.limit, `${set.id} ${left}`);
      for (let end = null; !end; end = outcome(line.game)) {
        assert.equal(tables[set.id].winningMoves(line.game)[0].mate, left);
        line.play(uciParts(hintMove(tables[set.id], line.game)));
        left--;
        if (left) line.play(uciParts(longestDefence(tables[set.id], line.game)));
      }
      assert.ok(line.game.isCheckmate(), `${set.id}: ${line.history[0].fen}`);
      assert.equal(left, 0);
    }
  }
});

test('если взяли одну ладью, мат ставится второй', () => {
  const game = new Chess('8/8/8/4k3/8/8/8/R3K3 w - - 0 1');
  assert.ok(tables.RR.winningMoves(game)[0].mate > 5);
  assert.deepEqual(tables.BB.winningMoves(new Chess('8/8/8/4k3/8/8/8/B3K3 w - - 0 1')), []);
});

test('подсказка обходит третье повторение', () => {
  const line = new Line('7k/8/5K2/8/8/8/8/R6R b - - 0 1');
  line.play(uciParts('h8g8'));
  const first = hintMove(tables.RR, line.game);
  assert.ok(first);
  // Дважды приводим игру к позиции после лучшего хода.
  const game = new Chess('6k1/8/8/8/8/2K5/1R6/R7 w - - 0 1');
  const best = hintMove(tables.RR, game);
  const back = (m) => m.slice(2) + m.slice(0, 2);
  for (let i = 0; i < 2; i++) {
    game.move(uciParts(best));
    const reply = game.moves({ verbose: true }).find((m) => {
      game.move(m);
      const can = game.moves({ verbose: true }).some((x) => x.lan === back(best));
      game.undo();
      return can;
    });
    game.move(reply);
    game.move(uciParts(back(best)));
    game.move(uciParts(back(reply.lan)));
  }
  assert.notEqual(hintMove(tables.RR, game), best);
});
