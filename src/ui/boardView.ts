import type {
  Difficulty,
  GameState,
  GameStatus,
  IMinesweeperEngine,
  Position,
} from '../core/types';
import { BestTimesModal, formatDuration, recordBestTime } from './bestTimes';

type TouchMode = 'reveal' | 'flag';
type ThemeMode = 'dark' | 'win95';

const THEME_STORAGE_KEY = 'minesweeper:theme:v1';

const DIFFICULTY_OPTIONS: readonly { value: Difficulty; label: string }[] = [
  { value: 'beginner', label: '初级 (9×9 / 10雷)' },
  { value: 'intermediate', label: '中级 (16×16 / 40雷)' },
  { value: 'expert', label: '高级 (30×16 / 99雷)' },
];

const FACE_BY_STATUS: Readonly<Record<GameState['status'], string>> = {
  idle: '🙂',
  playing: '🙂',
  won: '😎',
  lost: '😵',
};

const STATUS_TEXT: Readonly<Record<GameState['status'], string>> = {
  idle: '点击任意格子开始扫雷（左键翻开 / 右键或长按插旗）',
  playing: '进行中：左键翻开，右键/长按插旗，中键或双键点击数字快开',
  won: '恭喜通关！全部安全区域已扫清',
  lost: '踩到地雷了，点击笑脸重新开始',
};

const LONG_PRESS_MS = 420;
const MOVE_CANCEL_PX = 8;

function formatCounter(value: number): string {
  const clamped = Math.max(-99, Math.min(999, Math.trunc(value)));
  if (clamped < 0) {
    return `-${String(Math.abs(clamped)).padStart(2, '0')}`;
  }
  return String(clamped).padStart(3, '0');
}

function loadSavedTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'win95' ? 'win95' : 'dark';
  } catch {
    return 'dark';
  }
}

function saveTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore
  }
}

/**
 * 扫雷视图与交互层（V1.1 + 主题切换与最佳战绩）
 *
 * 严格遵循单向依赖：仅通过 `IMinesweeperEngine` 公开方法驱动状态更新。
 */
export class BoardView {
  private readonly container: HTMLElement;
  private readonly engine: IMinesweeperEngine;
  private readonly shell: HTMLElement;
  private readonly difficultySelect: HTMLSelectElement;
  private readonly modeToggleButton: HTMLButtonElement;
  private readonly themeToggleButton: HTMLButtonElement;
  private readonly bestTimesButton: HTMLButtonElement;
  private readonly minesDisplay: HTMLElement;
  private readonly timerDisplay: HTMLElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly statusBanner: HTMLElement;
  private readonly boardWrapper: HTMLElement;
  private readonly gridElement: HTMLElement;
  private readonly bestTimesModal: BestTimesModal;
  private readonly unsubscribe: () => void;

  private timerId: number | null;
  private lastCols: number;
  private lastRows: number;
  private touchMode: TouchMode;
  private theme: ThemeMode;
  private prevStatus: GameStatus;
  private explodedCells: Set<string>;

  // 长按与双键和弦交互状态
  private longPressTimer: number | null;
  private longPressTriggered: boolean;
  private pointerStart: { x: number; y: number } | null;
  private chordBothButtonsActive: boolean;
  private suppressNextClick: boolean;
  private suppressNextContextMenu: boolean;

