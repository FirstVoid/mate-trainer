// Мелочи, общие для всех страниц.
export const $ = (id) => document.getElementById(id);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const number = new Intl.NumberFormat('ru-RU');
const rules = new Intl.PluralRules('ru');
export const plural = (n, one, few, many) => {
  const form = rules.select(n);
  return `${number.format(n)} ${form === 'one' ? one : form === 'few' ? few : many}`;
};
export const inMoves = (n) => plural(n, 'ход', 'хода', 'ходов');
export const percent = (part, all) => (all ? `${Math.round((part / all) * 100)}%` : '–');
export const duration = (ms) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} с` : `${Math.floor(s / 60)} мин ${s % 60} с`;
};

export function say(text, tone = '') {
  $('message').textContent = text;
  $('message').className = `message ${tone}`;
}

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export const outLink = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

/** На компьютере раздел открыт сразу, на телефоне — по нажатию. */
export function openOnDesktop(details) {
  const wide = matchMedia('(min-width: 900px)');
  const fit = () => { details.open = wide.matches; };
  wide.addEventListener('change', fit);
  fit();
}

// Браузер может вернуть страницу «из памяти» с устаревшим прогрессом.
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
