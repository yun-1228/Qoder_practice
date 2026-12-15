export const SIZE = 9;
export const BOX_SIZE = 3;
export const CELL_COUNT = 81;

const ALL_DIGITS_MASK = 0x1ff;

const ROW_OF = new Uint8Array(CELL_COUNT);
const COL_OF = new Uint8Array(CELL_COUNT);
const BOX_OF = new Uint8Array(CELL_COUNT);
const PEERS = Array.from({ length: CELL_COUNT }, () => []);

for (let index = 0; index < CELL_COUNT; index += 1) {
  const row = Math.floor(index / SIZE);
  const col = index % SIZE;
  const box = Math.floor(row / BOX_SIZE) * BOX_SIZE + Math.floor(col / BOX_SIZE);
  ROW_OF[index] = row;
  COL_OF[index] = col;
  BOX_OF[index] = box;
}

for (let index = 0; index < CELL_COUNT; index += 1) {
  const peerSet = new Set();
  for (let other = 0; other < CELL_COUNT; other += 1) {
    if (other === index) continue;
    if (
      ROW_OF[other] === ROW_OF[index] ||
      COL_OF[other] === COL_OF[index] ||
      BOX_OF[other] === BOX_OF[index]
    ) {
      peerSet.add(other);
    }
  }
  PEERS[index] = [...peerSet].sort((a, b) => a - b);
}

const DIGITS_OF_MASK = (() => {
  const table = Array.from({ length: 512 }, () => []);
  for (let mask = 1; mask < 512; mask += 1) {
    for (let digit = 1; digit <= 9; digit += 1) {
      if (mask & (1 << (digit - 1))) table[mask].push(digit);
    }
  }
  return table;
})();

const POPCOUNT = (() => {
  const table = new Uint8Array(512);
  for (let mask = 0; mask < 512; mask += 1) {
    table[mask] = DIGITS_OF_MASK[mask].length;
  }
  return table;
})();

const DIGIT_OF_BIT = (() => {
  const table = new Uint8Array(512);
  for (let digit = 1; digit <= 9; digit += 1) table[1 << (digit - 1)] = digit;
  return table;
})();

export const UNITS = (() => {
  const units = [];
  for (let row = 0; row < SIZE; row += 1) {
    units.push(Array.from({ length: SIZE }, (_, col) => row * SIZE + col));
  }
  for (let col = 0; col < SIZE; col += 1) {
    units.push(Array.from({ length: SIZE }, (_, row) => row * SIZE + col));
  }
  for (let boxRow = 0; boxRow < BOX_SIZE; boxRow += 1) {
    for (let boxCol = 0; boxCol < BOX_SIZE; boxCol += 1) {
      const unit = [];
      for (let r = 0; r < BOX_SIZE; r += 1) {
        for (let c = 0; c < BOX_SIZE; c += 1) {
          unit.push((boxRow * BOX_SIZE + r) * SIZE + boxCol * BOX_SIZE + c);
        }
      }
      units.push(unit);
    }
  }
  return units;
})();

export function rowOf(index) {
  return ROW_OF[index];
}

export function colOf(index) {
  return COL_OF[index];
}

export function boxOf(index) {
  return BOX_OF[index];
}

export function getPeers(index) {
  return PEERS[index];
}

export function arePeers(first, second) {
  return (
    first !== second &&
    (ROW_OF[first] === ROW_OF[second] ||
      COL_OF[first] === COL_OF[second] ||
      BOX_OF[first] === BOX_OF[second])
  );
}

export function cellName(index) {
  return `第 ${ROW_OF[index] + 1} 列第 ${COL_OF[index] + 1} 行`;
}

function toGridArray(input) {
  if (typeof input === 'string') {
    const compact = input.replace(/\s+/g, '');
    if (compact.length !== CELL_COUNT) {
      throw new Error(`數獨字串長度必須為 ${CELL_COUNT}`);
    }
    const grid = new Uint8Array(CELL_COUNT);
    for (let i = 0; i < CELL_COUNT; i += 1) {
      const char = compact[i];
      if (char === '.' || char === '0' || char === '-') {
        grid[i] = 0;
      } else if (char >= '1' && char <= '9') {
        grid[i] = char.charCodeAt(0) - 48;
      } else {
        throw new Error(`數獨字串含有無效字元：${char}`);
      }
    }
    return grid;
  }

  if (!input || typeof input.length !== 'number' || input.length !== CELL_COUNT) {
    throw new Error(`數獨盤面必須有 ${CELL_COUNT} 格`);
  }

  const grid = new Uint8Array(CELL_COUNT);
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const value = input[i];
    if (!Number.isInteger(value) || value < 0 || value > 9) {
      throw new Error(`第 ${i} 格的值無效：${value}`);
    }
    grid[i] = value;
  }
  return grid;
}

