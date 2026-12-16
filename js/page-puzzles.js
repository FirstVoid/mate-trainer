// Страница «Задачи»: найди мат по выбранным условиям.
import { Chess } from '../vendor/chess.js';
import { createBoard, createReview } from './board.js';
import { PATTERNS, patternName } from './patterns.js';
import { store } from './store.js';
import {
  Attempt, RATING_MAX, RATING_MIN, REPEAT_DAYS, WEAK, availability, dueList, parseChunk,
  pickChunk, pickPuzzle, recordMistake, recordResult, resolvePattern,
} from './core.js';
import { startEngine } from './engine.js';
import { NO_MATE_TEXT, evaluate, rateMate, rateNoMate } from './rating.js';
import { $, duration, el, number, openOnDesktop, outLink, plural, say, wait } from './ui.js';

let settings, progress, index;
let attempt = null;
let phase = 'loading';      // loading | busy | play | done | empty
let recorded = false;       // итог этой попытки уже записан
let touched = false;        // по задаче уже что-то сделали
let replay = false;         // решает заново уже решённую: итог не меняется
let repeating = false;      // задача пришла из повторения
let hintLevel = 0;
let spent;                  // что понадобилось до решения: { mistakes, hinted, watched }
let startedAt = 0;
let clockId = 0;
let enginePromise = null;   // движок нужен только для оценки неверных ходов
let run = 0;                // номер задачи: отменяет отложенные действия прошлой
const GOOD_TEXT = {
  brilliant: 'A sacrifice that leads to mate. Keep going.',
  great: 'A quiet move that leads to mate. Keep going.',
  best: 'Keep going.',
};
const nothingSpent = () => ({ mistakes: 0, hinted: false, watched: false });
const recent = new Set();   // показанные и пропущенные в этом сеансе
const chunks = new Map();

const board = createBoard(onMove);
const review = createReview(board);
const showBoard = () => board.show(attempt, { side: attempt.solver, live: phase === 'play' });

/* ---------- ход тренировки ---------- */

/** Оценивает неверный ход. Без движка вернёт null: тогда хватит обычного сообщения. */
async function judgeWrong(fen, parts, left) {
  const game = new Chess(fen);
  game.move(parts);
  if (game.isGameOver()) return { rating: rateNoMate(null), mate: null };
  const engine = await enginePromise;
  if (!engine) return null;
  const { mate, cp } = await evaluate(game.fen(), left - 1, engine, { movetime: 700, minTime: 0 });
  // Ход всё равно не подошёл, поэтому выше «excellent» не оцениваем.
  return { mate, rating: mate === null ? rateNoMate(cp) : rateMate(Math.max(1, mate - (left - 1))) };
}

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  touched = true;
  const fen = attempt.game.fen();
  const { left } = attempt;
  const shown = hintLevel > 1;
  const result = attempt.tryMove(from, to, promotion);

  if (result === 'wrong') {
    const first = !recorded;
    spent.mistakes++;
    renderTask();
    const after = first && settings.repeat ? 'Try again. The puzzle will come back tomorrow.' : 'Try again.';
    phase = 'busy';
    fail();
    if (!replay) saveMistake();
    renderButtons();
    say(`That is not the move. ${after}`, 'bad');
    const [verdict] = await Promise.all([
      Promise.race([judgeWrong(fen, { from, to, promotion }, left), wait(3000)]), wait(550),
    ]);
    if (id !== run) return;
    if (verdict) {
      board.badge(to, verdict.rating);
      const why = verdict.mate === null ? NO_MATE_TEXT[verdict.rating] : 'It mates, but there is a faster way.';
      say(`${why} Try again.`, 'bad', verdict.rating);
      await wait(900);
      if (id !== run) return;
    }
    phase = 'play';
    renderButtons();
    return showBoard();
  }
  const rating = rateMate(0, { fen, move: from + to + (promotion ?? ''), sacrifice: !shown, quiet: !shown });
  attempt.rate(rating);
  if (result === 'mate') return finish();

  phase = 'busy';
  hintLevel = 0;
  showBoard();
  renderButtons();
  say(GOOD_TEXT[rating], 'good', rating);
  await wait(800);
  if (id !== run) return;
  attempt.playNext();
  phase = 'play';
  showBoard();
  renderButtons();
}

