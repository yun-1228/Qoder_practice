import test from 'node:test';
import assert from 'node:assert/strict';

import { getPuzzle } from '../data/puzzles.js';
import { SudokuGame } from '../js/game.js';
import { calculateScore } from '../js/scoring.js';
import { gridToString, parseGrid, solveGrid } from '../js/sudoku.js';
import { createClock } from './helpers.js';

const EASY_1 = getPuzzle('easy', 1);
const GIVENS = parseGrid(EASY_1.puzzle);
const SOLUTION = solveGrid(GIVENS);
const BLANKS = GIVENS.map((value, index) => (value === 0 ? index : -1)).filter(
  (index) => index >= 0,
);
const GIVEN_INDEX = GIVENS.findIndex((value) => value !== 0);
const [B1, B2, B3, B4] = BLANKS;

function otherDigit(value) {
  return value === 9 ? 1 : value + 1;
}

function makeGame({ clock = createClock(), restore = null, pencilMode = false, entry = EASY_1 } = {}) {
  const game = new SudokuGame({ puzzle: entry, now: clock.now, restore, pencilMode });
  return { game, clock, entry };
}

function fillAllBlanksExcept(game, keepIndices = []) {
  const keep = new Set(keepIndices);
  for (const index of BLANKS) {
    if (keep.has(index)) continue;
    game.select(index);
    const result = game.inputDigit(SOLUTION[index]);
    assert.equal(result.changed, true);
    assert.equal(result.completed, false);
  }
}

test('建立遊戲時初始化盤面、筆記與狀態', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });

  assert.equal(game.difficulty, 'easy');
  assert.equal(game.level, 1);
  assert.equal(game.id, 'easy-1');
  assert.equal(game.puzzleEntry, EASY_1);
  assert.deepEqual(game.givens, GIVENS);
  assert.deepEqual(game.board, GIVENS);
  assert.deepEqual(game.solution, SOLUTION);
  assert.equal(game.notes.length, 81);
  assert.ok(game.notes.every((cellNotes) => Array.isArray(cellNotes) && cellNotes.length === 0));
  assert.equal(game.errors, 0);
  assert.equal(game.hintsUsed, 0);
  assert.equal(game.selected, null);
  assert.equal(game.pencilMode, false);
  assert.equal(game.status, 'playing');
  assert.equal(game.completedAt, null);
  assert.equal(game.completion, null);
  assert.equal(game.scoreDetail, null);
  assert.equal(game.canUndo(), false);
  assert.equal(game.canRedo(), false);
  assert.equal(game.getElapsedMs(), 0);

  const withPencil = makeGame({ clock, pencilMode: true });
  assert.equal(withPencil.game.pencilMode, true);
  assert.equal(withPencil.game.setPencilMode(false), false);
  assert.equal(withPencil.game.pencilMode, false);
  assert.equal(withPencil.game.setPencilMode('yes'), true);

  assert.equal(game.isGiven(GIVEN_INDEX), true);
  assert.equal(game.isGiven(B1), false);
});

test('建立遊戲時拒絕無效題目、關卡與無解盤面', () => {
  assert.throws(() => new SudokuGame({ puzzle: null }), Error);
  assert.throws(() => new SudokuGame({ puzzle: {} }), Error);
  assert.throws(() => new SudokuGame({ puzzle: { ...EASY_1, difficulty: 'insane' } }), Error);
  assert.throws(() => new SudokuGame({ puzzle: { ...EASY_1, level: 0 } }), Error);
  assert.throws(() => new SudokuGame({ puzzle: { ...EASY_1, level: 1001 } }), Error);
  assert.throws(() => new SudokuGame({ puzzle: { ...EASY_1, level: 1.5 } }), Error);
  assert.throws(() => new SudokuGame({ puzzle: { ...EASY_1, puzzle: 'x'.repeat(81) } }), Error);
  assert.throws(
    () => new SudokuGame({ puzzle: { ...EASY_1, puzzle: '1'.repeat(81) } }),
    /無解/,
  );
});

