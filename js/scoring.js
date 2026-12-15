export const DIFFICULTY_ORDER = Object.freeze([
  'easy',
  'normal',
  'hard',
  'expert',
  'master',
]);

export const TIME_FACTOR_FLOOR = 0.4;

export const DIFFICULTY_CONFIG = Object.freeze({
  easy: Object.freeze({
    key: 'easy',
    label: '新手',
    englishLabel: 'Easy',
    baseScore: 1000,
    timeDecaySeconds: 1200,
    minTimeFactor: TIME_FACTOR_FLOOR,
    errorPenalty: 40,
    hintPenalty: 70,
  }),
  normal: Object.freeze({
    key: 'normal',
    label: '普通',
    englishLabel: 'Normal',
    baseScore: 2000,
    timeDecaySeconds: 1800,
    minTimeFactor: TIME_FACTOR_FLOOR,
    errorPenalty: 55,
    hintPenalty: 95,
  }),
  hard: Object.freeze({
    key: 'hard',
    label: '困難',
    englishLabel: 'Hard',
    baseScore: 3500,
    timeDecaySeconds: 2700,
    minTimeFactor: TIME_FACTOR_FLOOR,
    errorPenalty: 70,
    hintPenalty: 120,
  }),
  expert: Object.freeze({
    key: 'expert',
    label: '專家',
    englishLabel: 'Expert',
    baseScore: 5000,
    timeDecaySeconds: 3600,
    minTimeFactor: TIME_FACTOR_FLOOR,
    errorPenalty: 90,
    hintPenalty: 160,
  }),
  master: Object.freeze({
    key: 'master',
    label: '大師',
    englishLabel: 'Master',
    baseScore: 7500,
    timeDecaySeconds: 4800,
    minTimeFactor: TIME_FACTOR_FLOOR,
    errorPenalty: 110,
    hintPenalty: 200,
  }),
});

export function isDifficulty(value) {
  return typeof value === 'string' && Object.hasOwn(DIFFICULTY_CONFIG, value);
}

export function getDifficultyConfig(difficulty) {
  if (!isDifficulty(difficulty)) {
    throw new RangeError(`未知的難度：${difficulty}`);
  }
  return DIFFICULTY_CONFIG[difficulty];
}

function toNonNegativeNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
}

function toNonNegativeInteger(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

/**
 * 計分公式（所有扣分皆為整數，最低為 0 分）：
 *   時間係數 = max(0.4, 1 - 0.6 × 已花費秒數 ÷ 時間衰減秒數)
 *   時間調整分 = round(基礎分 × 時間係數)
 *   最終得分 = max(0, 時間調整分 - 錯誤次數 × 錯誤扣分 - 提示次數 × 提示扣分)
 */
export function calculateScore({
  difficulty,
  elapsedMs = 0,
  errors = 0,
  hints = 0,
}) {
  const config = getDifficultyConfig(difficulty);
  const safeElapsedMs = toNonNegativeNumber(elapsedMs);
  const safeErrors = toNonNegativeInteger(errors);
  const safeHints = toNonNegativeInteger(hints);
  const elapsedSeconds = safeElapsedMs / 1000;

  const decayRange = 1 - config.minTimeFactor;
  const timeFactor = Math.max(
    config.minTimeFactor,
    Math.min(1, 1 - (decayRange * elapsedSeconds) / config.timeDecaySeconds),
  );

  const timeAdjustedScore = Math.round(config.baseScore * timeFactor);
  const errorDeduction = safeErrors * config.errorPenalty;
  const hintDeduction = safeHints * config.hintPenalty;
  const rawScore = timeAdjustedScore - errorDeduction - hintDeduction;
  const score = Math.max(0, rawScore);

  return {
    difficulty,
    baseScore: config.baseScore,
    elapsedMs: safeElapsedMs,
    errors: safeErrors,
    hints: safeHints,
    timeFactor,
    timeAdjustedScore,
    errorDeduction,
    hintDeduction,
    rawScore,
    score,
  };
}

export function previewScore(difficulty, elapsedMs, errors, hints) {
  return calculateScore({ difficulty, elapsedMs, errors, hints }).score;
}

export function formatTime(ms) {
  const safeMs = toNonNegativeNumber(ms);
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function getNextTarget(difficulty, level, totalLevels = 10) {
  if (!isDifficulty(difficulty)) return null;
  if (!Number.isInteger(level) || level < 1 || level > totalLevels) return null;
  if (level < totalLevels) return { difficulty, level: level + 1 };
  const nextIndex = DIFFICULTY_ORDER.indexOf(difficulty) + 1;
  if (nextIndex >= DIFFICULTY_ORDER.length) return null;
  return { difficulty: DIFFICULTY_ORDER[nextIndex], level: 1 };
}
