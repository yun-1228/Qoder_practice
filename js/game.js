import {
  CELL_COUNT,
  colOf,
  parseGrid,
  rowOf,
  solveGrid,
} from './sudoku.js';
import { calculateScore, isDifficulty } from './scoring.js';

const UNDO_LIMIT = 300;
const MAX_COUNTER = 1_000_000;

function isIntegerInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function normalizeBoard(input) {
  if (!input || typeof input.length !== 'number' || input.length !== CELL_COUNT) {
    throw new Error('盤面長度不正確');
  }
  const board = [];
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const value = input[index];
    if (!isIntegerInRange(value, 0, 9)) throw new Error('盤面含有無效數字');
    board.push(value);
  }
  return board;
}

export class SudokuGame {
  constructor({ puzzle, now = () => Date.now(), restore = null, pencilMode = false }) {
    if (!puzzle || !isDifficulty(puzzle.difficulty)) {
      throw new Error('無效的題目資料');
    }
    if (!isIntegerInRange(puzzle.level, 1, 1000)) {
      throw new Error('無效的關卡編號');
    }

    this.puzzleEntry = puzzle;
    this.id = puzzle.id ?? `${puzzle.difficulty}-${puzzle.level}`;
    this.difficulty = puzzle.difficulty;
    this.level = puzzle.level;
    this.givens = parseGrid(puzzle.puzzle);

    const solution = solveGrid(this.givens);
    if (!solution) throw new Error('題目無解，無法開始遊戲');

    this.solution = solution;
    this.now = now;
    this.board = [...this.givens];
    this.notes = Array.from({ length: CELL_COUNT }, () => []);
    this.errors = 0;
    this.hintsUsed = 0;
    this.selected = null;
    this.pencilMode = Boolean(pencilMode);
    this.undoStack = [];
    this.redoStack = [];
    this.status = 'playing';
    this.accumulatedMs = 0;
    this.runStartedAt = this.now();
    this.completedAt = null;
    this.completion = null;
    this.scoreDetail = null;

    if (restore) this._applyRestore(restore);
  }

  _applyRestore(saved) {
    if (!saved || typeof saved !== 'object') throw new Error('還原資料格式不正確');
    if (saved.difficulty !== this.difficulty || Number(saved.level) !== this.level) {
      throw new Error('還原資料與目前關卡不符');
    }
    if (saved.puzzle && saved.puzzle !== this.puzzleEntry.puzzle) {
      throw new Error('還原題目與題庫不一致');
    }

    const board = normalizeBoard(saved.board);
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (this.givens[index] !== 0 && board[index] !== this.givens[index]) {
        throw new Error('還原盤面修改了題目數字');
      }
    }

