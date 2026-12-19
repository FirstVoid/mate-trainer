// Страница «Мои партии»: найти пропущенные маты, решить их и перерешать.
import { createBoard, createReview } from './board.js';
import { startEngine } from './engine.js';
import {
  MATE_LIMITS, SCAN_VERSION, fetchGames, findMissedMates, gameOf, judgeMove, mergeItems, moveLimit, needsScan, parsePgn, readMateLimit, sidesOf,
} from './mygames.js';
import { NO_MATE_TEXT, rateMate, rateNoMate } from './rating.js';
import { Line, uciParts } from './core.js';
import { store } from './store.js';
import { $, el, outLink, plural, say, wait } from './ui.js';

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
  if (!saved) tell('Your browser is blocking saved progress.', 'bad');
}
const mateLimit = () => readMateLimit(games.maxMate);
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
    tell('Enter your username or paste games as text.', 'bad');
    return $('nick').focus();
  }
  cancelled = false;
  $('scan').disabled = true;
  $('progress').hidden = false;
  $('bar').removeAttribute('value');
  const limit = mateLimit();
  await update((g) => { g.nick = nick; g.site = site; });

  let checked = 0;
  let found = 0;
  try {
    tell(pgn ? 'Reading games…' : 'Loading games…');
    const all = pgn ? parsePgn(pgn) : await fetchGames(site, nick, +$('limit').value);
    if (!all.length) throw new Error(pgn ? 'Could not read the games. Make sure the text is PGN.' : 'This player has no suitable games.');
    const fresh = all.filter((g) => needsScan(games.checked[g.id], limit));
    if (!fresh.length) {
      tell('All of these games have already been checked.');
      return;
    }
    const engine = await getEngine();
    for (const [i, game] of fresh.entries()) {
      tell(`Checking game ${i + 1} of ${fresh.length}. New missed mates: ${found}`);
      $('bar').value = i / fresh.length;
      const items = await findMissedMates(game, sidesOf(game, nick), engine, () => cancelled, limit);
      if (!items) break;
      await update((g) => {
        g.checked[game.id] = { v: SCAN_VERSION, mate: limit };
        const merged = mergeItems(g.items, items);
        found += merged.length - g.items.length;
        g.items = merged;
      });
      checked++;
      renderList();
    }
    if (pgn && !cancelled) $('pgn').value = '';
    tell(`${cancelled ? 'Stopped. ' : ''}Games checked: ${checked}. ${found
      ? `New missed mates: ${found}.`
      : 'No new missed mates.'}`);
  } catch (error) {
    console.error(error);
    tell(error.message, 'bad');
  } finally {
    $('scan').disabled = false;
    $('progress').hidden = true;
  }
}

/* ---------- список: партия → ситуации ---------- */