export function parseGrid(input) {
  return Array.from(toGridArray(input));
}

export function gridToString(input) {
  return toGridArray(input).join('');
}

export function emptyGrid() {
  return new Array(CELL_COUNT).fill(0);
}

export function getCandidates(input, index) {
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return [];
  const grid = toGridArray(input);
  if (grid[index] !== 0) return [];

  let used = 0;
  for (const peer of PEERS[index]) {
    const value = grid[peer];
    if (value !== 0) used |= 1 << (value - 1);
  }
  return [...DIGITS_OF_MASK[ALL_DIGITS_MASK & ~used]];
}

export function isPlacementValid(input, index, value) {
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return false;
  if (!Number.isInteger(value) || value < 1 || value > 9) return false;
  const grid = toGridArray(input);
  const bit = 1 << (value - 1);
  for (const peer of PEERS[index]) {
    const other = grid[peer];
    if (other !== 0 && (bit & (1 << (other - 1))) !== 0) return false;
  }
  return true;
}

function buildMasks(grid) {
  const rowMask = new Uint16Array(SIZE);
  const colMask = new Uint16Array(SIZE);
  const boxMask = new Uint16Array(SIZE);

  for (let index = 0; index < CELL_COUNT; index += 1) {
    const value = grid[index];
    if (value === 0) continue;
    const bit = 1 << (value - 1);
    const row = ROW_OF[index];
    const col = COL_OF[index];
    const box = BOX_OF[index];
    if ((rowMask[row] & bit) || (colMask[col] & bit) || (boxMask[box] & bit)) {
      return null;
    }
    rowMask[row] |= bit;
    colMask[col] |= bit;
    boxMask[box] |= bit;
  }

  return { rowMask, colMask, boxMask };
}

export function isValidGrid(input, { allowEmpty = true } = {}) {
  let grid;
  try {
    grid = toGridArray(input);
  } catch {
    return false;
  }
  if (!buildMasks(grid)) return false;
  if (!allowEmpty) {
    for (let i = 0; i < CELL_COUNT; i += 1) {
      if (grid[i] === 0) return false;
    }
  }
  return true;
}

function search(grid, masks, state, limit, depth) {
  let bestIndex = -1;
  let bestMask = 0;
  let bestCount = 10;

  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (grid[index] !== 0) continue;
    const mask =
      ALL_DIGITS_MASK &
      ~(masks.rowMask[ROW_OF[index]] | masks.colMask[COL_OF[index]] | masks.boxMask[BOX_OF[index]]);
    if (mask === 0) return false;
    const count = POPCOUNT[mask];
    if (count < bestCount) {
      bestCount = count;
      bestIndex = index;
      bestMask = mask;
      if (count === 1) break;
    }
  }

  if (bestIndex === -1) {
    state.solutions.push(Array.from(grid));
    return state.solutions.length >= limit;
  }

  const row = ROW_OF[bestIndex];
  const col = COL_OF[bestIndex];
  const box = BOX_OF[bestIndex];
  const isDecision = bestCount > 1;

  if (state.stats) {
    state.stats.nodes += 1;
    if (isDecision) {
      state.stats.decisionNodes += 1;
      state.stats.maxDecisionDepth = Math.max(state.stats.maxDecisionDepth, depth + 1);
    }
  }

  let remaining = bestMask;
  while (remaining !== 0) {
    const bit = remaining & -remaining;
    remaining ^= bit;
    const digit = DIGIT_OF_BIT[bit];

    grid[bestIndex] = digit;
    masks.rowMask[row] |= bit;
    masks.colMask[col] |= bit;
    masks.boxMask[box] |= bit;

    const shouldStop = search(
      grid,
      masks,
      state,
      limit,
      depth + (isDecision ? 1 : 0),
    );

    grid[bestIndex] = 0;
    masks.rowMask[row] ^= bit;
    masks.colMask[col] ^= bit;
    masks.boxMask[box] ^= bit;

    if (shouldStop) return true;
  }

  return false;
}

function runSearch(input, limit, collectStats = false) {
  const grid = toGridArray(input);
  const masks = buildMasks(grid);
  const stats = collectStats
    ? { nodes: 0, decisionNodes: 0, maxDecisionDepth: 0 }
    : null;

  if (!masks) {
    return {
      solutions: [],
      stats: stats ?? { nodes: 0, decisionNodes: 0, maxDecisionDepth: 0 },
    };
  }

  const state = { solutions: [], stats };
  search(grid, masks, state, limit, 0);
  return {
    solutions: state.solutions,
    stats: stats ?? { nodes: 0, decisionNodes: 0, maxDecisionDepth: 0 },
  };
}

export function solveGrid(input) {
  return runSearch(input, 1).solutions[0] ?? null;
}

export function countSolutions(input, limit = 2) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError('limit 必須是大於 0 的整數');
  }
  return runSearch(input, limit).solutions.length;
}

