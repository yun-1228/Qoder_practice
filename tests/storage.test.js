import test from 'node:test';
import assert from 'node:assert/strict';

import { getPuzzle } from '../data/puzzles.js';
import { DIFFICULTY_ORDER } from '../js/scoring.js';
import { parseGrid, solveGrid } from '../js/sudoku.js';
import {
  MAX_RECENT_RECORDS,
  SCHEMA_VERSION,
  STORAGE_KEY,
  clearAllRecords,
  createDefaultRecords,
  createDefaultState,
  deriveDifficultyBests,
  getBestTimeLeaderboard,
  getDifficultyLeaderboard,
  getDifficultySuggestion,
  getLevelKey,
  getLevelLeaderboard,
  getRecentRecords,
  getRecommendedLevel,
  getRecordsSummary,
  loadState,
  normalizeCurrentGame,
  normalizeRecords,
  normalizeState,
  recordCompletion,
  sanitizeCompletionRecord,
  saveState,
} from '../js/storage.js';
import { createMemoryStorage, makeCompletion } from './helpers.js';

function makeRawGame(overrides = {}) {
  const entry = getPuzzle('easy', 1);
  const givens = parseGrid(entry.puzzle);
  const solution = solveGrid(givens);
  const board = [...givens];
  const emptyIndices = [];
  for (let index = 0; index < 81; index += 1) {
    if (givens[index] === 0) emptyIndices.push(index);
  }
  const firstEmpty = emptyIndices[0];
  board[firstEmpty] = solution[firstEmpty];
  const notes = Array.from({ length: 81 }, () => []);
  notes[emptyIndices[1]] = [2, 1, 2];

  return {
    difficulty: 'easy',
    level: 1,
    puzzleId: entry.id,
    puzzle: entry.puzzle,
    board,
    notes,
    errors: 1,
    hintsUsed: 2,
    elapsedMs: 12_345,
    updatedAt: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

function applyCompletions(initialRecords, completions) {
  let records = initialRecords;
  for (const completion of completions) {
    records = recordCompletion(records, completion).records;
  }
  return records;
}

test('預設狀態與紀錄結構完整且彼此獨立', () => {
  const state = createDefaultState();
  assert.equal(state.schemaVersion, SCHEMA_VERSION);
  assert.equal(SCHEMA_VERSION, 2);
  assert.deepEqual(state.settings, { theme: 'auto', pencilMode: false });
  assert.equal(state.currentGame, null);
  assert.deepEqual(state.records.levels, {});
  assert.deepEqual(state.records.recent, []);
  assert.equal(MAX_RECENT_RECORDS, 10);

  for (const difficulty of DIFFICULTY_ORDER) {
    assert.deepEqual(state.records.progress[difficulty], { unlocked: 1, completed: [] });
    assert.equal(state.records.difficultyBests[difficulty], null);
  }

  const first = createDefaultRecords();
  const second = createDefaultRecords();
  first.progress.easy.unlocked = 5;
  first.progress.easy.completed.push(1);
  assert.equal(second.progress.easy.unlocked, 1);
  assert.deepEqual(second.progress.easy.completed, []);
  assert.equal(getLevelKey('easy', 3), 'easy-3');
});

test('sanitizeCompletionRecord 清理與拒絕無效紀錄', () => {
  assert.equal(sanitizeCompletionRecord(null), null);
  assert.equal(sanitizeCompletionRecord([]), null);
  assert.equal(sanitizeCompletionRecord({}), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ difficulty: 'bad' })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ level: 0 })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ level: 11 })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ level: 1.5 })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ score: -1 })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ score: 'abc' })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ timeMs: -1 })), null);
  assert.equal(sanitizeCompletionRecord(makeCompletion({ timeMs: Number.NaN })), null);

  const clean = sanitizeCompletionRecord({
    difficulty: 'easy',
    level: 2,
    score: 99_999,
    timeMs: 1234.6,
    errors: 2.9,
    hints: -2,
    date: '2026-12-15T10:00:00Z',
  });
  assert.deepEqual(clean, {
    difficulty: 'easy',
    level: 2,
    score: 1000,
    timeMs: 1235,
    errors: 2,
    hints: 0,
    date: '2026-12-15T10:00:00.000Z',
  });

  const badDate = sanitizeCompletionRecord(makeCompletion({ date: 'not-a-date' }));
  assert.equal(badDate.date, new Date(0).toISOString());

  const expected = sanitizeCompletionRecord(
    makeCompletion({ difficulty: 'master', level: 9, score: 500, timeMs: 1000 }),
    { difficulty: 'easy', level: 3 },
  );
  assert.equal(expected.difficulty, 'easy');
  assert.equal(expected.level, 3);
});