  constructor(container: HTMLElement, engine: IMinesweeperEngine) {
    this.container = container;
    this.engine = engine;
    this.timerId = null;
    this.lastCols = 0;
    this.lastRows = 0;
    this.touchMode = 'reveal';
    this.theme = loadSavedTheme();
    this.prevStatus = engine.getState().status;
    this.explodedCells = new Set();
    this.longPressTimer = null;
    this.longPressTriggered = false;
    this.pointerStart = null;
    this.chordBothButtonsActive = false;
    this.suppressNextClick = false;
    this.suppressNextContextMenu = false;

    this.container.innerHTML = '';

    this.shell = document.createElement('main');
    this.shell.className = 'ms-app';

    const header = document.createElement('header');
    header.className = 'ms-header';

    const titleRow = document.createElement('div');
    titleRow.className = 'ms-title-row';

    const title = document.createElement('h1');
    title.className = 'ms-title';
    title.textContent = '扫雷 Minesweeper';

    const controlsGroup = document.createElement('div');
    controlsGroup.className = 'ms-controls-group';

    this.themeToggleButton = document.createElement('button');
    this.themeToggleButton.type = 'button';
    this.themeToggleButton.className = 'ms-btn';
    this.themeToggleButton.setAttribute('aria-label', '切换经典 Win95 与现代暗黑主题');

    this.bestTimesButton = document.createElement('button');
    this.bestTimesButton.type = 'button';
    this.bestTimesButton.className = 'ms-btn';
    this.bestTimesButton.textContent = '🏆 最佳战绩';
    this.bestTimesButton.setAttribute('aria-label', '查看最佳战绩排行榜');

    this.modeToggleButton = document.createElement('button');
    this.modeToggleButton.type = 'button';
    this.modeToggleButton.className = 'ms-btn ms-mode-btn';
    this.modeToggleButton.setAttribute('aria-label', '切换点击模式（翻开或插旗）');
    this.updateModeButton();

    this.difficultySelect = document.createElement('select');
    this.difficultySelect.className = 'ms-select';
    this.difficultySelect.setAttribute('aria-label', '选择游戏难度');
    for (const option of DIFFICULTY_OPTIONS) {
      const optEl = document.createElement('option');
      optEl.value = option.value;
      optEl.textContent = option.label;
      this.difficultySelect.appendChild(optEl);
    }

    controlsGroup.append(
      this.themeToggleButton,
      this.bestTimesButton,
      this.modeToggleButton,
      this.difficultySelect,
    );
    titleRow.append(title, controlsGroup);

    const hud = document.createElement('div');
    hud.className = 'ms-hud';

    const minesBox = document.createElement('div');
    minesBox.className = 'ms-counter';
    minesBox.setAttribute('aria-label', '剩余雷数');
    const minesLabel = document.createElement('span');
    minesLabel.className = 'ms-counter-label';
    minesLabel.textContent = '剩余雷数';
    this.minesDisplay = document.createElement('span');
    this.minesDisplay.className = 'ms-counter-value';
    minesBox.append(minesLabel, this.minesDisplay);

    this.resetButton = document.createElement('button');
    this.resetButton.type = 'button';
    this.resetButton.className = 'ms-reset-btn';
    this.resetButton.setAttribute('aria-label', '重新开始');

    const timerBox = document.createElement('div');
    timerBox.className = 'ms-counter';
    timerBox.setAttribute('aria-label', '游戏用时');
    const timerLabel = document.createElement('span');
    timerLabel.className = 'ms-counter-label';
    timerLabel.textContent = '用时 (秒)';
    this.timerDisplay = document.createElement('span');
    this.timerDisplay.className = 'ms-counter-value';
    timerBox.append(timerLabel, this.timerDisplay);

    hud.append(minesBox, this.resetButton, timerBox);

    this.statusBanner = document.createElement('p');
    this.statusBanner.className = 'ms-status-banner';

    header.append(titleRow, hud, this.statusBanner);

    this.boardWrapper = document.createElement('div');
    this.boardWrapper.className = 'ms-board-wrapper';

    this.gridElement = document.createElement('div');
    this.gridElement.className = 'ms-grid';
    this.gridElement.setAttribute('role', 'grid');
    this.boardWrapper.appendChild(this.gridElement);

    this.shell.append(header, this.boardWrapper);
    this.container.appendChild(this.shell);

    this.bestTimesModal = new BestTimesModal(this.shell);

    this.applyTheme(this.theme);
    this.bindEvents();
    this.unsubscribe = this.engine.subscribe((state) => this.render(state));
    this.render(this.engine.getState());
  }

  public destroy(): void {
    this.stopTimer();
    this.clearLongPress();
    this.unsubscribe();
    this.bestTimesModal.destroy();
    this.container.innerHTML = '';
  }

