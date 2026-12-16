// Бот в Endgames: помнит партию, пользуется ошибками и не помогает ставить себе мат.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Chess } from '../vendor/chess.js';
import {
  Bot, TOP_LEVEL, adjustLevel, blankMemory, blunderKind, habit, learn, mirrors, readMemory, revisit,
} from '../js/bot.js';
import { Line, emptyProgress, readProgress, uciParts } from '../js/core.js';
import { SETS, outcome, randomPosition } from '../js/endgames.js';
import { Tables, hintMove, partsOf, tableFile } from '../js/tablebase.js';

const tables = Object.fromEntries(SETS.map((s) => [s.id, new Tables(Object.fromEntries(partsOf(s.pieces)
  .map((x) => [x, gunzipSync(readFileSync(new URL(`../${tableFile(x)}`, import.meta.url)))])))]));

test('бот берёт фигуру, если это спасает', () => {
  const game = new Chess('8/1k6/B7/8/8/8/8/N3K3 b - - 0 1');
  assert.equal(new Bot(tables.BN).choose(game, [{ fen: game.fen() }]).move, 'b7a6');
  assert.equal(blunderKind(game), 'hang');
  assert.equal(blunderKind(new Chess('k7/2Q5/1K6/8/8/8/8/8 b - - 0 1')), 'stalemate');
});

test('против подсказок бот проигрывает не дольше обещанного, но без поддавков', () => {
  for (const set of SETS) {
    for (let i = 0; i < 8; i++) {
      const line = new Line(randomPosition(set));
      const promised = tables[set.id].winningMoves(line.game)[0]?.mate;
      if (!promised) continue;
      const bot = new Bot(tables[set.id]);
      for (let end = null; !end; end = outcome(line.game)) {
        const fen = line.game.fen();
        line.play(uciParts(hintMove(tables[set.id], line.game)));
        bot.remember(fen, { lost: 0 });
        if (!outcome(line.game)) line.play(uciParts(bot.choose(line.game, line.history).move));
      }
      assert.ok(line.game.isCheckmate());
      const moves = Math.ceil(line.last / 2);
      assert.ok(moves <= promised && moves >= promised * 0.5, `${set.id}: ${moves} из ${promised}`);
    }
  }
});

test('бот узнаёт игрока: после ошибок ждёт новых, после точной игры нет', () => {
  const careful = new Bot(tables.Q);
  const sloppy = new Bot(tables.Q);
  for (let i = 0; i < 10; i++) {
    careful.remember('8/8/8/4k3/8/8/8/Q3K3 w - - 0 1', { lost: 0 });
    sloppy.remember('8/8/8/4k3/8/8/8/Q3K3 w - - 0 1', { lost: 4 });
  }
  assert.ok(careful.looseness < 0.5 && sloppy.looseness > 2);
  sloppy.remember('8/8/8/4k3/8/8/8/Q3K3 w - - 0 1', { kind: 'stalemate' });
  assert.deepEqual(sloppy.summary(), { total: 11, best: 0, lost: 40, blunders: 1 });
});

test('бот помнит позиции и берёт ничью третьим повторением', () => {
  const game = new Chess('8/8/8/4k3/8/8/8/R3K3 b - - 0 1');
  const bot = new Bot(tables.R);
  const after = (uci) => { const g = new Chess(game.fen()); g.move(uciParts(uci)); return { fen: g.fen() }; };
  const other = bot.choose(game, []).move === 'e5e4' ? 'e5d4' : 'e5e4';
  const { move } = bot.choose(game, [after(other), after(other)]);
  assert.equal(move, other);
});

test('память сохраняется в прогрессе и переживает перезагрузку, испорченная сбрасывается', () => {
  const fen = '8/8/8/4k3/8/8/8/Q3K3 w - - 0 1';
  const memory = learn(blankMemory(), fen, { kind: 'stalemate' });
  const saved = readProgress(JSON.parse(JSON.stringify({ ...emptyProgress(), bot: { Q: memory, R: { level: 99 } } })));
  assert.deepEqual(saved.bot, { Q: memory, R: blankMemory() });
  assert.equal(habit(memory), 'stalemate');
  const { bot, ...old } = emptyProgress();            // прогресс до появления бота
  assert.deepEqual(readProgress(old), emptyProgress());
  assert.deepEqual(readMemory(undefined), blankMemory());
});

test('старые ошибки забываются, трудная позиция уходит, когда получилась', () => {
  const fen = '8/8/8/4k3/8/8/8/Q3K3 w - - 0 1';
  let memory = learn(blankMemory(), fen, { kind: 'stalemate' });
  assert.equal(memory.hard.length, 1);
  const again = revisit(memory, () => 0);
  assert.ok(mirrors(memory.hard[0].at).includes(again.split(' ')[0]));
  assert.equal(new Set(mirrors(fen.split(' ')[0])).size, 8);
  assert.equal(revisit(memory, () => 0.9), null);
  for (let i = 0; i < 60; i++) memory = learn(memory, `${mirrors(fen.split(' ')[0])[i % 8]} w - - 0 1`, {});
  assert.equal(memory.hard.length, 0);
  assert.equal(habit(memory), null);
});

test('сила бота: ничья снижает, чистая победа поднимает, победа с помощью не меняет', () => {
  const game = { won: true, helped: false, lost: 2, moves: 10 };
  const easier = adjustLevel(blankMemory(), { ...game, won: false });
  assert.equal(easier.level, TOP_LEVEL - 1);
  assert.equal(adjustLevel(easier, game).level, TOP_LEVEL);
  assert.equal(adjustLevel(easier, { ...game, helped: true }).level, TOP_LEVEL - 1);
  assert.equal(adjustLevel({ ...easier, level: 0 }, { ...game, won: false }).level, 0);
});
