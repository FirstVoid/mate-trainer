// «Техника», «Мои партии» и «Слабые места» — без движка.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js';
import {
  DEFAULT_SETTINGS, WEAK, availability, emptyProgress, readProgress, recordResult, resolvePattern, weakness,
} from '../js/core.js';
import { SETS, outcome, randomPosition, recordEnding } from '../js/endgames.js';
import { SCAN_VERSION, mergeItems, moveLimit, needsScan, readMateLimit, parseChesscom, parseLichess, parsePgn, sidesOf } from '../js/mygames.js';

test('позиции для техники правильные и без мата в 1', () => {
  for (const set of SETS) {
    for (let i = 0; i < 150; i++) {
      const fen = randomPosition(set);
      const g = new Chess(fen);
      assert.equal(g.turn(), 'w');
      assert.equal(new Chess(fen.replace(' w ', ' b ')).inCheck(), false, fen);
      assert.ok(!g.moves().some((m) => m.endsWith('#')), fen);
      const pieces = g.board().flat().filter(Boolean);
      assert.equal(pieces.length, set.pieces.length + 2);
      const bishops = pieces.filter((p) => p.type === 'b').map((p) => g.squareColor(p.square));
      if (set.id === 'BB') assert.notEqual(bishops[0], bishops[1]);
    }
  }
});

test('конец игры: мат, пат, потеря фигуры', () => {
  assert.equal(outcome(new Chess('k7/1Q6/1K6/8/8/8/8/8 b - - 0 1')).won, true);
  assert.match(outcome(new Chess('k7/2Q5/1K6/8/8/8/8/8 b - - 0 1')).text, /Stalemate/);
  assert.match(outcome(new Chess('k7/8/1K6/8/8/8/8/8 b - - 0 1')).text, /lost a piece/);
  assert.equal(outcome(new Chess('k7/8/1K6/8/8/8/8/7R b - - 0 1')), null);
});

test('рекорд в технике — только без помощи', () => {
  let p = recordEnding(emptyProgress(), 'Q', { won: true, moves: 12, clean: true });
  p = recordEnding(p, 'Q', { won: true, moves: 5, clean: false });
  p = recordEnding(p, 'Q', { won: false, moves: 3, clean: true });
  assert.deepEqual(p.endings.Q, { n: 3, won: 2, best: 12 });
  p = recordEnding(p, 'Q', { won: true, moves: 9, clean: true });
  assert.equal(p.endings.Q.best, 9);
  assert.deepEqual(readProgress(JSON.parse(JSON.stringify(p))), p);
});

test('старый прогресс без новых разделов читается', () => {
  const p = readProgress({ version: 1, seen: {}, due: {}, days: {}, byMate: {} });
  assert.deepEqual(p, emptyProgress());
  assert.equal(readProgress({ ...emptyProgress(), games: { nick: '', checked: {}, items: [{}] } }), null);
});

test('слабые места выпадают чаще сильных', () => {
  const index = { chunks: [{ mate: 1, band: 900, count: 100, named: 60, patterns: { 0: 30, 1: 30 } }] };
  const settings = { ...DEFAULT_SETTINGS, mates: [1], pattern: WEAK };
  const puzzle = (id, p) => ({ id, fen: 'x', moves: [], patterns: [p], mate: 1, band: 900 });
  let p = emptyProgress();
  for (let i = 0; i < 10; i++) {
    p = recordResult(p, puzzle(`a${i}`, 0), { clean: true, ms: 1 });
    p = recordResult(p, puzzle(`b${i}`, 1), { clean: i < 3, ms: 1 });
  }
  assert.ok(weakness(p, 1) > weakness(p, 0));
  assert.equal(availability(index, settings, p)[0].n, 40);
  const counts = { 0: 0, 1: 0 };
  for (let i = 0; i < 1000; i++) counts[resolvePattern(index, settings, p, () => i / 1000).pattern]++;
  assert.ok(counts[1] > counts[0] * 10, JSON.stringify(counts));
  const any = { ...settings, pattern: -1 };
  assert.equal(resolvePattern(index, any, p), any);
});

