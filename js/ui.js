import {
  DIFFICULTY_ORDER,
  formatTime,
  getDifficultyConfig,
  isDifficulty,
} from './scoring.js';
import {
  MAX_RECENT_RECORDS,
  TOTAL_LEVELS,
  getBestTimeLeaderboard,
  getDifficultyLeaderboard,
  getDifficultySuggestion,
  getLevelLeaderboard,
  getRecentRecords,
  getRecommendedLevel,
  getRecordsSummary,
  normalizeRecords,
} from './storage.js';
import { arePeers, cellName } from './sudoku.js';

const DIFFICULTY_DESCRIPTIONS = Object.freeze({
  easy: '輕鬆暖身，熟悉規則與解題節奏。',
  normal: '需要更細心觀察的經典挑戰。',
  hard: '開始需要推理與試探的進階盤面。',
  expert: '多層次推理，考驗耐心與判斷力。',
  master: '給數獨高手的終極試煉。',
});

const ALLOWED_ICONS = new Set([
  'sun',
  'moon',
  'play',
  'continue',
  'grid',
  'trophy',
  'help',
  'pencil',
  'undo',
  'redo',
  'bulb',
  'eraser',
  'pause',
  'home',
  'close',
  'lock',
  'check',
  'clock',
  'arrow-right',
  'star',
  'refresh',
  'trash',
]);

const CONFETTI_COLORS = ['#6675ff', '#8b5cf6', '#f4b63f', '#2ec4a6', '#ff7a90', '#56a8ff'];

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatNumber(value) {
  const numeric = Number(value);
  return (Number.isFinite(numeric) ? Math.round(numeric) : 0).toLocaleString('zh-TW');
}