    let complete = true;
    let correct = true;
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (board[index] === 0) complete = false;
      if (board[index] !== this.solution[index]) correct = false;
    }
    if (complete && correct) throw new Error('已完成的盤面不能作為未完成遊戲還原');

    const notes = Array.from({ length: CELL_COUNT }, () => []);
    if (Array.isArray(saved.notes)) {
      for (let index = 0; index < CELL_COUNT; index += 1) {
        if (this.givens[index] !== 0 || board[index] !== 0) continue;
        const raw = saved.notes[index];
        if (!Array.isArray(raw)) continue;
        const digits = new Set();
        for (const value of raw) {
          const digit = Number(value);
          if (isIntegerInRange(digit, 1, 9)) digits.add(digit);
        }
        notes[index] = [...digits].sort((a, b) => a - b);
      }
    }

    const errors = Number(saved.errors ?? 0);
    const hintsUsed = Number(saved.hintsUsed ?? 0);
    const elapsedMs = Number(saved.elapsedMs ?? 0);
    if (!Number.isFinite(errors) || errors < 0) throw new Error('還原錯誤次數不正確');
    if (!Number.isFinite(hintsUsed) || hintsUsed < 0) throw new Error('還原提示次數不正確');
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new Error('還原計時資料不正確');

    this.board = board;
    this.notes = notes;
    this.errors = Math.min(MAX_COUNTER, Math.floor(errors));
    this.hintsUsed = Math.min(MAX_COUNTER, Math.floor(hintsUsed));
    this.accumulatedMs = elapsedMs;
    this.runStartedAt = this.now();
    this.status = 'playing';
    this.undoStack = [];
    this.redoStack = [];
    this.completedAt = null;
    this.completion = null;
    this.scoreDetail = null;
  }

  isGiven(index) {
    return this.givens[index] !== 0;
  }

  getElapsedMs() {
    if (this.status === 'playing' && this.runStartedAt !== null) {
      return this.accumulatedMs + Math.max(0, this.now() - this.runStartedAt);
    }
    return this.accumulatedMs;
  }

  _stopClock() {
    if (this.status === 'playing' && this.runStartedAt !== null) {
      this.accumulatedMs += Math.max(0, this.now() - this.runStartedAt);
    }
    this.runStartedAt = null;
  }

  pause() {
    if (this.status !== 'playing') return false;
    this._stopClock();
    this.status = 'paused';
    return true;
  }

  resume() {
    if (this.status !== 'paused') return false;
    this.runStartedAt = this.now();
    this.status = 'playing';
    return true;
  }

  setPencilMode(enabled) {
    this.pencilMode = Boolean(enabled);
    return this.pencilMode;
  }

  select(index) {
    if (this.status !== 'playing') return false;
    if (!isIntegerInRange(index, 0, CELL_COUNT - 1)) return false;
    this.selected = index;
    return true;
  }

  moveSelection(deltaRow, deltaCol) {
    if (this.status !== 'playing') return false;
    if (this.selected === null) {
      this.selected = 0;
      return true;
    }
    const row = Math.min(8, Math.max(0, rowOf(this.selected) + deltaRow));
    const col = Math.min(8, Math.max(0, colOf(this.selected) + deltaCol));
    this.selected = row * 9 + col;
    return true;
  }

  _snapshot() {
    return {
      board: [...this.board],
      notes: this.notes.map((cellNotes) => [...cellNotes]),
    };
  }

  _restoreSnapshot(snapshot) {
    this.board = [...snapshot.board];
    this.notes = snapshot.notes.map((cellNotes) => [...cellNotes]);
  }

  _pushUndo() {
    this.undoStack.push(this._snapshot());
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  canUndo() {
    return this.status === 'playing' && this.undoStack.length > 0;
  }

  canRedo() {
    return this.status === 'playing' && this.redoStack.length > 0;
  }

  _checkSolved() {
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (this.board[index] !== this.solution[index]) return false;
    }
    return true;
  }

  _finish() {
    this._stopClock();
    this.status = 'completed';
    const timestamp = this.now();
    this.completedAt = new Date(timestamp).toISOString();
    this.scoreDetail = calculateScore({
      difficulty: this.difficulty,
      elapsedMs: this.accumulatedMs,
      errors: this.errors,
      hints: this.hintsUsed,
    });
    this.completion = {
      difficulty: this.difficulty,
      level: this.level,
      score: this.scoreDetail.score,
      timeMs: this.accumulatedMs,
      errors: this.errors,
      hints: this.hintsUsed,
      date: this.completedAt,
    };
    return this.completion;
  }

  inputDigit(digit) {
    if (!Number.isInteger(digit) || digit < 1 || digit > 9) {
      return { changed: false, reason: 'invalid-digit' };
    }
    if (this.status !== 'playing') {
      return { changed: false, reason: 'not-playing' };
    }
    if (this.selected === null) {
      return { changed: false, reason: 'no-selection' };
    }

    const index = this.selected;
    if (this.isGiven(index)) {
      return { changed: false, reason: 'given' };
    }

    if (this.pencilMode) {
      if (this.board[index] !== 0) {
        return { changed: false, reason: 'filled' };
      }
      this._pushUndo();
      const existing = this.notes[index];
      const hasDigit = existing.includes(digit);
      this.notes[index] = hasDigit
        ? existing.filter((value) => value !== digit)
        : [...existing, digit].sort((a, b) => a - b);
      return {
        changed: true,
        mode: 'note',
        index,
        digit,
        added: !hasDigit,
        completed: false,
      };
    }

    if (this.board[index] === digit) {
      return { changed: false, reason: 'same-value' };
    }

    this._pushUndo();
    const isError = digit !== this.solution[index];
    this.board[index] = digit;
    this.notes[index] = [];
    if (isError) this.errors += 1;

    let completion = null;
    if (!isError && this._checkSolved()) completion = this._finish();

    return {
      changed: true,
      mode: 'value',
      index,
      digit,
      isError,
      errors: this.errors,
      completed: Boolean(completion),
      completion,
    };
  }

  clearSelected() {
    if (this.status !== 'playing') {
      return { changed: false, reason: 'not-playing' };
    }
    if (this.selected === null) {
      return { changed: false, reason: 'no-selection' };
    }
    const index = this.selected;
    if (this.isGiven(index)) {
      return { changed: false, reason: 'given' };
    }
    if (this.board[index] === 0 && this.notes[index].length === 0) {
      return { changed: false, reason: 'empty' };
    }

    this._pushUndo();
    this.board[index] = 0;
    this.notes[index] = [];
    return { changed: true, index, completed: false };
  }

  hint() {
    if (this.status !== 'playing') {
      return { applied: false, reason: 'not-playing' };
    }

    let target = -1;
    if (
      this.selected !== null &&
      !this.isGiven(this.selected) &&
      this.board[this.selected] !== this.solution[this.selected]
    ) {
      target = this.selected;
    } else {
      for (let index = 0; index < CELL_COUNT; index += 1) {
        if (this.board[index] !== this.solution[index]) {
          target = index;
          break;
        }
      }
    }

    if (target === -1) {
      return { applied: false, reason: 'nothing-to-hint' };
    }

    this._pushUndo();
    const digit = this.solution[target];
    this.board[target] = digit;
    this.notes[target] = [];
    this.hintsUsed += 1;
    this.selected = target;

    let completion = null;
    if (this._checkSolved()) completion = this._finish();

    return {
      applied: true,
      index: target,
      digit,
      hintsUsed: this.hintsUsed,
      completed: Boolean(completion),
      completion,
    };
  }

  checkErrors() {
    const wrong = [];
    for (let index = 0; index < CELL_COUNT; index += 1) {
      if (
        this.board[index] !== 0 &&
        !this.isGiven(index) &&
        this.board[index] !== this.solution[index]
      ) {
        wrong.push(index);
      }
    }
    return wrong;
  }

  isWrong(index) {
    return this.board[index] !== 0 && this.board[index] !== this.solution[index];
  }

  getDigitCounts() {
    const counts = new Array(10).fill(0);
    for (const value of this.board) {
      if (value >= 1 && value <= 9) counts[value] += 1;
    }
    return counts;
  }

  undo() {
    if (this.status !== 'playing') return { changed: false, reason: 'not-playing' };
    if (this.undoStack.length === 0) return { changed: false, reason: 'empty' };

    this.redoStack.push(this._snapshot());
    if (this.redoStack.length > UNDO_LIMIT) this.redoStack.shift();
    const previous = this.undoStack.pop();
    this._restoreSnapshot(previous);

    return {
      changed: true,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
    };
  }

  redo() {
    if (this.status !== 'playing') return { changed: false, reason: 'not-playing' };
    if (this.redoStack.length === 0) return { changed: false, reason: 'empty' };

    this.undoStack.push(this._snapshot());
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    const next = this.redoStack.pop();
    this._restoreSnapshot(next);

    return {
      changed: true,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
    };
  }

  getScorePreview() {
    return calculateScore({
      difficulty: this.difficulty,
      elapsedMs: this.getElapsedMs(),
      errors: this.errors,
      hints: this.hintsUsed,
    });
  }

  toJSON() {
    return {
      difficulty: this.difficulty,
      level: this.level,
      puzzleId: this.id,
      puzzle: this.puzzleEntry.puzzle,
      board: [...this.board],
      notes: this.notes.map((cellNotes) => [...cellNotes]),
      errors: this.errors,
      hintsUsed: this.hintsUsed,
      elapsedMs: Math.round(this.getElapsedMs()),
      updatedAt: new Date(this.now()).toISOString(),
    };
  }
}
