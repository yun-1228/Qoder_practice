import {
  DIFFICULTY_ORDER,
  getDifficultyConfig,
  isDifficulty,
} from './scoring.js';
import { PUZZLES_PER_DIFFICULTY, getPuzzle } from '../data/puzzles.js';
import { parseGrid, solveGrid } from './sudoku.js';

export const STORAGE_KEY = 'sudoku-challenge-state';
export const SCHEMA_VERSION = 2;
export const MAX_RECENT_RECORDS = 10;
export const TOTAL_LEVELS = PUZZLES_PER_DIFFICULTY;
const MAX_GAME_ELAPSED_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_COUNTER = 1_000_000;

const THEMES = new Set(['auto', 'light', 'dark']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clampInteger(value, min, max, fallback = min) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(numeric)));
}

function toIsoOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  }
  return null;
}

function earliestIso(values) {
  const valid = values.map(toIsoOrNull).filter(Boolean);
  if (valid.length === 0) return null;
  return valid.reduce((earliest, current) =>
    Date.parse(current) < Date.parse(earliest) ? current : earliest,
  );
}

function latestIso(values) {
  const valid = values.map(toIsoOrNull).filter(Boolean);
  if (valid.length === 0) return null;
  return valid.reduce((latest, current) =>
    Date.parse(current) > Date.parse(latest) ? current : latest,
  );
}

export function createMemoryStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

let fallbackStorage = null;

function resolveStorage(storage) {
  if (storage) return storage;
  if (fallbackStorage) return fallbackStorage;

  fallbackStorage = createMemoryStorage();
  try {
    const local = globalThis.localStorage;
    if (local) {
      const probeKey = '__sudoku_challenge_probe__';
      local.setItem(probeKey, '1');
      local.removeItem(probeKey);
      fallbackStorage = local;
    }
  } catch {
    // 瀏覽器停用儲存空間時，改用記憶體儲存，至少不讓遊戲崩潰。
  }
  return fallbackStorage;
}

export function createDefaultRecords() {
  const progress = {};
  const difficultyBests = {};
  for (const difficulty of DIFFICULTY_ORDER) {
    progress[difficulty] = { unlocked: 1, completed: [] };
    difficultyBests[difficulty] = null;
  }
  return { progress, levels: {}, difficultyBests, recent: [] };
}

export function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { theme: 'auto', pencilMode: false },
    records: createDefaultRecords(),
    currentGame: null,
  };
}

export function getLevelKey(difficulty, level) {
  return `${difficulty}-${level}`;
}

function parseLevelKey(key) {
  if (typeof key !== 'string') return null;
  const match = /^(easy|normal|hard|expert|master)-(\d+)$/.exec(key);
  if (!match) return null;
  const difficulty = match[1];
  const level = Number(match[2]);
  if (!isDifficulty(difficulty) || level < 1 || level > TOTAL_LEVELS) return null;
  return { difficulty, level };
}

export function sanitizeCompletionRecord(raw, expected = null) {
  if (!isPlainObject(raw)) return null;

  const difficulty = expected?.difficulty ?? raw.difficulty;
  const level = Number(expected?.level ?? raw.level);
  if (!isDifficulty(difficulty)) return null;
  if (!Number.isInteger(level) || level < 1 || level > TOTAL_LEVELS) return null;

  const rawScore = Number(raw.score);
  const rawTime = Number(raw.timeMs);
  if (!Number.isFinite(rawScore) || rawScore < 0) return null;
  if (!Number.isFinite(rawTime) || rawTime < 0) return null;

  const config = getDifficultyConfig(difficulty);
  return {
    difficulty,
    level,
    score: Math.min(config.baseScore, Math.round(rawScore)),
    timeMs: Math.round(rawTime),
    errors: clampInteger(raw.errors, 0, MAX_COUNTER, 0),
    hints: clampInteger(raw.hints, 0, MAX_COUNTER, 0),
    date: toIsoOrNull(raw.date) ?? new Date(0).toISOString(),
  };
}

function normalizeNotes(rawNotes, board, givens) {
  const notes = Array.from({ length: 81 }, () => []);
  if (!rawNotes || typeof rawNotes !== 'object') return notes;

  for (let index = 0; index < 81; index += 1) {
    if (givens[index] !== 0 || board[index] !== 0) continue;
    const rawCell = Array.isArray(rawNotes) ? rawNotes[index] : rawNotes[index];
    if (!Array.isArray(rawCell)) continue;
    const digits = new Set();
    for (const value of rawCell) {
      const digit = Number(value);
      if (Number.isInteger(digit) && digit >= 1 && digit <= 9) digits.add(digit);
    }
    notes[index] = [...digits].sort((a, b) => a - b);
  }
  return notes;
}

