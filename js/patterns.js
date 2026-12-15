// Порядок важен: номер в этом списке записан в файлах data/*.txt.
// Новые типы добавлять только в конец.
export const PATTERNS = [
  ['backRankMate', 'На последней горизонтали'],
  ['smotheredMate', 'Спёртый мат'],
  ['hookMate', 'Хук-мат'],
  ['arabianMate', 'Арабский мат'],
  ['anastasiaMate', 'Мат Анастасии'],
  ['operaMate', 'Оперный мат'],
  ['morphysMate', 'Мат Морфи'],
  ['pillsburysMate', 'Мат Пиллсбери'],
  ['bodenMate', 'Мат Бодена'],
  ['doubleBishopMate', 'Мат двумя слонами'],
  ['blindSwineMate', 'Две ладьи на предпоследней горизонтали'],
  ['epauletteMate', 'Эполетный мат'],
  ['dovetailMate', 'Мат Коцио'],
  ['swallowstailMate', 'Ласточкин хвост'],
  ['cornerMate', 'Угловой мат'],
  ['killBoxMate', 'Смертельная коробка'],
  ['triangleMate', 'Треугольный мат'],
  ['vukovicMate', 'Мат Вуковича'],
  ['balestraMate', 'Мат Балестра'],
];
export const PATTERN_IDS = PATTERNS.map((p) => p[0]);
export const patternName = (i) => PATTERNS[i]?.[1] ?? '';
