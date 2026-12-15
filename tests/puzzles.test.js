import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PUZZLES,
  PUZZLES_BY_ID,
  PUZZLES_PER_DIFFICULTY,
  getPuzzle,
} from '../data/puzzles.js';
import { DIFFICULTY_ORDER } from '../js/scoring.js';
import {
  analyzePuzzle,
  gridToString,
  isValidGrid,
  parseGrid,
  solveGrid,
} from '../js/sudoku.js';

const TOTAL_LEVELS = PUZZLES_PER_DIFFICULTY * DIFFICULTY_ORDER.length;

const TIER_RULES = {
  easy: {
    minClues: 40,
    maxClues: 46,
    check: (m) => m.logicalOnly && m.hiddenSingles === 0,
  },
  normal: {
    minClues: 32,
    maxClues: 36,
    check: (m) => m.logicalOnly && m.hiddenSingles >= 5,
  },
  hard: {
    minClues: 28,
    maxClues: 32,
    check: (m) =>
      !m.logicalOnly &&
      m.decisionNodes >= 1 &&
      m.decisionNodes <= 4 &&
      m.maxDecisionDepth >= 1 &&
      m.maxDecisionDepth <= 2 &&
      m.searchNodes <= 120,
  },
  expert: {
    minClues: 25,
    maxClues: 29,
    check: (m) =>
      !m.logicalOnly &&
      m.decisionNodes >= 4 &&
      m.decisionNodes <= 20 &&
      m.maxDecisionDepth >= 3 &&
      m.maxDecisionDepth <= 4 &&
      m.searchNodes <= 300,
  },
  master: {
    minClues: 23,
    maxClues: 28,
    check: (m) =>
      !m.logicalOnly &&
      m.decisionNodes >= 10 &&
      m.decisionNodes <= 45 &&
      m.maxDecisionDepth >= 5 &&
      m.searchNodes <= 650,
  },
};