const shortDate = (iso) => (iso ? new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const isWhite = (x) => x.fen.split(' ')[1] === 'w';
// Имена из партий, найденных до перевода сайта на английский.
const OLD_NAMES = { 'Белые': 'White', 'Чёрные': 'Black', 'Компьютер': 'Computer' };
const player = (name) => OLD_NAMES[name] ?? name;
/** «You vs Bob», если в партии играл владелец ника, иначе оба имени. */
function gameTitle(x) {
  const me = games.nick.trim().toLowerCase();
  const names = [player(x.white), player(x.black)];
  const mine = me ? names.findIndex((name) => name.toLowerCase() === me) : -1;
  const pair = mine < 0 ? names : ['You', names[1 - mine]];
  return [pair.join(' vs '), shortDate(x.date)].filter(Boolean).join(', ');
}
const situation = (x) => `Move ${x.number}, ${isWhite(x) ? 'White' : 'Black'} to play`;
const variants = (x) => `Mate in ${x.mate}${x.solutions?.length ? `, ${plural(x.solutions.length, 'solution')}` : ''}`;

function ordered(solved) {
  return games.items.filter((x) => x.solved === solved).sort((a, b) => b.date.localeCompare(a.date)
    || gameOf(a).localeCompare(gameOf(b)) || a.number - b.number);
}

function result(x) {
  if (!x.solved) return '';
  if (!x.moves) return 'Solved';
  return x.moves > x.mate ? `Solved in ${x.moves}, possible in ${x.mate}` : `Solved in ${x.moves}`;
}

function renderGroups(box, items) {
  const groups = new Map();
  for (const x of items) groups.set(gameOf(x), [...(groups.get(gameOf(x)) ?? []), x]);
  box.replaceChildren(...[...groups.values()].flatMap((list) => [
    el('h3', { textContent: gameTitle(list[0]) }),
    el('ul', { className: 'items' }, ...list.map((x) => el('li', {}, el('button', { onclick: () => startQueue(x.solved, x.id) },
      el('span', {}, el('strong', { textContent: variants(x) }), el('br'), el('span', { className: 'muted', textContent: situation(x) })),
      el('span', { className: 'muted state', textContent: result(x) }))))),
  ]));
}

function renderList() {
  const todo = ordered(false);
  const done = ordered(true);
  $('todo').hidden = !todo.length;
  $('todo-title').textContent = `Left to solve: ${todo.length}`;
  renderGroups($('todo-items'), todo);
  $('done').hidden = !done.length;
  $('done-title').textContent = `Solved: ${done.length}`;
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
  say(item.solutions ? '' : 'Finding every solution…');
  try {
    const engine = await getEngine();
    if (!item.solutions) {       // найдено старой версией поиска
      const solutions = await engine.findMates(item.fen, { within: Math.max(item.mate, mateLimit()) });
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
    if (id === run) say('The engine did not load. Refresh the page.', 'bad');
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
  const fen = line.game.fen();
  const move = from + to + (promotion ?? '');
  const arrowShown = hintLevel > 1;
  // «Great» — только если быстрее всего мат ставил один-единственный ход.
  const only = !line.last && item.solutions.filter((x) => x.mate <= item.mate).length === 1;
  const rate = (lost) => rateMate(lost, { fen, move, sacrifice: !arrowShown, quiet: only && !arrowShown });
  line.play({ from, to, promotion });
  phase = 'busy';
  if (line.game.isCheckmate()) {
    line.rate(rate(0));
    return finish();
  }
  showBoard();
  renderButtons();

  const limit = moveLimit(item.mate);
  let verdict = { ok: false, mate: null, cp: null };
  if (line.game.isGameOver()) {
    await wait(300);
  } else {
    say('Checking…');
    verdict = await judgeMove(line.game.fen(), limit - made(), left - 1, await getEngine());
    // Первый ход уже есть среди найденных решений: верим полному поиску.
    const known = made() === 1 && item.solutions.find((x) => x.move === move);
    if (!verdict.ok && known) verdict = { ok: true, mate: known.mate - 1, reply: verdict.reply };
  }
  if (id !== run) return;

  const rating = verdict.mate === null ? rateNoMate(verdict.cp) : rate(verdict.mate - (left - 1));
  line.rate(rating);
  showBoard();
  if (!verdict.ok) {
    helped = true;
    say(verdict.mate === null ? `${NO_MATE_TEXT[rating]} Try something else.`
      : `It still mates, but not within ${limit} moves. Look for something faster.`, 'bad', rating);
    await wait(900);
    if (id !== run) return;
    line.undo();
    phase = 'play';
    showBoard();
    return renderButtons();
  }
  say(verdict.mate > left - 1 ? 'Still mate, but there was a faster way. Keep going.' : 'Keep going.', 'good', rating);
  await wait(700);
  if (id !== run) return;
  left = verdict.mate;
  hintLevel = 0;
  line.play(uciParts(verdict.reply));
  phase = 'play';
  showBoard();
  renderButtons();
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
  say(hintLevel === 1 ? 'This piece moves. One more hint shows where.' : 'This is the move.');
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
  say('Watch the solution.');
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
    const text = fromStart ? 'This is the fastest way.' : 'This is how to mate from your position.';
    say(item.solved ? text : `${text} Now solve it yourself: press the circular arrow.`);
  } else {
    const text = moves > shortest
      ? `Checkmate in ${plural(moves, 'move')}. It was possible in ${shortest}.`
      : `Checkmate in ${plural(moves, 'move')}, the fastest way.`;
    say(helped ? `${text} You had mistakes or hints on the way.` : text, 'good');
  }
  $('next').focus({ preventScroll: true });
}

/** Под доской после решения: что было в партии и какие первые ходы вели к мату. */
function about() {
  const name = ({ move, mate }) => {
    const probe = new Line(item.fen);
    return `${probe.play(uciParts(move)).san} (mate in ${mate})`;
  };
  const list = item.solutions ?? [];
  const more = list.length > 6 ? ` and ${list.length - 6} more` : '';
  return [
    `In the game: ${item.number}${side === 'white' ? '.' : '…'} ${item.played}. `,
    list.length ? `Moves that lead to mate: ${list.slice(0, 6).map(name).join(', ')}${more}. ` : '',
    ...(item.url ? [outLink(item.url, 'Open the game')] : []),
  ];
}

function renderTask() {
  $('task-title').textContent = gameTitle(item);
  $('task-side').textContent = variants(item);
  $('task-move').textContent = situation(item);
}

function renderButtons() {
  const done = phase === 'done';
  const more = !!nextItem();
  const slower = done && !shown && made() > item.mate;
  $('next').hidden = !done;
  $('next').textContent = more ? 'Next' : 'Back to list';
  $('to-list').hidden = done && !more;
  $('hint').hidden = done;
  $('solution').hidden = done && !slower;
  $('solution').textContent = slower ? `Show in ${item.mate}` : 'Solution';
  $('restart').disabled = !line.last;
  $('hint').disabled = phase !== 'play' || hintLevel >= 2;
  $('solution').disabled = phase === 'busy';
}

/* ---------- запуск ---------- */

async function init() {
  games = (await store.loadProgress()).games;
  $('nick').value = games.nick;
  // Chess.com по умолчанию; Lichess — если выбран сам или им уже искали.
  $('site').value = games.site === 'lichess' && (games.nick || games.picked) ? 'lichess' : 'chesscom';
  $('max-mate').replaceChildren(...MATE_LIMITS.map((n) => new Option(`Mate in ${n}`, n)));
  $('max-mate').value = mateLimit();
  // Ник и выбор сохраняются сразу, а не только при поиске.
  $('nick').oninput = () => update((g) => { g.nick = $('nick').value.trim(); });
  $('site').onchange = () => update((g) => { g.site = $('site').value; g.picked = true; });
  $('max-mate').onchange = () => update((g) => { g.maxMate = +$('max-mate').value; });
  $('load').onsubmit = scan;
  $('cancel').onclick = () => { cancelled = true; tell('Stopping…'); };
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