  private bindEvents(): void {
    this.themeToggleButton.addEventListener('click', () => {
      const nextTheme: ThemeMode = this.theme === 'dark' ? 'win95' : 'dark';
      this.applyTheme(nextTheme);
      saveTheme(nextTheme);
    });

    this.bestTimesButton.addEventListener('click', () => {
      const currentDiff = this.engine.getState().difficulty ?? 'beginner';
      this.bestTimesModal.open({ highlightDifficulty: currentDiff });
    });

    this.difficultySelect.addEventListener('change', () => {
      const selected = this.difficultySelect.value as Difficulty;
      this.explodedCells.clear();
      this.engine.reset(selected);
    });

    this.modeToggleButton.addEventListener('click', () => {
      this.touchMode = this.touchMode === 'reveal' ? 'flag' : 'reveal';
      this.updateModeButton();
    });

    this.resetButton.addEventListener('click', () => {
      this.explodedCells.clear();
      this.engine.reset();
    });

    // 整个棋盘容器禁止浏览器默认右键菜单
    this.boardWrapper.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (this.suppressNextContextMenu) {
        this.suppressNextContextMenu = false;
        return;
      }
      const coords = this.getCellCoordsFromEvent(event);
      if (!coords) return;
      this.engine.toggleFlag(coords.row, coords.col);
    });

    // 阻止中键默认滚动行为，并支持左右双键同时按下进行和弦排雷
    this.gridElement.addEventListener('mousedown', (event) => {
      if (event.button === 1) {
        event.preventDefault();
      }
      if (event.buttons === 3) {
        this.chordBothButtonsActive = true;
      }
    });

    this.gridElement.addEventListener('mouseup', (event) => {
      if (!this.chordBothButtonsActive) return;
      if (event.buttons === 0) {
        this.chordBothButtonsActive = false;
        this.suppressNextClick = true;
        this.suppressNextContextMenu = true;
        const coords = this.getCellCoordsFromEvent(event);
        if (coords) {
          this.triggerChord(coords.row, coords.col);
        }
      }
    });

    // 中键快捷排雷
    this.gridElement.addEventListener('auxclick', (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      const coords = this.getCellCoordsFromEvent(event);
      if (!coords) return;
      this.triggerChord(coords.row, coords.col);
    });

    // 左键点击：未翻开格按当前模式翻开/插旗；已翻开数字格支持直接快捷排雷
    this.gridElement.addEventListener('click', (event) => {
      if (this.suppressNextClick) {
        this.suppressNextClick = false;
        return;
      }
      if (this.longPressTriggered) {
        this.longPressTriggered = false;
        return;
      }
      const coords = this.getCellCoordsFromEvent(event);
      if (!coords) return;

      const state = this.engine.getState();
      const cell = state.grid[coords.row]?.[coords.col];
      if (!cell) return;

      if (cell.isRevealed) {
        if (cell.adjacentMines > 0) {
          this.triggerChord(coords.row, coords.col);
        }
        return;
      }

      if (this.touchMode === 'flag') {
        this.engine.toggleFlag(coords.row, coords.col);
      } else {
        this.triggerReveal(coords.row, coords.col);
      }
    });

    // 双击数字格也可触发和弦排雷
    this.gridElement.addEventListener('dblclick', (event) => {
      const coords = this.getCellCoordsFromEvent(event);
      if (!coords) return;
      this.triggerChord(coords.row, coords.col);
    });

    // 移动端触控长按（> 400ms）触发插旗
    this.gridElement.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'touch') return;
      const coords = this.getCellCoordsFromEvent(event);
      if (!coords) return;

      this.clearLongPress();
      this.longPressTriggered = false;
      this.pointerStart = { x: event.clientX, y: event.clientY };

      this.longPressTimer = window.setTimeout(() => {
        this.longPressTriggered = true;
        this.longPressTimer = null;
        this.engine.toggleFlag(coords.row, coords.col);
      }, LONG_PRESS_MS);
    });

    this.gridElement.addEventListener('pointermove', (event) => {
      if (!this.pointerStart || this.longPressTimer === null) return;
      const dx = event.clientX - this.pointerStart.x;
      const dy = event.clientY - this.pointerStart.y;
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
        this.clearLongPress();
      }
    });

    const cancelTouchTimer = (): void => {
      this.clearLongPress();
      this.pointerStart = null;
    };
    this.gridElement.addEventListener('pointerup', cancelTouchTimer);
    this.gridElement.addEventListener('pointercancel', cancelTouchTimer);
  }

  private applyTheme(theme: ThemeMode): void {
    this.theme = theme;
    document.documentElement.dataset.theme = theme;
    this.shell.dataset.theme = theme;

    if (theme === 'win95') {
      this.themeToggleButton.textContent = '🌙 切换暗黑';
      this.themeToggleButton.title = '当前为经典 Windows 95 复古风，点击切换至现代护眼暗黑模式';
    } else {
      this.themeToggleButton.textContent = '🪟 Win95 复古';
      this.themeToggleButton.title = '当前为现代护眼暗黑模式，点击切换至经典 Windows 95 立体灰白风';
    }
  }

  private triggerReveal(row: number, col: number): void {
    const nextState = this.engine.revealCell(row, col);
    if (nextState.status === 'lost' && nextState.grid[row]?.[col]?.isMine) {
      this.explodedCells.add(`${row},${col}`);
      this.renderGrid(nextState);
    }
  }

  private triggerChord(row: number, col: number): void {
    const prevState = this.engine.getState();
    const candidateMines: Position[] = [];
    const { rows, cols } = prevState.config;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = row + dr;
        const nc = col + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
          const neighbor = prevState.grid[nr][nc];
          if (!neighbor.isFlagged && neighbor.isMine) {
            candidateMines.push({ row: nr, col: nc });
          }
        }
      }
    }

    const nextState = this.engine.chordCell(row, col);
    if (nextState.status === 'lost') {
      for (const pos of candidateMines) {
        this.explodedCells.add(`${pos.row},${pos.col}`);
      }
      this.renderGrid(nextState);
    }
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private updateModeButton(): void {
    const isFlagMode = this.touchMode === 'flag';
    this.modeToggleButton.textContent = isFlagMode ? '🚩 插旗模式' : '⛏️ 翻开模式';
    this.modeToggleButton.classList.toggle('is-flag-mode', isFlagMode);
    this.modeToggleButton.setAttribute('aria-pressed', String(isFlagMode));
  }

  private getCellCoordsFromEvent(
    event: Event,
  ): { row: number; col: number } | null {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return null;
    const cellEl = target.closest<HTMLButtonElement>('button[data-row][data-col]');
    if (!cellEl) return null;

    const row = Number(cellEl.dataset.row);
    const col = Number(cellEl.dataset.col);
    if (Number.isNaN(row) || Number.isNaN(col)) return null;
    return { row, col };
  }

  private render(state: GameState): void {
    const transitionedToWon =
      this.prevStatus !== 'won' && state.status === 'won';
    this.prevStatus = state.status;

    if (state.status === 'idle') {
      this.explodedCells.clear();
    }

    if (state.difficulty !== null) {
      this.difficultySelect.value = state.difficulty;
    }

    this.minesDisplay.textContent = formatCounter(state.minesRemaining);
    this.resetButton.textContent = FACE_BY_STATUS[state.status];
    this.resetButton.dataset.status = state.status;
    this.statusBanner.textContent = STATUS_TEXT[state.status];
    this.statusBanner.dataset.status = state.status;

    this.syncTimer(state);
    this.renderGrid(state);

    if (transitionedToWon && state.difficulty !== null && state.startTime !== null) {
      const durationMs = Math.max(
        1,
        (state.endTime ?? Date.now()) - state.startTime,
      );
      const { rank } = recordBestTime(state.difficulty, durationMs);
      const timeLabel = formatDuration(durationMs);
      const winSummary =
        rank !== null
          ? `🎉 新纪录！本次用时 ${timeLabel}，位列当前难度第 ${rank} 名！`
          : `✅ 通关成功！本次用时 ${timeLabel}`;
      this.bestTimesModal.open({
        highlightDifficulty: state.difficulty,
        winSummary,
      });
    }
  }

  private renderGrid(state: GameState): void {
    const { rows, cols } = state.config;
    if (rows !== this.lastRows || cols !== this.lastCols) {
      this.lastRows = rows;
      this.lastCols = cols;
      this.gridElement.style.gridTemplateColumns = `repeat(${cols}, var(--cell-size))`;
      this.gridElement.innerHTML = '';

      const fragment = document.createDocumentFragment();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ms-cell';
          btn.dataset.row = String(r);
          btn.dataset.col = String(c);
          btn.setAttribute('aria-label', `第 ${r + 1} 行第 ${c + 1} 列`);
          fragment.appendChild(btn);
        }
      }
      this.gridElement.appendChild(fragment);
    }

    const isLost = state.status === 'lost';
    const buttons = this.gridElement.children;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = state.grid[r][c];
        const btn = buttons[r * cols + c] as HTMLButtonElement | undefined;
        if (!btn) continue;

        btn.className = 'ms-cell';
        btn.textContent = '';
        delete btn.dataset.adjacent;

        if (isLost && cell.isFlagged && !cell.isMine) {
          btn.classList.add('is-revealed', 'is-wrong-flag');
          btn.textContent = '❌';
          continue;
        }

        if (cell.isRevealed) {
          btn.classList.add('is-revealed');
          if (cell.isMine) {
            btn.classList.add('is-mine');
            if (this.explodedCells.has(`${r},${c}`)) {
              btn.classList.add('is-exploded');
            }
            btn.textContent = '💣';
          } else if (cell.adjacentMines > 0) {
            btn.dataset.adjacent = String(cell.adjacentMines);
            btn.textContent = String(cell.adjacentMines);
          }
        } else if (cell.isFlagged) {
          btn.classList.add('is-flagged');
          btn.textContent = '🚩';
        }
      }
    }
  }

  private syncTimer(state: GameState): void {
    this.updateTimerText(state);

    if (state.status === 'playing' && state.startTime !== null) {
      if (this.timerId === null) {
        this.timerId = window.setInterval(() => {
          this.updateTimerText(this.engine.getState());
        }, 250);
      }
    } else {
      this.stopTimer();
    }
  }

  private updateTimerText(state: GameState): void {
    if (state.startTime === null) {
      this.timerDisplay.textContent = '000';
      return;
    }
    const end = state.endTime ?? Date.now();
    const elapsedSeconds = Math.max(0, Math.floor((end - state.startTime) / 1000));
    this.timerDisplay.textContent = formatCounter(elapsedSeconds);
  }

  private stopTimer(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }
}