test('計時器自動啟動、暫停與繼續，暫停期間不計時', () => {
  const clock = createClock(1_000_000);
  const { game } = makeGame({ clock });

  assert.equal(game.getElapsedMs(), 0);
  clock.advance(5_000);
  assert.equal(game.getElapsedMs(), 5_000);

  assert.equal(game.pause(), true);
  assert.equal(game.status, 'paused');
  assert.equal(game.pause(), false);
  clock.advance(600_000);
  assert.equal(game.getElapsedMs(), 5_000);

  assert.equal(game.resume(), true);
  assert.equal(game.status, 'playing');
  assert.equal(game.resume(), false);
  clock.advance(3_000);
  assert.equal(game.getElapsedMs(), 8_000);

  game.pause();
  clock.advance(20_000);
  game.resume();
  clock.advance(2_000);
  assert.equal(game.getElapsedMs(), 10_000);

  assert.equal(game.select(B1), true);
  game.pause();
  assert.equal(game.select(B2), false);
  assert.equal(game.selected, B1);
  assert.equal(game.moveSelection(1, 0), false);
  assert.equal(game.selected, B1);
  game.resume();
  assert.equal(game.select(B2), true);
});

test('選格與鍵盤方向移動會限制邊界', () => {
  const { game } = makeGame();
  assert.equal(game.select(-1), false);
  assert.equal(game.select(81), false);
  assert.equal(game.select(1.5), false);
  assert.equal(game.select('0'), false);
  assert.equal(game.selected, null);

  assert.equal(game.select(40), true);
  assert.equal(game.selected, 40);
  assert.equal(game.select(0), true);
  assert.equal(game.selected, 0);

  assert.equal(game.moveSelection(1, 0), true);
  assert.equal(game.selected, 9);
  assert.equal(game.moveSelection(0, 1), true);
  assert.equal(game.selected, 10);
  assert.equal(game.moveSelection(-5, -5), true);
  assert.equal(game.selected, 0);
  assert.equal(game.moveSelection(2, 2), true);
  assert.equal(game.selected, 20);

  game.select(80);
  assert.equal(game.moveSelection(1, 1), true);
  assert.equal(game.selected, 80);

  const fresh = makeGame().game;
  assert.equal(fresh.moveSelection(3, 3), true);
  assert.equal(fresh.selected, 0);
});

test('輸入數字：拒絕無效輸入、保護題目數字、正確與錯誤判定', () => {
  const clock = createClock();
  const { game } = makeGame({ clock });

  for (const digit of [0, 10, -1, 1.5, '5', null, undefined]) {
    assert.deepEqual(game.inputDigit(digit), { changed: false, reason: 'invalid-digit' });
  }
  assert.deepEqual(game.inputDigit(1), { changed: false, reason: 'no-selection' });

  game.select(GIVEN_INDEX);
  assert.deepEqual(game.inputDigit(otherDigit(GIVENS[GIVEN_INDEX])), {
    changed: false,
    reason: 'given',
  });
  assert.equal(game.board[GIVEN_INDEX], GIVENS[GIVEN_INDEX]);
  assert.equal(game.errors, 0);
  assert.equal(game.canUndo(), false);

  game.select(B1);
  const wrong = otherDigit(SOLUTION[B1]);
  const wrongResult = game.inputDigit(wrong);
  assert.equal(wrongResult.changed, true);
  assert.equal(wrongResult.mode, 'value');
  assert.equal(wrongResult.index, B1);
  assert.equal(wrongResult.digit, wrong);
  assert.equal(wrongResult.isError, true);
  assert.equal(wrongResult.errors, 1);
  assert.equal(wrongResult.completed, false);
  assert.equal(wrongResult.completion, null);
  assert.equal(game.board[B1], wrong);
  assert.equal(game.errors, 1);
  assert.equal(game.canUndo(), true);
  assert.equal(game.checkErrors().includes(B1), true);
  assert.equal(game.isWrong(B1), true);

  assert.deepEqual(game.inputDigit(wrong), { changed: false, reason: 'same-value' });
  assert.equal(game.errors, 1);
  assert.equal(game.undoStack.length, 1);

  const correctResult = game.inputDigit(SOLUTION[B1]);
  assert.equal(correctResult.changed, true);
  assert.equal(correctResult.isError, false);
  assert.equal(correctResult.errors, 1);
  assert.equal(correctResult.completed, false);
  assert.equal(game.board[B1], SOLUTION[B1]);
  assert.equal(game.isWrong(B1), false);
  assert.deepEqual(game.inputDigit(SOLUTION[B1]), { changed: false, reason: 'same-value' });
});

