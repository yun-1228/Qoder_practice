import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOX_SIZE,
  CELL_COUNT,
  SIZE,
  UNITS,
  analyzePuzzle,
  arePeers,
  boxOf,
  cellName,
  colOf,
  countSolutions,
  emptyGrid,
  generateSolvedGrid,
  getCandidates,
  getPeers,
  gridToString,
  isPlacementValid,
  isValidGrid,
  parseGrid,
  rowOf,
  solveGrid,
  solveWithSingles,
} from '../js/sudoku.js';
import { getPuzzle } from '../data/puzzles.js';
import {
  CLASSIC_PUZZLE,
  CLASSIC_SOLUTION,
  createSeededRng,
} from './helpers.js';

test('基本常數與座標換算正確', () => {
  assert.equal(SIZE, 9);
  assert.equal(BOX_SIZE, 3);
  assert.equal(CELL_COUNT, 81);
  assert.equal(UNITS.length, 27);
  for (const unit of UNITS) {
    assert.equal(unit.length, 9);
    assert.equal(new Set(unit).size, 9);
  }

  assert.equal(rowOf(0), 0);
  assert.equal(colOf(0), 0);
  assert.equal(boxOf(0), 0);
  assert.equal(rowOf(80), 8);
  assert.equal(colOf(80), 8);
  assert.equal(boxOf(80), 8);
  assert.equal(rowOf(40), 4);
  assert.equal(colOf(40), 4);
  assert.equal(boxOf(40), 4);
  assert.equal(boxOf(21), 1);
  assert.equal(boxOf(60), 8);
  assert.equal(cellName(0), '第 1 列第 1 行');
  assert.equal(cellName(80), '第 9 列第 9 行');
  assert.equal(cellName(40), '第 5 列第 5 行');
});

test('peers 關係正確：每格 20 個 peers，且對稱、不包含自己', () => {
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const peers = getPeers(index);
    assert.equal(peers.length, 20);
    assert.equal(new Set(peers).size, 20);
    assert.ok(!peers.includes(index));
    for (const peer of peers) {
      assert.equal(arePeers(index, peer), true);
      assert.equal(arePeers(peer, index), true);
      assert.ok(
        rowOf(peer) === rowOf(index) ||
          colOf(peer) === colOf(index) ||
          boxOf(peer) === boxOf(index),
      );
    }
  }
  assert.equal(arePeers(0, 0), false);
  assert.equal(arePeers(0, 1), true);
  assert.equal(arePeers(0, 9), true);
  assert.equal(arePeers(0, 10), true);
  assert.equal(arePeers(0, 4), true);
  assert.equal(arePeers(0, 10), true);
  assert.equal(arePeers(0, 12), false);
  assert.equal(arePeers(0, 80), false);
});

test('parseGrid 與 gridToString 支援格式與錯誤處理', () => {
  const parsed = parseGrid(CLASSIC_PUZZLE);
  assert.equal(parsed.length, 81);
  assert.equal(parsed[0], 5);
  assert.equal(parsed[4], 7);
  assert.equal(parsed[2], 0);
  assert.equal(gridToString(parsed), CLASSIC_PUZZLE);

  const dotted = CLASSIC_PUZZLE.replaceAll('0', '.');
  assert.deepEqual(parseGrid(dotted), parsed);

  const dashed = CLASSIC_PUZZLE.replaceAll('0', '-');
  assert.deepEqual(parseGrid(dashed), parsed);

  const spaced = `${CLASSIC_PUZZLE.slice(0, 9)} ${CLASSIC_PUZZLE.slice(9)}`;
  assert.deepEqual(parseGrid(spaced), parsed);

  assert.throws(() => parseGrid('123'), /81/);
  assert.throws(() => parseGrid(`${CLASSIC_PUZZLE.slice(0, 80)}x`), /無效字元/);
  assert.throws(() => parseGrid(new Array(80).fill(0)), /81 格/);
  assert.throws(() => parseGrid([...new Array(80).fill(0), 10]), /無效/);
  assert.throws(() => parseGrid([...new Array(80).fill(0), -1]), /無效/);
  assert.throws(() => parseGrid([...new Array(80).fill(0), 1.5]), /無效/);
  assert.throws(() => parseGrid([...new Array(80).fill(0), '1']), /無效/);
  assert.deepEqual(parseGrid(emptyGrid()), new Array(81).fill(0));
});

