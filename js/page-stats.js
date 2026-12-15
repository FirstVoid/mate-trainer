// Страница «Статистика» и перенос прогресса между устройствами.
import { dayKey, emptyProgress, readProgress, streak, weakness } from './core.js';
import { SETS } from './endgames.js';
import { PATTERNS } from './patterns.js';
import { store } from './store.js';
import { $, duration, el, inMoves, number, percent, plural } from './ui.js';

const row = (cells) => el('tr', {}, ...cells.map((text) => el('td', { textContent: text })));

async function render() {
  const p = await store.loadProgress();
  const rows = Object.values(p.byMate);
  const all = rows.reduce((s, r) => s + r.n, 0);
  const clean = rows.reduce((s, r) => s + r.clean, 0);
  $('figures').replaceChildren(...[
    ['сегодня', number.format(p.days[dayKey()]?.n ?? 0)],
    ['всего', number.format(all)],
    ['с первого раза', percent(clean, all)],
    ['дней подряд', number.format(streak(p))],
  ].map(([name, value]) => el('div', {}, el('dt', { textContent: name }), el('dd', { textContent: value }))));

  $('by-mate').replaceChildren(...[1, 2, 3, 4, 5].map((m) => {
    const r = p.byMate[m] ?? { n: 0, clean: 0, ms: 0 };
    return row([m === 5 ? 'в 5+' : `в ${m}`, number.format(r.n), percent(r.clean, r.n), r.clean ? duration(r.ms / r.clean) : '–']);
  }));

  const patterns = PATTERNS.map(([, name], i) => ({ name, r: p.byPattern[i], weak: weakness(p, i) }))
    .filter((x) => x.r).sort((a, b) => b.weak - a.weak);
  $('pattern-table').hidden = !patterns.length;
  $('no-patterns').hidden = !!patterns.length;
  $('by-pattern').replaceChildren(...patterns.map((x) => row([x.name, number.format(x.r.n), percent(x.r.clean, x.r.n)])));

  $('by-ending').replaceChildren(...SETS.map((s) => {
    const r = p.endings[s.id] ?? { n: 0, won: 0, best: null };
    return row([s.name, number.format(r.n), percent(r.won, r.n), r.best ? inMoves(r.best) : '–']);
  }));
}

async function replace(next, message) {
  const { saved } = await store.updateProgress(() => next);
  $('stats-message').textContent = saved ? message : 'Браузер не даёт сохранить прогресс.';
  render();
}

$('export').onclick = async () => {
  const name = `мат-прогресс-${dayKey()}.json`;
  const text = JSON.stringify(await store.loadProgress());
  if (window.MateTrainerApp) return window.MateTrainerApp.saveFile(name, text);   // приложение для Android
  const href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
};

$('import').onclick = () => $('import-file').click();
$('import-file').onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  let next = null;
  try { next = readProgress(JSON.parse(await file.text())); } catch { /* не JSON */ }
  event.target.value = '';
  if (!next) {
    $('stats-message').textContent = 'Это не файл прогресса тренажёра.';
    return;
  }
  if (confirm(`В файле ${plural(Object.keys(next.seen).length, 'задача', 'задачи', 'задач')}. Заменить им текущий прогресс?`)) {
    replace(next, 'Прогресс загружен.');
  }
};

$('reset').onclick = () => {
  if (confirm('Удалить всю статистику, список решённых задач и свои партии? Вернуть их можно будет только из сохранённого файла.')) {
    replace(emptyProgress(), 'Прогресс сброшен.');
  }
};

store.onExternalChange(render);
render();