test('筆記模式可切換筆記、不影響盤面與錯誤數，填入數字時清除筆記', () => {
  const { game } = makeGame();

  game.setPencilMode(true);
  game.select(B1);
  const added = game.inputDigit(5);
  assert.equal(added.changed, true);
  assert.equal(added.mode, 'note');
  assert.equal(added.added, true);
  assert.equal(added.completed, false);
  assert.deepEqual(game.notes[B1], [5]);
  assert.equal(game.board[B1], 0);

  game.inputDigit(2);
  game.inputDigit(9);
  assert.deepEqual(game.notes[B1], [2, 5, 9]);

  const removed = game.inputDigit(5);
  assert.equal(removed.changed, true);
  assert.equal(removed.added, false);
  assert.deepEqual(game.notes[B1], [2, 9]);

  assert.deepEqual(game.inputDigit(3), {
    changed: true,
    mode: 'note',
    index: B1,
    digit: 3,
    added: true,
    completed: false,
  });
  assert.deepEqual(game.notes[B1], [2, 3, 9]);
  assert.equal(game.errors, 0);
  assert.equal(game.canUndo(), true);

  game.select(GIVEN_INDEX);
  assert.deepEqual(game.inputDigit(4), { changed: false, reason: 'given' });

  game.select(B2);
  game.setPencilMode(false);
  game.inputDigit(SOLUTION[B2]);
  assert.equal(game.board[B2], SOLUTION[B2]);

  game.setPencilMode(true);
  assert.deepEqual(game.inputDigit(1), { changed: false, reason: 'filled' });

  game.select(B1);
  game.setPencilMode(false);
  game.inputDigit(SOLUTION[B1]);
  assert.equal(game.board[B1], SOLUTION[B1]);
  assert.deepEqual(game.notes[B1], []);

  game.select(B3);
  game.setPencilMode(true);
  game.inputDigit(4);
  game.select(B4);
  game.setPencilMode(false);
  game.inputDigit(otherDigit(SOLUTION[B4]));
  game.select(B3);
  game.inputDigit(otherDigit(SOLUTION[B3]));
  assert.deepEqual(game.notes[B3], []);
});

test('盤面全滿但有錯誤時不會完成，修正後才完成並計算分數', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });
  const lastBlank = BLANKS[BLANKS.length - 1];

  fillAllBlanksExcept(game, [lastBlank]);
  assert.equal(game.status, 'playing');
  assert.equal(game.errors, 0);

  game.select(lastBlank);
  const wrong = otherDigit(SOLUTION[lastBlank]);
  const wrongResult = game.inputDigit(wrong);
  assert.equal(wrongResult.isError, true);
  assert.equal(wrongResult.completed, false);
  assert.equal(wrongResult.completion, null);
  assert.equal(game.status, 'playing');
  assert.equal(game.completion, null);
  assert.equal(game.checkErrors().length, 1);

  clock.advance(10_000);
  const correctResult = game.inputDigit(SOLUTION[lastBlank]);
  assert.equal(correctResult.changed, true);
  assert.equal(correctResult.isError, false);
  assert.equal(correctResult.completed, true);
  assert.ok(correctResult.completion);
  assert.equal(game.status, 'completed');
  assert.equal(gridToString(game.board), gridToString(SOLUTION));

  const expectedDetail = calculateScore({
    difficulty: 'easy',
    elapsedMs: 10_000,
    errors: 1,
    hints: 0,
  });
  assert.deepEqual(game.scoreDetail, expectedDetail);
  assert.deepEqual(game.completion, {
    difficulty: 'easy',
    level: 1,
    score: expectedDetail.score,
    timeMs: 10_000,
    errors: 1,
    hints: 0,
    date: new Date(1_700_000_010_000).toISOString(),
  });
  assert.deepEqual(correctResult.completion, game.completion);
  assert.equal(game.completedAt, new Date(1_700_000_010_000).toISOString());

  clock.advance(120_000);
  assert.equal(game.getElapsedMs(), 10_000);
  assert.equal(game.pause(), false);
  assert.equal(game.resume(), false);
  assert.equal(game.select(B1), false);
  assert.deepEqual(game.inputDigit(1), { changed: false, reason: 'not-playing' });
  assert.deepEqual(game.inputDigit(99), { changed: false, reason: 'invalid-digit' });
  assert.deepEqual(game.hint(), { applied: false, reason: 'not-playing' });
  assert.deepEqual(game.clearSelected(), { changed: false, reason: 'not-playing' });
  assert.equal(game.undo().reason, 'not-playing');
  assert.equal(game.redo().reason, 'not-playing');
  assert.equal(game.canUndo(), false);
  assert.equal(game.canRedo(), false);
});

