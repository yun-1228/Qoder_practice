import { getPuzzle } from '../data/puzzles.js';
import { SudokuGame } from './game.js';
import {
  formatTime,
  getDifficultyConfig,
  getNextTarget,
  isDifficulty,
} from './scoring.js';
import {
  clearAllRecords,
  getDifficultySuggestion,
  getRecommendedLevel,
  loadState,
  recordCompletion,
  saveState,
} from './storage.js';
import { cellName } from './sudoku.js';
import { UI } from './ui.js';

const ui = new UI();

let state = null;
let game = null;
let activeView = 'home';
let timerId = null;
let lastSavedSecond = -1;
let storageWarned = false;
let clearFlowActive = false;

// ---------------------------------------------------------------------------
// 儲存與計時
// ---------------------------------------------------------------------------

function warnStorage() {
  if (storageWarned) return;
  storageWarned = true;
  ui.toast(
    '無法寫入瀏覽器儲存空間，紀錄可能不會保留。請確認未使用無痕模式，或清除部分網站資料後再試。',
    'error',
  );
}

function persistState() {
  const ok = saveState(state);
  if (!ok) warnStorage();
  return ok;
}

function renderHome() {
  ui.renderHome({ records: state.records, currentGame: state.currentGame });
}

function saveCurrentGame() {
  if (!game || game.status === 'completed') return false;
  state.currentGame = game.toJSON();
  return persistState();
}

function stopTimer() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function startTimer() {
  stopTimer();
  if (!game || game.status !== 'playing') return;
  lastSavedSecond = Math.floor(game.getElapsedMs() / 1000);
  timerId = window.setInterval(tickTimer, 250);
}

function tickTimer() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const elapsed = game.getElapsedMs();
  ui.updateTimer(formatTime(elapsed));
  ui.updateScorePreview(game.getScorePreview());

  const second = Math.floor(elapsed / 1000);
  if (second !== lastSavedSecond) {
    lastSavedSecond = second;
    saveCurrentGame();
  }
}

function bindLifecycle() {
  document.addEventListener('keydown', handleKeydown);

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'hidden' &&
      activeView === 'game' &&
      game &&
      game.status === 'playing'
    ) {
      game.pause();
      stopTimer();
      saveCurrentGame();
      ui.renderGame(game);
    }
  });

  const flushSave = () => {
    if (activeView === 'game' && game && game.status !== 'completed') {
      saveCurrentGame();
    }
  };
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);

  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', () => {
        if (state.settings.theme === 'auto') ui.applyTheme('auto');
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 畫面切換與遊戲生命週期
// ---------------------------------------------------------------------------

function returnToHomeScreen() {
  stopTimer();
  game = null;
  activeView = 'home';
  renderHome();
  ui.showScreen('home');
  ui.focusHome();
}

function startNewGame(difficulty, level) {
  const entry = getPuzzle(difficulty, level);
  if (!entry) {
    ui.toast('找不到指定的關卡，請重新選擇。', 'error');
    return false;
  }

  let nextGame;
  try {
    nextGame = new SudokuGame({ puzzle: entry, pencilMode: state.settings.pencilMode });
  } catch (error) {
    console.error('建立遊戲失敗', error);
    ui.toast('無法開始關卡，請重新整理頁面後再試。', 'error');
    return false;
  }

  game = nextGame;
  activeView = 'game';
  state.currentGame = game.toJSON();
  persistState();
  ui.closeModal('program');
  ui.showScreen('game');
  ui.renderGame(game);
  startTimer();
  ui.focusBoard();
  return true;
}

