import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MinesweeperEngine } from '../src/core/engine';
import {
  DIFFICULTY_PRESETS,
  type Cell,
  type DifficultyConfig,
  type GameState,
  type IMinesweeperEngine,
} from '../src/core/types';

function countCells(state: GameState, predicate: (cell: Cell) => boolean): number {
  let count = 0;
  for (const row of state.grid) {
    for (const cell of row) {
      if (predicate(cell)) {
        count++;
      }
    }
  }
  return count;
}

function getNeighbors(state: GameState, row: number, col: number): Cell[] {
  const neighbors: Cell[] = [];
  const { rows, cols } = state.config;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = row + dr;
      const nc = col + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
        neighbors.push(state.grid[nr][nc]);
      }
    }
  }
  return neighbors;
}

describe('MinesweeperEngine 黑盒契约测试', () => {
  let engine: IMinesweeperEngine;

  beforeEach(() => {
    engine = new MinesweeperEngine();
  });

  describe('1. 棋盘初始化与延迟布雷原则', () => {
    it('应正确初始化初级 (9x9, 10 雷) 棋盘', () => {
      const state = engine.reset('beginner');

      expect(state.status).toBe('idle');
      expect(state.difficulty).toBe('beginner');
      expect(state.config).toEqual(DIFFICULTY_PRESETS.beginner);
      expect(state.grid).toHaveLength(9);
      for (const row of state.grid) {
        expect(row).toHaveLength(9);
      }
      expect(state.minesRemaining).toBe(10);
      expect(state.flagCount).toBe(0);
      expect(state.revealedCount).toBe(0);
      expect(state.isFirstClick).toBe(true);
      expect(state.startTime).toBeNull();
      expect(state.endTime).toBeNull();
    });

    it('应正确初始化中级 (16x16, 40 雷) 棋盘', () => {
      const state = engine.reset('intermediate');

      expect(state.status).toBe('idle');
      expect(state.difficulty).toBe('intermediate');
      expect(state.config).toEqual(DIFFICULTY_PRESETS.intermediate);
      expect(state.grid).toHaveLength(16);
      for (const row of state.grid) {
        expect(row).toHaveLength(16);
      }
      expect(state.minesRemaining).toBe(40);
    });

    it('应正确初始化高级 (30x16, 99 雷) 棋盘', () => {
      const state = engine.reset('expert');

      expect(state.status).toBe('idle');
      expect(state.difficulty).toBe('expert');
      expect(state.config).toEqual(DIFFICULTY_PRESETS.expert);
      expect(state.grid).toHaveLength(16);
      for (const row of state.grid) {
        expect(row).toHaveLength(30);
      }
      expect(state.minesRemaining).toBe(99);
    });

    it('应支持自定义棋盘配置，且 difficulty 为 null', () => {
      const custom: DifficultyConfig = { rows: 6, cols: 8, mines: 5 };
      const state = engine.reset(custom);

      expect(state.difficulty).toBeNull();
      expect(state.config).toEqual(custom);
      expect(state.grid).toHaveLength(6);
      expect(state.grid[0]).toHaveLength(8);
      expect(state.minesRemaining).toBe(5);
    });

    it('初始化时遵循延迟布雷原则：棋盘上不应提前生成任何地雷', () => {
      const state = engine.reset('beginner');

      expect(countCells(state, (c) => c.isMine)).toBe(0);
      expect(countCells(state, (c) => c.isRevealed)).toBe(0);
      expect(countCells(state, (c) => c.isFlagged)).toBe(0);
    });
  });

  describe('2. 延迟布雷与首击安全', () => {
    it('首次点击后应生成精确数量的地雷，并将状态转为 playing', () => {
      engine.reset('beginner');
      const state = engine.revealCell(4, 4);

      expect(state.status).toBe('playing');
      expect(state.isFirstClick).toBe(false);
      expect(state.startTime).not.toBeNull();
      expect(state.endTime).toBeNull();
      expect(countCells(state, (c) => c.isMine)).toBe(10);
    });

    it('首击格子及其周围 8 格均应安全（无地雷）', () => {
      const testPositions = [
        [0, 0],
        [4, 4],
        [8, 8],
      ] as const;

      for (const [r, c] of testPositions) {
        const state = engine.reset('beginner');
        expect(state.isFirstClick).toBe(true);

        const afterClick = engine.revealCell(r, c);
        const clickedCell = afterClick.grid[r][c];
        expect(clickedCell.isMine).toBe(false);
        expect(clickedCell.isRevealed).toBe(true);

        const neighbors = getNeighbors(afterClick, r, c);
        for (const neighbor of neighbors) {
          expect(neighbor.isMine).toBe(false);
        }
      }
    });

    it('布雷后所有非雷格子的 adjacentMines 应与周围实际地雷数一致', () => {
      engine.reset('intermediate');
      const state = engine.revealCell(8, 8);

      for (const row of state.grid) {
        for (const cell of row) {
          if (!cell.isMine) {
            const actualMines = getNeighbors(state, cell.row, cell.col).filter(
              (n) => n.isMine,
            ).length;
            expect(cell.adjacentMines).toBe(actualMines);
          }
        }
      }
    });
  });

  describe('3. 插旗与取消插旗逻辑', () => {
    it('应对未翻开格子正确插旗和取消插旗，并同步更新计数', () => {
      engine.reset('beginner');

      let state = engine.toggleFlag(0, 0);
      expect(state.grid[0][0].isFlagged).toBe(true);
      expect(state.flagCount).toBe(1);
      expect(state.minesRemaining).toBe(9);

      state = engine.toggleFlag(0, 0);
      expect(state.grid[0][0].isFlagged).toBe(false);
      expect(state.flagCount).toBe(0);
      expect(state.minesRemaining).toBe(10);
    });

    it('已插旗的格子不可被直接翻开', () => {
      engine.reset('beginner');
      engine.toggleFlag(2, 3);

      const state = engine.revealCell(2, 3);
      expect(state.grid[2][3].isFlagged).toBe(true);
      expect(state.grid[2][3].isRevealed).toBe(false);
      expect(state.isFirstClick).toBe(true);
      expect(state.status).toBe('idle');
    });

    it('已翻开的格子不可插旗', () => {
      engine.reset('beginner');
      let state = engine.revealCell(4, 4);
      const prevFlagCount = state.flagCount;

      state = engine.toggleFlag(4, 4);
      expect(state.grid[4][4].isRevealed).toBe(true);
      expect(state.grid[4][4].isFlagged).toBe(false);
      expect(state.flagCount).toBe(prevFlagCount);
    });
  });

  describe('4. 空白格连片自动展开 (Flood Fill) 与边界数字停止规则', () => {
    it('点击空白格 (adjacentMines === 0) 时应连片展开至边界数字格并停止', () => {
      // 6x6 仅 1 颗雷，确保 (0, 0) 及其周围 8 格安全且 (0, 0) 周围雷数为 0
      engine.reset({ rows: 6, cols: 6, mines: 1 });
      const state = engine.revealCell(0, 0);

      expect(state.grid[0][0].isRevealed).toBe(true);
      expect(state.grid[0][0].adjacentMines).toBe(0);

      // 所有被翻开的格子都不能是雷
      for (const row of state.grid) {
        for (const cell of row) {
          if (cell.isRevealed) {
            expect(cell.isMine).toBe(false);
          }
          // 任何已翻开的 0 雷格，其周围 8 格必须全部被翻开（无遗漏）
          if (cell.isRevealed && cell.adjacentMines === 0) {
            for (const neighbor of getNeighbors(state, cell.row, cell.col)) {
              expect(neighbor.isRevealed).toBe(true);
            }
          }
        }
      }

      // 唯一地雷格不应被洪泛翻开
      expect(countCells(state, (c) => c.isMine && c.isRevealed)).toBe(0);
    });

    it('和弦操作 (chordCell)：周围插旗数等于 adjacentMines 时自动翻开周围未插旗格子', () => {
      engine.reset('beginner');
      let state = engine.revealCell(4, 4);
      expect(state.status).toBe('playing');

      // 找到一个已翻开的数字格，其周围包含尚未翻开的格子
      const targetCell = state.grid.flat().find((cell) => {
        if (!cell.isRevealed || cell.adjacentMines <= 0) return false;
        const neighbors = getNeighbors(state, cell.row, cell.col);
        return neighbors.some((n) => !n.isRevealed);
      });
      expect(targetCell).toBeDefined();

      // 将该数字格周围的所有地雷插旗
      for (const neighbor of getNeighbors(state, targetCell!.row, targetCell!.col)) {
        if (neighbor.isMine && !neighbor.isFlagged) {
          state = engine.toggleFlag(neighbor.row, neighbor.col);
        }
      }

      state = engine.chordCell(targetCell!.row, targetCell!.col);
      for (const neighbor of getNeighbors(state, targetCell!.row, targetCell!.col)) {
        if (!neighbor.isFlagged) {
          expect(neighbor.isRevealed).toBe(true);
        }
      }
    });
  });

  describe('5. 胜负判定与状态机终态锁定', () => {
    it('踩到地雷应立即判定失败 (lost)，暴露所有地雷且锁定后续操作', () => {
      engine.reset('beginner');
      let state = engine.revealCell(4, 4);
      expect(state.status).toBe('playing');

      // 找到一颗地雷并点击
      const mineCell = state.grid.flat().find((c) => c.isMine);
      expect(mineCell).toBeDefined();

      state = engine.revealCell(mineCell!.row, mineCell!.col);
      expect(state.status).toBe('lost');
      expect(state.endTime).not.toBeNull();

      // 失败后所有地雷都应暴露
      const unrevealedMines = countCells(state, (c) => c.isMine && !c.isRevealed);
      expect(unrevealedMines).toBe(0);

      // 终态锁定：后续翻开或插旗不应改变状态
      const safeUnrevealed = state.grid.flat().find((c) => !c.isMine && !c.isRevealed);
      if (safeUnrevealed) {
        const afterReveal = engine.revealCell(safeUnrevealed.row, safeUnrevealed.col);
        expect(afterReveal.status).toBe('lost');
        expect(afterReveal.grid[safeUnrevealed.row][safeUnrevealed.col].isRevealed).toBe(false);

        const afterFlag = engine.toggleFlag(safeUnrevealed.row, safeUnrevealed.col);
        expect(afterFlag.grid[safeUnrevealed.row][safeUnrevealed.col].isFlagged).toBe(false);
      }
    });

    it('翻开所有非雷格子后应立即判定胜利 (won)', () => {
      engine.reset({ rows: 4, cols: 4, mines: 2 });
      let state = engine.revealCell(0, 0);

      // 依次翻开所有未翻开的非雷格子
      for (let r = 0; r < state.config.rows; r++) {
        for (let c = 0; c < state.config.cols; c++) {
          const current = engine.getState();
          if (current.status !== 'playing') break;
          const cell = current.grid[r][c];
          if (!cell.isMine && !cell.isRevealed) {
            state = engine.revealCell(r, c);
          }
        }
      }

      expect(state.status).toBe('won');
      expect(state.endTime).not.toBeNull();
      expect(state.revealedCount).toBe(4 * 4 - 2);
    });
  });

  describe('6. 状态订阅 (subscribe)', () => {
    it('状态变更时应通知订阅者，取消订阅后不再通知', () => {
      const listener = vi.fn();
      const unsubscribe = engine.subscribe(listener);

      engine.reset('beginner');
      engine.toggleFlag(0, 0);
      expect(listener).toHaveBeenCalledTimes(2);

      unsubscribe();
      engine.toggleFlag(0, 0);
      expect(listener).toHaveBeenCalledTimes(2);
    });
  });
});