test('loadState 對缺少、損壞、雙重編碼與拋出例外的儲存空間皆不崩潰', () => {
  assert.deepEqual(loadState(createMemoryStorage()), createDefaultState());

  assert.deepEqual(
    loadState(createMemoryStorage({ [STORAGE_KEY]: '{not valid json' })),
    createDefaultState(),
  );
  assert.deepEqual(
    loadState(createMemoryStorage({ [STORAGE_KEY]: 'null' })),
    createDefaultState(),
  );
  assert.deepEqual(
    loadState(createMemoryStorage({ [STORAGE_KEY]: '42' })),
    createDefaultState(),
  );
  assert.deepEqual(
    loadState(createMemoryStorage({ [STORAGE_KEY]: '[]' })),
    createDefaultState(),
  );

  const encoded = createDefaultState();
  encoded.settings.theme = 'dark';
  encoded.settings.pencilMode = true;
  const doubleEncoded = createMemoryStorage({
    [STORAGE_KEY]: JSON.stringify(JSON.stringify(encoded)),
  });
  const loadedDouble = loadState(doubleEncoded);
  assert.equal(loadedDouble.settings.theme, 'dark');
  assert.equal(loadedDouble.settings.pencilMode, true);

  const throwingGet = {
    getItem() {
      throw new Error('storage disabled');
    },
    setItem() {},
    removeItem() {},
  };
  assert.deepEqual(loadState(throwingGet), createDefaultState());

  const throwingSet = {
    getItem() {
      return null;
    },
    setItem() {
      throw new Error('quota exceeded');
    },
    removeItem() {},
  };
  assert.equal(saveState(createDefaultState(), throwingSet), false);
});

test('saveState 與 loadState 可完整往返並正規化資料', () => {
  const storage = createMemoryStorage();
  let records = applyCompletions(createDefaultRecords(), [
    makeCompletion({ difficulty: 'hard', level: 2, score: 2800, timeMs: 120_000, errors: 2, hints: 1 }),
    makeCompletion({ difficulty: 'hard', level: 2, score: 2950, timeMs: 110_000, errors: 1, hints: 0 }),
  ]);
  const savedState = {
    schemaVersion: 2,
    settings: { theme: 'dark', pencilMode: true },
    records,
    currentGame: normalizeCurrentGame(makeRawGame()),
  };
  assert.equal(saveState(savedState, storage), true);

  const raw = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.equal(raw.schemaVersion, 2);
  assert.equal(raw.settings.theme, 'dark');

  const loaded = loadState(storage);
  assert.deepEqual(loaded, savedState);
});

test('v1 舊資料可遷移：darkMode、數值進度、highScores、bestTimes、recentRecords、unfinishedGame', () => {
  const storage = createMemoryStorage({
    [STORAGE_KEY]: JSON.stringify({
      schemaVersion: 1,
      darkMode: true,
      progress: { easy: 3, normal: { unlocked: 2 }, hard: 999 },
      highScores: {
        'easy-1': 910,
        'easy-2': { score: 700 },
        'normal-1': 500,
        'invalid-key': 100,
      },
      bestTimes: {
        'easy-1': 45_000,
        'normal-1': { timeMs: 30_000 },
      },
      recentRecords: [
        makeCompletion({
          difficulty: 'easy',
          level: 1,
          score: 910,
          timeMs: 45_000,
          date: '2026-12-01T00:00:00.000Z',
        }),
      ],
      unfinishedGame: makeRawGame(),
    }),
  });

  const state = loadState(storage);
  assert.equal(state.settings.theme, 'dark');
  assert.equal(state.settings.pencilMode, false);

  assert.equal(state.records.progress.easy.unlocked, 3);
  assert.deepEqual(state.records.progress.easy.completed, [1, 2]);
  assert.equal(state.records.progress.normal.unlocked, 2);
  assert.deepEqual(state.records.progress.normal.completed, [1]);
  assert.equal(state.records.progress.hard.unlocked, 10);
  assert.deepEqual(state.records.progress.hard.completed, []);
  assert.equal(state.records.progress.expert.unlocked, 1);

  const easy1 = state.records.levels['easy-1'];
  assert.equal(easy1.bestScoreRecord.score, 910);
  assert.equal(easy1.bestScoreRecord.timeMs, 45_000);
  assert.equal(easy1.bestTimeRecord.timeMs, 45_000);
  assert.equal(easy1.bestTimeRecord.score, 910);

  const easy2 = state.records.levels['easy-2'];
  assert.equal(easy2.bestScoreRecord.score, 700);
  assert.equal(easy2.bestScoreRecord.timeMs, 0);

  const normal1 = state.records.levels['normal-1'];
  assert.equal(normal1.bestScoreRecord.score, 500);
  assert.equal(normal1.bestScoreRecord.timeMs, 30_000);
  assert.equal(normal1.bestTimeRecord.timeMs, 30_000);

  assert.equal(state.records.difficultyBests.easy.score, 910);
  assert.equal(state.records.difficultyBests.normal.score, 500);
  assert.equal(state.records.difficultyBests.hard, null);
  assert.equal(state.records.recent.length, 1);
  assert.equal(state.records.recent[0].score, 910);

  assert.ok(state.currentGame);
  assert.equal(state.currentGame.difficulty, 'easy');
  assert.equal(state.currentGame.level, 1);
  assert.equal(state.currentGame.errors, 1);
  assert.equal(state.currentGame.hintsUsed, 2);
  assert.equal(state.currentGame.elapsedMs, 12_345);
});