export function solveWithSingles(input) {
  const grid = toGridArray(input);
  const masks = buildMasks(grid);
  let nakedSingles = 0;
  let hiddenSingles = 0;

  if (!masks) {
    return {
      grid: Array.from(grid),
      solved: false,
      invalid: true,
      nakedSingles,
      hiddenSingles,
    };
  }

  const place = (index, digit) => {
    const bit = 1 << (digit - 1);
    grid[index] = digit;
    masks.rowMask[ROW_OF[index]] |= bit;
    masks.colMask[COL_OF[index]] |= bit;
    masks.boxMask[BOX_OF[index]] |= bit;
  };

  const candidateMask = (index) =>
    ALL_DIGITS_MASK &
    ~(masks.rowMask[ROW_OF[index]] | masks.colMask[COL_OF[index]] | masks.boxMask[BOX_OF[index]]);

  while (true) {
    let changed = false;
    let invalid = false;

    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (grid[index] !== 0) continue;
      const mask = candidateMask(index);
      const count = POPCOUNT[mask];
      if (count === 0) {
        invalid = true;
        break;
      }
      if (count === 1) {
        place(index, DIGIT_OF_BIT[mask]);
        nakedSingles += 1;
        changed = true;
      }
    }

    if (invalid) {
      return {
        grid: Array.from(grid),
        solved: false,
        invalid: true,
        nakedSingles,
        hiddenSingles,
      };
    }
    if (changed) continue;

    let hiddenPlaced = false;
    for (const unit of UNITS) {
      for (let digit = 1; digit <= 9 && !hiddenPlaced; digit += 1) {
        const bit = 1 << (digit - 1);
        let placed = false;
        for (const index of unit) {
          if (grid[index] === digit) {
            placed = true;
            break;
          }
        }
        if (placed) continue;

        let spot = -1;
        let spots = 0;
        for (const index of unit) {
          if (grid[index] === 0 && (candidateMask(index) & bit) !== 0) {
            spot = index;
            spots += 1;
            if (spots > 1) break;
          }
        }
        if (spots === 1) {
          place(spot, digit);
          hiddenSingles += 1;
          hiddenPlaced = true;
          changed = true;
        }
      }
      if (hiddenPlaced) break;
    }

    if (!changed) break;
  }

  let solved = true;
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (grid[index] === 0) {
      solved = false;
      break;
    }
  }

  return {
    grid: Array.from(grid),
    solved,
    invalid: false,
    nakedSingles,
    hiddenSingles,
  };
}

export function analyzePuzzle(input) {
  const grid = toGridArray(input);
  const clues = grid.reduce((total, value) => total + (value !== 0 ? 1 : 0), 0);
  const logical = solveWithSingles(grid);

  let searchStats = { nodes: 0, decisionNodes: 0, maxDecisionDepth: 0 };
  let solutionCount;

  if (logical.solved) {
    solutionCount = logical.invalid ? 0 : 1;
  } else if (logical.invalid) {
    solutionCount = 0;
  } else {
    const searched = runSearch(logical.grid, 2, true);
    searchStats = searched.stats;
    solutionCount = searched.solutions.length;
  }

  return {
    clues,
    empties: CELL_COUNT - clues,
    logicalOnly: logical.solved,
    invalid: logical.invalid,
    nakedSingles: logical.nakedSingles,
    hiddenSingles: logical.hiddenSingles,
    singlesUsed: logical.nakedSingles + logical.hiddenSingles,
    searchNodes: searchStats.nodes,
    decisionNodes: searchStats.decisionNodes,
    guesses: searchStats.decisionNodes,
    maxDecisionDepth: searchStats.maxDecisionDepth,
    solutionCount,
  };
}

function shuffled(items, rng) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function generateSolvedGrid(rng = Math.random) {
  const grid = new Uint8Array(CELL_COUNT);
  const rowMask = new Uint16Array(SIZE);
  const colMask = new Uint16Array(SIZE);
  const boxMask = new Uint16Array(SIZE);

  const fill = (position) => {
    if (position === CELL_COUNT) return true;
    const row = ROW_OF[position];
    const col = COL_OF[position];
    const box = BOX_OF[position];
    const mask = ALL_DIGITS_MASK & ~(rowMask[row] | colMask[col] | boxMask[box]);
    for (const digit of shuffled(DIGITS_OF_MASK[mask], rng)) {
      const bit = 1 << (digit - 1);
      grid[position] = digit;
      rowMask[row] |= bit;
      colMask[col] |= bit;
      boxMask[box] |= bit;
      if (fill(position + 1)) return true;
      grid[position] = 0;
      rowMask[row] ^= bit;
      colMask[col] ^= bit;
      boxMask[box] ^= bit;
    }
    return false;
  };

  fill(0);
  return Array.from(grid);
}
