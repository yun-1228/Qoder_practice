import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  analyzePuzzle,
  countSolutions,
  generateSolvedGrid,
  isValidGrid,
  solveGrid,
} from '../js/sudoku.js';

const LEVELS_PER_DIFFICULTY = 10;
const BASE_SEED = 20261215;
const MAX_ATTEMPTS_PER_LEVEL = 12000;

const TIER_RULES = {
  easy: {
    targetClues: 42,
    accept: (m) =>
      m.logicalOnly &&
      m.hiddenSingles === 0 &&
      m.clues >= 40 &&
      m.clues <= 46,
    compare: (a, b) =>
      b.metrics.clues - a.metrics.clues ||
      a.metrics.singlesUsed - b.metrics.singlesUsed,
  },
  normal: {
    targetClues: 34,
    accept: (m) =>
      m.logicalOnly &&
      m.hiddenSingles >= 5 &&
      m.clues >= 32 &&
      m.clues <= 36,
    compare: (a, b) =>
      a.metrics.hiddenSingles - b.metrics.hiddenSingles ||
      b.metrics.clues - a.metrics.clues,
  },
  hard: {
    targetClues: 30,
    accept: (m) =>
      !m.logicalOnly &&
      m.maxDecisionDepth >= 1 &&
      m.maxDecisionDepth <= 2 &&
      m.decisionNodes <= 4 &&
      m.searchNodes <= 120 &&
      m.clues >= 28 &&
      m.clues <= 32,
    compare: (a, b) =>
      a.metrics.maxDecisionDepth - b.metrics.maxDecisionDepth ||
      a.metrics.decisionNodes - b.metrics.decisionNodes ||
      a.metrics.searchNodes - b.metrics.searchNodes,
  },
  expert: {
    targetClues: 27,
    accept: (m) =>
      !m.logicalOnly &&
      m.maxDecisionDepth >= 3 &&
      m.maxDecisionDepth <= 4 &&
      m.decisionNodes >= 4 &&
      m.decisionNodes <= 20 &&
      m.searchNodes <= 300 &&
      m.clues >= 25 &&
      m.clues <= 29,
    compare: (a, b) =>
      a.metrics.maxDecisionDepth - b.metrics.maxDecisionDepth ||
      a.metrics.decisionNodes - b.metrics.decisionNodes ||
      a.metrics.searchNodes - b.metrics.searchNodes,
  },
  master: {
    targetClues: 25,
    accept: (m) =>
      !m.logicalOnly &&
      m.maxDecisionDepth >= 5 &&
      m.decisionNodes >= 10 &&
      m.decisionNodes <= 45 &&
      m.searchNodes <= 650 &&
      m.clues >= 23 &&
      m.clues <= 28,
    compare: (a, b) =>
      a.metrics.maxDecisionDepth - b.metrics.maxDecisionDepth ||
      a.metrics.decisionNodes - b.metrics.decisionNodes ||
      a.metrics.searchNodes - b.metrics.searchNodes,
  },
};

const DIFFICULTY_ORDER = ['easy', 'normal', 'hard', 'expert', 'master'];

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function digPuzzle(solution, targetClues, rng) {
  const grid = [...solution];
  let clues = 81;

  for (const index of shuffle([...Array(81).keys()], rng)) {
    if (clues <= targetClues) break;
    const saved = grid[index];
    grid[index] = 0;
    if (countSolutions(grid, 2) === 1) {
      clues -= 1;
    } else {
      grid[index] = saved;
    }
  }

  return grid.join('');
}

function verifyPuzzle(puzzleString) {
  if (!isValidGrid(puzzleString)) return false;
  const solution = solveGrid(puzzleString);
  if (!solution) return false;
  return countSolutions(puzzleString, 2) === 1;
}