test('normalizeRecords 只採信有效關卡紀錄，不信任損毀的 completed 清單', () => {
  const normalized = normalizeRecords({
    progress: {
      easy: { unlocked: 8, completed: [1, 2, 3, 4, 'bad'] },
      normal: { unlocked: '999' },
      hard: 'oops',
    },
    levels: {
      'easy-2': {
        bestScoreRecord: {
          difficulty: 'master',
          level: 9,
          score: 700,
          timeMs: 50_000,
          errors: 1,
          hints: 0,
          date: '2026-12-01T00:00:00.000Z',
        },
      },
      'easy-4': {
        bestScoreRecord: {
          score: 600,
          timeMs: 20_000,
          date: '2026-12-02T00:00:00.000Z',
        },
        bestTimeRecord: {
          score: 500,
          timeMs: 15_000,
          date: '2026-12-03T00:00:00.000Z',
        },
      },
      'easy-99': { bestScoreRecord: { score: 900 } },
      'bad-1': { bestScoreRecord: { score: 900 } },
      'master-10': {
        bestTimeRecord: {
          score: 7000,
          timeMs: 400_000,
          date: '2026-12-04T00:00:00.000Z',
        },
      },
    },
    recent: 'not-an-array',
  });

  assert.deepEqual(normalized.progress.easy.completed, [2, 4]);
  assert.equal(normalized.progress.easy.unlocked, 8);
  assert.equal(normalized.progress.normal.unlocked, 10);
  assert.equal(normalized.progress.hard.unlocked, 1);
  assert.deepEqual(normalized.progress.master.completed, [10]);
  assert.equal(normalized.progress.master.unlocked, 10);
  assert.deepEqual(normalized.progress.master.completed, [10]);
  assert.deepEqual(normalized.recent, []);

  const easy2 = normalized.levels['easy-2'];
  assert.equal(easy2.bestScoreRecord.difficulty, 'easy');
  assert.equal(easy2.bestScoreRecord.level, 2);
  assert.equal(easy2.bestScoreRecord.score, 700);
  assert.equal(easy2.bestTimeRecord.timeMs, 50_000);

  const easy4 = normalized.levels['easy-4'];
  assert.equal(easy4.bestScoreRecord.score, 600);
  assert.equal(easy4.bestScoreRecord.timeMs, 20_000);
  assert.equal(easy4.bestTimeRecord.score, 500);
  assert.equal(easy4.bestTimeRecord.timeMs, 15_000);

  const master10 = normalized.levels['master-10'];
  assert.equal(master10.bestScoreRecord.score, 7000);
  assert.equal(master10.bestScoreRecord.timeMs, 400_000);
  assert.equal(master10.bestTimeRecord.timeMs, 400_000);

  assert.equal(normalized.levels['easy-99'], undefined);
  assert.equal(normalized.levels['bad-1'], undefined);
  assert.equal(normalized.difficultyBests.easy.score, 700);
  assert.equal(normalized.difficultyBests.easy.level, 2);
  assert.equal(normalized.difficultyBests.master.score, 7000);
  assert.equal(normalized.difficultyBests.normal, null);
  assert.equal(normalized.difficultyBests.expert, null);

  const derived = deriveDifficultyBests(normalized.levels);
  assert.deepEqual(derived, normalized.difficultyBests);
});

