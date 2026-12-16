import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Attempt, DEFAULT_SETTINGS, availability, dueList, emptyProgress, parseChunk, pickChunk,
  pickPuzzle, readProgress, readSettings, recordMistake, recordResult, streak,
} from '../js/core.js';

const day = (n) => new Date(2026, 0, n, 12);
// Мат в 2 по последней горизонтали; первым, как в базе Lichess, ходит соперник.
const puzzle = {
  id: 'x1', fen: '2r3k1/p4ppp/8/8/8/8/P3RPPP/4R1K1 b - - 0 1',
  moves: ['a7a6', 'e2e8', 'c8e8', 'e1e8'], rating: 1000, patterns: [0], mate: 2, band: 1000,
};
const index = { band: 100, chunks: [
  { mate: 1, band: 900, count: 10, patterns: { 0: 4 } },
  { mate: 2, band: 1000, count: 5, patterns: { 0: 2 } },
  { mate: 2, band: 2000, count: 7, patterns: {} },
] };
const settings = { ...DEFAULT_SETTINGS, mates: [1, 2], rMin: 800, rMax: 1600 };

test('неверный ход не меняет позицию, любой мат засчитывается', () => {
  const a = new Attempt({ ...puzzle, fen: '2r3k1/p4ppp/8/8/8/8/P4PPP/3RR1K1 b - - 0 1', moves: ['c8c7', 'e1e8'] });
  assert.equal(a.solver, 'white');
  a.playNext();
  const before = a.game.fen();
  assert.equal(a.tryMove('g1', 'h1'), 'wrong');
  assert.equal(a.game.fen(), before);
  assert.equal(a.tryMove('d1', 'd8'), 'mate');
  assert.ok(a.finished);
});

test('мат в 2 решается в два хода', () => {
  const a = new Attempt(puzzle);
  a.playNext();
  assert.equal(a.tryMove('e2', 'e8'), 'good');
  assert.equal(a.playNext().san, 'Rxe8');
  assert.equal(a.tryMove('e1', 'e8'), 'mate');
});

test('новые, решённые и все задачи считаются верно', () => {
  const p = recordResult(emptyProgress(), puzzle, { clean: true, ms: 1000, now: day(1) });
  const sum = (s) => availability(index, s, p).reduce((n, c) => n + c.n, 0);
  assert.equal(sum({ ...settings, pool: 'new' }), 14);
  assert.equal(sum({ ...settings, pool: 'seen' }), 1);
  assert.equal(sum({ ...settings, pool: 'all' }), 15);
  assert.equal(sum({ ...settings, pool: 'new', pattern: 0 }), 5);
  assert.equal(sum({ ...settings, rMax: 1000 }), 10);
  const other = { ...puzzle, id: 'x2' };
  const pick = (pool) => pickPuzzle([puzzle, other], { ...settings, pool }, p)?.id;
  assert.equal(pick('new'), 'x2');
  assert.equal(pick('seen'), 'x1');
  assert.equal(pickPuzzle([puzzle, other], { ...settings, pool: 'all' }, p, new Set(['x2'])).id, 'x1');
});

test('длины мата выбираются поровну', () => {
  const list = [{ mate: 1, band: 900, n: 1000 }, { mate: 2, band: 900, n: 1 }];
  assert.equal(pickChunk(list, () => 0.1).mate, 1);
  assert.equal(pickChunk(list, () => 0.9).mate, 2);
  assert.equal(pickChunk([]), null);
});

test('ошибка возвращается через 1, 3 и 7 дней', () => {
  let p = recordResult(emptyProgress(), puzzle, { clean: false, ms: 0, now: day(1) });
  assert.equal(dueList(p, day(1)).length, 0);
  assert.equal(dueList(p, day(2)).length, 1);
  p = recordResult(p, puzzle, { clean: true, ms: 1, now: day(2) });
  assert.equal(dueList(p, day(4)).length, 0);
  assert.equal(dueList(p, day(5)).length, 1);
  p = recordResult(p, puzzle, { clean: true, ms: 1, now: day(5) });
  assert.equal(dueList(p, day(11)).length, 0);
  assert.equal(dueList(p, day(12)).length, 1);
  const again = recordResult(p, puzzle, { clean: false, ms: 1, now: day(12) });
  assert.equal(again.due.x1.step, 0);
  p = recordResult(p, puzzle, { clean: true, ms: 1, now: day(12) });
  assert.deepEqual(p.due, {});
});

test('неверные ходы считаются по длине и типу мата', () => {
  let p = recordResult(emptyProgress(), puzzle, { clean: false, ms: 0 });
  p = recordMistake(recordMistake(p, puzzle), puzzle);
  assert.deepEqual(p.byMate[puzzle.mate], { n: 1, clean: 0, ms: 0, mistakes: 2 });
  for (const i of puzzle.patterns) assert.equal(p.byPattern[i].mistakes, 2);
  assert.deepEqual(readProgress(JSON.parse(JSON.stringify(p))), p);
  assert.equal(readProgress({ ...p, byMate: { 1: { n: 1, clean: 0, ms: 0, mistakes: 'x' } } }), null);
});

test('серия дней', () => {
  let p = emptyProgress();
  for (const d of [1, 2, 3]) p = recordResult(p, puzzle, { clean: true, ms: 1, now: day(d) });
  assert.equal(streak(p, day(3)), 3);
  assert.equal(streak(p, day(4)), 3);
  assert.equal(streak(p, day(5)), 0);
});

test('чужие и испорченные данные не принимаются', () => {
  const p = recordResult(emptyProgress(), puzzle, { clean: false, ms: 1 });
  assert.deepEqual(readProgress(JSON.parse(JSON.stringify(p))), p);
  for (const bad of [null, [], {}, { version: 1 }, { ...p, seen: { a: 1 } }, { ...p, due: { a: { on: 1 } } }]) {
    assert.equal(readProgress(bad), null);
  }
  assert.deepEqual(readSettings({ mates: [], rMin: 5, rMax: 1, pool: 'x' }), DEFAULT_SETTINGS);
});

// Все задачи проверяет сборщик данных; здесь каждая десятая, чтобы тест шёл недолго.
test('задачи в data/ решаются и кончаются матом', () => {
  const real = JSON.parse(readFileSync(new URL('../data/index.json', import.meta.url)));
  const ids = new Set();
  for (const c of real.chunks) {
    const text = readFileSync(new URL(`../data/${c.mate}-${c.band}.txt`, import.meta.url), 'utf8');
    const puzzles = parseChunk(text, c.mate, c.band);
    assert.equal(puzzles.length, c.count);
    for (const [i, p] of puzzles.entries()) {
      assert.ok(!ids.has(p.id), `повтор ${p.id}`);
      ids.add(p.id);
      assert.ok(p.rating >= c.band && p.rating < c.band + 100, p.id);
      if (i % 10) continue;
      const a = new Attempt(p);
      assert.equal(Math.min(a.length, 5), c.mate, p.id);
      a.playNext();
      let last;
      while (!a.finished) {
        const m = a.expected;
        assert.ok(m, `${p.id}: решение кончилось без мата`);
        last = a.tryMove(m.slice(0, 2), m.slice(2, 4), m[4]);
        if (last === 'good') a.playNext();
      }
      assert.equal(last, 'mate', p.id);
      assert.equal(a.step, p.moves.length, p.id);
    }
  }
});