export function normalizeCurrentGame(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isDifficulty(raw.difficulty)) return null;

  const level = Number(raw.level);
  if (!Number.isInteger(level) || level < 1 || level > TOTAL_LEVELS) return null;

  const entry = getPuzzle(raw.difficulty, level);
  if (!entry) return null;
  if (typeof raw.puzzle === 'string' && raw.puzzle !== entry.puzzle) return null;

  let givens;
  let board;
  try {
    givens = parseGrid(entry.puzzle);
    board = parseGrid(raw.board);
  } catch {
    return null;
  }

  for (let index = 0; index < 81; index += 1) {
    if (givens[index] !== 0 && board[index] !== givens[index]) return null;
  }

  let solution;
  try {
    solution = solveGrid(givens);
  } catch {
    return null;
  }
  if (!solution) return null;

  let boardComplete = true;
  let boardCorrect = true;
  for (let index = 0; index < 81; index += 1) {
    if (board[index] === 0) boardComplete = false;
    if (board[index] !== solution[index]) boardCorrect = false;
  }
  if (boardComplete && boardCorrect) return null;

  const rawElapsed = Number(raw.elapsedMs);
  const elapsedMs = Number.isFinite(rawElapsed)
    ? clampInteger(rawElapsed, 0, MAX_GAME_ELAPSED_MS, 0)
    : 0;

  return {
    difficulty: raw.difficulty,
    level,
    puzzleId: entry.id,
    puzzle: entry.puzzle,
    board,
    notes: normalizeNotes(raw.notes, board, givens),
    errors: clampInteger(raw.errors, 0, MAX_COUNTER, 0),
    hintsUsed: clampInteger(raw.hintsUsed ?? raw.hints, 0, MAX_COUNTER, 0),
    elapsedMs,
    updatedAt: toIsoOrNull(raw.updatedAt) ?? new Date(0).toISOString(),
  };
}

function normalizeProgress(recordsSource) {
  const progressSource = isPlainObject(recordsSource.progress)
    ? recordsSource.progress
    : {};
  const progress = {};

  for (const difficulty of DIFFICULTY_ORDER) {
    const raw = progressSource[difficulty];
    let unlocked = 1;

    if (typeof raw === 'number') {
      unlocked = clampInteger(raw, 1, TOTAL_LEVELS, 1);
    } else if (isPlainObject(raw)) {
      unlocked = clampInteger(raw.unlocked, 1, TOTAL_LEVELS, 1);
    }

    // 已完成清單只採信具有有效成績紀錄的關卡，避免損毀資料造成假完成。
    progress[difficulty] = { unlocked, completed: [] };
  }

  return progress;
}

function makeRecordAccumulator() {
  return new Map();
}

function getAccumulator(map, key) {
  if (!map.has(key)) {
    map.set(key, {
      bestScoreRecord: null,
      bestTimeRecord: null,
      firstCompletedAt: null,
      lastCompletedAt: null,
    });
  }
  return map.get(key);
}

function mergeDates(accumulator, record) {
  accumulator.firstCompletedAt = earliestIso([
    accumulator.firstCompletedAt,
    record.date,
  ]);
  accumulator.lastCompletedAt = latestIso([
    accumulator.lastCompletedAt,
    record.date,
  ]);
}

function addScoreRecord(accumulatorMap, parsedKey, rawRecord) {
  const record = sanitizeCompletionRecord(rawRecord, parsedKey);
  if (!record) return;
  const key = getLevelKey(parsedKey.difficulty, parsedKey.level);
  const accumulator = getAccumulator(accumulatorMap, key);
  if (
    !accumulator.bestScoreRecord ||
    record.score > accumulator.bestScoreRecord.score
  ) {
    accumulator.bestScoreRecord = record;
  }
  mergeDates(accumulator, record);
}

