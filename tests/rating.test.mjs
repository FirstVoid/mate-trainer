// Оценка ходов: brilliant, great, best и остальные.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Attempt, parseChunk } from '../js/core.js';
import { RATINGS, isQuiet, isSacrifice, rateMate, rateNoMate } from '../js/rating.js';
import { readTable } from '../js/tablebase.js';

test('жертва и размен различаются', () => {
  // Спёртый мат: ферзь идёт под ладью, хотя конь защищает поле.
  assert.equal(isSacrifice('r6k/6pp/7N/8/2Q5/8/6PP/6K1 w - - 0 1', 'c4g8'), true);
  // Размен ферзей.
  assert.equal(isSacrifice('3qk3/8/8/8/8/8/3R4/3QK3 w - - 0 1', 'd2d8'), false);
  // Ход на безопасное поле и ход королём.
  assert.equal(isSacrifice('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'a1a7'), false);
  assert.equal(isSacrifice('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'g1f2'), false);
  // Мат жертвой не считается: брать уже некому.
  assert.equal(isSacrifice('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'a1a8'), false);
});

test('тихий ход — без шаха и взятия', () => {
  const fen = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1';
  assert.equal(isQuiet(fen, 'a1a7'), true);
  assert.equal(isQuiet(fen, 'a1a8'), false);
});

test('оценка зависит от того, насколько отдалился мат', () => {
  const at = { fen: '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', move: 'a1a8' };
  assert.equal(rateMate(0, at), 'best');
  assert.equal(rateMate(0, { ...at, move: 'a1a7' }), 'great');
  assert.equal(rateMate(0, { ...at, move: 'a1a7', quiet: false }), 'best');
  assert.equal(rateMate(0, { fen: 'r6k/6pp/7N/8/2Q5/8/6PP/6K1 w - - 0 1', move: 'c4g8' }), 'brilliant');
  assert.deepEqual([1, 2, 3, 4].map((n) => rateMate(n)), ['excellent', 'good', 'good', 'inaccuracy']);
  assert.deepEqual([900, 200, 0, -500, null].map(rateNoMate), ['miss', 'mistake', 'blunder', 'blunder', 'blunder']);
});

test('каждый верный ход задачи получает оценку', () => {
  const seen = {};
  for (const key of ['1-1000', '2-1300', '3-1500']) {
    const [mate, band] = key.split('-').map(Number);
    for (const puzzle of parseChunk(readFileSync(new URL(`../data/${key}.txt`, import.meta.url), 'utf8'), mate, band).slice(0, 200)) {
      const a = new Attempt(puzzle);
      a.playNext();
      assert.equal(a.left, a.length);
      while (!a.finished) {
        const rating = rateMate(0, { fen: a.game.fen(), move: a.expected });
        assert.ok(RATINGS[rating]);
        seen[rating] = (seen[rating] ?? 0) + 1;
        a.playNext();
        if (a.left === 0) break;
        if (!a.finished) a.playNext();
      }
      assert.ok(a.finished);
    }
  }
  assert.ok(seen.brilliant > 20 && seen.great > 0 && seen.best > seen.brilliant, JSON.stringify(seen));
});

test('таблица эндшпилей: расстояние до мата переводится в ходы', () => {
  const data = { moves: [
    { uci: 'a1a2', category: 'loss', dtm: -58 }, { uci: 'a1a8', category: 'loss', dtm: 0 },
    { uci: 'a1b1', category: 'draw', dtm: 0 }, { uci: 'a1c1', category: 'loss', dtm: null },
  ] };
  assert.deepEqual(readTable(data), [{ move: 'a1a8', mate: 1 }, { move: 'a1a2', mate: 30 }]);
});