function continueGame() {
  const saved = state.currentGame;
  if (!saved) {
    renderHome();
    ui.showScreen('home');
    return false;
  }

  const entry = getPuzzle(saved.difficulty, saved.level);
  if (!entry) {
    state.currentGame = null;
    persistState();
    renderHome();
    ui.showScreen('home');
    ui.toast('找不到未完成遊戲對應的關卡，已清除該存檔。', 'error');
    return false;
  }

  let nextGame;
  try {
    nextGame = new SudokuGame({
      puzzle: entry,
      restore: saved,
      pencilMode: state.settings.pencilMode,
    });
  } catch (error) {
    console.warn('還原遊戲失敗', error);
    state.currentGame = null;
    persistState();
    renderHome();
    ui.showScreen('home');
    ui.toast('未完成遊戲的存檔無法還原，已清除該存檔。', 'error');
    return false;
  }

  game = nextGame;
  activeView = 'game';
  state.currentGame = game.toJSON();
  persistState();
  ui.closeModal('program');
  ui.showScreen('game');
  ui.renderGame(game);
  startTimer();
  ui.focusBoard();
  return true;
}

async function requestStartLevel(difficulty, level) {
  const entry = getPuzzle(difficulty, level);
  if (!entry) {
    ui.toast('找不到指定的關卡，請重新選擇。', 'error');
    return false;
  }

  const current = state.currentGame;
  if (current && current.difficulty === difficulty && current.level === level) {
    return continueGame();
  }

  if (current) {
    const currentConfig = getDifficultyConfig(current.difficulty);
    const nextConfig = getDifficultyConfig(difficulty);
    const confirmed = await ui.confirm({
      title: '開始新遊戲？',
      message: `目前有一局未完成的「${currentConfig.label}・第 ${current.level} 關」。\n開始「${nextConfig.label}・第 ${level} 關」會覆蓋並清除原本的未完成進度。`,
      confirmText: '覆蓋並開始',
      cancelText: '取消',
      danger: true,
      icon: 'refresh',
    });
    if (!confirmed) return false;
  }

  return startNewGame(difficulty, level);
}

function handleStart() {
  const recommended = getRecommendedLevel(state.records);
  if (!recommended) {
    ui.toast('你已完成全部 50 關！可以從關卡選擇重新挑戰任一關。', 'success');
    openLevelSelect();
    return;
  }
  void requestStartLevel(recommended.difficulty, recommended.level);
}

function handleDifficultyStart(data) {
  const difficulty = data.difficulty;
  if (!isDifficulty(difficulty)) return;
  const current = state.currentGame;
  if (current && current.difficulty === difficulty) {
    void requestStartLevel(difficulty, current.level);
    return;
  }
  const suggestion = getDifficultySuggestion(state.records, difficulty);
  void requestStartLevel(difficulty, suggestion.level);
}

function handleHome() {
  if (!game) {
    returnToHomeScreen();
    return;
  }

  if (game.status === 'playing') {
    game.pause();
    stopTimer();
  }

  let saved = false;
  if (game.status === 'paused') {
    state.currentGame = game.toJSON();
    saved = persistState();
  }

  returnToHomeScreen();
  if (saved) ui.toast('已儲存進度，可從首頁「繼續遊戲」。', 'success');
}

function handleCompletion(completion) {
  if (!game || !completion) return;
  stopTimer();

  const { records, outcome } = recordCompletion(state.records, completion);
  state.records = records;
  state.currentGame = null;
  persistState();
  ui.renderGame(game);

  const view = {
    ...completion,
    breakdown: game.scoreDetail,
    outcome,
    nextTarget: getNextTarget(completion.difficulty, completion.level),
  };

  ui.openCompletion(view, {
    onNext: (target) => {
      if (target) startNewGame(target.difficulty, target.level);
    },
    onReplay: () => {
      startNewGame(completion.difficulty, completion.level);
    },
    onHome: () => {
      returnToHomeScreen();
    },
  });
}

// ---------------------------------------------------------------------------
// 遊戲操作
// ---------------------------------------------------------------------------

function handleCell(data) {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const index = Number(data.index);
  if (!Number.isInteger(index)) return;
  if (game.select(index)) ui.renderGame(game);
}