test('所有空格都填錯時盤面全滿仍不算完成', () => {
  const { game } = makeGame();
  for (const index of BLANKS) {
    game.select(index);
    const result = game.inputDigit(otherDigit(SOLUTION[index]));
    assert.equal(result.changed, true);
    assert.equal(result.isError, true);
    assert.equal(result.completed, false);
  }
  assert.equal(game.status, 'playing');
  assert.equal(game.completion, null);
  assert.equal(game.errors, BLANKS.length);
  assert.deepEqual(game.checkErrors(), BLANKS);
  assert.equal(game.board.every((value) => value !== 0), true);
  assert.equal(game.isWrong(GIVEN_INDEX), false);
  assert.equal(game.isWrong(B1), true);
});

test('清除格子的各種情況與可復原性', () => {
  const { game } = makeGame();

  assert.deepEqual(game.clearSelected(), { changed: false, reason: 'no-selection' });

  game.select(GIVEN_INDEX);
  assert.deepEqual(game.clearSelected(), { changed: false, reason: 'given' });

  game.select(B1);
  assert.deepEqual(game.clearSelected(), { changed: false, reason: 'empty' });

  game.setPencilMode(true);
  game.inputDigit(3);
  game.inputDigit(7);
  game.setPencilMode(false);
  game.clearSelected();
  assert.equal(game.selected, B1);
  assert.deepEqual(game.board[B1], 0);
  assert.deepEqual(game.notes[B1], []);
  game.undo();
  assert.deepEqual(game.notes[B1], [3, 7]);

  game.select(B2);
  game.inputDigit(otherDigit(SOLUTION[B2]));
  assert.equal(game.errors, 1);
  assert.notEqual(game.board[B2], 0);
  const cleared = game.clearSelected();
  assert.equal(cleared.changed, true);
  assert.equal(cleared.index, B2);
  assert.equal(cleared.completed, false);
  assert.equal(game.board[B2], 0);
  assert.deepEqual(game.notes[B2], []);
  assert.equal(game.errors, 1);
  game.undo();
  assert.equal(game.board[B2], otherDigit(SOLUTION[B2]));
  assert.equal(game.errors, 1);
});

test('復原與重做可還原盤面與筆記，但不會退還錯誤與提示次數', () => {
  const { game } = makeGame();

  assert.deepEqual(game.undo(), { changed: false, reason: 'empty' });
  assert.deepEqual(game.redo(), { changed: false, reason: 'empty' });

  game.select(B1);
  game.setPencilMode(true);
  game.inputDigit(2);
  game.inputDigit(4);
  assert.deepEqual(game.notes[B1], [2, 4]);
  game.setPencilMode(false);
  game.inputDigit(SOLUTION[B1]);
  assert.equal(game.board[B1], SOLUTION[B1]);
  assert.deepEqual(game.notes[B1], []);
  assert.equal(game.undoStack.length, 3);

  const undo1 = game.undo();
  assert.equal(undo1.changed, true);
  assert.equal(undo1.canUndo, true);
  assert.equal(undo1.canRedo, true);
  assert.equal(game.board[B1], 0);
  assert.deepEqual(game.notes[B1], [2, 4]);

  game.undo();
  assert.deepEqual(game.notes[B1], [2]);
  game.undo();
  assert.deepEqual(game.notes[B1], []);
  assert.deepEqual(game.undo(), { changed: false, reason: 'empty' });

  const redo1 = game.redo();
  assert.equal(redo1.changed, true);
  assert.equal(redo1.canUndo, true);
  assert.equal(redo1.canRedo, true);
  assert.deepEqual(game.notes[B1], [2]);
  game.redo();
  assert.deepEqual(game.notes[B1], [2, 4]);
  game.redo();
  assert.equal(game.board[B1], SOLUTION[B1]);
  assert.deepEqual(game.notes[B1], []);
  assert.deepEqual(game.redo(), { changed: false, reason: 'empty' });

  game.select(B2);
  const wrong = otherDigit(SOLUTION[B2]);
  game.inputDigit(wrong);
  assert.equal(game.errors, 1);
  game.undo();
  assert.equal(game.board[B2], 0);
  assert.equal(game.errors, 1);
  game.redo();
  assert.equal(game.board[B2], wrong);
  assert.equal(game.errors, 1);

  game.pause();
  assert.equal(game.canUndo(), false);
  assert.equal(game.canRedo(), false);
  assert.equal(game.undo().reason, 'not-playing');
  assert.equal(game.redo().reason, 'not-playing');
  game.resume();
  assert.equal(game.canUndo(), true);
  assert.equal(game.canRedo(), false);

  game.undo();
  assert.equal(game.canRedo(), true);
  game.select(B2);
  game.inputDigit(SOLUTION[B2]);
  assert.equal(game.board[B2], SOLUTION[B2]);
  assert.equal(game.canRedo(), false);
  assert.deepEqual(game.redo(), { changed: false, reason: 'empty' });
  assert.equal(game.errors, 1);

  const beforeHints = game.hintsUsed;
  const hintResult = game.hint();
  assert.equal(hintResult.applied, true);
  assert.equal(game.hintsUsed, beforeHints + 1);
  game.undo();
  assert.equal(game.board[hintResult.index], 0);
  assert.equal(game.hintsUsed, beforeHints + 1);
});

