import {
  DEFAULT_LEADERBOARD_STORAGE_KEY,
  MAX_LEADERBOARD_ENTRIES,
  createEmptyLeaderboard,
  deserializeLeaderboard,
  recordLeaderboardScore,
  serializeLeaderboard,
  type LeaderboardData,
  type RecordScoreResult,
} from '../core/leaderboard';
import type { Difficulty } from '../core/types';

const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  beginner: '初级 (9×9)',
  intermediate: '中级 (16×16)',
  expert: '高级 (30×16)',
};

const DIFFICULTY_LIST: readonly Difficulty[] = ['beginner', 'intermediate', 'expert'];
const RANK_BADGES: readonly string[] = ['🥇', '🥈', '🥉', '4.', '5.'];

function readRawStorage(): string | null {
  try {
    return window.localStorage.getItem(DEFAULT_LEADERBOARD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeRawStorage(serialized: string): void {
  try {
    window.localStorage.setItem(DEFAULT_LEADERBOARD_STORAGE_KEY, serialized);
  } catch {
    // 忽略隐私模式或配额受限导致的写入异常
  }
}

/**
 * 读取并反序列化本地排行榜数据（底层校验、排序与前 5 截断由 `src/core/leaderboard.ts` 完成）
 */
export function loadBestTimes(): LeaderboardData {
  return deserializeLeaderboard(readRawStorage());
}

/**
 * 记录新通关用时并持久化（底层排序、前 5 名截断与序列化直接复用 `src/core/leaderboard.ts` 纯函数）
 */
export function recordBestTime(
  difficulty: Difficulty,
  durationMs: number,
): RecordScoreResult {
  const safeDuration = Math.max(1, Math.round(durationMs));
  const currentData = loadBestTimes();
  const result = recordLeaderboardScore(currentData, difficulty, safeDuration);

  if (result.updated) {
    writeRawStorage(serializeLeaderboard(result.data));
  }

  return result;
}

/**
 * 清空本地最佳战绩记录
 */
export function clearBestTimes(): LeaderboardData {
  try {
    window.localStorage.removeItem(DEFAULT_LEADERBOARD_STORAGE_KEY);
  } catch {
    // ignore
  }
  return createEmptyLeaderboard();
}

export function formatDuration(durationMs: number): string {
  const seconds = durationMs / 1000;
  return `${seconds.toFixed(1)} 秒`;
}

function formatDateShort(dateIso: string): string {
  const d = new Date(dateIso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 最佳战绩（Best Times）弹窗视图组件
 */
export class BestTimesModal {
  private readonly backdrop: HTMLElement;
  private readonly messageEl: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly handleKeyDown: (event: KeyboardEvent) => void;
  private activeDifficulty: Difficulty;

  constructor(parent: HTMLElement) {
    this.activeDifficulty = 'beginner';

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'ms-modal-backdrop';
    this.backdrop.hidden = true;

    const dialog = document.createElement('div');
    dialog.className = 'ms-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'ms-best-times-title');

    const header = document.createElement('div');
    header.className = 'ms-modal-header';

    const title = document.createElement('h2');
    title.id = 'ms-best-times-title';
    title.className = 'ms-modal-title';
    title.textContent = `🏆 最佳战绩 (Top ${MAX_LEADERBOARD_ENTRIES})`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ms-modal-close';
    closeBtn.setAttribute('aria-label', '关闭最佳战绩弹窗');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());

    header.append(title, closeBtn);

    this.messageEl = document.createElement('p');
    this.messageEl.className = 'ms-modal-highlight';
    this.messageEl.hidden = true;

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'ms-modal-body';

    const footer = document.createElement('div');
    footer.className = 'ms-modal-footer';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ms-btn ms-btn-subtle';
    clearBtn.textContent = '清空记录';
    clearBtn.addEventListener('click', () => {
      clearBestTimes();
      this.messageEl.hidden = true;
      this.renderContent();
    });

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'ms-btn';
    confirmBtn.textContent = '确定';
    confirmBtn.addEventListener('click', () => this.close());

    footer.append(clearBtn, confirmBtn);

    dialog.append(header, this.messageEl, this.contentEl, footer);
    this.backdrop.appendChild(dialog);

    this.backdrop.addEventListener('click', (event) => {
      if (event.target === this.backdrop) {
        this.close();
      }
    });

    this.handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !this.backdrop.hidden) {
        this.close();
      }
    };
    window.addEventListener('keydown', this.handleKeyDown);

    parent.appendChild(this.backdrop);
  }

  public open(options?: {
    highlightDifficulty?: Difficulty;
    winSummary?: string;
  }): void {
    if (options?.highlightDifficulty) {
      this.activeDifficulty = options.highlightDifficulty;
    }

    if (options?.winSummary) {
      this.messageEl.textContent = options.winSummary;
      this.messageEl.hidden = false;
    } else {
      this.messageEl.textContent = '';
      this.messageEl.hidden = true;
    }

    this.renderContent();
    this.backdrop.hidden = false;
  }

  public close(): void {
    this.backdrop.hidden = true;
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.backdrop.remove();
  }

  private renderContent(): void {
    const map = loadBestTimes();
    this.contentEl.innerHTML = '';

    for (const diff of DIFFICULTY_LIST) {
      const section = document.createElement('section');
      section.className = 'ms-best-section';
      if (diff === this.activeDifficulty) {
        section.classList.add('is-active-difficulty');
      }

      const heading = document.createElement('h3');
      heading.className = 'ms-best-heading';
      heading.textContent = DIFFICULTY_LABELS[diff];
      section.appendChild(heading);

      const entries = map[diff];
      if (entries.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'ms-best-empty';
        empty.textContent = '暂无通关记录';
        section.appendChild(empty);
      } else {
        const list = document.createElement('ol');
        list.className = 'ms-best-list';
        entries.forEach((entry, idx) => {
          const item = document.createElement('li');
          item.className = 'ms-best-item';

          const rankSpan = document.createElement('span');
          rankSpan.className = 'ms-best-rank';
          rankSpan.textContent = RANK_BADGES[idx] ?? `${idx + 1}.`;

          const timeSpan = document.createElement('span');
          timeSpan.className = 'ms-best-time';
          timeSpan.textContent = formatDuration(entry.durationMs);

          const dateSpan = document.createElement('span');
          dateSpan.className = 'ms-best-date';
          dateSpan.textContent = formatDateShort(entry.recordedAt);

          item.append(rankSpan, timeSpan, dateSpan);
          list.appendChild(item);
        });
        section.appendChild(list);
      }

      this.contentEl.appendChild(section);
    }
  }
}