async function getChunk({ mate, band }) {
  const key = `${mate}-${band}`;
  if (!chunks.has(key)) {
    const response = await fetch(`data/${key}.txt`);
    if (!response.ok) throw new Error(`data/${key}.txt: ${response.status}`);
    chunks.set(key, parseChunk(await response.text(), mate, band));
  }
  return chunks.get(key);
}

async function randomPuzzle() {
  const exact = resolvePattern(index, settings, progress);
  let available = availability(index, exact, progress);
  while (available.length) {
    const chunk = pickChunk(available);
    const puzzle = pickPuzzle(await getChunk(chunk), exact, progress, recent);
    if (puzzle) return puzzle;
    available = available.filter((c) => c !== chunk);
  }
  return null;
}

async function loadNext() {
  const id = ++run;
  board.cancelPromotion();
  review.close();
  clearInterval(clockId);
  phase = 'loading';
  renderButtons();
  const due = settings.repeat ? dueList(progress, new Date(), recent)[0] : null;
  let puzzle;
  try {
    puzzle = due?.puzzle ?? await randomPuzzle();
  } catch (error) {
    if (id !== run) return;
    console.error(error);
    phase = 'empty';
    say('Could not load puzzles. Check your connection and press Next.', 'bad');
    return renderButtons();
  }
  if (id !== run) return;
  if (!puzzle) return showEmpty();

  recent.add(puzzle.id);
  attempt = new Attempt(puzzle);
  recorded = touched = replay = false;
  repeating = !!due;
  spent = nothingSpent();
  hintLevel = 0;
  phase = 'busy';
  renderTask();
  renderButtons();
  say('');
  showBoard();
  await wait(500);
  if (id !== run) return;
  attempt.playNext();
  phase = 'play';
  showBoard();
  startClock();
  renderButtons();
}

/** Возвращает задачу к началу. Записанный итог и счёт ошибок остаются, пока задача не решена. */
function restart() {
  run++;
  board.cancelPromotion();
  review.close();
  if (phase === 'done') {
    replay = true;
    spent = nothingSpent();
  }
  attempt = new Attempt(attempt.puzzle);
  attempt.playNext();
  hintLevel = 0;
  phase = 'play';
  say('');
  renderTask();
  renderButtons();
  showBoard();
}

function showEmpty() {
  attempt = null;
  phase = 'empty';
  board.clear();
  $('task-title').textContent = 'No puzzles';
  $('task-side').textContent = '';
  say(settings.pool === 'seen'
    ? 'You have not solved anything with these settings yet. Choose other puzzles.'
    : 'Nothing matches these settings. Widen the rating range or choose another mate pattern.');
  renderButtons();
}

async function save(clean) {
  if (recorded) return;
  recorded = true;
  const result = { clean, ms: Date.now() - startedAt };
  const { puzzle } = attempt;
  const update = await store.updateProgress((p) => recordResult(p, puzzle, result));
  progress = update.progress;
  renderCount();
  if (!update.saved) $('count').textContent = 'Your browser is blocking saved progress. Save it to a file on the Stats page.';
}

async function saveMistake() {
  const { puzzle } = attempt;
  ({ progress } = await store.updateProgress((p) => recordMistake(p, puzzle)));
}

function fail() {
  clearInterval(clockId);
  return save(false);
}

