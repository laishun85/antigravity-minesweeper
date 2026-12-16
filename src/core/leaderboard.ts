import type { Difficulty } from './types';

/** 每个难度最多保留的最佳记录条数 */
export const MAX_LEADERBOARD_ENTRIES = 5;

/** 默认存储键名 */
export const DEFAULT_LEADERBOARD_STORAGE_KEY = 'minesweeper:leaderboard:v1';

const DIFFICULTIES: readonly Difficulty[] = ['beginner', 'intermediate', 'expert'];

/**
 * 单条排行榜最佳用时记录
 */
export interface LeaderboardEntry {
  /** 通关用时（毫秒，正数） */
  readonly durationMs: number;
  /** 记录达成时间（ISO 8601 字符串） */
  readonly recordedAt: string;
}

/**
 * 按难度分组的排行榜完整数据结构
 */
export type LeaderboardData = Readonly<Record<Difficulty, readonly LeaderboardEntry[]>>;

/**
 * 新增成绩后的返回结果
 */
export interface RecordScoreResult {
  /** 是否成功进入前 5 名榜单 */
  readonly updated: boolean;
  /** 进入榜单后的名次（1-5）；未上榜时为 `null` */
  readonly rank: number | null;
  /** 当前难度的最新前 5 名列表 */
  readonly entries: readonly LeaderboardEntry[];
  /** 更新后的完整排行榜数据快照 */
  readonly data: LeaderboardData;
}

/**
 * 外部注入的键值存储适配器接口（纯逻辑抽象，不耦合任何宿主环境存储实现）
 */
export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/**
 * 排行榜实例初始化选项
 */
export interface LeaderboardOptions {
  /** 可选的外部存储适配器 */
  readonly storage?: StorageAdapter;
  /** 存储键名，默认为 `DEFAULT_LEADERBOARD_STORAGE_KEY` */
  readonly storageKey?: string;
  /** 可选的纯内存初始数据（当未提供 storage 或 storage 为空时使用） */
  readonly initialData?: Partial<Record<Difficulty, readonly LeaderboardEntry[]>>;
}

/**
 * 创建空的排行榜数据
 */
export function createEmptyLeaderboard(): LeaderboardData {
  return {
    beginner: [],
    intermediate: [],
    expert: [],
  };
}

function isValidEntry(candidate: unknown): candidate is LeaderboardEntry {
  if (typeof candidate !== 'object' || candidate === null) {
    return false;
  }
  const record = candidate as Record<string, unknown>;
  return (
    typeof record.durationMs === 'number' &&
    Number.isFinite(record.durationMs) &&
    record.durationMs > 0 &&
    typeof record.recordedAt === 'string' &&
    record.recordedAt.trim().length > 0
  );
}

function normalizeEntries(entries: readonly unknown[]): readonly LeaderboardEntry[] {
  const valid: LeaderboardEntry[] = [];
  for (const item of entries) {
    if (isValidEntry(item)) {
      valid.push({
        durationMs: item.durationMs,
        recordedAt: item.recordedAt,
      });
    }
  }

  // 按用时升序排列；用时相同时保持原有先后顺序（先达成的排在前面）
  valid.sort((a, b) => a.durationMs - b.durationMs);
  return valid.slice(0, MAX_LEADERBOARD_ENTRIES);
}

/**
 * 规范化外部传入的排行榜数据对象
 */
export function normalizeLeaderboardData(
  input?: Partial<Record<Difficulty, readonly LeaderboardEntry[]>> | null,
): LeaderboardData {
  if (!input || typeof input !== 'object') {
    return createEmptyLeaderboard();
  }

  return {
    beginner: Array.isArray(input.beginner) ? normalizeEntries(input.beginner) : [],
    intermediate: Array.isArray(input.intermediate)
      ? normalizeEntries(input.intermediate)
      : [],
    expert: Array.isArray(input.expert) ? normalizeEntries(input.expert) : [],
  };
}

/**
 * 将排行榜数据序列化为 JSON 字符串
 */
export function serializeLeaderboard(data: LeaderboardData): string {
  const normalized = normalizeLeaderboardData(data);
  return JSON.stringify(normalized);
}

/**
 * 从 JSON 字符串安全反序列化排行榜数据（遇到非法数据自动降级为空榜单或过滤非法项）
 */
export function deserializeLeaderboard(raw: string | null | undefined): LeaderboardData {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return createEmptyLeaderboard();
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return createEmptyLeaderboard();
    }

    const obj = parsed as Record<string, unknown>;
    const result: Record<Difficulty, readonly LeaderboardEntry[]> = {
      beginner: [],
      intermediate: [],
      expert: [],
    };

    for (const diff of DIFFICULTIES) {
      const list = obj[diff];
      result[diff] = Array.isArray(list) ? normalizeEntries(list) : [];
    }

    return result;
  } catch {
    return createEmptyLeaderboard();
  }
}