test('首次完成會建立最佳分數、最佳時間、解鎖下一關與最近紀錄，且不修改原物件', () => {
  const initial = createDefaultRecords();
  const completion = makeCompletion({
    difficulty: 'easy',
    level: 1,
    score: 900,
    timeMs: 60_000,
    errors: 1,
    hints: 0,
    date: '2026-12-15T10:00:00.000Z',
  });

  const { records, outcome } = recordCompletion(initial, completion);
  assert.notEqual(records, initial);
  assert.deepEqual(initial.progress.easy, { unlocked: 1, completed: [] });
  assert.deepEqual(initial.levels, {});
  assert.equal(initial.recent.length, 0);

  assert.equal(outcome.key, 'easy-1');
  assert.equal(outcome.isFirstCompletion, true);
  assert.equal(outcome.isNewBestScore, true);
  assert.equal(outcome.isNewBestTime, true);
  assert.equal(outcome.previousBestScore, null);
  assert.equal(outcome.previousBestTimeMs, null);
  assert.equal(outcome.bestScore, 900);
  assert.equal(outcome.bestTimeMs, 60_000);
  assert.equal(outcome.bestScoreRecord.score, 900);
  assert.equal(outcome.bestTimeRecord.timeMs, 60_000);
  assert.equal(outcome.difficultyBest.score, 900);
  assert.deepEqual(outcome.progress, { unlocked: 2, completed: [1] });

  assert.deepEqual(records.progress.easy, { unlocked: 2, completed: [1] });
  assert.deepEqual(records.levels['easy-1'].bestScoreRecord, completion);
  assert.deepEqual(records.levels['easy-1'].bestTimeRecord, completion);
  assert.equal(records.levels['easy-1'].firstCompletedAt, completion.date);
  assert.equal(records.levels['easy-1'].lastCompletedAt, completion.date);
  assert.equal(records.difficultyBests.easy.score, 900);
  assert.deepEqual(records.recent, [completion]);
  assert.equal(records.progress.normal.unlocked, 1);
});

test('重複完成不會膨脹統計：最高分與最佳時間各自獨立更新', () => {
  let records = createDefaultRecords();
  records = recordCompletion(records, makeCompletion({ level: 1, score: 900, timeMs: 60_000, date: '2026-12-15T10:00:00.000Z' })).records;

  // 第二次：分數較低、時間較快 → 只刷新最佳時間
  const second = recordCompletion(
    records,
    makeCompletion({ level: 1, score: 850, timeMs: 50_000, errors: 0, hints: 1, date: '2026-12-15T11:00:00.000Z' }),
  );
  records = second.records;
  assert.equal(second.outcome.isFirstCompletion, false);
  assert.equal(second.outcome.isNewBestScore, false);
  assert.equal(second.outcome.isNewBestTime, true);
  assert.equal(second.outcome.previousBestScore, 900);
  assert.equal(second.outcome.previousBestTimeMs, 60_000);
  assert.equal(second.outcome.bestScore, 900);
  assert.equal(second.outcome.bestTimeMs, 50_000);
  assert.equal(second.outcome.bestScoreRecord.timeMs, 60_000);
  assert.equal(second.outcome.bestTimeRecord.score, 850);
  assert.deepEqual(records.progress.easy, { unlocked: 2, completed: [1] });
  assert.equal(records.levels['easy-1'].firstCompletedAt, '2026-12-15T10:00:00.000Z');
  assert.equal(records.levels['easy-1'].lastCompletedAt, '2026-12-15T11:00:00.000Z');
  assert.equal(records.recent.length, 2);
  assert.equal(records.recent[0].date, '2026-12-15T11:00:00.000Z');
  assert.equal(records.recent[1].date, '2026-12-15T10:00:00.000Z');

  let summary = getRecordsSummary(records);
  assert.equal(summary.totalBestScore, 900);
  assert.equal(summary.completedLevels, 1);
  assert.equal(summary.fastestTimeMs, 50_000);

  // 第三次：分數刷新、時間較慢 → 只刷新最高分
  const third = recordCompletion(
    records,
    makeCompletion({ level: 1, score: 950, timeMs: 65_000, errors: 0, hints: 0, date: '2026-12-15T12:00:00.000Z' }),
  );
  records = third.records;
  assert.equal(third.outcome.isFirstCompletion, false);
  assert.equal(third.outcome.isNewBestScore, true);
  assert.equal(third.outcome.isNewBestTime, false);
  assert.equal(third.outcome.bestScore, 950);
  assert.equal(third.outcome.bestTimeMs, 50_000);
  assert.equal(third.outcome.bestScoreRecord.timeMs, 65_000);
  assert.equal(third.outcome.bestTimeRecord.score, 850);
  assert.equal(third.outcome.difficultyBest.score, 950);
  assert.equal(records.levels['easy-1'].bestScoreRecord.score, 950);
  assert.equal(records.levels['easy-1'].bestTimeRecord.timeMs, 50_000);
  assert.deepEqual(records.progress.easy.completed, [1]);
  assert.equal(records.progress.easy.unlocked, 2);

  // 第四次：兩項都較差 → 不刷新，但新增最近紀錄與 lastCompletedAt
  const fourth = recordCompletion(
    records,
    makeCompletion({ level: 1, score: 700, timeMs: 70_000, errors: 0, hints: 0, date: '2026-12-15T13:00:00.000Z' }),
  );
  records = fourth.records;
  assert.equal(fourth.outcome.isFirstCompletion, false);
  assert.equal(fourth.outcome.isNewBestScore, false);
  assert.equal(fourth.outcome.isNewBestTime, false);
  assert.equal(fourth.outcome.bestScore, 950);
  assert.equal(fourth.outcome.bestTimeMs, 50_000);
  assert.equal(records.levels['easy-1'].firstCompletedAt, '2026-12-15T10:00:00.000Z');
  assert.equal(records.levels['easy-1'].lastCompletedAt, '2026-12-15T13:00:00.000Z');
  assert.equal(records.recent.length, 4);
  assert.equal(records.recent[0].date, '2026-12-15T13:00:00.000Z');

  summary = getRecordsSummary(records);
  assert.equal(summary.totalBestScore, 950);
  assert.equal(summary.highestSingleScore, 950);
  assert.equal(summary.completedLevels, 1);
  assert.equal(summary.totalLevels, 50);
  assert.equal(summary.fastestTimeMs, 50_000);
});