/** Чего стоило решение, если оно не с первого раза. */
function resultText() {
  if (spent.watched) return 'That was the solution.';
  if (spent.mistakes) return `Checkmate after ${plural(spent.mistakes, 'mistake')}.`;
  if (spent.hinted) return 'Checkmate with a hint.';
  return replay ? 'Checkmate without mistakes.' : 'Checkmate, but out of time.';
}

async function finish() {
  const id = run;
  const clean = !recorded;
  const ms = Date.now() - startedAt;
  clearInterval(clockId);
  phase = 'done';
  showBoard();
  await save(clean);
  if (id !== run) return;
  renderTask();
  renderButtons();

  const { patterns, rating, id: puzzleId } = attempt.puzzle;
  const names = patterns.map(patternName).filter(Boolean);
  review.open(attempt, `${[...names, `Rating ${rating}`].join('. ')}. `,
    outLink(`https://lichess.org/training/${encodeURIComponent(puzzleId)}`, 'Open on Lichess'));

  if (replay) {
    say(resultText(), spent.watched ? '' : 'good');
  } else if (!clean) {
    say(resultText() + (settings.repeat ? ' It will come back tomorrow.' : ''));
  } else {
    const entry = progress.due[puzzleId];
    const later = !repeating ? ''
      : entry ? ` Next review in ${plural(REPEAT_DAYS[entry.step], 'day')}.`
        : ' It will not come back.';
    say(`Checkmate on the first try in ${duration(ms)}.${later}`, 'good');
  }
  $('next').focus({ preventScroll: true });
}

async function showSolution() {
  const id = run;
  touched = spent.watched = true;
  board.cancelPromotion();
  fail();
  phase = 'busy';
  renderButtons();
  say('Watch the solution.');
  while (!attempt.finished && attempt.expected) {
    attempt.playNext();
    showBoard();
    await wait(750);
    if (id !== run) return;
  }
  finish();
}

function hint() {
  touched = spent.hinted = true;
  fail();
  hintLevel++;
  const { expected } = attempt;
  board.arrow(expected.slice(0, 2), hintLevel > 1 ? expected.slice(2, 4) : undefined);
  say(hintLevel === 1 ? 'This piece moves. One more hint shows where.' : 'This is the move.');
  renderButtons();
}

function startClock() {
  startedAt = Date.now();
  clearInterval(clockId);
  $('clock').hidden = !settings.timer;
  if (!settings.timer) return;
  const limit = settings.timer * 1000;
  const tick = () => {
    const left = Math.max(0, limit - (Date.now() - startedAt));
    const s = Math.ceil(left / 1000);
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    $('clock').classList.toggle('low', s <= 5);
    if (left) return;
    touched = true;
    fail();
    renderButtons();
    say('Time is up. Find the mate at your own pace or watch the solution.', 'bad');
  };
  clockId = setInterval(tick, 200);
  tick();
}

/* ---------- вывод ---------- */

function renderTask() {
  if (!attempt) return;
  const hidden = settings.hideLength && phase !== 'done';
  $('task-title').textContent = hidden ? 'Find the mate' : `Mate in ${attempt.length}`;
  const side = attempt.solver === 'white' ? 'White to play' : 'Black to play';
  $('task-side').textContent = [
    side, repeating && 'Review puzzle', spent.mistakes && `Mistakes: ${spent.mistakes}`,
  ].filter(Boolean).join('. ');
}

function renderButtons() {
  const ended = phase === 'done' || phase === 'empty';
  $('next').hidden = !ended;
  $('restart').hidden = phase === 'empty';
  $('restart').disabled = !attempt || phase === 'loading' || (phase !== 'done' && attempt.last < 2);
  $('hint').hidden = $('solution').hidden = $('skip').hidden = ended;
  $('hint').disabled = phase !== 'play' || hintLevel >= 2;
  $('solution').disabled = phase !== 'play';
  $('skip').disabled = phase === 'loading';
  $('skip').textContent = recorded ? 'Next' : 'Skip';
  if (!settings.timer || ended || replay || (phase !== 'play' && !touched)) $('clock').hidden = true;
}