function addTimeRecord(accumulatorMap, parsedKey, rawRecord) {
  const record = sanitizeCompletionRecord(rawRecord, parsedKey);
  if (!record) return;
  const key = getLevelKey(parsedKey.difficulty, parsedKey.level);
  const accumulator = getAccumulator(accumulatorMap, key);
  if (
    !accumulator.bestTimeRecord ||
    record.timeMs < accumulator.bestTimeRecord.timeMs
  ) {
    accumulator.bestTimeRecord = record;
  }
  mergeDates(accumulator, record);
}

function legacyScoreRecord(rawValue, parsedKey, timeRecordSource) {
  const timeSource = isPlainObject(timeRecordSource) ? timeRecordSource : {};
  if (isPlainObject(rawValue)) {
    const merged = { ...rawValue };
    if (merged.timeMs === undefined) {
      const fallbackTime = isPlainObject(timeRecordSource)
        ? (timeSource.timeMs ?? timeSource.time)
        : timeRecordSource;
      if (fallbackTime !== undefined) merged.timeMs = fallbackTime;
    }
    if (merged.timeMs === undefined) merged.timeMs = 0;
    return merged;
  }
  const score = Number(rawValue);
  if (!Number.isFinite(score)) return null;
  const rawTime = isPlainObject(timeRecordSource)
    ? Number(timeSource.timeMs ?? timeSource.time ?? 0)
    : Number(timeRecordSource ?? 0);
  return {
    difficulty: parsedKey.difficulty,
    level: parsedKey.level,
    score,
    timeMs: Number.isFinite(rawTime) ? rawTime : 0,
    errors: timeSource.errors ?? 0,
    hints: timeSource.hints ?? 0,
    date: timeSource.date ?? new Date(0).toISOString(),
  };
}

function legacyTimeRecord(rawValue, parsedKey, scoreRecordSource) {
  const scoreSource = isPlainObject(scoreRecordSource) ? scoreRecordSource : {};
  if (isPlainObject(rawValue)) {
    const merged = { ...rawValue };
    if (merged.score === undefined) {
      const fallbackScore = isPlainObject(scoreRecordSource)
        ? scoreSource.score
        : scoreRecordSource;
      if (fallbackScore !== undefined) merged.score = fallbackScore;
    }
    if (merged.score === undefined) merged.score = 0;
    return merged;
  }
  const timeMs = Number(rawValue);
  if (!Number.isFinite(timeMs)) return null;
  const rawScore = isPlainObject(scoreRecordSource)
    ? Number(scoreSource.score ?? 0)
    : Number(scoreRecordSource ?? 0);
  return {
    difficulty: parsedKey.difficulty,
    level: parsedKey.level,
    score: Number.isFinite(rawScore) ? rawScore : 0,
    timeMs,
    errors: scoreSource.errors ?? 0,
    hints: scoreSource.hints ?? 0,
    date: scoreSource.date ?? new Date(0).toISOString(),
  };
}

export function deriveDifficultyBests(levels) {
  const bests = {};
  for (const difficulty of DIFFICULTY_ORDER) {
    let best = null;
    for (let level = 1; level <= TOTAL_LEVELS; level += 1) {
      const record = levels[getLevelKey(difficulty, level)]?.bestScoreRecord;
      if (record && (!best || record.score > best.score)) best = record;
    }
    bests[difficulty] = best ? { ...best } : null;
  }
  return bests;
}