test('復原堆疊上限為 300 筆，舊紀錄會被丟棄', () => {
  const { game } = makeGame();
  game.setPencilMode(true);
  game.select(B1);
  for (let index = 0; index < 305; index += 1) {
    game.inputDigit((index % 9) + 1);
  }
  assert.equal(game.undoStack.length, 300);
  let undone = 0;
  while (game.undo().changed) undone += 1;
  assert.equal(undone, 300);
  assert.deepEqual(game.notes[B1], [1, 2, 3, 4, 5]);
});

test('提示優先填入選取中的錯誤格，其次為第一個錯誤或空格，且絕不填錯', () => {
  const { game } = makeGame();
  const lastBlank = BLANKS[BLANKS.length - 1];

  game.select(lastBlank);
  const wrong = otherDigit(SOLUTION[lastBlank]);
  game.inputDigit(wrong);
  assert.equal(game.errors, 1);

  const firstHint = game.hint();
  assert.equal(firstHint.applied, true);
  assert.equal(firstHint.index, lastBlank);
  assert.equal(firstHint.digit, SOLUTION[lastBlank]);
  assert.equal(firstHint.hintsUsed, 1);
  assert.equal(firstHint.completed, false);
  assert.equal(firstHint.completion, null);
  assert.equal(game.board[lastBlank], SOLUTION[lastBlank]);
  assert.equal(game.errors, 1);
  assert.equal(game.selected, lastBlank);
  assert.equal(game.isWrong(lastBlank), false);

  const secondHint = game.hint();
  assert.equal(secondHint.applied, true);
  assert.equal(secondHint.index, B1);
  assert.equal(secondHint.digit, SOLUTION[B1]);
  assert.equal(secondHint.hintsUsed, 2);
  assert.equal(game.board[B1], SOLUTION[B1]);
  assert.equal(game.isWrong(B1), false);
});

test('提示在選取正確格、題目格或未選取時指向第一個未完成格', () => {
  {
    const { game } = makeGame();
    game.select(B2);
    game.inputDigit(SOLUTION[B2]);
    const result = game.hint();
    assert.equal(result.applied, true);
    assert.equal(result.index, B1);
    assert.equal(result.digit, SOLUTION[B1]);
    assert.equal(game.selected, B1);
  }
  {
    const { game } = makeGame();
    game.select(GIVEN_INDEX);
    const result = game.hint();
    assert.equal(result.applied, true);
    assert.equal(result.index, B1);
    assert.equal(result.digit, SOLUTION[B1]);
  }
  {
    const { game } = makeGame();
    game.setPencilMode(true);
    game.select(B1);
    game.inputDigit(5);
    game.inputDigit(7);
    assert.deepEqual(game.notes[B1], [5, 7]);
    game.setPencilMode(false);
    game.select(GIVEN_INDEX);
    const result = game.hint();
    assert.equal(result.index, B1);
    assert.equal(result.digit, SOLUTION[B1]);
    assert.deepEqual(game.notes[B1], []);
    assert.equal(game.errors, 0);

    const solvedByAssignment = makeGame().game;
    solvedByAssignment.board = [...solvedByAssignment.solution];
    assert.deepEqual(solvedByAssignment.hint(), {
      applied: false,
      reason: 'nothing-to-hint',
    });
  }
});

test('連續使用提示可逐步完成整盤，最後一次提示觸發完成', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });

  for (let index = 0; index < BLANKS.length; index += 1) {
    const result = game.hint();
    assert.equal(result.applied, true);
    assert.equal(result.index, BLANKS[index]);
    assert.equal(result.digit, SOLUTION[BLANKS[index]]);
    assert.equal(result.hintsUsed, index + 1);
    assert.equal(result.completed, index === BLANKS.length - 1);
    assert.equal(game.errors, 0);
    assert.equal(game.board[BLANKS[index]], SOLUTION[BLANKS[index]]);
  }

  assert.equal(game.status, 'completed');
  assert.equal(gridToString(game.board), gridToString(SOLUTION));
  assert.ok(game.completion);
  assert.equal(game.completion.hints, BLANKS.length);
  assert.equal(game.completion.errors, 0);
  assert.equal(game.completion.timeMs, 0);
  assert.deepEqual(
    game.scoreDetail,
    calculateScore({ difficulty: 'easy', elapsedMs: 0, errors: 0, hints: BLANKS.length }),
  );
  assert.equal(game.scoreDetail.score, 0);
  assert.deepEqual(game.hint(), { applied: false, reason: 'not-playing' });
});

