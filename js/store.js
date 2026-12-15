// Единственное место, где сохраняется прогресс. Чтобы перенести его на свой
// сервер, достаточно заменить эти функции: остальной код о хранилище не знает.
import { emptyProgress, readProgress, readSettings } from './core.js';

const PROGRESS = 'mate-trainer.progress';
const SETTINGS = 'mate-trainer.settings';

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export const store = {
  async loadProgress() { return readProgress(read(PROGRESS)) ?? emptyProgress(); },

  /** Меняет свежую копию, чтобы две открытые вкладки не затирали друг друга. */
  async updateProgress(change) {
    const progress = change(readProgress(read(PROGRESS)) ?? emptyProgress());
    return { progress, saved: write(PROGRESS, progress) };
  },

  async loadSettings() { return readSettings(read(SETTINGS)); },
  async saveSettings(settings) { return write(SETTINGS, settings); },

  /** Прогресс изменился в другой вкладке. */
  onExternalChange(callback) {
    addEventListener('storage', (e) => { if (e.key === PROGRESS || e.key === null) callback(); });
  },
};