export function normalizeRecords(source) {
  const recordsSource = isPlainObject(source?.records) ? source.records : source;
  const safeSource = isPlainObject(recordsSource) ? recordsSource : {};
  const progress = normalizeProgress(safeSource);
  const accumulatorMap = makeRecordAccumulator();

  const levelsSource = isPlainObject(safeSource.levels) ? safeSource.levels : {};
  for (const [key, rawLevel] of Object.entries(levelsSource)) {
    const parsedKey = parseLevelKey(key);
    if (!parsedKey || !isPlainObject(rawLevel)) continue;
    const accumulator = getAccumulator(accumulatorMap, key);
    const storedFirst = toIsoOrNull(rawLevel.firstCompletedAt);
    if (storedFirst) {
      accumulator.firstCompletedAt = earliestIso([
        accumulator.firstCompletedAt,
        storedFirst,
      ]);
    }
    const storedLast = toIsoOrNull(rawLevel.lastCompletedAt);
    if (storedLast) {
      accumulator.lastCompletedAt = latestIso([
        accumulator.lastCompletedAt,
        storedLast,
      ]);
    }
    addScoreRecord(accumulatorMap, parsedKey, rawLevel.bestScoreRecord);
    addTimeRecord(accumulatorMap, parsedKey, rawLevel.bestTimeRecord);
  }

  // 舊版（v1）欄位：highScores、bestTimes，以及數值型別的 progress。
  const highScoresSource =
    safeSource.highScores ?? source?.highScores ?? null;
  const bestTimesSource = safeSource.bestTimes ?? source?.bestTimes ?? null;

  if (isPlainObject(highScoresSource)) {
    for (const [key, rawValue] of Object.entries(highScoresSource)) {
      const parsedKey = parseLevelKey(key);
      if (!parsedKey) continue;
      const timeValue = isPlainObject(bestTimesSource)
        ? bestTimesSource[key]
        : undefined;
      const converted = legacyScoreRecord(rawValue, parsedKey, timeValue);
      if (converted) addScoreRecord(accumulatorMap, parsedKey, converted);
    }
  }

  if (isPlainObject(bestTimesSource)) {
    for (const [key, rawValue] of Object.entries(bestTimesSource)) {
      const parsedKey = parseLevelKey(key);
      if (!parsedKey) continue;
      const scoreValue = isPlainObject(highScoresSource)
        ? highScoresSource[key]
        : undefined;
      const converted = legacyTimeRecord(rawValue, parsedKey, scoreValue);
      if (converted) addTimeRecord(accumulatorMap, parsedKey, converted);
    }
  }

  const levels = {};
  for (const [key, accumulator] of accumulatorMap.entries()) {
    const parsedKey = parseLevelKey(key);
    if (!parsedKey) continue;

    let scoreRecord = accumulator.bestScoreRecord;
    let timeRecord = accumulator.bestTimeRecord;
    if (!scoreRecord && !timeRecord) continue;
    if (!scoreRecord) scoreRecord = { ...timeRecord };
    if (!timeRecord) timeRecord = { ...scoreRecord };

    // 若兩份紀錄不一致，仍各自保留最佳分數與最佳時間。
    const sanitizedScore = sanitizeCompletionRecord(scoreRecord, parsedKey);
    const sanitizedTime = sanitizeCompletionRecord(timeRecord, parsedKey);
    if (!sanitizedScore || !sanitizedTime) continue;

    const firstCompletedAt =
      earliestIso([
        accumulator.firstCompletedAt,
        sanitizedScore.date,
        sanitizedTime.date,
      ]) ?? sanitizedScore.date;
    const lastCompletedAt =
      latestIso([
        accumulator.lastCompletedAt,
        sanitizedScore.date,
        sanitizedTime.date,
      ]) ?? firstCompletedAt;

    levels[key] = {
      bestScoreRecord: sanitizedScore,
      bestTimeRecord: sanitizedTime,
      firstCompletedAt,
      lastCompletedAt,
    };

    const targetProgress = progress[parsedKey.difficulty];
    if (!targetProgress.completed.includes(parsedKey.level)) {
      targetProgress.completed.push(parsedKey.level);
      targetProgress.completed.sort((a, b) => a - b);
    }
    targetProgress.unlocked = Math.max(
      targetProgress.unlocked,
      Math.min(TOTAL_LEVELS, parsedKey.level + 1),
    );
  }

  const recentSource =
    safeSource.recent ?? safeSource.recentRecords ?? source?.recent ?? [];
  const recent = [];
  if (Array.isArray(recentSource)) {
    for (const rawRecord of recentSource) {
      const record = sanitizeCompletionRecord(rawRecord);
      if (record) recent.push(record);
      if (recent.length >= MAX_RECENT_RECORDS) break;
    }
  }

  return {
    progress,
    levels,
    difficultyBests: deriveDifficultyBests(levels),
    recent,
  };
}

export function normalizeState(raw) {
  const fallback = createDefaultState();
  if (!isPlainObject(raw)) return fallback;

  try {
    const settingsSource = isPlainObject(raw.settings) ? raw.settings : {};
    let theme = settingsSource.theme;
    if (!THEMES.has(theme)) {
      theme =
        typeof raw.darkMode === 'boolean'
          ? raw.darkMode
            ? 'dark'
            : 'light'
          : 'auto';
    }
    const pencilMode = Boolean(
      settingsSource.pencilMode ?? raw.pencilMode ?? false,
    );

    const recordsSource = isPlainObject(raw.records) ? raw.records : raw;
    const records = normalizeRecords({
      ...recordsSource,
      highScores:
        recordsSource.highScores ?? raw.highScores ?? recordsSource.highScores,
      bestTimes:
        recordsSource.bestTimes ?? raw.bestTimes ?? recordsSource.bestTimes,
      recent:
        recordsSource.recent ??
        recordsSource.recentRecords ??
        raw.recent ??
        raw.recentRecords,
      progress: recordsSource.progress ?? raw.progress,
      levels: recordsSource.levels ?? raw.levels,
    });

    const rawGame =
      raw.currentGame ?? raw.unfinishedGame ?? raw.unfinished ?? null;

    return {
      schemaVersion: SCHEMA_VERSION,
      settings: { theme, pencilMode },
      records,
      currentGame: normalizeCurrentGame(rawGame),
    };
  } catch {
    return fallback;
  }
}

