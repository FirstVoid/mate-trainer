// Страница «Техника»: поставь мат одинокому королю, за которого играет бот.
import { Chess } from '../vendor/chess.js';
import { createBoard, createReview } from './board.js';
import { Bot, TOP_LEVEL, adjustLevel, blunderKind, habit, readMemory, revisit } from './bot.js';
import { SETS, findSet, outcome, randomPosition, recordEnding } from './endgames.js';
import { rateMate, rateNoMate } from './rating.js';
import { hintMove, loadTables } from './tablebase.js';
import { Line, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, openOnDesktop, plural, say, wait } from './ui.js';

const CHOICE = 'mate-trainer.ending';
const HABITS = {
  stalemate: 'It has noticed that you allow stalemate.',
  hang: 'It has noticed that you leave pieces unprotected.',
  slow: 'It has noticed that you often take the long way.',
};

let set = SETS[0];
let tables = null;
let bot = null;
let line = null;
let startFen = '';
let phase = 'busy';        // busy | play | done
let helped = false;        // была подсказка или возврат хода
let hinted = false;        // этот ход подсказан: о тебе он ничего не говорит
let run = 0;
let progress;

const board = createBoard(onMove);
const review = createReview(board);
const showBoard = () => board.show(line, { side: 'white', live: phase === 'play' });
const movesMade = () => Math.ceil(line.last / 2);

function start(fen) {
  run++;
  board.cancelPromotion();
  review.close();
  startFen = fen;
  line = new Line(fen);
  bot.moves = [];
  helped = hinted = false;
  phase = 'play';
  say('');
  render();
  showBoard();
}
const isWinning = (fen) => {
  try { return tables.winningMoves(new Chess(fen)).length > 0; } catch { return false; }
};
/** Иногда начинает с позиции, похожей на ту, где ты ошибался. */
function startNew() {
  bot = new Bot(tables, readMemory(progress.bot[set.id]));
  let fen = revisit(bot.memory);
  while (!fen || !isWinning(fen)) fen = randomPosition(set);
  start(fen);
}

/** Сохраняет прогресс вместе с тем, что бот узнал о тебе. */
async function save(change = (p) => p) {
  const { id } = set;
  const { memory } = bot;
  ({ progress } = await store.updateProgress((p) => {
    const next = change(p);
    return { ...next, bot: { ...next.bot, [id]: memory } };
  }));
}

/** Меняет набор фигур: сначала загружает его таблицу, потом ставит позицию. */
async function choose(next) {
  const id = ++run;
  set = next;
  tables = null;
  phase = 'busy';
  board.cancelPromotion();
  review.close();
  line = bot = null;
  board.clear();
  render();
  say('Loading…');
  try {
    tables = await loadTables(set);
  } catch (error) {
    console.error(error);
    if (id === run) say('Could not load this endgame. Check your connection and press Another.', 'bad');
    return;
  }
  if (id === run) startNew();
}

/** { rating, text, lost } для хода белых; winning — выигрывающие ходы до него. */
function judge(winning, move) {
  const made = winning.find((x) => x.move === move);
  if (!winning.length) return {};
  if (!made) return { lost: 0, rating: rateNoMate(null), text: 'The win is gone: this is a draw now.' };
  const lost = made.mate - winning[0].mate;
  return {
    lost,
    rating: rateMate(lost, { sacrifice: false, quiet: false }),
    text: lost ? `${plural(lost, 'move')} slower than the best one.` : `Mate in ${made.mate - 1} from here.`,
  };
}

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  const winning = tables.winningMoves(line.game);
  const fen = line.game.fen();
  line.play({ from, to, promotion });
  phase = 'busy';
  say('');
  render();
  showBoard();
  const { rating = null, text = '', lost } = judge(winning, from + to);
  const tone = rating === 'blunder' ? 'bad' : '';
  if (rating) {
    line.rate(rating);
    showBoard();
    say(text, tone, rating);
    if (!hinted) {
      bot.remember(fen, { lost, kind: rating === 'blunder' ? blunderKind(line.game) : null });
      await save();
      if (id !== run) return;
    }
  }
  hinted = false;
  if (await finishIfOver()) return;

  // Чем больше стоящих ответов, тем дольше бот выбирает.
  const { move, options } = bot.choose(line.game, line.history);
  await wait(500 + 200 * Math.min(options, 5));
  if (id !== run) return;
  line.play(uciParts(move));
  phase = 'play';
  if (await finishIfOver()) return;
  render();
  showBoard();
  const position = (h) => h.fen.split(' ', 2).join(' ');
  const times = line.history.filter((h) => position(h) === position(line.history.at(-1))).length;
  if (times === 2) say(`${text} This position came up twice. A third time is a draw.`.trim(), tone, rating);
}

