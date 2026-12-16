// Мелочи, общие для всех страниц.
import { RATINGS } from './rating.js';

export const $ = (id) => document.getElementById(id);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const number = new Intl.NumberFormat('en');
export const plural = (n, word) => `${number.format(n)} ${word}${n === 1 ? '' : 's'}`;
export const percent = (part, all) => (all ? `${Math.round((part / all) * 100)}%` : '–');
export const duration = (ms) => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/** Значок оценки хода: цветной кружок со знаком. */
export function badge(rating) {
  const { mark, color } = RATINGS[rating];
  const node = el('span', { className: 'rating', textContent: mark });
  node.style.background = color;
  node.ariaHidden = 'true';
  return node;
}

/** Сообщение под доской. С rating перед текстом стоит оценка хода. */
export function say(text, tone = '', rating = null) {
  const parts = rating ? [badge(rating), el('span', {}, el('strong', { textContent: `${RATINGS[rating].name}. ` }), text)] : [text];
  $('message').replaceChildren(...parts);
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
