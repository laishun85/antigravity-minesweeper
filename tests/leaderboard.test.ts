import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_LEADERBOARD_STORAGE_KEY,
  Leaderboard,
  MAX_LEADERBOARD_ENTRIES,
  createEmptyLeaderboard,
  deserializeLeaderboard,
  recordLeaderboardScore,
  serializeLeaderboard,
  type StorageAdapter,
} from '../src/core/leaderboard';

function createMemoryStorage(initial: Record<string, string> = {}): StorageAdapter & {
  readonly store: Map<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

describe('Leaderboard 最佳用时排行榜纯逻辑测试', () => {
  describe('1. 难度隔离与前 5 名排序规则', () => {
    it('初始状态下初级、中级、高级榜单均为空且互不干扰', () => {
      const lb = new Leaderboard();

      expect(lb.getEntries('beginner')).toEqual([]);
      expect(lb.getEntries('intermediate')).toEqual([]);
      expect(lb.getEntries('expert')).toEqual([]);

      lb.record('beginner', 15000, '2026-12-16T10:00:00.000Z');
      lb.record('expert', 95000, '2026-12-16T10:05:00.000Z');

      expect(lb.getEntries('beginner')).toHaveLength(1);
      expect(lb.getEntries('intermediate')).toHaveLength(0);
      expect(lb.getEntries('expert')).toHaveLength(1);
    });

    it('应按用时升序排列，最多保留前 5 名，并返回准确名次', () => {
      const lb = new Leaderboard();
      const samples = [
        { ms: 40000, date: '2026-12-16T10:01:00.000Z', expectedRank: 1 },
        { ms: 20000, date: '2026-12-16T10:02:00.000Z', expectedRank: 1 },
        { ms: 50000, date: '2026-12-16T10:03:00.000Z', expectedRank: 3 },
        { ms: 10000, date: '2026-12-16T10:04:00.000Z', expectedRank: 1 },
        { ms: 30000, date: '2026-12-16T10:05:00.000Z', expectedRank: 3 },
      ];

      for (const s of samples) {
        const res = lb.record('intermediate', s.ms, s.date);
        expect(res.updated).toBe(true);
        expect(res.rank).toBe(s.expectedRank);
      }

      expect(lb.getEntries('intermediate').map((e) => e.durationMs)).toEqual([
        10000, 20000, 30000, 40000, 50000,
      ]);

      // 更快的新成绩（25s）应排第 3 名并挤掉原第 5 名（50s）
      const faster = lb.record('intermediate', 25000, new Date('2026-12-16T10:06:00.000Z'));
      expect(faster.updated).toBe(true);
      expect(faster.rank).toBe(3);
      expect(faster.entries).toHaveLength(MAX_LEADERBOARD_ENTRIES);
      expect(faster.entries.map((e) => e.durationMs)).toEqual([
        10000, 20000, 25000, 30000, 40000,
      ]);

      // 慢于第 5 名（45s）不应上榜
      const slower = lb.record('intermediate', 45000, '2026-12-16T10:07:00.000Z');
      expect(slower.updated).toBe(false);
      expect(slower.rank).toBeNull();
      expect(lb.getEntries('intermediate').map((e) => e.durationMs)).toEqual([
        10000, 20000, 25000, 30000, 40000,
      ]);
    });

    it('相同用时应保持先达成者优先；榜单已满时与第 5 名同分不上榜', () => {
      const lb = new Leaderboard();
      lb.record('beginner', 12000, '2026-12-16T08:00:00.000Z');
      const tie = lb.record('beginner', 12000, '2026-12-16T09:00:00.000Z');

      expect(tie.updated).toBe(true);
      expect(tie.rank).toBe(2);
      expect(lb.getEntries('beginner')).toEqual([
        { durationMs: 12000, recordedAt: '2026-12-16T08:00:00.000Z' },
        { durationMs: 12000, recordedAt: '2026-12-16T09:00:00.000Z' },
      ]);

      lb.record('beginner', 13000, '2026-12-16T09:01:00.000Z');
      lb.record('beginner', 14000, '2026-12-16T09:02:00.000Z');
      lb.record('beginner', 15000, '2026-12-16T09:03:00.000Z');

      const tieWithFifth = lb.record('beginner', 15000, '2026-12-16T10:00:00.000Z');
      expect(tieWithFifth.updated).toBe(false);
      expect(tieWithFifth.rank).toBeNull();
      expect(lb.getEntries('beginner')[4].recordedAt).toBe('2026-12-16T09:03:00.000Z');
    });

    it('应拒绝非法用时与空日期字符串', () => {
      const initial = createEmptyLeaderboard();

      expect(recordLeaderboardScore(initial, 'beginner', 0).updated).toBe(false);
      expect(recordLeaderboardScore(initial, 'beginner', -500).updated).toBe(false);
      expect(recordLeaderboardScore(initial, 'beginner', Number.NaN).updated).toBe(false);
      expect(
        recordLeaderboardScore(initial, 'beginner', Number.POSITIVE_INFINITY).updated,
      ).toBe(false);
      expect(recordLeaderboardScore(initial, 'beginner', 5000, '   ').updated).toBe(
        false,
      );
    });
  });

  describe('2. 纯数组初始状态与不可变性保护', () => {
    it('传入未排序或超长的 initialData 时应自动排序并截断至前 5 名', () => {
      const lb = new Leaderboard({
        initialData: {
          beginner: [
            { durationMs: 60000, recordedAt: '2026-12-16T01:00:00.000Z' },
            { durationMs: 10000, recordedAt: '2026-12-16T02:00:00.000Z' },
            { durationMs: 30000, recordedAt: '2026-12-16T03:00:00.000Z' },
            { durationMs: 20000, recordedAt: '2026-12-16T04:00:00.000Z' },
            { durationMs: 50000, recordedAt: '2026-12-16T05:00:00.000Z' },
            { durationMs: 40000, recordedAt: '2026-12-16T06:00:00.000Z' },
          ],
        },
      });

      expect(lb.getEntries('beginner').map((e) => e.durationMs)).toEqual([
        10000, 20000, 30000, 40000, 50000,
      ]);
    });

    it('修改对外返回的数组或对象副本不应污染内部状态', () => {
      const lb = new Leaderboard();
      lb.record('beginner', 8000, '2026-12-16T12:00:00.000Z');

      const entries = lb.getEntries('beginner') as {
        durationMs: number;
        recordedAt: string;
      }[];
      entries[0].durationMs = 999999;
      entries.push({ durationMs: 1000, recordedAt: '2026-12-16T12:01:00.000Z' });

      expect(lb.getEntries('beginner')).toEqual([
        { durationMs: 8000, recordedAt: '2026-12-16T12:00:00.000Z' },
      ]);
    });
  });

  describe('3. 序列化与反序列化容错', () => {
    it('serializeLeaderboard 与 deserializeLeaderboard 应无损往返', () => {
      const lb = new Leaderboard();
      lb.record('beginner', 9500, '2026-12-16T08:00:00.000Z');
      lb.record('expert', 120000, '2026-12-16T08:30:00.000Z');

      const raw = serializeLeaderboard(lb.getAll());
      const restored = deserializeLeaderboard(raw);

      expect(restored).toEqual(lb.getAll());
    });

    it('遇到损坏 JSON、空值或脏字段时应安全降级并过滤非法记录', () => {
      expect(deserializeLeaderboard(null)).toEqual(createEmptyLeaderboard());
      expect(deserializeLeaderboard(undefined)).toEqual(createEmptyLeaderboard());
      expect(deserializeLeaderboard('')).toEqual(createEmptyLeaderboard());
      expect(deserializeLeaderboard('{bad json')).toEqual(createEmptyLeaderboard());
      expect(deserializeLeaderboard('[1, 2, 3]')).toEqual(createEmptyLeaderboard());

      const dirtyJson = JSON.stringify({
        beginner: [
          { durationMs: 18000, recordedAt: '2026-12-16T09:00:00.000Z' },
          { durationMs: -5, recordedAt: '2026-12-16T09:01:00.000Z' },
          { durationMs: 'fast', recordedAt: '2026-12-16T09:02:00.000Z' },
          { durationMs: 12000, recordedAt: '' },
          null,
          { durationMs: 9000, recordedAt: '2026-12-16T09:03:00.000Z' },
        ],
        expert: 'invalid-list',
      });

      const cleaned = deserializeLeaderboard(dirtyJson);
      expect(cleaned.beginner).toEqual([
        { durationMs: 9000, recordedAt: '2026-12-16T09:03:00.000Z' },
        { durationMs: 18000, recordedAt: '2026-12-16T09:00:00.000Z' },
      ]);
      expect(cleaned.intermediate).toEqual([]);
      expect(cleaned.expert).toEqual([]);
    });
  });

  describe('4. 外部存储适配器集成', () => {
    it('应通过外部注入的 StorageAdapter 自动读取、持久化与清理记录', () => {
      const presetJson = JSON.stringify({
        beginner: [{ durationMs: 15000, recordedAt: '2026-12-15T10:00:00.000Z' }],
        intermediate: [],
        expert: [],
      });
      const storage = createMemoryStorage({
        [DEFAULT_LEADERBOARD_STORAGE_KEY]: presetJson,
      });
      const setItemSpy = vi.spyOn(storage, 'setItem');

      const lb = new Leaderboard({ storage });
      expect(lb.getEntries('beginner')).toHaveLength(1);

      // 写入新纪录触发持久化
      lb.record('beginner', 11000, '2026-12-16T10:00:00.000Z');
      expect(setItemSpy).toHaveBeenCalledTimes(1);

      // 使用同一 storage 新建实例应能读出最新前 2 名
      const reloaded = new Leaderboard({ storage });
      expect(reloaded.getEntries('beginner').map((e) => e.durationMs)).toEqual([
        11000, 15000,
      ]);

      // 清空单个难度保留其他难度
      reloaded.record('expert', 88000, '2026-12-16T11:00:00.000Z');
      reloaded.clear('beginner');
      expect(reloaded.getEntries('beginner')).toEqual([]);
      expect(reloaded.getEntries('expert')).toHaveLength(1);

      // 清空全部时调用 removeItem
      reloaded.clear();
      expect(storage.store.has(DEFAULT_LEADERBOARD_STORAGE_KEY)).toBe(false);
    });
  });
});
