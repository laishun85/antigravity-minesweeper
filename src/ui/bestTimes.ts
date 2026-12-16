import type { Difficulty } from '../core/types';

export interface BestTimeEntry {
  readonly durationMs: number;
  readonly dateIso: string;
}

export type BestTimesMap = Record<Difficulty, BestTimeEntry[]>;

const STORAGE_KEY = 'minesweeper:best-times:v1';
const TOP_LIMIT = 3;

const DIFFICULTY_LABELS: Readonly<Record<Difficulty, string>> = {
  beginner: '初级 (9×9)',
  intermediate: '中级 (16×16)',
  expert: '高级 (30×16)',
};

const DIFFICULTY_LIST: readonly Difficulty[] = ['beginner', 'intermediate', 'expert'];
const MEDALS: readonly string[] = ['🥇', '🥈', '🥉'];

function createEmptyMap(): BestTimesMap {
  return {
    beginner: [],
    intermediate: [],
    expert: [],
  };
}

function isValidEntry(item: unknown): item is BestTimeEntry {
  if (typeof item !== 'object' || item === null) return false;
  const rec = item as Record<string, unknown>;
  return (
    typeof rec.durationMs === 'number' &&
    Number.isFinite(rec.durationMs) &&
    rec.durationMs >= 0 &&
    typeof rec.dateIso === 'string' &&
    rec.dateIso.length > 0
  );
}

export function loadBestTimes(): BestTimesMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyMap();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return createEmptyMap();

    const obj = parsed as Record<string, unknown>;
    const map = createEmptyMap();
    for (const diff of DIFFICULTY_LIST) {
      const arr = obj[diff];
      if (Array.isArray(arr)) {
        map[diff] = arr
          .filter(isValidEntry)
          .sort((a, b) => a.durationMs - b.durationMs)
          .slice(0, TOP_LIMIT);
      }
    }
    return map;
  } catch {
    return createEmptyMap();
  }
}

export function saveBestTimes(map: BestTimesMap): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略隐私模式或配额受限导致的写入异常
  }
}

export function recordBestTime(
  difficulty: Difficulty,
  durationMs: number,
): { readonly rank: number | null; readonly entries: readonly BestTimeEntry[] } {
  const safeDuration = Math.max(1, Math.round(durationMs));
  const map = loadBestTimes();
  const list = map[difficulty];

  const newEntry: BestTimeEntry = {
    durationMs: safeDuration,
    dateIso: new Date().toISOString(),
  };

  let insertIndex = list.findIndex((item) => safeDuration < item.durationMs);
  if (insertIndex === -1) {
    insertIndex = list.length;
  }

  if (insertIndex >= TOP_LIMIT) {
    return { rank: null, entries: list };
  }

  const updated = [
    ...list.slice(0, insertIndex),
    newEntry,
    ...list.slice(insertIndex),
  ].slice(0, TOP_LIMIT);

  map[difficulty] = updated;
  saveBestTimes(map);

  return {
    rank: insertIndex + 1,
    entries: updated,
  };
}

export function clearBestTimes(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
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
    title.textContent = '🏆 最佳战绩 (Top 3)';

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
        entries.slice(0, TOP_LIMIT).forEach((entry, idx) => {
          const item = document.createElement('li');
          item.className = 'ms-best-item';

          const rankSpan = document.createElement('span');
          rankSpan.className = 'ms-best-rank';
          rankSpan.textContent = `${MEDALS[idx] ?? `#${idx + 1}`}`;

          const timeSpan = document.createElement('span');
          timeSpan.className = 'ms-best-time';
          timeSpan.textContent = formatDuration(entry.durationMs);

          const dateSpan = document.createElement('span');
          dateSpan.className = 'ms-best-date';
          dateSpan.textContent = formatDateShort(entry.dateIso);

          item.append(rankSpan, timeSpan, dateSpan);
          list.appendChild(item);
        });
        section.appendChild(list);
      }

      this.contentEl.appendChild(section);
    }
  }
}