function generateTier(difficulty, tierIndex) {
  const rules = TIER_RULES[difficulty];
  const found = [];
  let attempts = 0;

  for (let level = 1; level <= LEVELS_PER_DIFFICULTY; level += 1) {
    const rng = mulberry32(BASE_SEED + tierIndex * 100003 + level * 7919);
    let accepted = null;
    let levelAttempts = 0;

    while (!accepted && attempts < MAX_ATTEMPTS_PER_LEVEL) {
      attempts += 1;
      levelAttempts += 1;
      const solution = generateSolvedGrid(rng);
      const puzzle = digPuzzle(solution, rules.targetClues, rng);
      const metrics = analyzePuzzle(puzzle);

      if (
        metrics.solutionCount === 1 &&
        rules.accept(metrics) &&
        verifyPuzzle(puzzle)
      ) {
        accepted = { puzzle, metrics, levelAttempts };
      }
    }

    if (!accepted) {
      throw new Error(
        `無法在 ${attempts} 次嘗試內產生 ${difficulty} 第 ${level} 關`,
      );
    }

    found.push(accepted);
  }

  found.sort(rules.compare);

  return {
    puzzles: found.map((item, index) => ({
      id: `${difficulty}-${index + 1}`,
      difficulty,
      level: index + 1,
      puzzle: item.puzzle,
      metrics: item.metrics,
    })),
    attempts,
    averageAttemptsPerLevel: attempts / LEVELS_PER_DIFFICULTY,
  };
}

function summarize(difficulty, puzzles) {
  const avg = (selector) =>
    puzzles.reduce((sum, item) => sum + selector(item.metrics), 0) /
    puzzles.length;
  return {
    difficulty,
    clues: `${Math.min(...puzzles.map((p) => p.metrics.clues))}-${Math.max(
      ...puzzles.map((p) => p.metrics.clues),
    )}`,
    avgClues: avg((m) => m.clues).toFixed(1),
    logicalOnly: puzzles.filter((p) => p.metrics.logicalOnly).length,
    avgHiddenSingles: avg((m) => m.hiddenSingles).toFixed(1),
    avgDecisionNodes: avg((m) => m.decisionNodes).toFixed(1),
    avgDepth: avg((m) => m.maxDecisionDepth).toFixed(1),
    depthRange: `${Math.min(
      ...puzzles.map((p) => p.metrics.maxDecisionDepth),
    )}-${Math.max(...puzzles.map((p) => p.metrics.maxDecisionDepth))}`,
  };
}

async function main() {
  const startedAt = performance.now();
  const all = [];
  const summaries = [];

  for (let tierIndex = 0; tierIndex < DIFFICULTY_ORDER.length; tierIndex += 1) {
    const difficulty = DIFFICULTY_ORDER[tierIndex];
    const result = generateTier(difficulty, tierIndex);
    all.push(...result.puzzles);
    summaries.push({
      ...summarize(difficulty, result.puzzles),
      attempts: result.attempts,
      avgAttempts: result.averageAttemptsPerLevel.toFixed(1),
    });
  }

  const outputPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../data/puzzles.js',
  );

  const lines = [];
  lines.push('// 此檔案由 scripts/generate-puzzles.mjs 自動產生，請勿手動編輯。');
  lines.push('// 題庫只包含題目（0 代表空白格），不含解答；解答由求解器即時計算。');
  lines.push('');
  lines.push('export const PUZZLES_PER_DIFFICULTY = 10;');
  lines.push('');
  lines.push('export const PUZZLES = [');
  let currentDifficulty = null;
  for (const item of all) {
    if (item.difficulty !== currentDifficulty) {
      if (currentDifficulty !== null) lines.push('');
      lines.push(`  // ${item.difficulty}`);
      currentDifficulty = item.difficulty;
    }
    lines.push('  {');
    lines.push(`    id: '${item.id}',`);
    lines.push(`    difficulty: '${item.difficulty}',`);
    lines.push(`    level: ${item.level},`);
    lines.push(`    puzzle: '${item.puzzle}',`);
    lines.push('  },');
  }
  lines.push('];');
  lines.push('');
  lines.push('export const PUZZLES_BY_ID = Object.freeze(');
  lines.push('  Object.fromEntries(PUZZLES.map((item) => [item.id, item])),');
  lines.push(');');
  lines.push('');
  lines.push('export function getPuzzle(difficulty, level) {');
  lines.push('  return PUZZLES_BY_ID[`${difficulty}-${level}`] ?? null;');
  lines.push('}');
  lines.push('');

  await writeFile(outputPath, lines.join('\n'), 'utf8');

  console.log(`已產生 ${all.length} 道題目 → ${outputPath}`);
  console.table(summaries);
  console.log(`總花費時間：${((performance.now() - startedAt) / 1000).toFixed(2)} 秒`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
