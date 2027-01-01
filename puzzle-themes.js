// Теми задач Lichess, які зберігає тренування: у файлах задач (web/puzzles/) тема - один знак, його номер
// у цьому списку. Порядок не змінювати (лише дописувати в кінець): інакше старі файли прочитаються хибно.
// Назви й пояснення українською - у web/training.js; решту тем Lichess генератор просто відкидає.
export const THEME_KEYS = [
  'mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'mate',
  'crushing', 'advantage', 'equality',
  'hangingPiece', 'fork', 'pin', 'skewer', 'discoveredAttack', 'discoveredCheck', 'doubleCheck',
  'trappedPiece', 'capturingDefender', 'deflection', 'attraction', 'promotion', 'advancedPawn',
  'intermezzo', 'defensiveMove', 'sacrifice', 'quietMove', 'xRayAttack', 'zugzwang', 'clearance',
  'interference', 'exposedKing', 'kingsideAttack', 'queensideAttack', 'attackingF2F7',
  'backRankMate', 'smotheredMate', 'anastasiaMate', 'arabianMate', 'bodenMate', 'doubleBishopMate', 'epauletteMate',
  'enPassant', 'underPromotion', 'castling',
  'opening', 'middlegame', 'endgame', 'rookEndgame', 'pawnEndgame', 'queenEndgame', 'bishopEndgame', 'knightEndgame',
  'queenRookEndgame', 'cornerMate',
];
export const THEME_CODES = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const encodeThemes = (list) => list.map((t) => THEME_KEYS.indexOf(t)).filter((i) => i >= 0).map((i) => THEME_CODES[i]).join('');
export const decodeThemes = (s) => [...(s || '')].map((c) => THEME_KEYS[THEME_CODES.indexOf(c)]).filter(Boolean);
// рейтингові кошики файлів задач: web/puzzles/p00.txt - 400-499, p01.txt - 500-599 ... p17.txt - 2100-2199
export const BUCKET_MIN = 400, BUCKET_STEP = 100, BUCKETS = 18;
export const bucketOf = (rating) => Math.max(0, Math.min(BUCKETS - 1, Math.floor((rating - BUCKET_MIN) / BUCKET_STEP)));