test('最近完成紀錄最多保留 10 筆，首次與最後完成時間正確', () => {
  const baseTime = Date.UTC(2026, 11, 1, 0, 0, 0);
  let records = createDefaultRecords();
  for (let index = 0; index < 12; index += 1) {
    const date = new Date(baseTime + index * 3600 * 1000).toISOString();
    records = recordCompletion(
      records,
      makeCompletion({
        level: 1,
        score: 500 + index * 10,
        timeMs: 100_000 - index * 1000,
        date,
      }),
    ).records;
  }

  assert.equal(records.recent.length, 10);
  assert.equal(records.recent[0].date, new Date(baseTime + 11 * 3600 * 1000).toISOString());
  assert.equal(records.recent[9].date, new Date(baseTime + 2 * 3600 * 1000).toISOString());
  assert.equal(getRecentRecords(records).length, 10);

  const level = records.levels['easy-1'];
  assert.equal(level.firstCompletedAt, new Date(baseTime).toISOString());
  assert.equal(level.lastCompletedAt, new Date(baseTime + 11 * 3600 * 1000).toISOString());
  assert.equal(level.bestScoreRecord.score, 610);
  assert.equal(level.bestTimeRecord.timeMs, 89_000);
  assert.deepEqual(records.progress.easy, { unlocked: 2, completed: [1] });
});

test('解鎖進度上限為 10、各難度進度分開，並拒絕無效的完成紀錄', () => {
  let records = recordCompletion(createDefaultRecords(), makeCompletion({ difficulty: 'easy', level: 10 })).records;
  assert.equal(records.progress.easy.unlocked, 10);
  assert.deepEqual(records.progress.easy.completed, [10]);
  assert.equal(records.progress.normal.unlocked, 1);

  records = recordCompletion(records, makeCompletion({ difficulty: 'master', level: 1, score: 5000 })).records;
  assert.deepEqual(records.progress.master.completed, [1]);
  assert.equal(records.progress.master.unlocked, 2);
  assert.equal(records.progress.easy.unlocked, 10);

  assert.throws(() => recordCompletion(records, null), TypeError);
  assert.throws(() => recordCompletion(records, {}), TypeError);
  assert.throws(() => recordCompletion(records, makeCompletion({ difficulty: 'insane' })), TypeError);
  assert.throws(() => recordCompletion(records, makeCompletion({ level: 0 })), TypeError);
  assert.throws(() => recordCompletion(records, makeCompletion({ score: -5 })), TypeError);
  assert.throws(() => recordCompletion(records, makeCompletion({ timeMs: -5 })), TypeError);
});