function formatDate(isoString) {
  const date = new Date(isoString);
  if (!Number.isFinite(date.getTime())) return '—';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function iconHtml(name, className = 'icon') {
  const safeName = ALLOWED_ICONS.has(name) ? name : 'help';
  return `<svg class="${className}" aria-hidden="true"><use href="#icon-${safeName}"></use></svg>`;
}

function difficultyBadge(difficulty) {
  const config = getDifficultyConfig(difficulty);
  return `<span class="badge badge--${difficulty}">${escapeHtml(config.label)}</span>`;
}

function progressTrack(percent) {
  const safePercent = Math.min(100, Math.max(0, Math.round(percent)));
  return `<div class="progress-track progress-track--thin" aria-hidden="true"><span class="progress-fill" style="width:${safePercent}%"></span></div>`;
}

export class UI {
  constructor() {
    this.handlers = {};
    this.cells = [];
    this.numButtons = [];
    this.currentModal = null;
    this.flashTimers = new Map();
    this.toastToken = 0;
    this.toastTimer = null;

    this._cacheElements();
    this._buildBoard();
    this._buildNumpad();
    this._bindGlobalEvents();
  }

  setHandlers(handlers) {
    this.handlers = handlers ?? {};
  }

  _cacheElements() {
    const byId = (id) => {
      const element = document.getElementById(id);
      if (!element) throw new Error(`找不到頁面元素 #${id}`);
      return element;
    };

    this.el = {
      themeToggle: byId('themeToggle'),
      themeToggleIcon: byId('themeToggleIcon'),
      themeColorMeta: byId('themeColorMeta'),
      homeScreen: byId('homeScreen'),
      btnStart: byId('btnStart'),
      btnContinue: byId('btnContinue'),
      continueInfo: byId('continueInfo'),
      homeTotalScore: byId('homeTotalScore'),
      homeCompletedCount: byId('homeCompletedCount'),
      homeTotalLevels: byId('homeTotalLevels'),
      homeProgressBar: byId('homeProgressBar'),
      homeHighestSingle: byId('homeHighestSingle'),
      homeFastestTime: byId('homeFastestTime'),
      difficultyCards: byId('difficultyCards'),
      gameScreen: byId('gameScreen'),
      gameDifficultyBadge: byId('gameDifficultyBadge'),
      gameTitle: byId('gameTitle'),
      gameDifficultyEn: byId('gameDifficultyEn'),
      scoreDisplay: byId('scoreDisplay'),
      timerDisplay: byId('timerDisplay'),
      errorsDisplay: byId('errorsDisplay'),
      errorsCard: byId('errorsCard'),
      gameProgressText: byId('gameProgressText'),
      gameProgressBar: byId('gameProgressBar'),
      pencilModeBadge: byId('pencilModeBadge'),
      btnRestart: byId('btnRestart'),
      boardShell: byId('boardShell'),
      board: byId('board'),
      pauseOverlay: byId('pauseOverlay'),
      btnResume: byId('btnResume'),
      numpad: byId('numpad'),
      btnPencil: byId('btnPencil'),
      btnUndo: byId('btnUndo'),
      btnRedo: byId('btnRedo'),
      btnHint: byId('btnHint'),
      btnErase: byId('btnErase'),
      btnPause: byId('btnPause'),
      btnHome: byId('btnHome'),
      modalRoot: byId('modalRoot'),
      modalBackdrop: byId('modalBackdrop'),
      modalPanel: byId('modalPanel'),
      modalClose: byId('modalClose'),
      modalContent: byId('modalContent'),
      toast: byId('toast'),
    };
  }

  _buildBoard() {
    const fragment = document.createDocumentFragment();

    for (let index = 0; index < 81; index += 1) {
      const row = Math.floor(index / 9);
      const col = index % 9;
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.action = 'cell';
      cell.dataset.index = String(index);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-selected', 'false');
      if (col === 2 || col === 5) cell.classList.add('box-right');
      if (row === 2 || row === 5) cell.classList.add('box-bottom');

      const valueEl = document.createElement('span');
      valueEl.className = 'cell-value';

      const notesEl = document.createElement('span');
      notesEl.className = 'notes';
      notesEl.setAttribute('aria-hidden', 'true');
      const noteEls = [];
      for (let digit = 1; digit <= 9; digit += 1) {
        const noteEl = document.createElement('span');
        noteEl.className = 'note';
        noteEl.dataset.digit = String(digit);
        notesEl.appendChild(noteEl);
        noteEls.push(noteEl);
      }

      cell.append(valueEl, notesEl);
      fragment.appendChild(cell);
      this.cells.push({ el: cell, valueEl, notesEl, noteEls });
    }

    this.el.board.appendChild(fragment);
  }

  _buildNumpad() {
    for (let digit = 1; digit <= 9; digit += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'num-btn';
      button.dataset.action = 'digit';
      button.dataset.digit = String(digit);
      button.setAttribute('aria-label', `輸入數字 ${digit}`);

      const digitEl = document.createElement('span');
      digitEl.className = 'num-digit';
      digitEl.textContent = String(digit);

      const remainingEl = document.createElement('span');
      remainingEl.className = 'num-remaining';
      remainingEl.setAttribute('aria-hidden', 'true');

      button.append(digitEl, remainingEl);
      this.el.numpad.appendChild(button);
      this.numButtons.push({ button, remainingEl });
    }
  }

  _bindGlobalEvents() {
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
      if (!target) return;
      if (this.currentModal && this.el.modalRoot.contains(target)) return;
      if (target.disabled) return;

      const action = target.dataset.action;
      const handler = this.handlers[action];
      if (typeof handler === 'function') {
        event.preventDefault();
        handler(target.dataset, event);
      }
    });

    this.el.modalClose.addEventListener('click', () => this._dismissModal());
    this.el.modalBackdrop.addEventListener('click', () => this._dismissModal());

    document.addEventListener('keydown', (event) => {
      if (!this.currentModal) return;

      if (event.key === 'Escape') {
        if (this.currentModal.dismissible) {
          event.preventDefault();
          this.closeModal('dismiss');
        }
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = [
        ...this.el.modalPanel.querySelectorAll(
          'button:not([disabled]):not([hidden]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => element.offsetParent !== null && !element.hidden);

      if (focusable.length === 0) {
        event.preventDefault();
        this.el.modalPanel.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || !this.el.modalPanel.contains(active)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    });
  }

  applyTheme(theme) {
    const prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolved = theme === 'dark' || (theme === 'auto' && prefersDark) ? 'dark' : 'light';
    const isDark = resolved === 'dark';

    document.documentElement.dataset.theme = resolved;
    const use = this.el.themeToggleIcon.querySelector('use');
    if (use) use.setAttribute('href', isDark ? '#icon-sun' : '#icon-moon');

    const label = isDark ? '切換為亮色模式' : '切換為深色模式';
    this.el.themeToggle.setAttribute('aria-label', label);
    this.el.themeToggle.setAttribute('title', label);
    this.el.themeColorMeta.setAttribute('content', isDark ? '#0d1220' : '#f4f6fb');

    return resolved;
  }

  showScreen(name) {
    const isHome = name === 'home';
    this.el.homeScreen.hidden = !isHome;
    this.el.gameScreen.hidden = isHome;
    document.body.dataset.screen = name;
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }

  isModalOpen() {
    return this.currentModal !== null;
  }

  focusResume() {
    this.el.btnResume.focus({ preventScroll: true });
  }

  focusBoard() {
    this.el.board.focus({ preventScroll: true });
  }

  focusHome() {
    this.el.btnStart.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------------------
  // 首頁
  // ---------------------------------------------------------------------------

  renderHome({ records, currentGame }) {
    const normalized = normalizeRecords(records);
    const summary = getRecordsSummary(normalized);

    this.el.homeTotalScore.textContent = formatNumber(summary.totalBestScore);
    this.el.homeCompletedCount.textContent = String(summary.completedLevels);
    this.el.homeTotalLevels.textContent = String(summary.totalLevels);
    this.el.homeHighestSingle.textContent = formatNumber(summary.highestSingleScore);
    this.el.homeFastestTime.textContent =
      summary.fastestTimeMs === null ? '--:--' : formatTime(summary.fastestTimeMs);

    const percent = summary.totalLevels
      ? (summary.completedLevels / summary.totalLevels) * 100
      : 0;
    this.el.homeProgressBar.style.width = `${Math.round(percent)}%`;

    if (currentGame) {
      const config = getDifficultyConfig(currentGame.difficulty);
      this.el.btnContinue.disabled = false;
      this.el.btnContinue.classList.add('has-save');
      this.el.continueInfo.classList.add('has-save');
      this.el.continueInfo.textContent = `未完成：${config.label}・第 ${currentGame.level} 關・已遊玩 ${formatTime(
        currentGame.elapsedMs,
      )}`;
    } else {
      this.el.btnContinue.disabled = true;
      this.el.btnContinue.classList.remove('has-save');
      this.el.continueInfo.classList.remove('has-save');
      this.el.continueInfo.textContent = '目前沒有未完成的遊戲';
    }

    this.el.difficultyCards.innerHTML = DIFFICULTY_ORDER.map((difficulty, index) =>
      this._difficultyCardHtml(difficulty, index, normalized, currentGame),
    ).join('');
  }

  _difficultyCardHtml(difficulty, index, normalized, currentGame) {
    const config = getDifficultyConfig(difficulty);
    const progress = normalized.progress[difficulty];
    const suggestion = getDifficultySuggestion(normalized, difficulty);
    const inProgress = Boolean(currentGame && currentGame.difficulty === difficulty);
    const completed = progress.completed.length;
    const percent = (completed / TOTAL_LEVELS) * 100;

    let actionLabel;
    if (inProgress) actionLabel = `繼續第 ${currentGame.level} 關`;
    else if (suggestion.allCompleted) actionLabel = '重新挑戰';
    else actionLabel = `開始第 ${suggestion.level} 關`;

    return `
      <article class="difficulty-card difficulty-card--${difficulty}" data-difficulty="${difficulty}">
        <div class="difficulty-card-top">
          <span class="difficulty-index">${String(index + 1).padStart(2, '0')}</span>
          <span class="difficulty-en">${escapeHtml(config.englishLabel.toUpperCase())}</span>
        </div>
        <div class="difficulty-title-row">
          <h3>${escapeHtml(config.label)}</h3>
          <span class="difficulty-base">基礎 ${formatNumber(config.baseScore)} 分</span>
        </div>
        <p class="difficulty-desc">${escapeHtml(DIFFICULTY_DESCRIPTIONS[difficulty])}</p>
        <div class="difficulty-progress">
          <div class="difficulty-progress-meta">
            <span>已完成</span>
            <strong>${completed} / ${TOTAL_LEVELS}</strong>
          </div>
          ${progressTrack(percent)}
        </div>
        <button class="btn btn-difficulty" type="button" data-action="difficulty-start" data-difficulty="${difficulty}">
          ${iconHtml(inProgress ? 'play' : 'arrow-right')}
          <span>${actionLabel}</span>
        </button>
      </article>
    `;
  }

  // ---------------------------------------------------------------------------
  // 遊戲畫面
  // ---------------------------------------------------------------------------

  renderGame(game) {
    const config = getDifficultyConfig(game.difficulty);
    const playing = game.status === 'playing';
    const paused = game.status === 'paused';

    this.el.gameDifficultyBadge.textContent = config.label;
    this.el.gameDifficultyBadge.className = `badge badge--${game.difficulty}`;
    this.el.gameTitle.textContent = `第 ${game.level} 關`;
    this.el.gameDifficultyEn.textContent = config.englishLabel.toUpperCase();

    this.updateScorePreview(game.getScorePreview());
    this.updateTimer(formatTime(game.getElapsedMs()));
    this.el.errorsDisplay.textContent = String(game.errors);
    this.el.errorsCard.classList.toggle('has-errors', game.errors > 0);

    let emptyTotal = 0;
    let filled = 0;
    for (let index = 0; index < 81; index += 1) {
      if (game.isGiven(index)) continue;
      emptyTotal += 1;
      if (game.board[index] !== 0) filled += 1;
    }
    this.el.gameProgressText.textContent = `已填 ${filled} / ${emptyTotal} 格`;
    this.el.gameProgressBar.style.width = `${emptyTotal ? Math.round((filled / emptyTotal) * 100) : 0}%`;
    if (emptyTotal === 0) this.el.gameProgressBar.style.width = '100%';

    this.el.btnPencil.disabled = !playing;
    this.el.errorsCard.disabled = !playing;
    this.el.btnPencil.classList.toggle('is-active', game.pencilMode);
    this.el.btnPencil.setAttribute('aria-pressed', game.pencilMode ? 'true' : 'false');
    this.el.pencilModeBadge.hidden = !game.pencilMode;

    const boardHidden = paused;
    this.el.board.classList.toggle('is-hidden', boardHidden);
    this.el.board.setAttribute('aria-hidden', boardHidden ? 'true' : 'false');
    this.el.pauseOverlay.hidden = !paused;

    const selectedIndex = game.selected;
    const selectedValue = selectedIndex !== null ? game.board[selectedIndex] : 0;

    for (let index = 0; index < 81; index += 1) {
      const cell = this.cells[index];
      const value = game.board[index];
      const given = game.isGiven(index);
      const user = value !== 0 && !given;
      const selected = index === selectedIndex;
      const peer = selectedIndex !== null && index !== selectedIndex && arePeers(index, selectedIndex);
      const same = !selected && selectedValue !== 0 && value === selectedValue;
      const error = user && game.isWrong(index);
      const cellNotes = value === 0 ? game.notes[index] : [];

      const classList = cell.el.classList;
      classList.toggle('given', given);
      classList.toggle('user', user);
      classList.toggle('selected', selected);
      classList.toggle('peer', peer);
      classList.toggle('same', same);
      classList.toggle('error', error);

      const valueText = value !== 0 ? String(value) : '';
      if (cell.valueEl.textContent !== valueText) cell.valueEl.textContent = valueText;
      cell.el.dataset.value = value !== 0 ? String(value) : '';

      const noteSet = new Set(cellNotes);
      for (let digit = 1; digit <= 9; digit += 1) {
        const noteEl = cell.noteEls[digit - 1];
        const on = noteSet.has(digit);
        noteEl.classList.toggle('on', on);
        const text = on ? String(digit) : '';
        if (noteEl.textContent !== text) noteEl.textContent = text;
      }

      let label = `${cellName(index)}，`;
      if (given) label += `題目數字 ${value}`;
      else if (value !== 0) label += `玩家填入 ${value}${error ? '，不正確' : ''}`;
      else if (cellNotes.length > 0) label += `空白，筆記 ${cellNotes.join('、')}`;
      else label += '空白';

      cell.el.setAttribute('aria-label', label);
      cell.el.setAttribute('aria-selected', selected ? 'true' : 'false');
    }

    const counts = game.getDigitCounts();
    this.numButtons.forEach((entry, index) => {
      const digit = index + 1;
      const remaining = Math.max(0, 9 - counts[digit]);
      entry.button.disabled = !playing;
      entry.button.classList.toggle('is-complete', remaining === 0);
      entry.remainingEl.textContent = String(remaining);
      entry.button.setAttribute('aria-label', `輸入數字 ${digit}，剩餘 ${remaining} 個`);
    });

    this.el.btnUndo.disabled = !game.canUndo();
    this.el.btnRedo.disabled = !game.canRedo();
    this.el.btnHint.disabled = !playing;
    this.el.btnErase.disabled = !playing;
    this.el.btnPause.disabled = !playing;
    this.el.btnRestart.disabled = game.status === 'completed';
    this.el.btnHome.disabled = false;
  }

  updateTimer(text) {
    if (this.el.timerDisplay.textContent !== text) {
      this.el.timerDisplay.textContent = text;
    }
  }

  updateScorePreview(scoreOrDetail) {
    const score = typeof scoreOrDetail === 'number' ? scoreOrDetail : scoreOrDetail.score;
    this.el.scoreDisplay.textContent = formatNumber(score);
    this.el.scoreDisplay.classList.toggle('is-zero', score <= 0);
  }

  flashCells(indices, className = 'is-flashing', duration = 900) {
    for (const index of indices) {
      const cell = this.cells[index];
      if (!cell) continue;
      const existing = this.flashTimers.get(index);
      if (existing) clearTimeout(existing);
      cell.el.classList.remove(className);
      void cell.el.offsetWidth;
      cell.el.classList.add(className);
      const timer = window.setTimeout(() => {
        cell.el.classList.remove(className);
        this.flashTimers.delete(index);
      }, duration);
      this.flashTimers.set(index, timer);
    }
  }

  toast(message, type = 'info') {
    const el = this.el.toast;
    const token = ++this.toastToken;
    if (this.toastTimer) clearTimeout(this.toastTimer);

    el.textContent = message;
    el.className = `toast toast--${type}`;
    el.hidden = false;
    requestAnimationFrame(() => {
      if (token === this.toastToken) el.classList.add('is-visible');
    });

    this.toastTimer = window.setTimeout(() => {
      if (token !== this.toastToken) return;
      el.classList.remove('is-visible');
      this.toastTimer = window.setTimeout(() => {
        if (token === this.toastToken) el.hidden = true;
      }, 180);
    }, 2400);
  }

  // ---------------------------------------------------------------------------
  // 對話框
  // ---------------------------------------------------------------------------

  openModal({ html, size = '', dismissible = true, onDismiss = null, focusSelector = null }) {
    if (this.currentModal) this.closeModal('replace');

    this.currentModal = {
      dismissible,
      onDismiss: typeof onDismiss === 'function' ? onDismiss : null,
      lastFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    };

    this.el.modalPanel.className = `modal-panel${size ? ` ${size}` : ''}`;
    this.el.modalContent.innerHTML = html;
    this.el.modalClose.hidden = !dismissible;
    this.el.modalRoot.hidden = false;
    document.body.classList.add('modal-open');

    const focusTarget =
      (focusSelector ? this.el.modalContent.querySelector(focusSelector) : null) ||
      this.el.modalContent.querySelector('[data-autofocus]') ||
      (dismissible ? this.el.modalClose : null) ||
      this.el.modalPanel;

    requestAnimationFrame(() => {
      if (!this.currentModal || !focusTarget) return;
      if (typeof focusTarget.focus === 'function') {
        focusTarget.focus({ preventScroll: true });
      }
    });

    return this.el.modalContent;
  }

  _dismissModal() {
    if (!this.currentModal || !this.currentModal.dismissible) return;
    this.closeModal('dismiss');
  }

  closeModal(reason = 'program') {
    const modal = this.currentModal;
    if (!modal) return;
    this.currentModal = null;

    this.el.modalRoot.hidden = true;
    this.el.modalContent.innerHTML = '';
    document.body.classList.remove('modal-open');

    if (
      modal.lastFocus &&
      document.contains(modal.lastFocus) &&
      typeof modal.lastFocus.focus === 'function' &&
      !modal.lastFocus.disabled
    ) {
      modal.lastFocus.focus({ preventScroll: true });
    }

    if (reason === 'dismiss' && modal.onDismiss) {
      modal.onDismiss();
    }
  }

  confirm({
    title = '請確認',
    message = '',
    confirmText = '確定',
    cancelText = '取消',
    danger = false,
    icon = danger ? 'trash' : 'help',
  } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const html = `
        <div class="confirm-dialog">
          <span class="confirm-icon ${danger ? 'is-danger' : ''}">${iconHtml(icon)}</span>
          <h2 id="modalTitle" class="modal-title">${escapeHtml(title)}</h2>
          <p class="modal-desc confirm-message">${escapeHtml(message).replaceAll('\n', '<br>')}</p>
          <div class="modal-actions">
            <button id="confirmCancel" class="btn btn-secondary" type="button" data-autofocus>${escapeHtml(cancelText)}</button>
            <button id="confirmOk" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button">${escapeHtml(confirmText)}</button>
          </div>
        </div>
      `;

      const content = this.openModal({
        html,
        size: 'modal--sm',
        dismissible: true,
        onDismiss: () => finish(false),
      });

      content.querySelector('#confirmCancel')?.addEventListener('click', () => {
        this.closeModal('program');
        finish(false);
      });
      content.querySelector('#confirmOk')?.addEventListener('click', () => {
        this.closeModal('program');
        finish(true);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 遊戲說明
  // ---------------------------------------------------------------------------

  openHowTo() {
    const scoringRows = DIFFICULTY_ORDER.map((difficulty) => {
      const config = getDifficultyConfig(difficulty);
      return `
        <tr>
          <td>${difficultyBadge(difficulty)}</td>
          <td class="tabular">${formatNumber(config.baseScore)}</td>
          <td class="tabular">−${config.errorPenalty}</td>
          <td class="tabular">−${config.hintPenalty}</td>
          <td class="tabular">${Math.round(config.timeDecaySeconds / 60)} 分鐘</td>
        </tr>
      `;
    }).join('');

    const html = `
      <div class="modal-head">
        <span class="eyebrow">HOW TO PLAY</span>
        <h2 id="modalTitle" class="modal-title">遊戲說明</h2>
        <p class="modal-desc">用邏輯填滿 9×9 盤面，不需猜測也能找到每一題的唯一解答。</p>
      </div>

      <div class="howto-grid">
        <section class="howto-card">
          <h3>${iconHtml('grid')}<span>遊戲規則</span></h3>
          <ul>
            <li>在 9×9 盤面中填入數字 1～9。</li>
            <li>每一列、每一行、每個 3×3 宮格內的數字都不可重複。</li>
            <li>題目原本的數字（深色）不可修改，只能編輯空白格。</li>
            <li>所有空格都填入正確數字後自動過關；填錯的格子會以紅色標示，並計入錯誤次數。</li>
            <li>每題都有唯一解，過關後解鎖同難度的下一關。</li>
          </ul>
        </section>

        <section class="howto-card">
          <h3>${iconHtml('help')}<span>操作方式</span></h3>
          <ul>
            <li>點擊或輕觸格子選取，再按下方數字按鈕或鍵盤 <kbd>1</kbd>～<kbd>9</kbd> 輸入。</li>
            <li>用 <kbd>方向鍵</kbd> 移動選取格；<kbd>Delete</kbd>、<kbd>Backspace</kbd> 或 <kbd>0</kbd> 清除。</li>
            <li><kbd>N</kbd> 切換筆記模式；<kbd>H</kbd> 使用提示。</li>
            <li><kbd>Ctrl</kbd>＋<kbd>Z</kbd> 復原、<kbd>Ctrl</kbd>＋<kbd>Y</kbd> 重做（Mac 可用 <kbd>⌘</kbd>）。</li>
            <li>選取格時會同步標示同行、同列、同宮格與相同數字。</li>
          </ul>
        </section>

        <section class="howto-card howto-card--wide">
          <h3>${iconHtml('bulb')}<span>工具與遊戲輔助</span></h3>
          <div class="howto-tools">
            <p><strong>筆記模式：</strong>在空白格暫存多個候選數字；填入正式數字後，該格筆記會清除。</p>
            <p><strong>提示：</strong>在選取格（或第一個未完成格）填入唯一正確答案，每次使用會增加提示次數並扣分，不會填入錯誤答案。</p>
            <p><strong>復原／重做：</strong>還原盤面與筆記的變更；已累積的錯誤次數與提示次數不會因復原而退還。</p>
            <p><strong>清除：</strong>清除選取格中的玩家數字與筆記；<strong>檢查錯誤：</strong>填錯的格子會即時變紅，按一下提示列可再次標示所有錯誤（不扣分）。</p>
            <p><strong>暫停：</strong>暫停時盤面隱藏且不計時；切換分頁或返回首頁也會自動暫停並儲存進度。</p>
            <p><strong>自動儲存：</strong>盤面、筆記、計時、錯誤與提示次數會持續存入 localStorage，重新整理或關閉瀏覽器後可從首頁「繼續遊戲」。</p>
          </div>
        </section>

        <section class="howto-card howto-card--wide">
          <h3>${iconHtml('trophy')}<span>計分方式</span></h3>
          <div class="formula-box">
            <p>時間係數 = <code>max(0.4, 1 − 0.6 × 花費秒數 ÷ 時間衰減期)</code></p>
            <p>時間調整分 = <code>四捨五入（基礎分 × 時間係數）</code></p>
            <p>最終得分 = <code>max(0, 時間調整分 − 錯誤次數 × 錯誤扣分 − 提示次數 × 提示扣分)</code></p>
          </div>
          <div class="table-wrap">
            <table class="score-table">
              <thead>
                <tr>
                  <th>難度</th>
                  <th>基礎分</th>
                  <th>每次錯誤</th>
                  <th>每次提示</th>
                  <th>時間衰減至 40%</th>
                </tr>
              </thead>
              <tbody>${scoringRows}</tbody>
            </table>
          </div>
          <p class="howto-note">時間越短分數越高；超過時間衰減期後時間係數維持 40%。分數最低為 0 分，不會出現負分。每次完成都會記錄本次得分、關卡最高分、最佳時間與最近 10 次紀錄。</p>
        </section>

        <section class="howto-card howto-card--wide">
          <h3>${iconHtml('lock')}<span>資料保存與排行榜</span></h3>
          <p>所有紀錄（解鎖進度、各關卡最高分與最佳時間、各難度最高分、最近 10 次完成紀錄、未完成遊戲與設定）都只儲存在目前瀏覽器的 localStorage。更換裝置、瀏覽器或清除瀏覽器資料後不會保留，也不會與他人同步；這是個人本機排行榜，不是全球線上排行榜。</p>
        </section>
      </div>

      <div class="modal-actions">
        <button id="howtoClose" class="btn btn-primary" type="button" data-autofocus>我知道了</button>
      </div>
    `;

    const content = this.openModal({ html, size: 'modal--wide', dismissible: true });
    content.querySelector('#howtoClose')?.addEventListener('click', () => {
      this.closeModal('program');
    });
  }

  // ---------------------------------------------------------------------------
  // 排行榜
  // ---------------------------------------------------------------------------

  _leaderboardData(records) {
    return {
      difficulty: getDifficultyLeaderboard(records),
      level: getLevelLeaderboard(records),
      time: getBestTimeLeaderboard(records),
      recent: getRecentRecords(records),
    };
  }

  openLeaderboard(records, { onClear } = {}) {
    const data = this._leaderboardData(records);
    const tabs = [
      { key: 'difficulty', label: '各難度最高分', count: DIFFICULTY_ORDER.length },
      { key: 'level', label: '各關卡最高分', count: data.level.length },
      { key: 'time', label: '最佳完成時間', count: data.time.length },
      { key: 'recent', label: '最近完成', count: data.recent.length },
    ];

    const html = `
      <div class="modal-head">
        <span class="eyebrow">LOCAL RECORDS</span>
        <h2 id="modalTitle" class="modal-title">最高分排行榜</h2>
        <p class="modal-desc">以下為此瀏覽器的個人本機紀錄，不會跨裝置同步；最高分列表依分數由高至低排序。</p>
      </div>
      <div class="tabs" role="tablist" aria-label="排行榜分類">
        ${tabs
          .map(
            (tab, index) => `
            <button class="tab-btn${index === 0 ? ' is-active' : ''}" type="button" role="tab"
              id="lb-tab-${tab.key}" data-lb-tab="${tab.key}"
              aria-selected="${index === 0 ? 'true' : 'false'}"
              aria-controls="lbPanel">
              <span>${tab.label}</span><small>${tab.count}</small>
            </button>
          `,
          )
          .join('')}
      </div>
      <div id="lbPanel" class="lb-panel" role="tabpanel" aria-labelledby="lb-tab-difficulty"></div>
      <div class="lb-footer">
        <p>清除後將無法復原，且會同時刪除未完成的遊戲。</p>
        <button id="lbClear" class="btn btn-danger-ghost" type="button">
          ${iconHtml('trash')}<span>清除所有紀錄</span>
        </button>
      </div>
    `;

    const content = this.openModal({ html, size: 'modal--wide', dismissible: true });
    const panel = content.querySelector('#lbPanel');
    const tabButtons = [...content.querySelectorAll('[data-lb-tab]')];

    const renderTab = (key) => {
      tabButtons.forEach((button) => {
        const active = button.dataset.lbTab === key;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panel.setAttribute('aria-labelledby', `lb-tab-${key}`);
      panel.innerHTML = this._leaderboardPanelHtml(key, data);
    };

    tabButtons.forEach((button) => {
      button.addEventListener('click', () => renderTab(button.dataset.lbTab));
    });

    content.querySelector('#lbClear')?.addEventListener('click', () => {
      this.closeModal('program');
      if (typeof onClear === 'function') onClear();
    });

    renderTab('difficulty');
  }

  _emptyLeaderboardHtml(title, description) {
    return `
      <div class="empty-state">
        <span class="empty-icon">${iconHtml('trophy')}</span>
        <strong>${escapeHtml(title)}</strong>
        <p>${escapeHtml(description)}</p>
      </div>
    `;
  }

  _leaderboardPanelHtml(tab, data) {
    if (tab === 'difficulty') {
      const rows = data.difficulty
        .map((row, index) => {
          const hasRecord = row.score !== null;
          return `
            <div class="lb-row${hasRecord ? '' : ' is-unplayed'}">
              <span class="lb-rank${index < 3 && hasRecord ? ' lb-rank--top' : ''}">${index + 1}</span>
              ${difficultyBadge(row.difficulty)}
              <div class="lb-main">
                <strong>${hasRecord ? `第 ${row.level} 關・難度最高分` : '尚未完成'}</strong>
                <small>${hasRecord ? escapeHtml(formatDate(row.date)) : '完成任一關卡後顯示'}</small>
              </div>
              <div class="lb-metrics">
                <span class="lb-score tabular">${hasRecord ? formatNumber(row.score) : '—'}${hasRecord ? '<small> 分</small>' : ''}</span>
                <span class="lb-time tabular">${iconHtml('clock')}${hasRecord ? formatTime(row.timeMs) : '--:--'}</span>
              </div>
            </div>
          `;
        })
        .join('');

      return `<p class="lb-note">依各難度最高單局得分由高至低排序。</p><div class="lb-list">${rows}</div>`;
    }

    if (tab === 'level') {
      if (data.level.length === 0) {
        return this._emptyLeaderboardHtml('還沒有任何完成紀錄', '完成第一個關卡後，你的最佳成績就會出現在這裡。');
      }
      const rows = data.level
        .map(
          (row, index) => `
            <div class="lb-row">
              <span class="lb-rank${index < 3 ? ' lb-rank--top' : ''}">${index + 1}</span>
              ${difficultyBadge(row.difficulty)}
              <div class="lb-main">
                <strong>第 ${row.level} 關</strong>
                <small>${escapeHtml(formatDate(row.date))}・錯誤 ${row.errors}・提示 ${row.hints}</small>
              </div>
              <div class="lb-metrics">
                <span class="lb-score tabular">${formatNumber(row.score)}<small> 分</small></span>
                <span class="lb-time tabular">${iconHtml('clock')}${formatTime(row.timeMs)}</span>
              </div>
            </div>
          `,
        )
        .join('');
      return `<p class="lb-note">各關卡歷史最高分，依分數由高至低排序。</p><div class="lb-list">${rows}</div>`;
    }

    if (tab === 'time') {
      if (data.time.length === 0) {
        return this._emptyLeaderboardHtml('還沒有最佳時間', '完成關卡後，這裡會列出各關卡最快的完成時間。');
      }
      const rows = data.time
        .map(
          (row, index) => `
            <div class="lb-row">
              <span class="lb-rank${index < 3 ? ' lb-rank--top' : ''}">${index + 1}</span>
              ${difficultyBadge(row.difficulty)}
              <div class="lb-main">
                <strong>第 ${row.level} 關</strong>
                <small>${escapeHtml(formatDate(row.date))}・最高分 ${formatNumber(row.score)} 分</small>
              </div>
              <div class="lb-metrics">
                <span class="lb-score lb-score--time tabular">${iconHtml('clock')}${formatTime(row.timeMs)}</span>
                <span class="lb-time">最佳時間</span>
              </div>
            </div>
          `,
        )
        .join('');
      return `<p class="lb-note">各關卡最快完成時間，依時間由短至長排序。</p><div class="lb-list">${rows}</div>`;
    }

    if (data.recent.length === 0) {
      return this._emptyLeaderboardHtml('還沒有最近完成紀錄', '每次過關都會記錄在這裡，最多保留最近 10 次。');
    }

    const rows = data.recent
      .map(
        (row, index) => `
          <div class="lb-row">
            <span class="lb-rank">${index + 1}</span>
            ${difficultyBadge(row.difficulty)}
            <div class="lb-main">
              <strong>第 ${row.level} 關</strong>
              <small>${escapeHtml(formatDate(row.date))}・錯誤 ${row.errors}・提示 ${row.hints}</small>
            </div>
            <div class="lb-metrics">
              <span class="lb-score tabular">${formatNumber(row.score)}<small> 分</small></span>
              <span class="lb-time tabular">${iconHtml('clock')}${formatTime(row.timeMs)}</span>
            </div>
          </div>
        `,
      )
      .join('');
    return `<p class="lb-note">最近 ${MAX_RECENT_RECORDS} 次完成紀錄，依完成時間由新到舊排列。</p><div class="lb-list">${rows}</div>`;
  }

  // ---------------------------------------------------------------------------
  // 關卡選擇
  // ---------------------------------------------------------------------------

  openLevelSelect(records, currentGame, { initialDifficulty, onPick } = {}) {
    const normalized = normalizeRecords(records);
    let selectedDifficulty = isDifficulty(initialDifficulty)
      ? initialDifficulty
      : getRecommendedLevel(normalized)?.difficulty ?? 'easy';

    const html = `
      <div class="modal-head">
        <span class="eyebrow">LEVEL SELECT</span>
        <h2 id="modalTitle" class="modal-title">關卡選擇</h2>
        <p class="modal-desc">五種難度各有 10 關，進度分開記錄。過關後自動解鎖下一關，已完成的關卡可以重新挑戰。</p>
      </div>
      <div class="diff-tabs" role="tablist" aria-label="選擇難度">
        ${DIFFICULTY_ORDER.map((difficulty) => {
          const config = getDifficultyConfig(difficulty);
          const completed = normalized.progress[difficulty].completed.length;
          const active = difficulty === selectedDifficulty;
          return `
            <button class="diff-tab${active ? ' is-active' : ''}" type="button" role="tab"
              data-diff-tab="${difficulty}" aria-selected="${active ? 'true' : 'false'}">
              <span>${escapeHtml(config.label)}</span>
              <small>${completed}/${TOTAL_LEVELS}</small>
            </button>
          `;
        }).join('')}
      </div>
      <div id="levelPanel" class="level-panel" role="tabpanel" aria-live="polite"></div>
    `;

    const content = this.openModal({ html, size: 'modal--wide', dismissible: true });
    const panel = content.querySelector('#levelPanel');
    const tabButtons = [...content.querySelectorAll('[data-diff-tab]')];

    const renderLevels = () => {
      tabButtons.forEach((button) => {
        const active = button.dataset.diffTab === selectedDifficulty;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      panel.innerHTML = this._levelPanelHtml(selectedDifficulty, normalized, currentGame);
    };

    tabButtons.forEach((button) => {
      button.addEventListener('click', () => {
        selectedDifficulty = button.dataset.diffTab;
        renderLevels();
      });
    });

    panel.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('[data-level]') : null;
      if (!target || target.disabled) return;
      const level = Number(target.dataset.level);
      if (!Number.isInteger(level)) return;
      this.closeModal('program');
      if (typeof onPick === 'function') onPick(selectedDifficulty, level);
    });

    renderLevels();
  }

  _levelPanelHtml(difficulty, normalized, currentGame) {
    const config = getDifficultyConfig(difficulty);
    const progress = normalized.progress[difficulty];
    const percent = (progress.completed.length / TOTAL_LEVELS) * 100;

    const cards = [];
    for (let level = 1; level <= TOTAL_LEVELS; level += 1) {
      const unlocked = level <= progress.unlocked;
      const completed = progress.completed.includes(level);
      const inProgress = Boolean(
        currentGame && currentGame.difficulty === difficulty && currentGame.level === level,
      );
      const locked = !unlocked && !completed;
      const levelData = normalized.levels[`${difficulty}-${level}`];

      let stateClass;
      let statusText;
      let metaText;
      let iconName;

      if (locked) {
        stateClass = 'is-locked';
        statusText = '尚未解鎖';
        metaText = `完成第 ${level - 1} 關後解鎖`;
        iconName = 'lock';
      } else if (inProgress) {
        stateClass = 'is-progress';
        statusText = '進行中';
        metaText = `已遊玩 ${formatTime(currentGame.elapsedMs)}・點擊繼續`;
        iconName = 'play';
      } else if (completed) {
        stateClass = 'is-completed';
        statusText = '已完成';
        metaText = `最佳 ${formatNumber(levelData.bestScoreRecord.score)} 分・${formatTime(
          levelData.bestTimeRecord.timeMs,
        )}`;
        iconName = 'check';
      } else {
        stateClass = 'is-open';
        statusText = '可挑戰';
        metaText = '尚未完成';
        iconName = 'play';
      }

      cards.push(`
        <button class="level-card ${stateClass}" type="button" data-level="${level}"
          ${locked ? 'disabled' : ''}
          aria-label="第 ${level} 關，${statusText}">
          <span class="level-card-top">
            <span class="level-number">第 ${level} 關</span>
            <span class="level-icon">${iconHtml(iconName)}</span>
          </span>
          <span class="level-status">${statusText}</span>
          <span class="level-meta">${metaText}</span>
        </button>
      `);
    }

    return `
      <div class="level-panel-head">
        <div>
          <span class="eyebrow">${escapeHtml(config.englishLabel.toUpperCase())}</span>
          <h3>${escapeHtml(config.label)}</h3>
        </div>
        <p>${escapeHtml(DIFFICULTY_DESCRIPTIONS[difficulty])}</p>
      </div>
      <div class="level-summary">
        <span>已完成 <strong>${progress.completed.length} / ${TOTAL_LEVELS}</strong></span>
        ${progressTrack(percent)}
        <span>已解鎖 <strong>${progress.unlocked} / ${TOTAL_LEVELS}</strong></span>
      </div>
      <div class="level-grid">${cards.join('')}</div>
    `;
  }

  // ---------------------------------------------------------------------------
  // 過關畫面
  // ---------------------------------------------------------------------------

  openCompletion(view, callbacks = {}) {
    const config = getDifficultyConfig(view.difficulty);
    const outcome = view.outcome;
    const breakdown = view.breakdown;
    const nextTarget = view.nextTarget;
    const nextConfig = nextTarget ? getDifficultyConfig(nextTarget.difficulty) : null;

    let bannerText;
    let bannerTone;
    if (outcome.isFirstCompletion) {
      bannerText = '首次完成！已建立個人最佳紀錄';
      bannerTone = 'gold';
    } else if (outcome.isNewBestScore && outcome.isNewBestTime) {
      bannerText = '太厲害了！最高分與最佳時間同時刷新';
      bannerTone = 'gold';
    } else if (outcome.isNewBestScore) {
      bannerText = '新紀錄！刷新關卡最高分';
      bannerTone = 'gold';
    } else if (outcome.isNewBestTime) {
      bannerText = '新紀錄！刷新最佳完成時間';
      bannerTone = 'gold';
    } else {
      bannerText = '完成！這次沒有刷新個人紀錄，再挑戰一次吧';
      bannerTone = 'plain';
    }

    const scoreTag = outcome.isNewBestScore
      ? `<span class="record-tag">${outcome.isFirstCompletion ? '首次紀錄' : '新紀錄'}</span>`
      : '<span class="record-tag record-tag--muted">未刷新</span>';
    const timeTag = outcome.isNewBestTime
      ? `<span class="record-tag">${outcome.isFirstCompletion ? '首次紀錄' : '新紀錄'}</span>`
      : '<span class="record-tag record-tag--muted">未刷新</span>';

    const confetti = Array.from({ length: 28 }, (_, index) => {
      const left = Math.round((index * 37 + 11) % 100);
      const delay = ((index * 13) % 9) * 0.07;
      const duration = 2.1 + ((index * 7) % 10) * 0.13;
      const rotate = ((index * 53) % 360) - 180;
      const size = 6 + ((index * 5) % 6);
      const color = CONFETTI_COLORS[index % CONFETTI_COLORS.length];
      return `<span class="confetti-piece" style="--x:${left}%;--delay:${delay.toFixed(
        2,
      )}s;--duration:${duration.toFixed(2)}s;--rot:${rotate}deg;--size:${size}px;--color:${color}"></span>`;
    }).join('');

    const primaryActions = nextTarget
      ? `
        <button id="completionNext" class="btn btn-primary btn-lg" type="button" data-autofocus>
          <span class="btn-stack">
            <strong>下一關</strong>
            <small>${escapeHtml(nextConfig.label)}・第 ${nextTarget.level} 關</small>
          </span>
          ${iconHtml('arrow-right')}
        </button>
      `
      : '';

    const html = `
      <div class="completion">
        <div class="confetti" aria-hidden="true">${confetti}</div>
        <div class="completion-inner">
          <div class="completion-badge" aria-hidden="true">
            ${iconHtml('star')}
          </div>
          <span class="eyebrow">${escapeHtml(config.label)}・第 ${view.level} 關</span>
          <h2 id="modalTitle" class="modal-title completion-title">恭喜過關！</h2>
          <p class="completion-sub">你成功破解了這道${escapeHtml(config.label)}關卡。</p>

          <div class="new-record-banner new-record-banner--${bannerTone}" data-new-record="${outcome.isNewBestScore || outcome.isNewBestTime}">
            ${iconHtml(outcome.isNewBestScore || outcome.isNewBestTime ? 'trophy' : 'check')}
            <span>${bannerText}</span>
          </div>

          <div class="score-hero">
            <span class="score-hero-label">本次得分</span>
            <strong id="completionScore" class="score-hero-value tabular">0</strong>
            <small>基礎分 ${formatNumber(breakdown.baseScore)} 分</small>
          </div>

          <div class="completion-stats">
            <div class="completion-stat">
              <span class="completion-stat-label">該關卡最高分${scoreTag}</span>
              <strong class="tabular">${formatNumber(outcome.bestScore)}<small> 分</small></strong>
            </div>
            <div class="completion-stat">
              <span class="completion-stat-label">完成時間${timeTag}</span>
              <strong class="tabular">${formatTime(view.timeMs)}</strong>
            </div>
            <div class="completion-stat">
              <span class="completion-stat-label">關卡最佳時間</span>
              <strong class="tabular">${formatTime(outcome.bestTimeMs)}</strong>
            </div>
            <div class="completion-stat">
              <span class="completion-stat-label">錯誤次數</span>
              <strong class="tabular">${view.errors}<small> 次</small></strong>
            </div>
            <div class="completion-stat">
              <span class="completion-stat-label">提示使用次數</span>
              <strong class="tabular">${view.hints}<small> 次</small></strong>
            </div>
          </div>

          <details class="score-breakdown">
            <summary>查看計分明細</summary>
            <div class="breakdown-rows">
              <div><span>基礎分（${escapeHtml(config.label)}）</span><strong class="tabular">${formatNumber(breakdown.baseScore)}</strong></div>
              <div><span>時間調整分（時間係數 ${(breakdown.timeFactor * 100).toFixed(1)}%）</span><strong class="tabular">${formatNumber(breakdown.timeAdjustedScore)}</strong></div>
              <div><span>錯誤扣分（${breakdown.errors} × ${config.errorPenalty}）</span><strong class="tabular is-deduct">−${formatNumber(breakdown.errorDeduction)}</strong></div>
              <div><span>提示扣分（${breakdown.hints} × ${config.hintPenalty}）</span><strong class="tabular is-deduct">−${formatNumber(breakdown.hintDeduction)}</strong></div>
              <div class="breakdown-total"><span>本次得分（最低 0 分）</span><strong class="tabular">${formatNumber(breakdown.score)}</strong></div>
            </div>
          </details>

          <div class="completion-actions">
            ${primaryActions}
            <button id="completionReplay" class="btn btn-secondary btn-lg" type="button" ${nextTarget ? '' : 'data-autofocus'}>
              ${iconHtml('refresh')}<span>再玩一次</span>
            </button>
            <button id="completionHome" class="btn btn-ghost btn-lg" type="button">
              ${iconHtml('home')}<span>返回首頁</span>
            </button>
          </div>
        </div>
      </div>
    `;

    let wentHome = false;
    const goHome = () => {
      if (wentHome) return;
      wentHome = true;
      if (typeof callbacks.onHome === 'function') callbacks.onHome();
    };

    const content = this.openModal({
      html,
      size: 'modal--completion',
      dismissible: true,
      onDismiss: goHome,
    });

    content.querySelector('#completionNext')?.addEventListener('click', () => {
      this.closeModal('program');
      if (typeof callbacks.onNext === 'function') callbacks.onNext(nextTarget);
    });
    content.querySelector('#completionReplay')?.addEventListener('click', () => {
      this.closeModal('program');
      if (typeof callbacks.onReplay === 'function') callbacks.onReplay();
    });
    content.querySelector('#completionHome')?.addEventListener('click', () => {
      this.closeModal('program');
      goHome();
    });

    this._animateNumber(content.querySelector('#completionScore'), view.score);
  }

  _animateNumber(element, target) {
    if (!element) return;
    const reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion || target <= 0 || typeof requestAnimationFrame !== 'function') {
      element.textContent = formatNumber(target);
      return;
    }

    const duration = 750;
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = formatNumber(Math.round(target * eased));
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        element.textContent = formatNumber(target);
      }
    };
    requestAnimationFrame(step);
  }
}