/** Что бот запомнил о твоей игре в этой партии. */
function recap() {
  const { total, best, lost, blunders } = bot.summary();
  if (!total) return '';
  return [
    `${best} of your ${plural(total, 'move')} ${best === 1 ? 'was' : 'were'} the best.`,
    lost ? `Slower moves cost you ${plural(lost, 'move')}.` : '',
    blunders ? `Moves that gave up the win: ${blunders}.` : '',
  ].filter(Boolean).join(' ');
}

async function finishIfOver() {
  const end = outcome(line.game);
  if (!end) return false;
  const id = run;
  const moves = movesMade();
  phase = 'done';
  showBoard();
  const before = progress.endings[set.id]?.best ?? null;
  const { level } = bot;
  const clean = !helped && level === TOP_LEVEL;
  bot.memory = adjustLevel(bot.memory, { won: end.won, helped, lost: bot.summary().lost, moves });
  const shift = bot.level - level;
  await save((p) => recordEnding(p, set.id, { won: end.won, moves, clean }));
  if (id !== run) return true;
  render();
  const next = shift ? ` The bot will be ${shift > 0 ? 'stronger' : 'easier'} next time.` : '';
  review.open(line, recap());
  if (!end.won) {
    say(end.text + next, 'bad');
  } else {
    const best = clean && (before === null || moves < before);
    say(`Checkmate in ${plural(moves, 'move')}.${helped ? ' You had help, so it does not count as a record.' : best ? ' That is your best result.' : ''}${next}`, 'good');
  }
  $('again').focus({ preventScroll: true });
  return true;
}

function hint() {
  const best = hintMove(tables, line.game);
  if (!best) return say('There is no forced mate from here any more.');
  helped = hinted = true;
  showBoard();
  board.arrow(best.slice(0, 2), best.slice(2, 4));
  say('This is the best move.');
}

function undo() {
  helped = true;
  line.undo();
  line.undo();
  hinted = false;
  say('');
  render();
  showBoard();
}

function render() {
  const done = phase === 'done';
  $('task-title').textContent = set.name;
  $('task-side').textContent = phase === 'busy' && line ? 'The bot is thinking…' : done || !line?.last ? 'You play White. Deliver mate' : `Move ${movesMade() + 1}`;
  $('again').hidden = !done;
  $('restart').disabled = !line?.last;
  $('hint').hidden = $('undo').hidden = $('skip').hidden = done;
  $('hint').disabled = phase !== 'play';
  $('undo').disabled = phase !== 'play' || line.last < 2;
  $('how').textContent = set.how;
  const r = progress.endings[set.id];
  $('result').textContent = [
    bot ? `Bot level: ${bot.level + 1} of ${TOP_LEVEL + 1}.` : '',
    bot ? HABITS[habit(bot.memory)] ?? '' : '',
    r?.best ? `Your best result: ${plural(r.best, 'move')} (records count at level ${TOP_LEVEL + 1}).` : '',
    set.limit ? `With perfect play, ${plural(set.limit, 'move')} are enough from any position.` : '',
  ].join(' ').trim();
}

async function init() {
  openOnDesktop($('panel'));
  progress = await store.loadProgress();
  try { set = findSet(localStorage.getItem(CHOICE)); } catch { /* хранилище закрыто */ }
  $('sets').replaceChildren(...SETS.map((s) => el('label', {},
    el('input', { type: 'radio', name: 'set', value: s.id, checked: s === set }),
    el('span', { textContent: s.name }))));
  $('settings').addEventListener('submit', (e) => e.preventDefault());
  $('settings').addEventListener('change', (e) => {
    try { localStorage.setItem(CHOICE, e.target.value); } catch { /* не страшно */ }
    choose(findSet(e.target.value));
  });
  $('again').onclick = startNew;
  $('skip').onclick = () => (tables ? startNew() : choose(set));
  $('restart').onclick = () => start(startFen);
  $('hint').onclick = hint;
  $('undo').onclick = undo;
  choose(set);
}
init();