test('各難度最高分由關卡最佳分數推導，並能跨關卡更新', () => {
  let records = createDefaultRecords();
  records = recordCompletion(records, makeCompletion({ difficulty: 'easy', level: 1, score: 800 })).records;
  records = recordCompletion(records, makeCompletion({ difficulty: 'easy', level: 2, score: 950 })).records;
  assert.equal(records.difficultyBests.easy.score, 950);
  assert.equal(records.difficultyBests.easy.level, 2);
  assert.equal(records.difficultyBests.normal, null);

  records = recordCompletion(records, makeCompletion({ difficulty: 'easy', level: 1, score: 1000 })).records;
  assert.equal(records.difficultyBests.easy.score, 1000);
  assert.equal(records.difficultyBests.easy.level, 1);
  assert.equal(records.difficultyBests.easy.timeMs, 60_000);

  records = recordCompletion(records, makeCompletion({ difficulty: 'normal', level: 1, score: 1300 })).records;
  assert.equal(records.difficultyBests.normal.score, 1300);
  assert.equal(records.difficultyBests.easy.score, 1000);
});

test('排行榜排序、摘要統計與空狀態正確', () => {
  const records = applyCompletions(createDefaultRecords(), [
    makeCompletion({ difficulty: 'easy', level: 1, score: 800, timeMs: 50_000, date: '2026-12-15T10:01:00.000Z' }),
    makeCompletion({ difficulty: 'easy', level: 2, score: 800, timeMs: 40_000, date: '2026-12-15T10:02:00.000Z' }),
    makeCompletion({ difficulty: 'normal', level: 1, score: 900, timeMs: 60_000, date: '2026-12-15T10:03:00.000Z' }),
    makeCompletion({ difficulty: 'hard', level: 1, score: 800, timeMs: 30_000, date: '2026-12-15T10:04:00.000Z' }),
    makeCompletion({ difficulty: 'master', level: 1, score: 1200, timeMs: 90_000, date: '2026-12-15T10:05:00.000Z' }),
  ]);

  const empty = createDefaultRecords();
  const emptyDiff = getDifficultyLeaderboard(empty);
  assert.equal(emptyDiff.length, 5);
  assert.deepEqual(
    emptyDiff.map((row) => row.difficulty),
    ['easy', 'normal', 'hard', 'expert', 'master'],
  );
  assert.ok(emptyDiff.every((row) => row.score === null));
  assert.deepEqual(getLevelLeaderboard(empty), []);
  assert.deepEqual(getBestTimeLeaderboard(empty), []);
  assert.deepEqual(getRecentRecords(empty), []);
  assert.deepEqual(getRecordsSummary(empty), {
    totalBestScore: 0,
    highestSingleScore: 0,
    completedLevels: 0,
    totalLevels: 50,
    fastestTimeMs: null,
  });

  const levelBoard = getLevelLeaderboard(records);
  assert.deepEqual(
    levelBoard.map((row) => row.key),
    ['master-1', 'normal-1', 'hard-1', 'easy-2', 'easy-1'],
  );
  assert.equal(levelBoard[0].score, 1200);
  assert.equal(levelBoard[0].difficulty, 'master');
  assert.equal(levelBoard[2].timeMs, 30_000);

  const timeBoard = getBestTimeLeaderboard(records);
  assert.deepEqual(
    timeBoard.map((row) => row.key),
    ['hard-1', 'easy-2', 'easy-1', 'normal-1', 'master-1'],
  );
  assert.equal(timeBoard[0].timeMs, 30_000);

  const diffBoard = getDifficultyLeaderboard(records);
  assert.deepEqual(
    diffBoard.map((row) => row.difficulty),
    ['master', 'normal', 'easy', 'hard', 'expert'],
  );
  assert.equal(diffBoard[0].score, 1200);
  assert.equal(diffBoard[0].level, 1);
  assert.equal(diffBoard[2].score, 800);
  assert.equal(diffBoard[2].level, 1);
  assert.equal(diffBoard[4].score, null);
  assert.equal(diffBoard[2].completed, 2);
  assert.equal(diffBoard[2].unlocked, 3);
  assert.equal(diffBoard[0].unlocked, 2);

  const recent = getRecentRecords(records);
  assert.equal(recent.length, 5);
  assert.equal(recent[0].difficulty, 'master');
  assert.equal(recent[0].date, '2026-12-15T10:05:00.000Z');
  assert.equal(recent[4].difficulty, 'easy');
  assert.equal(recent[4].level, 1);
  assert.equal(recent[4].date, '2026-12-15T10:01:00.000Z');

  const summary = getRecordsSummary(records);
  assert.equal(summary.totalBestScore, 4500);
  assert.equal(summary.highestSingleScore, 1200);
  assert.equal(summary.completedLevels, 5);
  assert.equal(summary.totalLevels, 50);
  assert.equal(summary.fastestTimeMs, 30_000);
});