function average(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

const metricsByDifficulty = Object.fromEntries(
  DIFFICULTY_ORDER.map((difficulty) => [
    difficulty,
    PUZZLES.filter((entry) => entry.difficulty === difficulty).map((entry) => ({
      entry,
      metrics: analyzePuzzle(entry.puzzle),
      solution: solveGrid(entry.puzzle),
    })),
  ]),
);

test('題庫共有 50 關，每個難度 10 關且編號、id 唯一', () => {
  assert.equal(PUZZLES_PER_DIFFICULTY, 10);
  assert.equal(TOTAL_LEVELS, 50);
  assert.equal(PUZZLES.length, 50);

  const ids = new Set();
  for (const entry of PUZZLES) {
    assert.ok(DIFFICULTY_ORDER.includes(entry.difficulty));
    assert.ok(Number.isInteger(entry.level));
    assert.ok(entry.level >= 1 && entry.level <= 10);
    assert.equal(entry.id, `${entry.difficulty}-${entry.level}`);
    assert.ok(!ids.has(entry.id), `重複的 id：${entry.id}`);
    ids.add(entry.id);
  }

  for (const difficulty of DIFFICULTY_ORDER) {
    const group = PUZZLES.filter((entry) => entry.difficulty === difficulty);
    assert.equal(group.length, 10);
    assert.deepEqual(
      group.map((entry) => entry.level).sort((a, b) => a - b),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    );
  }
});

test('每道題目只包含題目字串，不洩漏解答', () => {
  for (const entry of PUZZLES) {
    assert.deepEqual(Object.keys(entry).sort(), ['difficulty', 'id', 'level', 'puzzle']);
    assert.equal(typeof entry.puzzle, 'string');
    assert.equal(entry.puzzle.length, 81);
    assert.match(entry.puzzle, /^[0-9]{81}$/);
    assert.ok(entry.puzzle.includes('0'));
    assert.equal('solution' in entry, false);
    assert.equal('answer' in entry, false);
  }
  assert.equal(Object.isFrozen(PUZZLES_BY_ID), true);
  assert.equal(Object.keys(PUZZLES_BY_ID).length, 50);
});

test('每道題目皆合法、唯一解，且解與題目線索一致', () => {
  for (const entry of PUZZLES) {
    const { metrics, solution } = metricsByDifficulty[entry.difficulty].find(
      (item) => item.entry.id === entry.id,
    );
    const grid = parseGrid(entry.puzzle);

    assert.equal(isValidGrid(entry.puzzle), true, `${entry.id} 題目格式或規則無效`);
    assert.equal(metrics.invalid, false, `${entry.id} 分析結果無效`);
    assert.equal(metrics.solutionCount, 1, `${entry.id} 不是唯一解`);
    assert.equal(metrics.clues, grid.filter((value) => value !== 0).length);
    assert.equal(metrics.empties, 81 - metrics.clues);

    assert.ok(solution, `${entry.id} 找不到解答`);
    assert.equal(solution.length, 81);
    assert.equal(isValidGrid(solution, { allowEmpty: false }), true);
    for (let index = 0; index < 81; index += 1) {
      if (grid[index] !== 0) {
        assert.equal(solution[index], grid[index], `${entry.id} 第 ${index} 格與題目不符`);
      }
    }
  }
});

test('各難度題目符合對應的線索數與解題複雜度門檻', () => {
  for (const difficulty of DIFFICULTY_ORDER) {
    const rules = TIER_RULES[difficulty];
    const group = metricsByDifficulty[difficulty];
    assert.equal(group.length, 10);

    for (const { entry, metrics } of group) {
      assert.ok(
        metrics.clues >= rules.minClues && metrics.clues <= rules.maxClues,
        `${entry.id} 線索數 ${metrics.clues} 不在 ${rules.minClues}–${rules.maxClues} 範圍`,
      );
      assert.equal(
        rules.check(metrics),
        true,
        `${entry.id} 未符合 ${difficulty} 的複雜度條件：${JSON.stringify(metrics)}`,
      );
      assert.equal(metrics.guesses, metrics.decisionNodes);
      assert.equal(metrics.singlesUsed, metrics.nakedSingles + metrics.hiddenSingles);
    }
  }
});

test('難度確實隨等級提升：線索遞減、決策深度與搜尋量遞增', () => {
  const stats = Object.fromEntries(
    DIFFICULTY_ORDER.map((difficulty) => {
      const metrics = metricsByDifficulty[difficulty].map((item) => item.metrics);
      return [
        difficulty,
        {
          avgClues: average(metrics.map((m) => m.clues)),
          avgHidden: average(metrics.map((m) => m.hiddenSingles)),
          avgDepth: average(metrics.map((m) => m.maxDecisionDepth)),
          avgDecisions: average(metrics.map((m) => m.decisionNodes)),
          avgNodes: average(metrics.map((m) => m.searchNodes)),
        },
      ];
    }),
  );

  assert.ok(stats.easy.avgClues > stats.normal.avgClues);
  assert.ok(stats.normal.avgClues > stats.hard.avgClues);
  assert.ok(stats.hard.avgClues > stats.expert.avgClues);
  assert.ok(stats.expert.avgClues > stats.master.avgClues);

  // 新手只靠 naked singles；普通需要更多 hidden singles
  assert.equal(stats.easy.avgHidden, 0);
  assert.ok(stats.normal.avgHidden >= 5);

  // 困難以上必須進行搜尋決策，且平均決策數與搜尋節點數逐級增加
  assert.ok(stats.hard.avgDecisions > 0);
  assert.ok(stats.expert.avgDecisions > stats.hard.avgDecisions);
  assert.ok(stats.master.avgDecisions > stats.expert.avgDecisions);

  assert.ok(stats.hard.avgDepth > 0);
  assert.ok(stats.expert.avgDepth > stats.hard.avgDepth);
  assert.ok(stats.master.avgDepth > stats.expert.avgDepth);

  assert.equal(stats.easy.avgNodes, 0);
  assert.equal(stats.normal.avgNodes, 0);
  assert.ok(stats.hard.avgNodes > 0);
  assert.ok(stats.expert.avgNodes > stats.hard.avgNodes);
  assert.ok(stats.master.avgNodes > stats.expert.avgNodes);
});

test('getPuzzle 依難度與關卡回傳正確題目，無效參數回傳 null', () => {
  for (const entry of PUZZLES) {
    assert.equal(getPuzzle(entry.difficulty, entry.level), entry);
    assert.equal(PUZZLES_BY_ID[entry.id], entry);
  }
  assert.equal(getPuzzle('easy', 0), null);
  assert.equal(getPuzzle('easy', 11), null);
  assert.equal(getPuzzle('unknown', 1), null);
});

test('重新求解的解答與分析結果皆為完整合法盤面', () => {
  for (const { entry, solution } of metricsByDifficulty.easy) {
    const solved = solveGrid(entry.puzzle);
    assert.equal(gridToString(solved), gridToString(solution));
    assert.equal(new Set(solved).size, 9);
    assert.equal(solved.filter((value) => value === 0).length, 0);
  }
});