/**
 * 纯函数：向指定难度的排行榜尝试写入一条新成绩，返回不可变的新状态及排名信息
 */
export function recordLeaderboardScore(
  data: LeaderboardData,
  difficulty: Difficulty,
  durationMs: number,
  recordedAt: string | Date = new Date(),
): RecordScoreResult {
  const currentEntries = data[difficulty];

  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return {
      updated: false,
      rank: null,
      entries: [...currentEntries],
      data,
    };
  }

  const isoDate =
    recordedAt instanceof Date ? recordedAt.toISOString() : recordedAt.trim();
  if (isoDate.length === 0) {
    return {
      updated: false,
      rank: null,
      entries: [...currentEntries],
      data,
    };
  }

  const newEntry: LeaderboardEntry = {
    durationMs,
    recordedAt: isoDate,
  };

  // 找到第一个严格大于当前用时的位置插入（相同用时排在已有记录之后）
  let insertIndex = currentEntries.findIndex((item) => durationMs < item.durationMs);
  if (insertIndex === -1) {
    insertIndex = currentEntries.length;
  }

  if (insertIndex >= MAX_LEADERBOARD_ENTRIES) {
    return {
      updated: false,
      rank: null,
      entries: [...currentEntries],
      data,
    };
  }

  const nextEntries = [
    ...currentEntries.slice(0, insertIndex),
    newEntry,
    ...currentEntries.slice(insertIndex),
  ].slice(0, MAX_LEADERBOARD_ENTRIES);

  const nextData: LeaderboardData = {
    ...data,
    [difficulty]: nextEntries,
  };

  return {
    updated: true,
    rank: insertIndex + 1,
    entries: nextEntries,
    data: nextData,
  };
}

/**
 * 扫雷最佳用时排行榜管理器（纯逻辑，支持注入存储适配器或纯内存状态）
 */
export class Leaderboard {
  private data: LeaderboardData;
  private readonly storage?: StorageAdapter;
  private readonly storageKey: string;

  constructor(options: LeaderboardOptions = {}) {
    this.storage = options.storage;
    this.storageKey = options.storageKey ?? DEFAULT_LEADERBOARD_STORAGE_KEY;

    if (this.storage) {
      const raw = this.storage.getItem(this.storageKey);
      this.data =
        raw !== null
          ? deserializeLeaderboard(raw)
          : normalizeLeaderboardData(options.initialData);
    } else {
      this.data = normalizeLeaderboardData(options.initialData);
    }
  }

  /**
   * 获取指定难度的前 5 名记录副本
   */
  public getEntries(difficulty: Difficulty): readonly LeaderboardEntry[] {
    return this.data[difficulty].map((entry) => ({ ...entry }));
  }

  /**
   * 获取完整排行榜数据快照
   */
  public getAll(): LeaderboardData {
    return {
      beginner: this.getEntries('beginner'),
      intermediate: this.getEntries('intermediate'),
      expert: this.getEntries('expert'),
    };
  }

  /**
   * 记录一次新的通关成绩
   */
  public record(
    difficulty: Difficulty,
    durationMs: number,
    recordedAt: string | Date = new Date(),
  ): RecordScoreResult {
    const result = recordLeaderboardScore(
      this.data,
      difficulty,
      durationMs,
      recordedAt,
    );

    if (result.updated) {
      this.data = result.data;
      this.persist();
    }

    return {
      updated: result.updated,
      rank: result.rank,
      entries: this.getEntries(difficulty),
      data: this.getAll(),
    };
  }

  /**
   * 清空指定难度或全部难度的排行榜记录
   */
  public clear(difficulty?: Difficulty): LeaderboardData {
    if (difficulty) {
      this.data = {
        ...this.data,
        [difficulty]: [],
      };
      this.persist();
    } else {
      this.data = createEmptyLeaderboard();
      if (this.storage?.removeItem) {
        this.storage.removeItem(this.storageKey);
      } else {
        this.persist();
      }
    }

    return this.getAll();
  }

  /**
   * 导出序列化后的 JSON 字符串
   */
  public serialize(): string {
    return serializeLeaderboard(this.data);
  }

  /**
   * 从序列化 JSON 字符串恢复并覆盖当前状态
   */
  public replaceFromSerialized(raw: string | null | undefined): LeaderboardData {
    this.data = deserializeLeaderboard(raw);
    this.persist();
    return this.getAll();
  }

  private persist(): void {
    if (this.storage) {
      this.storage.setItem(this.storageKey, serializeLeaderboard(this.data));
    }
  }
}