export function loadState(storage) {
  const store = resolveStorage(storage);
  try {
    const rawText = store.getItem(STORAGE_KEY);
    if (rawText === null || rawText === undefined) {
      return createDefaultState();
    }

    let parsed = JSON.parse(rawText);
    if (typeof parsed === 'string') {
      // 相容於被雙重序列化的舊資料。
      try {
        parsed = JSON.parse(parsed);
      } catch {
        return createDefaultState();
      }
    }
    return normalizeState(parsed);
  } catch {
    return createDefaultState();
  }
}

export function saveState(state, storage) {
  const store = resolveStorage(storage);
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearAllRecords(state) {
  const normalized = normalizeState(state);
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { ...normalized.settings },
    records: createDefaultRecords(),
    currentGame: null,
  };
}

export function recordCompletion(records, rawCompletion) {
  if (!isPlainObject(rawCompletion)) {
    throw new TypeError('完成紀錄格式不正確');
  }
  const completion = sanitizeCompletionRecord(rawCompletion, {
    difficulty: rawCompletion.difficulty,
    level: rawCompletion.level,
  });
  if (!completion) {
    throw new TypeError('完成紀錄格式不正確');
  }

  const next = normalizeRecords(records);
  const { difficulty, level } = completion;
  const key = getLevelKey(difficulty, level);
  const previousLevel = next.levels[key] ?? null;
  const progress = next.progress[difficulty];

  const isFirstCompletion = !progress.completed.includes(level);
  const previousBestScore = previousLevel?.bestScoreRecord.score ?? null;
  const previousBestTimeMs = previousLevel?.bestTimeRecord.timeMs ?? null;
  const isNewBestScore =
    previousBestScore === null || completion.score > previousBestScore;
  const isNewBestTime =
    previousBestTimeMs === null || completion.timeMs < previousBestTimeMs;

  if (isFirstCompletion) {
    progress.completed.push(level);
    progress.completed.sort((a, b) => a - b);
  }
  progress.unlocked = Math.max(
    progress.unlocked,
    Math.min(TOTAL_LEVELS, level + 1),
  );

  const bestScoreRecord = isNewBestScore
    ? completion
    : previousLevel.bestScoreRecord;
  const bestTimeRecord = isNewBestTime
    ? completion
    : previousLevel.bestTimeRecord;

  next.levels[key] = {
    bestScoreRecord,
    bestTimeRecord,
    firstCompletedAt: previousLevel
      ? earliestIso([previousLevel.firstCompletedAt, completion.date])
      : completion.date,
    lastCompletedAt: previousLevel
      ? latestIso([previousLevel.lastCompletedAt, completion.date])
      : completion.date,
  };

  next.difficultyBests = deriveDifficultyBests(next.levels);
  next.recent = [completion, ...next.recent].slice(0, MAX_RECENT_RECORDS);

  return {
    records: next,
    outcome: {
      key,
      difficulty,
      level,
      isFirstCompletion,
      isNewBestScore,
      isNewBestTime,
      previousBestScore,
      previousBestTimeMs,
      bestScore: bestScoreRecord.score,
      bestTimeMs: bestTimeRecord.timeMs,
      bestScoreRecord: { ...bestScoreRecord },
      bestTimeRecord: { ...bestTimeRecord },
      difficultyBest: next.difficultyBests[difficulty]
        ? { ...next.difficultyBests[difficulty] }
        : null,
      progress: {
        unlocked: progress.unlocked,
        completed: [...progress.completed],
      },
    },
  };
}

function asNormalizedRecords(records) {
  return normalizeRecords(records);
}