test('錯誤檢查與數字計數正確', () => {
  const { game } = makeGame();

  assert.deepEqual(game.checkErrors(), []);
  assert.equal(game.isWrong(GIVEN_INDEX), false);
  assert.equal(game.isWrong(B1), false);

  const initialCounts = game.getDigitCounts();
  assert.equal(initialCounts.length, 10);
  assert.equal(initialCounts[0], 0);
  const expectedCounts = new Array(10).fill(0);
  for (const value of GIVENS) {
    if (value !== 0) expectedCounts[value] += 1;
  }
  assert.deepEqual(initialCounts, expectedCounts);
  assert.equal(
    initialCounts.slice(1).reduce((total, count) => total + count, 0),
    GIVENS.length - BLANKS.length,
  );

  game.select(B1);
  game.inputDigit(SOLUTION[B1]);
  const afterCorrect = game.getDigitCounts();
  assert.equal(afterCorrect[SOLUTION[B1]], initialCounts[SOLUTION[B1]] + 1);

  game.select(B2);
  const wrong = otherDigit(SOLUTION[B2]);
  game.inputDigit(wrong);
  const afterWrong = game.getDigitCounts();
  assert.equal(afterWrong[wrong], afterCorrect[wrong] + 1);
  assert.equal(afterWrong[0], 0);

  assert.deepEqual(game.checkErrors(), [B2]);
  assert.equal(game.isWrong(B1), false);
  assert.equal(game.isWrong(B2), true);
  assert.equal(game.isWrong(GIVEN_INDEX), false);

  game.select(B2);
  game.clearSelected();
  assert.deepEqual(game.checkErrors(), []);
  assert.equal(game.isWrong(B2), false);
});

test('分數預覽隨時間、錯誤與提示即時變動，且與 calculateScore 一致', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });

  assert.deepEqual(
    game.getScorePreview(),
    calculateScore({ difficulty: 'easy', elapsedMs: 0, errors: 0, hints: 0 }),
  );
  assert.equal(game.getScorePreview().score, 1000);

  clock.advance(60_000);
  assert.equal(game.getScorePreview().score, 970);
  assert.deepEqual(
    game.getScorePreview(),
    calculateScore({ difficulty: 'easy', elapsedMs: 60_000, errors: 0, hints: 0 }),
  );

  game.pause();
  clock.advance(500_000);
  assert.equal(game.getScorePreview().score, 970);
  assert.equal(game.getScorePreview().elapsedMs, 60_000);

  game.resume();
  clock.advance(30_000);
  assert.equal(game.getScorePreview().score, 955);

  game.select(B1);
  game.inputDigit(otherDigit(SOLUTION[B1]));
  game.select(GIVEN_INDEX);
  game.hint();
  const detail = game.getScorePreview();
  assert.deepEqual(
    detail,
    calculateScore({ difficulty: 'easy', elapsedMs: 90_000, errors: 1, hints: 1 }),
  );
  assert.equal(detail.errors, 1);
  assert.equal(detail.hints, 1);
  assert.equal(detail.score, 955 - 40 - 70);
});

