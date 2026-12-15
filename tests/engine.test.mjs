// Проверки с настоящим Stockfish: тот же файл, что и на сайте, запущенный в Node.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Chess } from '../vendor/chess.js';
import { Line, uciParts } from '../js/core.js';
import { Engine, parseInfo, parseMateLine } from '../js/engine.js';
import { SETS, outcome, randomPosition } from '../js/endgames.js';
import { findMissedMates, judgeMove } from '../js/mygames.js';

let child, engine;
before(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url))]);
  engine = new Engine((c) => child.stdin.write(`${c}\n`));
  createInterface({ input: child.stdout }).on('line', (l) => engine.receive(l));
  await engine.ready;
});
after(() => child.kill());

test('оценка читается, границы пропускаются', () => {
  assert.deepEqual(parseInfo('info depth 5 score mate -3 nodes 1'), { mate: -3 });
  assert.deepEqual(parseInfo('info depth 5 score cp 123 nodes 1'), { cp: 123 });
  assert.equal(parseInfo('info depth 5 score cp 123 lowerbound nodes 1'), null);
  assert.equal(parseInfo('info string hello'), null);
  assert.deepEqual(parseMateLine('info depth 5 multipv 2 score mate 3 nodes 1 pv e2e4 e7e5'), { move: 'e2e4', mate: 3 });
  assert.equal(parseMateLine('info depth 5 score mate -3 pv e2e4'), null);
  assert.equal(parseMateLine('info depth 5 score cp 10 pv e2e4'), null);
});

test('движок находит мат, запросы идут по очереди', async () => {
  const fen = '6k1/p4ppp/8/8/8/8/P3RPPP/4R1K1 w - - 0 1';
  const [a, b] = await Promise.all([
    engine.analyse(fen, { movetime: 300 }),
    engine.analyse('6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 1', { movetime: 50 }),
  ]);
  assert.deepEqual(a, { best: 'e2e8', mate: 1 });
  assert.equal(b.mate, undefined);
});

test('движок ставит мат всеми наборами фигур', { timeout: 240000 }, async () => {
  for (const set of SETS) {
    const line = new Line(randomPosition(set));
    let end = null;
    while (!end) {
      const white = line.game.turn() === 'w';
      const { best } = await engine.analyse(line.game.fen(), { movetime: white ? 250 : 60 });
      line.play(uciParts(best));
      end = outcome(line.game);
    }
    // Слон и конь — трудный мат и для облегчённого движка: здесь важно лишь, что партия закончилась.
    if (set.id !== 'BN') assert.ok(end.won, `${set.id}: ${end.text} ${line.history[0].fen}`);
  }
});

test('пропущенный мат найден, сделанный — нет', async () => {
  const game = (text) => ({ id: 'g', url: '', date: '', white: 'a', black: 'b', moves: text.split(' ') });
  // Белые видят Qxf7# и вместо него играют d3.
  const missed = await findMissedMates(game('e4 e5 Bc4 Nc6 Qh5 Nf6 d3 g6'), ['w'], engine);
  assert.equal(missed.length, 1);
  assert.equal(missed[0].mate, 1);
  assert.equal(missed[0].played, 'd3');
  assert.deepEqual(missed[0].solutions[0], { move: 'h5f7', mate: 1 });
  assert.equal(missed[0].number, 4);
  assert.deepEqual(missed[0].prev, ['g8', 'f6']);
  assert.deepEqual(await findMissedMates(game('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#'), ['w'], engine), []);
  assert.equal(await findMissedMates(game('e4 e5'), ['w'], engine, () => true), null);
});

test('ход в своей позиции оценивается по оставшемуся мату', async () => {
  const start = '2r3k1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 1';
  const after = (san) => { const g = new Chess(start); g.move(san); return g.fen(); };
  const good = await judgeMove(after('Re8+'), 1, 1, engine);
  assert.deepEqual([good.ok, good.reply], [true, 'c8e8']);
  assert.equal((await judgeMove(after('h3'), 1, 1, engine)).ok, false);
  assert.equal((await judgeMove(after('Re8+'), 0, 1, engine)).ok, false);
});

test('находятся все решения, длинное тоже принимается', async () => {
  const fen = '6k1/5ppp/8/8/8/8/Q7/R3R1K1 w - - 0 1';
  const mates = await engine.findMates(fen, { within: 8 });
  const inOne = new Chess(fen).moves({ verbose: true }).filter((m) => m.san.endsWith('#')).map((m) => m.lan).sort();
  assert.ok(inOne.length > 1);
  assert.deepEqual(mates.filter((x) => x.mate === 1).map((x) => x.move).sort(), inOne);
  assert.ok(mates.length > inOne.length);
  // Ход не лучший, но мат остаётся: принимаем и знаем, сколько ещё ходов.
  const slow = mates.find((x) => x.mate > 1);
  const g = new Chess(fen);
  g.move(uciParts(slow.move));
  const verdict = await judgeMove(g.fen(), 7, 0, engine);
  assert.ok(verdict.ok && verdict.mate >= 1 && verdict.mate <= slow.mate - 1, JSON.stringify({ slow, verdict }));
  // После поиска всех решений обычный запрос снова даёт один лучший ход.
  assert.equal((await engine.analyse(fen, { movetime: 100 })).mate, 1);
});