test('getDifficultySuggestion 與 getRecommendedLevel 依進度建議下一關', () => {
  const empty = createDefaultRecords();
  assert.deepEqual(getDifficultySuggestion(empty, 'easy'), {
    difficulty: 'easy',
    level: 1,
    allCompleted: false,
  });
  assert.deepEqual(getDifficultySuggestion(empty, 'master'), {
    difficulty: 'master',
    level: 1,
    allCompleted: false,
  });
  assert.throws(() => getDifficultySuggestion(empty, 'insane'), RangeError);

  assert.deepEqual(getRecommendedLevel(empty), { difficulty: 'easy', level: 1 });

  let records = applyCompletions(empty, [
    makeCompletion({ difficulty: 'easy', level: 1 }),
    makeCompletion({ difficulty: 'easy', level: 3 }),
  ]);
  assert.deepEqual(getDifficultySuggestion(records, 'easy'), {
    difficulty: 'easy',
    level: 2,
    allCompleted: false,
  });
  assert.deepEqual(getRecommendedLevel(records), { difficulty: 'easy', level: 2 });

  const easyAll = [];
  for (let level = 1; level <= 10; level += 1) {
    easyAll.push(makeCompletion({ difficulty: 'easy', level, score: 800 }));
  }
  records = applyCompletions(empty, easyAll);
  assert.deepEqual(getDifficultySuggestion(records, 'easy'), {
    difficulty: 'easy',
    level: 1,
    allCompleted: true,
  });
  assert.deepEqual(getDifficultySuggestion(records, 'normal'), {
    difficulty: 'normal',
    level: 1,
    allCompleted: false,
  });
  assert.deepEqual(getRecommendedLevel(records), { difficulty: 'normal', level: 1 });

  records = recordCompletion(records, makeCompletion({ difficulty: 'normal', level: 1 })).records;
  assert.deepEqual(getRecommendedLevel(records), { difficulty: 'normal', level: 2 });

  const everything = [];
  for (const difficulty of DIFFICULTY_ORDER) {
    for (let level = 1; level <= 10; level += 1) {
      everything.push(makeCompletion({ difficulty, level, score: 500, timeMs: 1000 }));
    }
  }
  const complete = applyCompletions(empty, everything);
  assert.equal(getRecommendedLevel(complete), null);
  for (const difficulty of DIFFICULTY_ORDER) {
    assert.equal(getDifficultySuggestion(complete, difficulty).allCompleted, true);
  }
  const fullSummary = getRecordsSummary(complete);
  assert.equal(fullSummary.completedLevels, 50);
  assert.equal(fullSummary.totalBestScore, 25_000);
  assert.equal(fullSummary.fastestTimeMs, 1000);
});

test('clearAllRecords 清除紀錄與未完成遊戲但保留設定，且不修改原狀態', () => {
  const records = recordCompletion(
    createDefaultRecords(),
    makeCompletion({ difficulty: 'easy', level: 1, score: 900 }),
  ).records;
  const original = {
    schemaVersion: 2,
    settings: { theme: 'dark', pencilMode: true },
    records,
    currentGame: normalizeCurrentGame(makeRawGame()),
  };
  const cleared = clearAllRecords(original);

  assert.equal(cleared.schemaVersion, 2);
  assert.deepEqual(cleared.settings, { theme: 'dark', pencilMode: true });
  assert.deepEqual(cleared.records, createDefaultRecords());
  assert.equal(cleared.currentGame, null);
  assert.ok(original.records.levels['easy-1']);
  assert.ok(original.currentGame);
  assert.equal(original.settings.theme, 'dark');
});

