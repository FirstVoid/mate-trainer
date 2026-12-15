// Страница «Техника»: поставь мат одинокому королю, за которого играет движок.
import { createBoard, createReview } from './board.js';
import { SETS, findSet, outcome, randomPosition, recordEnding } from './endgames.js';
import { startEngine } from './engine.js';
import { Line, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, inMoves, openOnDesktop, say, wait } from './ui.js';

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
}
const startNew = () => start(randomPosition(set));

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  line.play({ from, to, promotion });
  phase = 'busy';
  say('');
  render();
  showBoard();
  if (await finishIfOver()) return;

  const [reply] = await Promise.all([engine.analyse(line.game.fen(), { movetime: 200 }), wait(350)]);
  if (id !== run) return;
  line.play(uciParts(reply.best));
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
    say(`Мат за ${inMoves(moves)}.${helped ? ' С помощью, поэтому в рекорд не идёт.' : best ? ' Это твой лучший результат.' : ''}`, 'good');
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
  say('Движок думает…');
  const { best } = await engine.analyse(line.game.fen(), { movetime: 800 });
  if (id !== run) return;
  phase = 'play';
  render();
  showBoard();
  board.arrow(best.slice(0, 2), best.slice(2, 4));
  say('Движок пошёл бы так.');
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
  $('task-side').textContent = done || !line.last ? 'Ты играешь белыми. Поставь мат' : `Ход ${movesMade() + (phase === 'play' ? 1 : 0)}`;
  $('again').hidden = !done;
  $('restart').disabled = !line.last;
  $('hint').hidden = $('undo').hidden = $('skip').hidden = done;
  $('hint').disabled = phase !== 'play';
  $('undo').disabled = phase !== 'play' || line.last < 2;
  $('how').textContent = set.how;
  const r = progress.endings[set.id];
  $('result').textContent = [
    r?.best ? `Твой лучший результат: ${inMoves(r.best)}.` : '',
    set.limit ? `При лучшей игре из любой позиции хватает ${inMoves(set.limit)}.` : '',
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
  say('Загружаю движок…');
  try {
    engine = await startEngine();
  } catch (error) {
    console.error(error);
    return say('Движок не загрузился. Обнови страницу.', 'bad');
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