test('isValidGrid 驗證列、行、宮格重複與格式', () => {
  assert.equal(isValidGrid(emptyGrid()), true);
  assert.equal(isValidGrid(CLASSIC_PUZZLE), true);
  assert.equal(isValidGrid(CLASSIC_SOLUTION), true);
  assert.equal(isValidGrid(CLASSIC_SOLUTION, { allowEmpty: false }), true);
  assert.equal(isValidGrid(CLASSIC_PUZZLE, { allowEmpty: false }), false);
  assert.equal(isValidGrid('bad'), false);
  assert.equal(isValidGrid(null), false);

  const rowDuplicate = parseGrid(CLASSIC_PUZZLE);
  rowDuplicate[2] = 5;
  assert.equal(isValidGrid(rowDuplicate), false);

  const colDuplicate = parseGrid(CLASSIC_PUZZLE);
  colDuplicate[18] = 5;
  assert.equal(isValidGrid(colDuplicate), false);

  const boxDuplicate = parseGrid(CLASSIC_PUZZLE);
  boxDuplicate[10] = 5;
  assert.equal(isValidGrid(boxDuplicate), false);

  const validRow = parseGrid(emptyGrid());
  validRow[0] = 1;
  validRow[1] = 2;
  validRow[30] = 1;
  assert.equal(isValidGrid(validRow), true);
  validRow[9] = 1;
  assert.equal(isValidGrid(validRow), false);
});

test('getCandidates 與 isPlacementValid 正確排除 peers 已使用數字', () => {
  const grid = parseGrid(CLASSIC_PUZZLE);
  assert.deepEqual(getCandidates(grid, 3), [2, 6]);
  assert.deepEqual(getCandidates(grid, 0), []);
  assert.deepEqual(getCandidates(grid, -1), []);
  assert.deepEqual(getCandidates(grid, 81), []);
  assert.deepEqual(getCandidates(emptyGrid(), 40), [1, 2, 3, 4, 5, 6, 7, 8, 9]);

  assert.equal(isPlacementValid(grid, 3, 2), true);
  assert.equal(isPlacementValid(grid, 3, 5), false);
  assert.equal(isPlacementValid(grid, 3, 0), false);
  assert.equal(isPlacementValid(grid, 3, 10), false);
  assert.equal(isPlacementValid(grid, -1, 1), false);
  assert.equal(isPlacementValid(grid, 3, 1.5), false);

  // c0r2（第 3 列第 1 行）在題目與列/行/宮格衝突檢查
  const emptyWithFour = emptyGrid();
  emptyWithFour[0] = 4;
  assert.equal(isPlacementValid(emptyWithFour, 1, 4), false);
  assert.equal(isPlacementValid(emptyWithFour, 9, 4), false);
  assert.equal(isPlacementValid(emptyWithFour, 10, 4), false);
  assert.equal(isPlacementValid(emptyWithFour, 12, 4), true);
  assert.equal(isPlacementValid(emptyWithFour, 4, 4), false);
});

test('solveGrid 可解出已知題目、完整盤面與空盤面', () => {
  const solution = solveGrid(CLASSIC_PUZZLE);
  assert.ok(solution);
  assert.equal(gridToString(solution), CLASSIC_SOLUTION);
  assert.equal(isValidGrid(solution, { allowEmpty: false }), true);

  assert.equal(gridToString(solveGrid(CLASSIC_SOLUTION)), CLASSIC_SOLUTION);
  assert.equal(solveGrid(CLASSIC_SOLUTION).length, 81);

  const fromEmpty = solveGrid(emptyGrid());
  assert.ok(fromEmpty);
  assert.equal(isValidGrid(fromEmpty, { allowEmpty: false }), true);

  const duplicate = parseGrid(CLASSIC_PUZZLE);
  duplicate[2] = 5;
  assert.equal(solveGrid(duplicate), null);

  assert.throws(
    () => solveGrid(emptyGrid().map((value, index) => (index === 0 ? 10 : value))),
    /無效/,
  );
});