const PGN = `[Event "Игра"]
[Site "https://lichess.org/abc"]
[Date "2026.12.01"]
[White "Ann"]
[Black "Bob"]
[Result "1-0"]

1. e4 {[%clk 0:00:03]} 1... e5 {[%clk 0:00:03]} 2. Qh5 Ke7 3. Qxe5# 1-0`;

test('PGN: одна и несколько партий, мусор пропускается', () => {
  const [a] = parsePgn(PGN);
  assert.deepEqual(a.moves, ['e4', 'e5', 'Qh5', 'Ke7', 'Qxe5#']);
  assert.deepEqual([a.white, a.black, a.date, a.url], ['Ann', 'Bob', '2026-12-01', 'https://lichess.org/abc']);
  assert.equal(parsePgn(`${PGN}\r\n\r\n${PGN.replace('Ann', 'Eve')}`).length, 2);
  assert.equal(parsePgn('1. e4 e5 2. Nf3').length, 1);
  assert.equal(parsePgn('просто текст').length, 0);
  assert.equal(parsePgn(PGN.replace('https://lichess.org/abc', 'javascript:alert(1)'))[0].url, '');
});

test('партии Lichess и Chess.com приводятся к одному виду', () => {
  const li = (variant) => JSON.stringify({
    id: 'q1', variant, createdAt: Date.UTC(2026, 11, 1), moves: 'e4 e5',
    players: { white: { user: { name: 'Ann' } }, black: { aiLevel: 3 } },
  });
  const games = parseLichess(`${li('standard')}\n${li('chess960')}\n`);
  assert.equal(games.length, 1);
  assert.deepEqual([games[0].black, games[0].date, games[0].id], ['Computer', '2026-12-01', 'lichess:q1']);
  const cc = parseChesscom({ games: [
    { rules: 'chess', pgn: PGN, uuid: 'u1', url: 'https://www.chess.com/game/1' },
    { rules: 'chess960', pgn: PGN, uuid: 'u2', url: '' },
  ] });
  assert.deepEqual([cc.length, cc[0].id, cc[0].url], [1, 'chesscom:u1', 'https://www.chess.com/game/1']);
  assert.deepEqual(sidesOf(games[0], ' ANN '), ['w']);
  assert.deepEqual(sidesOf(games[0], 'нет такого'), ['w', 'b']);
});

test('решённые пропуски не появляются снова', () => {
  const item = (id, fen, solved = false) => ({ id, fen, mate: 2, solved });
  const known = [item('lichess:a:20', 'A w', true), item('lichess:a:21', 'B b')];
  const found = [
    item('lichess:a:20', 'A w'),      // тот же
    item('lichess:a:24', 'C w'),      // та же ситуация ходом позже
    item('pgn:x:20', 'A w'),          // та же партия, но текстом
    item('lichess:a:40', 'D w'),      // новые
    item('lichess:a:44', 'E w'),
    item('lichess:b:20', 'F w'),
  ];
  const merged = mergeItems(known, found);
  assert.deepEqual(merged.map((x) => x.fen), ['A w', 'B b', 'D w', 'E w', 'F w']);
  assert.equal(merged[0].solved, true);
  assert.deepEqual([moveLimit(2), moveLimit(8), moveLimit(20)], [8, 11, 23]);
});

test('партию проверяют заново, если искали более короткие маты', () => {
  assert.equal(needsScan(undefined, 10), true);
  assert.equal(needsScan(2, 10), true);                                 // проверена старой версией
  assert.equal(needsScan({ v: SCAN_VERSION, mate: 10 }, 10), false);
  assert.equal(needsScan({ v: SCAN_VERSION, mate: 10 }, 15), true);
  assert.equal(needsScan({ v: SCAN_VERSION, mate: 20 }, 15), false);
  assert.deepEqual([readMateLimit(15), readMateLimit(8), readMateLimit(undefined)], [15, 10, 10]);
});