export function getRecordsSummary(records) {
  const normalized = asNormalizedRecords(records);
  let totalBestScore = 0;
  let completedLevels = 0;
  let highestSingleScore = 0;
  let fastestTimeMs = null;

  for (const levelStats of Object.values(normalized.levels)) {
    totalBestScore += levelStats.bestScoreRecord.score;
    completedLevels += 1;
    highestSingleScore = Math.max(
      highestSingleScore,
      levelStats.bestScoreRecord.score,
    );
    if (
      fastestTimeMs === null ||
      levelStats.bestTimeRecord.timeMs < fastestTimeMs
    ) {
      fastestTimeMs = levelStats.bestTimeRecord.timeMs;
    }
  }

  return {
    totalBestScore,
    highestSingleScore,
    completedLevels,
    totalLevels: TOTAL_LEVELS * DIFFICULTY_ORDER.length,
    fastestTimeMs,
  };
}

export function getDifficultyLeaderboard(records) {
  const normalized = asNormalizedRecords(records);
  const entries = DIFFICULTY_ORDER.map((difficulty) => {
    const record = normalized.difficultyBests[difficulty];
    return {
      difficulty,
      completed: normalized.progress[difficulty].completed.length,
      unlocked: normalized.progress[difficulty].unlocked,
      ...(record
        ? {
            level: record.level,
            score: record.score,
            timeMs: record.timeMs,
            date: record.date,
            errors: record.errors,
            hints: record.hints,
          }
        : {
            level: null,
            score: null,
            timeMs: null,
            date: null,
            errors: null,
            hints: null,
          }),
    };
  });

  return entries.sort((a, b) => {
    if (a.score === null && b.score === null) {
      return DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty);
    }
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return (
      b.score - a.score ||
      DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty)
    );
  });
}

export function getLevelLeaderboard(records) {
  const normalized = asNormalizedRecords(records);
  const entries = [];
  for (const [key, levelStats] of Object.entries(normalized.levels)) {
    const record = levelStats.bestScoreRecord;
    entries.push({
      key,
      difficulty: record.difficulty,
      level: record.level,
      score: record.score,
      timeMs: record.timeMs,
      date: record.date,
      errors: record.errors,
      hints: record.hints,
    });
  }

  return entries.sort(
    (a, b) =>
      b.score - a.score ||
      a.timeMs - b.timeMs ||
      DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty) ||
      a.level - b.level,
  );
}

export function getBestTimeLeaderboard(records) {
  const normalized = asNormalizedRecords(records);
  const entries = [];
  for (const [key, levelStats] of Object.entries(normalized.levels)) {
    const record = levelStats.bestTimeRecord;
    entries.push({
      key,
      difficulty: record.difficulty,
      level: record.level,
      score: record.score,
      timeMs: record.timeMs,
      date: record.date,
      errors: record.errors,
      hints: record.hints,
    });
  }

  return entries.sort(
    (a, b) =>
      a.timeMs - b.timeMs ||
      DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty) ||
      a.level - b.level,
  );
}

export function getRecentRecords(records) {
  return asNormalizedRecords(records).recent.slice(0, MAX_RECENT_RECORDS);
}

export function getDifficultySuggestion(records, difficulty) {
  if (!isDifficulty(difficulty)) {
    throw new RangeError(`未知的難度：${difficulty}`);
  }
  const normalized = asNormalizedRecords(records);
  const progress = normalized.progress[difficulty];
  const allCompleted = progress.completed.length >= TOTAL_LEVELS;

  if (allCompleted) {
    return { difficulty, level: 1, allCompleted: true };
  }

  for (let level = 1; level <= progress.unlocked; level += 1) {
    if (!progress.completed.includes(level)) {
      return { difficulty, level, allCompleted: false };
    }
  }

  return {
    difficulty,
    level: Math.min(TOTAL_LEVELS, progress.unlocked + 1),
    allCompleted: false,
  };
}

export function getRecommendedLevel(records) {
  const normalized = asNormalizedRecords(records);
  for (const difficulty of DIFFICULTY_ORDER) {
    const progress = normalized.progress[difficulty];
    if (progress.completed.length >= TOTAL_LEVELS) continue;
    for (let level = 1; level <= progress.unlocked; level += 1) {
      if (!progress.completed.includes(level)) {
        return { difficulty, level };
      }
    }
    return {
      difficulty,
      level: Math.min(TOTAL_LEVELS, progress.unlocked + 1),
    };
  }
  return null;
}