test('toJSON 產生存檔快照且與遊戲狀態隔離，暫停時間不計入', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });

  game.setPencilMode(true);
  game.select(B1);
  game.inputDigit(2);
  game.inputDigit(5);
  game.setPencilMode(false);
  game.select(B2);
  game.inputDigit(SOLUTION[B2]);
  game.select(B3);
  game.inputDigit(otherDigit(SOLUTION[B3]));
  game.hint();

  clock.advance(12_345);
  const snapshot = game.toJSON();
  assert.deepEqual(Object.keys(snapshot).sort(), [
    'board',
    'difficulty',
    'elapsedMs',
    'errors',
    'hintsUsed',
    'level',
    'notes',
    'puzzle',
    'puzzleId',
    'updatedAt',
  ]);
  assert.equal(snapshot.difficulty, 'easy');
  assert.equal(snapshot.level, 1);
  assert.equal(snapshot.puzzleId, 'easy-1');
  assert.equal(snapshot.puzzle, EASY_1.puzzle);
  assert.deepEqual(snapshot.board, game.board);
  assert.deepEqual(snapshot.notes, game.notes);
  assert.equal(snapshot.errors, 1);
  assert.equal(snapshot.hintsUsed, 1);
  assert.equal(snapshot.elapsedMs, 12_345);
  assert.equal(snapshot.updatedAt, new Date(1_700_000_012_345).toISOString());
  assert.deepEqual(snapshot.notes[B1], [2, 5]);

  snapshot.board[GIVEN_INDEX] = 0;
  snapshot.notes[B1].push(9);
  snapshot.notes.push([1, 2, 3]);
  assert.equal(game.board[GIVEN_INDEX], GIVENS[GIVEN_INDEX]);
  assert.deepEqual(game.notes[B1], [2, 5]);
  assert.equal(game.notes.length, 81);

  game.pause();
  clock.advance(60_000);
  const pausedSnapshot = game.toJSON();
  assert.equal(pausedSnapshot.elapsedMs, 12_345);
  assert.equal(pausedSnapshot.updatedAt, new Date(1_700_000_072_345).toISOString());
});

test('重新載入後可還原盤面、筆記、錯誤、提示與計時，且不計入離線時間', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });

  game.setPencilMode(true);
  game.select(B1);
  game.inputDigit(2);
  game.inputDigit(5);
  game.setPencilMode(false);
  game.select(B2);
  game.inputDigit(SOLUTION[B2]);
  game.select(B3);
  game.inputDigit(otherDigit(SOLUTION[B3]));
  game.hint();
  clock.advance(5_000);
  assert.equal(game.errors, 1);
  assert.equal(game.hintsUsed, 1);
  assert.deepEqual(game.notes[B1], [2, 5]);
  const saved = game.toJSON();
  assert.equal(saved.elapsedMs, 5_000);

  clock.advance(3_600_000);
  const restored = new SudokuGame({
    puzzle: EASY_1,
    now: clock.now,
    restore: saved,
    pencilMode: true,
  });
  assert.equal(restored.status, 'playing');
  assert.deepEqual(restored.board, saved.board);
  assert.deepEqual(restored.notes, saved.notes);
  assert.deepEqual(restored.notes[B1], [2, 5]);
  assert.equal(restored.board[B2], SOLUTION[B2]);
  assert.equal(restored.board[B3], SOLUTION[B3]);
  assert.equal(restored.errors, 1);
  assert.equal(restored.hintsUsed, 1);
  assert.equal(restored.selected, null);
  assert.equal(restored.pencilMode, true);
  assert.equal(restored.canUndo(), false);
  assert.equal(restored.canRedo(), false);
  assert.equal(restored.completedAt, null);
  assert.equal(restored.completion, null);
  assert.equal(restored.scoreDetail, null);
  assert.deepEqual(restored.undoStack, []);
  assert.deepEqual(restored.redoStack, []);
  assert.equal(restored.getElapsedMs(), 5_000);

  clock.advance(1_500);
  assert.equal(restored.getElapsedMs(), 6_500);
  assert.equal(
    restored.getScorePreview().score,
    calculateScore({ difficulty: 'easy', elapsedMs: 6_500, errors: 1, hints: 1 }).score,
  );

  restored.setPencilMode(false);
  restored.select(B4);
  const wrong = otherDigit(SOLUTION[B4]);
  const wrongResult = restored.inputDigit(wrong);
  assert.equal(wrongResult.isError, true);
  assert.equal(restored.errors, 2);
  restored.undo();
  assert.equal(restored.board[B4], 0);
  assert.equal(restored.errors, 2);

  const innerClock = createClock(2_000_000_000_000);
  const pausedGame = new SudokuGame({ puzzle: EASY_1, now: innerClock.now });
  innerClock.advance(4_000);
  pausedGame.pause();
  innerClock.advance(50_000);
  const pausedSave = pausedGame.toJSON();
  assert.equal(pausedSave.elapsedMs, 4_000);
  innerClock.advance(50_000);
  const restoredFromPaused = new SudokuGame({
    puzzle: EASY_1,
    now: innerClock.now,
    restore: pausedSave,
  });
  assert.equal(restoredFromPaused.status, 'playing');
  assert.equal(restoredFromPaused.getElapsedMs(), 4_000);
  innerClock.advance(1_000);
  assert.equal(restoredFromPaused.getElapsedMs(), 5_000);
});

