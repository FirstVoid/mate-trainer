// Страница «Техника»: поставь мат одинокому королю, за которого играет движок.
import { createBoard, createReview } from './board.js';
import { SETS, findSet, outcome, randomPosition, recordEnding } from './endgames.js';
import { startEngine } from './engine.js';
import { rateMate, rateNoMate } from './rating.js';
import { winningMoves } from './tablebase.js';
import { Line, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, openOnDesktop, plural, say, wait } from './ui.js';

const CHOICE = 'mate-trainer.ending';

let set = SETS[0];
let engine = null;
let line = null;
let startFen = '';
let phase = 'busy';        // busy | play | done
let helped = false;        // была подсказка или возврат хода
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
  helped = false;
  phase = 'play';
  say('');
  render();
  showBoard();
  winningMoves(fen);
}
const startNew = () => start(randomPosition(set));

/** Все выигрывающие ходы: точно из таблицы, а если она недоступна, по оценке движка. */
async function bestMoves(fen) {
  const list = await Promise.race([winningMoves(fen), wait(1500)]);
  return list ? { list, exact: true } : { list: await engine.findMates(fen, { movetime: 500, within: 60 }), exact: false };
}

/** { rating, text } для хода из позиции fen. Если движок не видит мата, оценки нет. */
async function judge(fen, move, end) {
  if (end) return end.won ? { rating: 'best' } : { rating: rateNoMate(null) };
  const { list, exact } = await bestMoves(fen);
  if (!list.length) return {};
  const made = list.find((x) => x.move === move);
  if (!made) return exact ? { rating: rateNoMate(null), text: 'The win is gone: this is a draw now.' } : {};
  const lost = made.mate - list[0].mate;
  return {
    rating: rateMate(lost, { sacrifice: false, quiet: false }),
    text: lost ? `${plural(lost, 'move')} slower than the best one.` : `Mate in ${made.mate - 1} from here.`,
  };
}

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  const fen = line.game.fen();
  line.play({ from, to, promotion });
  phase = 'busy';
  say('');
  render();
  showBoard();
  const { rating = null, text = '' } = await judge(fen, from + to, outcome(line.game));
  if (id !== run) return;
  if (rating) {
    line.rate(rating);
    showBoard();
    say(text, rating === 'blunder' ? 'bad' : '', rating);
  }
  if (await finishIfOver()) return;

  const [reply] = await Promise.all([engine.analyse(line.game.fen(), { movetime: 200 }), wait(700)]);
  if (id !== run) return;
  line.play(uciParts(reply.best));
  phase = 'play';
  if (await finishIfOver()) return;
  winningMoves(line.game.fen());       // заранее, пока ты думаешь
  render();
  showBoard();
}

async function finishIfOver() {
  const end = outcome(line.game);
  if (!end) return false;
  const id = run;
  const moves = movesMade();
  phase = 'done';
  showBoard();
  const before = progress.endings[set.id]?.best ?? null;
  ({ progress } = await store.updateProgress((p) => recordEnding(p, set.id, { won: end.won, moves, clean: !helped })));
  if (id !== run) return true;
  render();
  review.open(line);
  if (!end.won) {
    say(end.text, 'bad');
  } else {
    const best = !helped && (before === null || moves < before);
    say(`Checkmate in ${plural(moves, 'move')}.${helped ? ' You had help, so it does not count as a record.' : best ? ' That is your best result.' : ''}`, 'good');
  }
  $('again').focus({ preventScroll: true });
  return true;
}

async function hint() {
  const id = run;
  helped = true;
  phase = 'busy';
  render();
  showBoard();
  say('Thinking…');
  const fen = line.game.fen();
  const best = (await bestMoves(fen)).list[0]?.move ?? (await engine.analyse(fen, { movetime: 800 })).best;
  if (id !== run) return;
  phase = 'play';
  render();
  showBoard();
  board.arrow(best.slice(0, 2), best.slice(2, 4));
  say('This is the best move.');
}

function undo() {
  helped = true;
  line.undo();
  line.undo();
  say('');
  render();
  showBoard();
}

function render() {
  const done = phase === 'done';
  $('task-title').textContent = set.name;
  $('task-side').textContent = done || !line.last ? 'You play White. Deliver mate' : `Move ${movesMade() + (phase === 'play' ? 1 : 0)}`;
  $('again').hidden = !done;
  $('restart').disabled = !line.last;
  $('hint').hidden = $('undo').hidden = $('skip').hidden = done;
  $('hint').disabled = phase !== 'play';
  $('undo').disabled = phase !== 'play' || line.last < 2;
  $('how').textContent = set.how;
  const r = progress.endings[set.id];
  $('result').textContent = [
    r?.best ? `Your best result: ${plural(r.best, 'move')}.` : '',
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
  $('task-title').textContent = set.name;
  $('restart').disabled = $('hint').disabled = $('undo').disabled = $('skip').disabled = true;
  say('Loading the engine…');
  try {
    engine = await startEngine();
  } catch (error) {
    console.error(error);
    return say('The engine did not load. Refresh the page.', 'bad');
  }
  $('skip').disabled = false;
  $('settings').addEventListener('submit', (e) => e.preventDefault());
  $('settings').addEventListener('change', (e) => {
    set = findSet(e.target.value);
    try { localStorage.setItem(CHOICE, set.id); } catch { /* не страшно */ }
    startNew();
  });
  $('again').onclick = startNew;
  $('skip').onclick = startNew;
  $('restart').onclick = () => start(startFen);
  $('hint').onclick = hint;
  $('undo').onclick = undo;
  set = findSet($('sets').querySelector('input:checked').value);
  startNew();
}
init();