test('countSolutions 正確區分唯一解、多解與無解', () => {
  assert.equal(countSolutions(CLASSIC_PUZZLE), 1);
  assert.equal(countSolutions(CLASSIC_PUZZLE, 5), 1);
  assert.equal(countSolutions(CLASSIC_SOLUTION), 1);
  assert.equal(countSolutions(emptyGrid()), 2);
  assert.equal(countSolutions(emptyGrid(), 7), 7);

  const duplicate = parseGrid(CLASSIC_PUZZLE);
  duplicate[2] = 5;
  assert.equal(countSolutions(duplicate), 0);

  // 移除部分題目線索後產生多解
  const loose = parseGrid(CLASSIC_PUZZLE);
  for (let index = 0; index < 20; index += 1) loose[index] = 0;
  const looseCount = countSolutions(loose, 2);
  assert.equal(looseCount, 2);

  assert.throws(() => countSolutions(CLASSIC_PUZZLE, 0), RangeError);
  assert.throws(() => countSolutions(CLASSIC_PUZZLE, 1.5), RangeError);
  assert.throws(() => countSolutions(`${CLASSIC_PUZZLE.slice(0, 80)}x`), /無效字元/);
});

test('solveWithSingles 僅用基本邏輯技巧解題', () => {
  const empty = solveWithSingles(emptyGrid());
  assert.equal(empty.solved, false);
  assert.equal(empty.invalid, false);
  assert.equal(empty.nakedSingles, 0);
  assert.equal(empty.hiddenSingles, 0);

  const duplicate = parseGrid(CLASSIC_PUZZLE);
  duplicate[2] = 5;
  const invalid = solveWithSingles(duplicate);
  assert.equal(invalid.invalid, true);
  assert.equal(invalid.solved, false);

  const easy = solveWithSingles(getPuzzle('easy', 1).puzzle);
  assert.equal(easy.invalid, false);
  assert.equal(easy.solved, true);
  assert.ok(easy.nakedSingles + easy.hiddenSingles > 0);
  assert.deepEqual(easy.grid, solveGrid(getPuzzle('easy', 1).puzzle));
  assert.equal(isValidGrid(easy.grid, { allowEmpty: false }), true);

  const master = solveWithSingles(getPuzzle('master', 1).puzzle);
  assert.equal(master.invalid, false);
  assert.equal(master.solved, false);

  const full = solveWithSingles(CLASSIC_SOLUTION);
  assert.equal(full.solved, true);
  assert.equal(full.invalid, false);
  assert.equal(full.nakedSingles, 0);
  assert.equal(full.hiddenSingles, 0);
});

test('analyzePuzzle 回傳統計數據並與solveWithSingles一致', () => {
  const easyPuzzle = getPuzzle('easy', 1).puzzle;
  const metrics = analyzePuzzle(easyPuzzle);
  assert.equal(metrics.clues + metrics.empties, 81);
  assert.equal(metrics.clues, parseGrid(easyPuzzle).filter((value) => value !== 0).length);
  assert.equal(metrics.solutionCount, 1);
  assert.equal(metrics.invalid, false);
  assert.equal(metrics.logicalOnly, true);
  assert.equal(metrics.singlesUsed, metrics.nakedSingles + metrics.hiddenSingles);
  assert.equal(metrics.guesses, metrics.decisionNodes);
  assert.equal(metrics.searchNodes, 0);

  const emptyMetrics = analyzePuzzle(emptyGrid());
  assert.equal(emptyMetrics.clues, 0);
  assert.equal(emptyMetrics.empties, 81);
  assert.equal(emptyMetrics.logicalOnly, false);
  assert.equal(emptyMetrics.solutionCount, 2);
  assert.ok(emptyMetrics.searchNodes > 0);
  assert.ok(emptyMetrics.decisionNodes > 0);
  assert.ok(emptyMetrics.maxDecisionDepth >= 1);

  const duplicate = parseGrid(CLASSIC_PUZZLE);
  duplicate[2] = 5;
  const invalidMetrics = analyzePuzzle(duplicate);
  assert.equal(invalidMetrics.invalid, true);
  assert.equal(invalidMetrics.solutionCount, 0);
  assert.equal(invalidMetrics.logicalOnly, false);
});

test('generateSolvedGrid 產生合法完整盤面且支援決定性亂數', () => {
  const first = generateSolvedGrid(createSeededRng(20261215));
  const second = generateSolvedGrid(createSeededRng(20261215));
  assert.deepEqual(first, second);
  assert.equal(isValidGrid(first, { allowEmpty: false }), true);
  assert.equal(countSolutions(first), 1);

  const random = generateSolvedGrid();
  assert.equal(isValidGrid(random, { allowEmpty: false }), true);

  const other = generateSolvedGrid(createSeededRng(999));
  assert.notDeepEqual(first, other);
});