test('還原時清理筆記：僅保留未填格的有效數字並去除重複', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });
  game.select(B2);
  game.inputDigit(SOLUTION[B2]);
  const saved = game.toJSON();

  const dirty = {
    ...saved,
    notes: Array.from({ length: 81 }, () => []),
  };
  dirty.notes[GIVEN_INDEX] = [1, 2, 3];
  dirty.notes[B2] = [4, 5];
  dirty.notes[B4] = [9, '2', 9, 0, 10, 'x', 1.5, 5, null];
  dirty.notes[B1] = 'not-an-array';
  dirty.errors = 2.9;
  dirty.hintsUsed = 1.7;
  dirty.elapsedMs = 100.6;

  const restored = new SudokuGame({ puzzle: EASY_1, now: clock.now, restore: dirty });
  assert.deepEqual(restored.notes[GIVEN_INDEX], []);
  assert.deepEqual(restored.notes[B2], []);
  assert.deepEqual(restored.notes[B1], []);
  assert.deepEqual(restored.notes[B4], [2, 5, 9]);
  assert.equal(restored.errors, 2);
  assert.equal(restored.hintsUsed, 1);
  assert.equal(restored.getElapsedMs(), 100.6);

  const noNotes = { ...saved, notes: 'broken' };
  const restoredWithoutNotes = new SudokuGame({
    puzzle: EASY_1,
    now: clock.now,
    restore: noNotes,
  });
  assert.ok(
    restoredWithoutNotes.notes.every((cellNotes) => Array.isArray(cellNotes) && cellNotes.length === 0),
  );

  const { puzzle, ...withoutPuzzle } = saved;
  assert.equal(typeof puzzle, 'string');
  const restoredWithoutPuzzleField = new SudokuGame({
    puzzle: EASY_1,
    now: clock.now,
    restore: withoutPuzzle,
  });
  assert.deepEqual(restoredWithoutPuzzleField.board, saved.board);
});

test('還原時拒絕格式錯誤、關卡不符、題目遭竄改、已完成或計數非法的存檔', () => {
  const clock = createClock(1_700_000_000_000);
  const { game } = makeGame({ clock });
  game.select(B1);
  game.inputDigit(SOLUTION[B1]);
  const valid = game.toJSON();

  const attempt = (restore) =>
    new SudokuGame({ puzzle: EASY_1, now: clock.now, restore });

  assert.throws(() => attempt('bad'), /還原/);
  assert.throws(() => attempt(5), /還原/);
  assert.throws(() => attempt([]), /還原/);
  assert.throws(() => attempt({ ...valid, difficulty: 'normal' }), /關卡/);
  assert.throws(() => attempt({ ...valid, level: 2 }), /關卡/);
  assert.throws(() => attempt({ ...valid, puzzle: '0'.repeat(81) }), /題目/);

  const modifiedGiven = [...valid.board];
  const originalGiven = modifiedGiven[GIVEN_INDEX];
  modifiedGiven[GIVEN_INDEX] = otherDigit(originalGiven);
  assert.throws(() => attempt({ ...valid, board: modifiedGiven }), /題目數字/);

  assert.throws(() => attempt({ ...valid, board: valid.board.slice(0, 80) }), /盤面/);
  assert.throws(() => attempt({ ...valid, board: null }), /盤面/);
  const nullValue = [...valid.board];
  nullValue[B2] = null;
  assert.throws(() => attempt({ ...valid, board: nullValue }), /盤面/);
  const stringValue = [...valid.board];
  stringValue[B2] = '1';
  assert.throws(() => attempt({ ...valid, board: stringValue }), /盤面/);
  const outOfRange = [...valid.board];
  outOfRange[B2] = 10;
  assert.throws(() => attempt({ ...valid, board: outOfRange }), /盤面/);

  assert.throws(() => attempt({ ...valid, board: [...SOLUTION] }), /已完成/);

  for (const field of ['errors', 'hintsUsed', 'elapsedMs']) {
    assert.throws(() => attempt({ ...valid, [field]: -1 }), /還原/);
    assert.throws(() => attempt({ ...valid, [field]: Number.NaN }), /還原/);
    assert.throws(() => attempt({ ...valid, [field]: Number.POSITIVE_INFINITY }), /還原/);
    assert.throws(() => attempt({ ...valid, [field]: 'abc' }), /還原/);
  }

  const restored = attempt(valid);
  assert.deepEqual(restored.board, valid.board);
});