test('normalizeCurrentGame 接受有效存檔並清理筆記、數值與時間', () => {
  const raw = makeRawGame();
  const normalized = normalizeCurrentGame(raw);
  assert.ok(normalized);
  assert.equal(normalized.difficulty, 'easy');
  assert.equal(normalized.level, 1);
  assert.equal(normalized.puzzleId, 'easy-1');
  assert.equal(normalized.puzzle, getPuzzle('easy', 1).puzzle);
  assert.deepEqual(normalized.board, raw.board);
  assert.equal(normalized.errors, 1);
  assert.equal(normalized.hintsUsed, 2);
  assert.equal(normalized.elapsedMs, 12_345);
  assert.equal(normalized.updatedAt, '2026-12-15T10:00:00.000Z');
  assert.equal(normalized.notes.length, 81);

  const entry = getPuzzle('easy', 1);
  const givens = parseGrid(entry.puzzle);
  const givenIndex = givens.findIndex((value) => value !== 0);
  const filledIndex = normalized.board.findIndex(
    (value, index) => value !== 0 && givens[index] === 0,
  );
  const emptyIndex = normalized.board.findIndex(
    (value, index) => value === 0 && givens[index] === 0,
  );

  const dirty = makeRawGame();
  dirty.notes = Array.from({ length: 81 }, () => []);
  dirty.notes[givenIndex] = [1, 2];
  dirty.notes[filledIndex] = [3, 4];
  dirty.notes[emptyIndex] = [9, 1, 9, '3', 'x', 0, 10, 2.5];
  dirty.errors = -5;
  dirty.hintsUsed = 2.9;
  dirty.elapsedMs = 9_999_999_999_999;
  dirty.updatedAt = 'bad-date';

  const clean = normalizeCurrentGame(dirty);
  assert.deepEqual(clean.notes[givenIndex], []);
  assert.deepEqual(clean.notes[filledIndex], []);
  assert.deepEqual(clean.notes[emptyIndex], [1, 3, 9]);
  assert.equal(clean.errors, 0);
  assert.equal(clean.hintsUsed, 2);
  assert.equal(clean.elapsedMs, 7 * 24 * 60 * 60 * 1000);
  assert.equal(clean.updatedAt, new Date(0).toISOString());

  const withoutPuzzle = makeRawGame();
  delete withoutPuzzle.puzzle;
  const filledFromBank = normalizeCurrentGame(withoutPuzzle);
  assert.equal(filledFromBank.puzzle, entry.puzzle);

  const withHintsAlias = makeRawGame();
  delete withHintsAlias.hintsUsed;
  withHintsAlias.hints = 4;
  assert.equal(normalizeCurrentGame(withHintsAlias).hintsUsed, 4);
});

test('normalizeCurrentGame 拒絕無效、竄改題目數字與已完成盤面', () => {
  assert.equal(normalizeCurrentGame(null), null);
  assert.equal(normalizeCurrentGame([]), null);
  assert.equal(normalizeCurrentGame({}), null);
  assert.equal(normalizeCurrentGame(makeRawGame({ difficulty: 'bad' })), null);
  assert.equal(normalizeCurrentGame(makeRawGame({ level: 0 })), null);
  assert.equal(normalizeCurrentGame(makeRawGame({ level: 11 })), null);
  assert.equal(normalizeCurrentGame(makeRawGame({ puzzle: '0'.repeat(81) })), null);
  assert.equal(normalizeCurrentGame(makeRawGame({ board: 'bad' })), null);
  assert.equal(normalizeCurrentGame(makeRawGame({ board: makeRawGame().board.slice(0, 80) })), null);

  const entry = getPuzzle('easy', 1);
  const givens = parseGrid(entry.puzzle);
  const givenIndex = givens.findIndex((value) => value !== 0);

  const modifiedGiven = makeRawGame();
  const originalGiven = modifiedGiven.board[givenIndex];
  modifiedGiven.board[givenIndex] = originalGiven === 9 ? 1 : originalGiven + 1;
  assert.equal(normalizeCurrentGame(modifiedGiven), null);

  const invalidValue = makeRawGame();
  invalidValue.board[0] = null;
  assert.equal(normalizeCurrentGame(invalidValue), null);

  const solution = solveGrid(givens);
  const solved = makeRawGame({ board: solution });
  assert.equal(normalizeCurrentGame(solved), null);
});

test('normalizeState 對各種損毀輸入皆回傳可用狀態而不拋出例外', () => {
  const cases = [
    undefined,
    null,
    0,
    'string',
    [],
    { records: [] },
    { records: { progress: { easy: { unlocked: 'oops' } }, levels: { 'easy-1': null } } },
    { settings: { theme: 'neon', pencilMode: 'yes' }, records: { recent: 'x' } },
    { records: { progress: { easy: -5, normal: '7' } }, currentGame: { difficulty: 'easy' } },
  ];

  for (const raw of cases) {
    let result;
    assert.doesNotThrow(() => {
      result = normalizeState(raw);
    });
    assert.equal(result.schemaVersion, 2);
    assert.ok(result.settings);
    assert.ok(result.records);
    assert.equal(result.records.progress.easy.unlocked >= 1, true);
    assert.equal(result.records.progress.easy.unlocked <= 10, true);
  }

  const themeFallback = normalizeState({ settings: { theme: 'neon' }, darkMode: true });
  assert.equal(themeFallback.settings.theme, 'dark');
  const pencilDefault = normalizeState({});
  assert.equal(pencilDefault.settings.pencilMode, false);
  assert.equal(pencilDefault.settings.theme, 'auto');
});
