// Страница «Задачи»: найди мат по выбранным условиям.
import { createBoard, createReview } from './board.js';
import { PATTERNS, patternName } from './patterns.js';
import { store } from './store.js';
import {
  Attempt, RATING_MAX, RATING_MIN, REPEAT_DAYS, WEAK, availability, dueList, parseChunk,
  pickChunk, pickPuzzle, recordResult, resolvePattern,
} from './core.js';
import { $, duration, el, number, openOnDesktop, outLink, plural, say, wait } from './ui.js';

let settings, progress, index;
let attempt = null;
let phase = 'loading';      // loading | busy | play | done | empty
let recorded = false;       // итог этой попытки уже записан
let touched = false;        // по задаче уже что-то сделали
let replay = false;         // решает заново уже решённую: итог не меняется
let repeating = false;      // задача пришла из повторения
let hintLevel = 0;
let startedAt = 0;
let clockId = 0;
let run = 0;                // номер задачи: отменяет отложенные действия прошлой
const recent = new Set();   // показанные и пропущенные в этом сеансе
const chunks = new Map();

const board = createBoard(onMove);
const review = createReview(board);
const showBoard = () => board.show(attempt, { side: attempt.solver, live: phase === 'play' });

/* ---------- ход тренировки ---------- */

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  touched = true;
  const result = attempt.tryMove(from, to, promotion);

  if (result === 'wrong') {
    const first = !recorded;
    phase = 'busy';
    fail();
    say(first && settings.repeat
      ? 'Этот ход не ведёт к мату. Задача вернётся завтра, а пока попробуй ещё раз.'
      : 'Этот ход не ведёт к мату. Попробуй ещё раз.', 'bad');
    await wait(550);
    if (id !== run) return;
    phase = 'play';
    renderButtons();
    return showBoard();
  }
  if (result === 'mate') return finish();

  phase = 'busy';
  hintLevel = 0;
  showBoard();
  renderButtons();
  say('Верно. Продолжай.', 'good');
  await wait(400);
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
    say('Не удалось загрузить задачи. Проверь, что сайт запущен, и нажми «Следующая».', 'bad');
    return renderButtons();
  }
  if (id !== run) return;
  if (!puzzle) return showEmpty();

  recent.add(puzzle.id);
  attempt = new Attempt(puzzle);
  recorded = touched = replay = false;
  repeating = !!due;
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

/** Возвращает задачу к началу. Записанный итог остаётся прежним. */
function restart() {
  run++;
  board.cancelPromotion();
  review.close();
  if (phase === 'done') replay = true;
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
  $('task-title').textContent = 'Задач нет';
  $('task-side').textContent = '';
  say(settings.pool === 'seen'
    ? 'По этим условиям ты ещё ничего не решал. Выбери другие задачи.'
    : 'Под эти условия ничего не подходит. Расширь рейтинг или выбери другой тип мата.');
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
  if (!update.saved) $('count').textContent = 'Браузер не даёт сохранить прогресс. Сохрани его в файл на странице «Статистика».';
}

function fail() {
  clearInterval(clockId);
  return save(false);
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
  review.open(attempt, `${[...names, `Рейтинг ${rating}`].join('. ')}. `,
    outLink(`https://lichess.org/training/${encodeURIComponent(puzzleId)}`, 'Открыть на Lichess'));

  if (replay) {
    say('Мат.', 'good');
  } else if (!clean) {
    say(settings.repeat ? 'Мат. Задача с ошибкой, поэтому вернётся завтра.' : 'Мат, но не с первого раза.');
  } else {
    const entry = progress.due[puzzleId];
    const later = !repeating ? ''
      : entry ? ` Следующий повтор через ${plural(REPEAT_DAYS[entry.step], 'день', 'дня', 'дней')}.`
        : ' Больше не вернётся.';
    say(`Мат с первого раза за ${duration(ms)}.${later}`, 'good');
  }
  $('next').focus({ preventScroll: true });
}

async function showSolution() {
  const id = run;
  touched = true;
  board.cancelPromotion();
  fail();
  phase = 'busy';
  renderButtons();
  say('Смотри решение.');
  while (!attempt.finished && attempt.expected) {
    attempt.playNext();
    showBoard();
    await wait(750);
    if (id !== run) return;
  }
  finish();
}

function hint() {
  touched = true;
  fail();
  hintLevel++;
  const { expected } = attempt;
  board.arrow(expected.slice(0, 2), hintLevel > 1 ? expected.slice(2, 4) : undefined);
  say(hintLevel === 1 ? 'Ходит эта фигура. Ещё одна подсказка покажет куда.' : 'Вот нужный ход.');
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
    say('Время вышло. Найди мат без спешки или посмотри решение.', 'bad');
  };
  clockId = setInterval(tick, 200);
  tick();
}

/* ---------- вывод ---------- */

function renderTask() {
  if (!attempt) return;
  const hidden = settings.hideLength && phase !== 'done';
  $('task-title').textContent = hidden ? 'Найди мат' : `Мат в ${attempt.length}`;
  const side = attempt.solver === 'white' ? 'Ход белых' : 'Ход чёрных';
  $('task-side').textContent = repeating ? `${side}. Повтор ошибки` : side;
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
  $('skip').textContent = recorded ? 'Следующая' : 'Пропустить';
  if (!settings.timer || ended || replay || (phase !== 'play' && !touched)) $('clock').hidden = true;
}

function renderCount() {
  const n = availability(index, settings, progress).reduce((s, c) => s + c.n, 0);
  const due = settings.repeat ? dueList(progress).length : 0;
  $('count').textContent = `Подходит ${plural(n, 'задача', 'задачи', 'задач')}`
    + (due ? `, сначала повтор: ${number.format(due)}` : '');
}

function renderPatterns() {
  const fits = index.chunks.filter((c) => settings.mates.includes(c.mate)
    && c.band >= settings.rMin && c.band < settings.rMax);
  const options = PATTERNS.map(([, name], i) => {
    const n = fits.reduce((s, c) => s + (c.patterns[i] ?? 0), 0);
    return new Option(`${name} (${number.format(n)})`, i);
  });
  $('pattern').replaceChildren(new Option('Любой', -1), new Option('Мои слабые места', WEAK), ...options);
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
    $('task-title').textContent = 'Нет данных';
    say('Не удалось загрузить список задач. Обнови страницу.', 'bad');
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
  loadNext();
}
init();
