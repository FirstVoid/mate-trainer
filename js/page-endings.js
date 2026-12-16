// Страница «Техника»: поставь мат одинокому королю, который защищается по точной таблице.
import { Chess } from '../vendor/chess.js';
import { createBoard, createReview } from './board.js';
import { SETS, findSet, outcome, randomPosition, recordEnding } from './endgames.js';
import { rateMate, rateNoMate } from './rating.js';
import { hintMove, loadTables } from './tablebase.js';
import { Line, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, openOnDesktop, plural, say, wait } from './ui.js';

const CHOICE = 'mate-trainer.ending';

let set = SETS[0];
let tables = null;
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
}
function startNew() {
  let fen;
  do { fen = randomPosition(set); } while (!tables.winningMoves(new Chess(fen)).length);
  start(fen);
}

/** Меняет набор фигур: сначала загружает его таблицу, потом ставит позицию. */
async function choose(next) {
  const id = ++run;
  set = next;
  tables = null;
  phase = 'busy';
  board.cancelPromotion();
  review.close();
  line = null;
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

/** { rating, text } для хода белых; winning — выигрывающие ходы до него. */
function judge(winning, move) {
  const made = winning.find((x) => x.move === move);
  if (!winning.length) return {};
  if (!made) return { rating: rateNoMate(null), text: 'The win is gone: this is a draw now.' };
  const lost = made.mate - winning[0].mate;
  return {
    rating: rateMate(lost, { sacrifice: false, quiet: false }),
    text: lost ? `${plural(lost, 'move')} slower than the best one.` : `Mate in ${made.mate - 1} from here.`,
  };
}

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  const winning = tables.winningMoves(line.game);
  line.play({ from, to, promotion });
  phase = 'busy';
  say('');
  render();
  showBoard();
  const { rating = null, text = '' } = judge(winning, from + to);
  if (rating) {
    line.rate(rating);
    showBoard();
    say(text, rating === 'blunder' ? 'bad' : '', rating);
  }
  if (await finishIfOver()) return;

  await wait(700);
  if (id !== run) return;
  line.play(uciParts(tables.bestDefence(line.game)));
  phase = 'play';
  if (await finishIfOver()) return;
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

function hint() {
  const best = hintMove(tables, line.game);
  if (!best) return say('There is no forced mate from here any more.');
  helped = true;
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
  $('task-side').textContent = done || !line?.last ? 'You play White. Deliver mate' : `Move ${movesMade() + (phase === 'play' ? 1 : 0)}`;
  $('again').hidden = !done;
  $('restart').disabled = !line?.last;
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