function handleDigit(data) {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const result = game.inputDigit(Number(data.digit));
  if (!result.changed) {
    if (result.reason === 'no-selection') ui.toast('請先選擇一個要填入數字的格子。');
    else if (result.reason === 'given') ui.toast('題目原有的數字不可修改。');
    else if (result.reason === 'filled') ui.toast('此格已有數字，請先清除後再使用筆記模式。');
    return;
  }

  if (result.mode === 'value' && result.completed) {
    handleCompletion(result.completion);
    return;
  }

  saveCurrentGame();
  ui.renderGame(game);

  if (result.mode === 'value' && result.isError) {
    ui.toast('數字不正確，錯誤次數 +1。', 'error');
    ui.flashCells([result.index], 'is-flashing', 700);
  }
}

function handleErase() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const result = game.clearSelected();
  if (!result.changed) {
    if (result.reason === 'no-selection') ui.toast('請先選擇一個要清除的格子。');
    else if (result.reason === 'given') ui.toast('題目原有的數字不可修改。');
    return;
  }
  saveCurrentGame();
  ui.renderGame(game);
}

function handleCheckErrors() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const wrong = game.checkErrors();
  if (wrong.length === 0) {
    ui.toast('目前沒有填錯的格子。', 'success');
    return;
  }
  ui.flashCells(wrong, 'is-flashing', 900);
  ui.toast(`找到 ${wrong.length} 個錯誤格，已為你標示。`, 'error');
}

function handleUndo() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const result = game.undo();
  if (!result.changed) {
    if (result.reason === 'empty') ui.toast('沒有可以復原的步驟。');
    return;
  }
  saveCurrentGame();
  ui.renderGame(game);
}

function handleRedo() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const result = game.redo();
  if (!result.changed) {
    if (result.reason === 'empty') ui.toast('沒有可以重做的步驟。');
    return;
  }
  saveCurrentGame();
  ui.renderGame(game);
}

function handleHint() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const result = game.hint();
  if (!result.applied) {
    if (result.reason === 'nothing-to-hint') ui.toast('盤面上沒有可以提示的格子。');
    return;
  }
  if (result.completed) {
    handleCompletion(result.completion);
    return;
  }
  saveCurrentGame();
  ui.renderGame(game);
  ui.flashCells([result.index], 'is-hinting', 760);
  ui.toast(
    `提示：${cellName(result.index)}填入 ${result.digit}（已使用提示 ${result.hintsUsed} 次）。`,
  );
}

function handlePencil() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  const enabled = game.setPencilMode(!game.pencilMode);
  state.settings.pencilMode = enabled;
  saveCurrentGame();
  ui.renderGame(game);
}

function handlePause() {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  if (!game.pause()) return;
  stopTimer();
  saveCurrentGame();
  ui.renderGame(game);
  ui.focusResume();
}

function handleResume() {
  if (activeView !== 'game' || !game || game.status !== 'paused') return;
  if (!game.resume()) return;
  ui.renderGame(game);
  startTimer();
  saveCurrentGame();
  ui.focusBoard();
}

async function handleRestart() {
  if (activeView !== 'game' || !game || game.status === 'completed') return;
  const { difficulty, level } = game;
  const config = getDifficultyConfig(difficulty);
  const wasPlaying = game.status === 'playing';

  if (wasPlaying) {
    game.pause();
    stopTimer();
    ui.renderGame(game);
  }

  const confirmed = await ui.confirm({
    title: '重新開始本關？',
    message: `將清除目前的盤面、筆記、計時、錯誤與提示次數，並重新開始「${config.label}・第 ${level} 關」。此操作無法復原。`,
    confirmText: '重新開始',
    cancelText: '繼續遊戲',
    danger: true,
    icon: 'refresh',
  });

  if (!confirmed) {
    if (wasPlaying && activeView === 'game' && game && game.status === 'paused') {
      game.resume();
      ui.renderGame(game);
      startTimer();
      saveCurrentGame();
      ui.focusBoard();
    }
    return;
  }

  startNewGame(difficulty, level);
}

function handleMoveSelection(deltaRow, deltaCol) {
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  if (game.moveSelection(deltaRow, deltaCol)) {
    ui.renderGame(game);
    ui.focusBoard();
  }
}

