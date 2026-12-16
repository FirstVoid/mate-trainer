// Порядок важен: номер в этом списке записан в файлах data/*.txt.
// Новые типы добавлять только в конец.
export const PATTERNS = [
  ['backRankMate', 'Back rank mate'],
  ['smotheredMate', 'Smothered mate'],
  ['hookMate', 'Hook mate'],
  ['arabianMate', 'Arabian mate'],
  ['anastasiaMate', 'Anastasia’s mate'],
  ['operaMate', 'Opera mate'],
  ['morphysMate', 'Morphy’s mate'],
  ['pillsburysMate', 'Pillsbury’s mate'],
  ['bodenMate', 'Boden’s mate'],
  ['doubleBishopMate', 'Double bishop mate'],
  ['blindSwineMate', 'Blind swine mate'],
  ['epauletteMate', 'Epaulette mate'],
  ['dovetailMate', 'Dovetail mate'],
  ['swallowstailMate', 'Swallow’s tail mate'],
  ['cornerMate', 'Corner mate'],
  ['killBoxMate', 'Kill box mate'],
  ['triangleMate', 'Triangle mate'],
  ['vukovicMate', 'Vuković mate'],
  ['balestraMate', 'Balestra mate'],
];
export const PATTERN_IDS = PATTERNS.map((p) => p[0]);
export const patternName = (i) => PATTERNS[i]?.[1] ?? '';