function renderCount() {
  const n = availability(index, settings, progress).reduce((s, c) => s + c.n, 0);
  const due = settings.repeat ? dueList(progress).length : 0;
  $('count').textContent = `${plural(n, 'puzzle')} available`
    + (due ? `, ${number.format(due)} to review first` : '');
}

function renderPatterns() {
  const fits = index.chunks.filter((c) => settings.mates.includes(c.mate)
    && c.band >= settings.rMin && c.band < settings.rMax);
  const options = PATTERNS.map(([, name], i) => {
    const n = fits.reduce((s, c) => s + (c.patterns[i] ?? 0), 0);
    return new Option(`${name} (${number.format(n)})`, i);
  });
  $('pattern').replaceChildren(new Option('Any', -1), new Option('My weak spots', WEAK), ...options);
  $('pattern').value = settings.pattern;
}

function renderSettings() {
  $('mates').replaceChildren(...[1, 2, 3, 4, 5].map((m) => el('label', {},
    el('input', { type: 'checkbox', value: m, checked: settings.mates.includes(m) }),
    el('span', { textContent: m === 5 ? '5+' : m }))));
  const steps = [];
  for (let r = RATING_MIN; r <= RATING_MAX; r += 100) steps.push(r);
  $('r-min').replaceChildren(...steps.slice(0, -1).map((r) => new Option(r, r)));
  $('r-max').replaceChildren(...steps.slice(1).map((r) => new Option(r, r)));
  $('r-min').value = settings.rMin;
  $('r-max').value = settings.rMax;
  $('pool').value = settings.pool;
  $('timer').value = settings.timer;
  $('hide-length').checked = settings.hideLength;
  $('repeat').checked = settings.repeat;
  renderPatterns();
  renderCount();
}

function changeSettings({ target }) {
  const mates = [...$('mates').querySelectorAll('input:checked')].map((i) => +i.value);
  if (!mates.length) {           // хотя бы одна длина должна остаться
    target.checked = true;
    return;
  }
  let rMin = +$('r-min').value;
  let rMax = +$('r-max').value;
  if (rMin >= rMax) {
    if (target.id === 'r-min') rMax = rMin + 100;
    else rMin = rMax - 100;
    $('r-min').value = rMin;
    $('r-max').value = rMax;
  }
  settings = {
    mates, rMin, rMax, pattern: +$('pattern').value, pool: $('pool').value,
    timer: +$('timer').value, hideLength: $('hide-length').checked, repeat: $('repeat').checked,
  };
  store.saveSettings(settings);
  renderPatterns();
  renderCount();
  renderTask();
  // Нетронутую задачу сразу меняем на подходящую, начатую даём доиграть.
  if (target.id !== 'hide-length' && (phase === 'empty' || (!touched && phase !== 'done'))) loadNext();
}

async function init() {
  openOnDesktop($('panel'));
  [settings, progress] = await Promise.all([store.loadSettings(), store.loadProgress()]);
  try {
    const response = await fetch('data/index.json');
    if (!response.ok) throw new Error(`data/index.json: ${response.status}`);
    index = await response.json();
  } catch (error) {
    console.error(error);
    $('task-title').textContent = 'No data';
    say('Could not load the puzzle list. Refresh the page.', 'bad');
    return;
  }
  renderSettings();
  $('settings').addEventListener('change', changeSettings);
  $('settings').addEventListener('submit', (e) => e.preventDefault());
  $('next').onclick = loadNext;
  $('skip').onclick = loadNext;
  $('hint').onclick = hint;
  $('restart').onclick = restart;
  $('solution').onclick = showSolution;
  store.onExternalChange(async () => {
    progress = await store.loadProgress();
    renderCount();
  });
  await loadNext();
  enginePromise = startEngine().catch((error) => { console.error(error); return null; });
}
init();