function handleKeydown(event) {
  if (ui.isModalOpen()) return;
  if (activeView !== 'game' || !game || game.status !== 'playing') return;
  if (event.altKey) return;

  const lowerKey = event.key.length === 1 ? event.key.toLowerCase() : event.key;

  if (event.ctrlKey || event.metaKey) {
    if (lowerKey === 'z') {
      event.preventDefault();
      if (event.shiftKey) handleRedo();
      else handleUndo();
    } else if (lowerKey === 'y') {
      event.preventDefault();
      handleRedo();
    }
    return;
  }

  if (event.repeat && !event.key.startsWith('Arrow')) return;

  if (event.key >= '1' && event.key <= '9') {
    event.preventDefault();
    handleDigit({ digit: event.key });
    return;
  }

  if (event.key === '0' || event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    handleErase();
    return;
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault();
    handleMoveSelection(-1, 0);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    handleMoveSelection(1, 0);
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    handleMoveSelection(0, -1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    handleMoveSelection(0, 1);
  } else if (lowerKey === 'n') {
    event.preventDefault();
    handlePencil();
  } else if (lowerKey === 'h') {
    event.preventDefault();
    handleHint();
  }
}

// ---------------------------------------------------------------------------
// 其他功能
// ---------------------------------------------------------------------------

function handleTheme() {
  const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  state.settings.theme = next;
  persistState();
  ui.applyTheme(next);
}

function openLevelSelect() {
  const recommended = getRecommendedLevel(state.records);
  const initialDifficulty = state.currentGame?.difficulty ?? recommended?.difficulty ?? 'easy';
  ui.openLevelSelect(state.records, state.currentGame, {
    initialDifficulty,
    onPick: (difficulty, level) => {
      void requestStartLevel(difficulty, level);
    },
  });
}

function openLeaderboard() {
  ui.openLeaderboard(state.records, {
    onClear: () => {
      void handleClearRecords();
    },
  });
}

async function handleClearRecords() {
  if (clearFlowActive) return;
  clearFlowActive = true;
  try {
    const first = await ui.confirm({
      title: '清除所有紀錄？',
      message:
        '這會刪除所有關卡的完成進度、最高分、最佳時間、最近完成紀錄，以及未完成的遊戲。\n主題與筆記模式等偏好設定會保留。',
      confirmText: '下一步',
      cancelText: '取消',
      danger: true,
      icon: 'trash',
    });
    if (!first) return;

    const second = await ui.confirm({
      title: '確定要永久清除嗎？',
      message:
        '請再次確認：清除後所有紀錄與未完成進度都無法復原，首頁統計也會歸零。',
      confirmText: '永久清除',
      cancelText: '保留紀錄',
      danger: true,
      icon: 'trash',
    });
    if (!second) return;

    stopTimer();
    game = null;
    activeView = 'home';
    state = clearAllRecords(state);
    const saved = persistState();
    renderHome();
    ui.showScreen('home');
    ui.focusHome();
    if (saved) ui.toast('所有紀錄與未完成進度已清除。', 'success');
  } finally {
    clearFlowActive = false;
  }
}

// ---------------------------------------------------------------------------
// 初始化
// ---------------------------------------------------------------------------

function init() {
  state = loadState();

  ui.setHandlers({
    start: () => handleStart(),
    continue: () => {
      continueGame();
    },
    theme: () => handleTheme(),
    'difficulty-start': (data) => handleDifficultyStart(data),
    levels: () => openLevelSelect(),
    leaderboard: () => openLeaderboard(),
    howto: () => ui.openHowTo(),
    'clear-records': () => {
      void handleClearRecords();
    },
    cell: (data) => handleCell(data),
    digit: (data) => handleDigit(data),
    pencil: () => handlePencil(),
    'check-errors': () => handleCheckErrors(),
    undo: () => handleUndo(),
    redo: () => handleRedo(),
    hint: () => handleHint(),
    erase: () => handleErase(),
    pause: () => handlePause(),
    resume: () => handleResume(),
    home: () => handleHome(),
    restart: () => {
      void handleRestart();
    },
  });

  ui.applyTheme(state.settings.theme);
  renderHome();
  ui.showScreen('home');
  bindLifecycle();
}

init();
