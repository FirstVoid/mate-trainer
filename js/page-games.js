// Страница «Мои партии»: найти пропущенные маты, решить их и перерешать.
import { createBoard, createReview } from './board.js';
import { startEngine } from './engine.js';
import {
  MAX_MATE, SCAN_VERSION, fetchGames, findMissedMates, gameOf, judgeMove, mergeItems, moveLimit, parsePgn, sidesOf,
} from './mygames.js';
import { Line, ruSan, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, inMoves, outLink, say, wait } from './ui.js';

let games;                 // раздел games из прогресса
let enginePromise = null;
let cancelled = false;

const getEngine = () => {
  enginePromise ??= startEngine().catch((error) => { enginePromise = null; throw error; });
  return enginePromise;
};
async function update(change) {
  const { progress, saved } = await store.updateProgress((p) => {
    const next = structuredClone(p);
    change(next.games);
    return next;
  });
  games = progress.games;
  if (!saved) tell('Браузер не даёт сохранить прогресс.', 'bad');
}
const updateItem = (id, change) => update((g) => {
  const x = g.items.find((y) => y.id === id);
  if (x) change(x);
});

/* ---------- поиск ---------- */

function tell(text, tone = '') {
  $('list-message').textContent = text;
  $('list-message').className = tone ? `message ${tone}` : '';
}

async function scan(event) {
  event.preventDefault();
  const nick = $('nick').value.trim();
  const pgn = $('pgn').value.trim();
  const site = $('site').value;
  if (!nick && !pgn) {
    tell('Напиши свой ник или вставь партии текстом.', 'bad');
    return $('nick').focus();
  }
  cancelled = false;
  $('scan').disabled = true;
  $('progress').hidden = false;
  $('bar').removeAttribute('value');
  await update((g) => { g.nick = nick; g.site = site; });

  let checked = 0;
  let found = 0;
  try {
    tell(pgn ? 'Читаю партии…' : 'Загружаю партии…');
    const all = pgn ? parsePgn(pgn) : await fetchGames(site, nick, +$('limit').value);
    if (!all.length) throw new Error(pgn ? 'Не получилось прочитать партии. Проверь, что это PGN.' : 'У этого игрока нет подходящих партий.');
    const fresh = all.filter((g) => games.checked[g.id] !== SCAN_VERSION);
    if (!fresh.length) {
      tell('Все эти партии уже проверены.');
      return;
    }
    const engine = await getEngine();
    for (const [i, game] of fresh.entries()) {
      tell(`Проверяю партию ${i + 1} из ${fresh.length}. Новых пропусков: ${found}`);
      $('bar').value = i / fresh.length;
      const items = await findMissedMates(game, sidesOf(game, nick), engine, () => cancelled);
      if (!items) break;
      await update((g) => {
        g.checked[game.id] = SCAN_VERSION;
        const merged = mergeItems(g.items, items);
        found += merged.length - g.items.length;
        g.items = merged;
      });
      checked++;
      renderList();
    }
    if (pgn && !cancelled) $('pgn').value = '';
    tell(`${cancelled ? 'Остановлено. ' : ''}Проверено партий: ${checked}. ${found
      ? `Новых пропусков: ${found}.`
      : 'Новых пропущенных матов нет.'}`);
  } catch (error) {
    console.error(error);
    tell(error.message, 'bad');
  } finally {
    $('scan').disabled = false;
    $('progress').hidden = true;
  }
}

/* ---------- список: партия → ситуации ---------- */

