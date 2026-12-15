/**
 * 扫雷游戏核心类型定义
 *
 * 严格遵循分层架构规范：本文件及 `src/core/` 目录严禁引入任何 DOM API 或前端框架依赖。
 */

/**
 * 预设难度等级
 * - `beginner`: 初级 (9x9, 10 雷)
 * - `intermediate`: 中级 (16x16, 40 雷)
 * - `expert`: 高级 (30x16, 99 雷)
 */
export type Difficulty = 'beginner' | 'intermediate' | 'expert';

/**
 * 棋盘难度配置参数
 */
export interface DifficultyConfig {
  /** 棋盘行数（高度） */
  readonly rows: number;
  /** 棋盘列数（宽度） */
  readonly cols: number;
  /** 地雷总数 */
  readonly mines: number;
}

/**
 * 预设难度配置表
 */
export const DIFFICULTY_PRESETS: Readonly<Record<Difficulty, DifficultyConfig>> = {
  beginner: { rows: 9, cols: 9, mines: 10 },
  intermediate: { rows: 16, cols: 16, mines: 40 },
  expert: { rows: 16, cols: 30, mines: 99 },
} as const;

/**
 * 棋盘二维坐标
 */
export interface Position {
  readonly row: number;
  readonly col: number;
}

/**
 * 单个格子的状态
 */
export interface Cell {
  /** 所在行索引（从 0 开始） */
  readonly row: number;
  /** 所在列索引（从 0 开始） */
  readonly col: number;
  /** 是否已被翻开 */
  isRevealed: boolean;
  /** 是否已被插旗标记 */
  isFlagged: boolean;
  /** 是否埋有地雷 */
  isMine: boolean;
  /** 周围 8 个相邻格子中的地雷数量 (0-8) */
  adjacentMines: number;
}

/**
 * 棋盘二维网格结构（按 `[row][col]` 索引）
 */
export type BoardGrid = Cell[][];

/**
 * 游戏状态机
 * - `idle`: 未开始（棋盘已初始化，遵循延迟布雷原则，尚未生成地雷）
 * - `playing`: 进行中（首次点击已触发并完成布雷）
 * - `won`: 胜利（所有非雷格子均已翻开）
 * - `lost`: 失败（翻开了地雷格）
 */
export type GameStatus = 'idle' | 'playing' | 'won' | 'lost';

/**
 * 核心引擎对外暴露的游戏状态快照
 */
export interface GameState {
  /** 当前游戏状态 */
  readonly status: GameStatus;
  /** 当前难度标识（自定义配置时为 `null`） */
  readonly difficulty: Difficulty | null;
  /** 当前生效的棋盘配置 */
  readonly config: DifficultyConfig;
  /** 棋盘二维网格 */
  readonly grid: BoardGrid;
  /** 剩余未标记地雷数（总雷数 - 已插旗数） */
  readonly minesRemaining: number;
  /** 已插旗数量 */
  readonly flagCount: number;
  /** 已翻开的安全格数量 */
  readonly revealedCount: number;
  /** 是否尚未触发首次点击（用于延迟布雷判断） */
  readonly isFirstClick: boolean;
  /** 游戏开始时间戳（毫秒），`idle` 状态下为 `null` */
  readonly startTime: number | null;
  /** 游戏结束时间戳（毫秒），未结束时为 `null` */
  readonly endTime: number | null;
}

/**
 * 游戏状态变更监听器
 */
export type GameStateListener = (state: GameState) => void;

/**
 * 取消订阅函数
 */
export type Unsubscribe = () => void;

/**
 * 扫雷核心引擎对外暴露的接口定义
 *
 * `src/ui/` 视图层只能通过调用此接口的方法驱动状态更新。
 */
export interface IMinesweeperEngine {
  /**
   * 获取当前游戏状态快照
   */
  getState(): GameState;

  /**
   * 初始化或重置游戏至 `idle` 状态（延迟布雷，此时不生成地雷）
   * @param difficulty 预设难度名称或自定义配置；省略时沿用当前配置
   */
  reset(difficulty?: Difficulty | DifficultyConfig): GameState;

  /**
   * 翻开指定坐标的格子
   *
   * 若为首次点击（`isFirstClick === true`），引擎将先执行延迟布雷
   * （确保首击格及其周围 8 格安全），随后切换状态为 `playing` 并展开空白区域。
   */
  revealCell(row: number, col: number): GameState;

  /**
   * 切换指定坐标格子的插旗状态（仅对未翻开格子有效）
   */
  toggleFlag(row: number, col: number): GameState;

  /**
   * 快速展开（和弦操作）：当已翻开数字格周围的插旗数等于其 `adjacentMines` 时，
   * 自动翻开周围所有未插旗且未翻开的格子
   */
  chordCell(row: number, col: number): GameState;

  /**
   * 订阅游戏状态变化
   * @param listener 状态变更回调函数
   * @returns 取消订阅函数
   */
  subscribe(listener: GameStateListener): Unsubscribe;
}