const russianDate = (iso) => (iso ? new Date(`${iso}T12:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const isWhite = (x) => x.fen.split(' ')[1] === 'w';
const gameTitle = (x) => [`${x.white} – ${x.black}`, russianDate(x.date)].filter(Boolean).join(', ');
const situation = (x) => `Ход ${x.number}, ходят ${isWhite(x) ? 'белые' : 'чёрные'}`;
const variants = (x) => `Мат за ${inMoves(x.mate)}${x.solutions?.length ? `, решений: ${x.solutions.length}` : ''}`;

function ordered(solved) {
  return games.items.filter((x) => x.solved === solved).sort((a, b) => b.date.localeCompare(a.date)
    || gameOf(a).localeCompare(gameOf(b)) || a.number - b.number);
}

function result(x) {
  if (!x.solved) return '';
  if (!x.moves) return 'Решено';
  return x.moves > x.mate ? `Решено за ${x.moves}, можно за ${x.mate}` : `Решено за ${x.moves}`;
}

function renderGroups(box, items) {
  const groups = new Map();
  for (const x of items) groups.set(gameOf(x), [...(groups.get(gameOf(x)) ?? []), x]);
  box.replaceChildren(...[...groups.values()].flatMap((list) => [
    el('h3', { textContent: gameTitle(list[0]) }),
    el('ul', { className: 'items' }, ...list.map((x) => el('li', {}, el('button', { onclick: () => startQueue(x.solved, x.id) },
      el('span', {}, el('strong', { textContent: situation(x) }), el('br'), el('span', { className: 'muted', textContent: variants(x) })),
      el('span', { className: 'muted state', textContent: result(x) }))))),
  ]));
}

function renderList() {
  const todo = ordered(false);
  const done = ordered(true);
  $('todo').hidden = !todo.length;
  $('todo-title').textContent = `Осталось решить: ${todo.length}`;
  renderGroups($('todo-items'), todo);
  $('done').hidden = !done.length;
  $('done-title').textContent = `Решённые: ${done.length}`;
  renderGroups($('done-items'), done);
}

/* ---------- очередь: новые по порядку или перерешивание ---------- */

let queue = [];
const findItem = (id) => games.items.find((x) => x.id === id);

function startQueue(solved, id) {
  queue = ordered(solved).map((x) => x.id);
  if (queue.length) open(findItem(id) ?? findItem(queue[0]));
}
/** Следующая в очереди после текущей; в очереди новых решённые пропускаются. */
function nextItem() {
  const at = queue.indexOf(item.id);
  return [...queue.slice(at + 1), ...(redo ? [] : queue.slice(0, at))].map(findItem)
    .find((x) => x && (redo || !x.solved));
}

/* ---------- решение ---------- */

let board = null;
let review = null;
let item = null;
let redo = false;          // перерешивает решённые
let line = null;
let side = 'white';
let phase = 'busy';        // busy | play | done
let left = 0;              // сколько ходов осталось до мата кратчайшим путём
let hintLevel = 0;
let helped = false;        // были ошибки или подсказки
let shown = false;         // решение показал движок
let fromStart = false;     // и показал его с самого начала
let run = 0;
const showBoard = () => board.show(line, { side, live: phase === 'play' });
const made = () => Math.ceil(line.last / 2);

function open(next) {
  redo = next.solved;
  $('list-view').hidden = true;
  $('solve-view').hidden = false;
  scrollTo(0, 0);
  if (!board) {
    board = createBoard(onMove);
    review = createReview(board);
  }
  board.redraw();
  start(next);
}

async function start(next) {
  const id = ++run;
  item = next;
  board.cancelPromotion();
  review.close();
  line = new Line(item.fen, item.prev);
  side = isWhite(item) ? 'white' : 'black';
  hintLevel = 0;
  helped = shown = false;
  phase = 'busy';
  renderTask();
  showBoard();
  renderButtons();
  say(item.solutions ? '' : 'Ищу все решения…');
  try {
    const engine = await getEngine();
    if (!item.solutions) {       // найдено старой версией поиска
      const solutions = await engine.findMates(item.fen, { within: MAX_MATE });
      await updateItem(item.id, (x) => {
        x.solutions = solutions;
        x.mate = Math.min(x.mate, solutions[0]?.mate ?? x.mate);
      });
      if (id !== run) return;
      item = findItem(item.id) ?? item;
      say('');
    }
  } catch (error) {
    console.error(error);
    if (id === run) say('Движок не загрузился. Обнови страницу.', 'bad');
    return;
  }
  if (id !== run) return;
  left = item.mate;
  phase = 'play';
  renderTask();
  showBoard();
  renderButtons();
}

function toList() {
  run++;
  board.cancelPromotion();
  review.close();
  $('solve-view').hidden = true;
  $('list-view').hidden = false;
  renderList();
}

function openNext() {
  const next = nextItem();
  if (next) start(next);
  else toList();
}

async function onMove(from, to, promotion) {
  if (phase !== 'play') return;
  const id = run;
  line.play({ from, to, promotion });
  phase = 'busy';
  showBoard();
  renderButtons();
  if (line.game.isCheckmate()) return finish();

  const limit = moveLimit(item.mate);
  let verdict = { ok: false, mate: null };
  if (line.game.isGameOver()) {
    await wait(400);
  } else {
    say('Проверяю…');
    verdict = await judgeMove(line.game.fen(), limit - made(), left - 1, await getEngine());
    // Первый ход уже есть среди найденных решений: верим полному поиску.
    const known = made() === 1 && item.solutions.find((x) => x.move === from + to + (promotion ?? ''));
    if (!verdict.ok && known) verdict = { ok: true, mate: known.mate - 1, reply: verdict.reply };
  }
  if (id !== run) return;

  if (!verdict.ok) {
    helped = true;
    line.undo();
    phase = 'play';
    showBoard();
    renderButtons();
    return say(verdict.mate === null
      ? 'После этого хода мата уже нет. Вернул ход назад, попробуй иначе.'
      : `Мат ещё есть, но в ${inMoves(limit)} уже не уложиться. Вернул ход назад, ищи короче.`, 'bad');
  }
  const longer = verdict.mate > left - 1;
  left = verdict.mate;
  hintLevel = 0;
  line.play(uciParts(verdict.reply));
  phase = 'play';
  showBoard();
  renderButtons();
  say(longer ? 'Так тоже будет мат, но есть путь короче. Продолжай.' : 'Верно. Продолжай.', 'good');
}

const bestMove = async () => (await (await getEngine()).analyse(line.game.fen(), { movetime: 1500, mateWithin: left, minTime: 100 })).best;

async function hint() {
  const id = run;
  helped = true;
  phase = 'busy';
  renderButtons();
  const best = await bestMove();
  if (id !== run) return;
  hintLevel++;
  phase = 'play';
  showBoard();
  renderButtons();
  board.arrow(best.slice(0, 2), hintLevel > 1 ? best.slice(2, 4) : undefined);
  say(hintLevel === 1 ? 'Ходит эта фигура. Ещё одна подсказка покажет куда.' : 'Вот нужный ход.');
}

/** Доигрывает за обе стороны; после мата показывает кратчайший путь с начала. */
async function solution() {
  const id = ++run;
  board.cancelPromotion();
  review.close();
  if (phase === 'done') {
    line = new Line(item.fen, item.prev);
    left = item.mate;
  }
  shown = true;
  fromStart = !line.last;
  phase = 'busy';
  showBoard();
  renderButtons();
  say('Смотри решение.');
  for (let ply = 0; !line.game.isGameOver() && ply < moveLimit(item.mate) * 2; ply++) {
    const [best] = await Promise.all([bestMove(), wait(750)]);
    if (id !== run) return;
    line.play(uciParts(best));
    if (ply % 2 === 0) left = Math.max(1, left - 1);
    showBoard();
  }
  finish();
}

async function finish() {
  const id = run;
  const moves = made();
  const shortest = Math.min(item.mate, moves);
  phase = 'done';
  showBoard();
  if (!shown) {
    await updateItem(item.id, (x) => {
      x.solved = true;
      x.mate = shortest;
      x.moves = Math.min(moves, x.moves ?? moves);
    });
    if (id !== run) return;
    item = findItem(item.id) ?? item;
  }
  renderTask();
  renderButtons();
  review.open(line, ...about());
  if (shown) {
    const text = fromStart ? 'Это кратчайший путь.' : 'Так ставится мат из твоей позиции.';
    say(item.solved ? text : `${text} Теперь реши сам: нажми кнопку со стрелкой.`);
  } else {
    const text = moves > shortest
      ? `Мат за ${inMoves(moves)}. Можно было за ${shortest}.`
      : `Мат за ${inMoves(moves)}, это кратчайший путь.`;
    say(helped ? `${text} По дороге были ошибки или подсказки.` : text, 'good');
  }
  $('next').focus({ preventScroll: true });
}

/** Под доской после решения: что было в партии и какие первые ходы вели к мату. */
function about() {
  const name = ({ move, mate }) => {
    const probe = new Line(item.fen);
    return `${ruSan(probe.play(uciParts(move)).san)} за ${mate}`;
  };
  const list = item.solutions ?? [];
  const more = list.length > 6 ? ` и ещё ${list.length - 6}` : '';
  return [
    `В партии было ${item.number}${side === 'white' ? '.' : '…'} ${ruSan(item.played)}. `,
    list.length ? `К мату вели: ${list.slice(0, 6).map(name).join(', ')}${more}. ` : '',
    ...(item.url ? [outLink(item.url, 'Открыть партию')] : []),
  ];
}

function renderTask() {
  $('task-title').textContent = situation(item);
  $('task-side').textContent = `${variants(item)}. ${gameTitle(item)}`;
}

function renderButtons() {
  const done = phase === 'done';
  const more = !!nextItem();
  const slower = done && !shown && made() > item.mate;
  $('next').hidden = !done;
  $('next').textContent = more ? 'Следующая' : 'К списку';
  $('to-list').hidden = done && !more;
  $('hint').hidden = done;
  $('solution').hidden = done && !slower;
  $('solution').textContent = slower ? `Как за ${item.mate}` : 'Решение';
  $('restart').disabled = !line.last;
  $('hint').disabled = phase !== 'play' || hintLevel >= 2;
  $('solution').disabled = phase === 'busy';
}

/* ---------- запуск ---------- */

async function init() {
  games = (await store.loadProgress()).games;
  $('nick').value = games.nick;
  $('site').value = games.site === 'chesscom' ? 'chesscom' : 'lichess';
  $('load').onsubmit = scan;
  $('cancel').onclick = () => { cancelled = true; tell('Останавливаю…'); };
  $('solve-all').onclick = () => startQueue(false);
  $('redo-all').onclick = () => startQueue(true);
  $('next').onclick = openNext;
  $('to-list').onclick = toList;
  $('restart').onclick = () => start(item);
  $('hint').onclick = hint;
  $('solution').onclick = solution;
  renderList();
}
init();
