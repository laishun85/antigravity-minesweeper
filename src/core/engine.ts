import {
  DIFFICULTY_PRESETS,
  type BoardGrid,
  type Cell,
  type Difficulty,
  type DifficultyConfig,
  type GameState,
  type GameStateListener,
  type GameStatus,
  type IMinesweeperEngine,
  type Position,
  type Unsubscribe,
} from './types';

const NEIGHBOR_OFFSETS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

/**
 * 扫雷核心游戏引擎（纯 TypeScript，零 DOM 依赖）
 */
export class MinesweeperEngine implements IMinesweeperEngine {
  private state: GameState;
  private readonly listeners: Set<GameStateListener>;

  constructor(initialDifficulty: Difficulty | DifficultyConfig = 'beginner') {
    this.listeners = new Set();
    const resolved = this.resolveDifficulty(initialDifficulty);
    this.state = this.createInitialState(resolved.difficulty, resolved.config);
  }

  public getState(): GameState {
    return this.state;
  }

  public reset(difficulty?: Difficulty | DifficultyConfig): GameState {
    const resolved =
      difficulty !== undefined
        ? this.resolveDifficulty(difficulty)
        : { difficulty: this.state.difficulty, config: this.state.config };

    this.state = this.createInitialState(resolved.difficulty, resolved.config);
    this.notify();
    return this.state;
  }

  public revealCell(row: number, col: number): GameState {
    if (!this.isInBounds(row, col)) {
      return this.state;
    }

    if (this.state.status === 'won' || this.state.status === 'lost') {
      return this.state;
    }

    const target = this.state.grid[row][col];
    if (target.isRevealed || target.isFlagged) {
      return this.state;
    }

    let status: GameStatus = this.state.status;
    let { isFirstClick, startTime, endTime, revealedCount } = this.state;

    if (isFirstClick) {
      this.placeMines(row, col);
      isFirstClick = false;
      status = 'playing';
      startTime = Date.now();
    }

    if (target.isMine) {
      this.revealAllMines();
      status = 'lost';
      endTime = Date.now();
    } else {
      revealedCount += this.floodFill(row, col);
      const totalSafeCells =
        this.state.config.rows * this.state.config.cols - this.state.config.mines;
      if (revealedCount >= totalSafeCells) {
        status = 'won';
        endTime = Date.now();
      }
    }

    this.state = {
      ...this.state,
      status,
      isFirstClick,
      startTime,
      endTime,
      revealedCount,
    };

    this.notify();
    return this.state;
  }

  public toggleFlag(row: number, col: number): GameState {
    if (!this.isInBounds(row, col)) {
      return this.state;
    }

    if (this.state.status === 'won' || this.state.status === 'lost') {
      return this.state;
    }

    const target = this.state.grid[row][col];
    if (target.isRevealed) {
      return this.state;
    }

    target.isFlagged = !target.isFlagged;
    const flagCount = this.state.flagCount + (target.isFlagged ? 1 : -1);
    const minesRemaining = this.state.config.mines - flagCount;

    this.state = {
      ...this.state,
      flagCount,
      minesRemaining,
    };

    this.notify();
    return this.state;
  }

  public chordCell(row: number, col: number): GameState {
    if (!this.isInBounds(row, col) || this.state.status !== 'playing') {
      return this.state;
    }

    const target = this.state.grid[row][col];
    if (!target.isRevealed || target.adjacentMines <= 0) {
      return this.state;
    }

    const neighbors = this.getNeighbors(row, col);
    const flaggedCount = neighbors.filter((n) => n.isFlagged).length;
    if (flaggedCount !== target.adjacentMines) {
      return this.state;
    }

    const candidates = neighbors.filter((n) => !n.isRevealed && !n.isFlagged);
    if (candidates.length === 0) {
      return this.state;
    }

    let status: GameStatus = this.state.status;
    let { endTime, revealedCount } = this.state;
    let hitMine = false;

    for (const neighbor of candidates) {
      if (neighbor.isRevealed) {
        continue;
      }
      if (neighbor.isMine) {
        hitMine = true;
      } else {
        revealedCount += this.floodFill(neighbor.row, neighbor.col);
      }
    }

    if (hitMine) {
      this.revealAllMines();
      status = 'lost';
      endTime = Date.now();
    } else {
      const totalSafeCells =
        this.state.config.rows * this.state.config.cols - this.state.config.mines;
      if (revealedCount >= totalSafeCells) {
        status = 'won';
        endTime = Date.now();
      }
    }

    this.state = {
      ...this.state,
      status,
      endTime,
      revealedCount,
    };

    this.notify();
    return this.state;
  }

  public subscribe(listener: GameStateListener): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private resolveDifficulty(input: Difficulty | DifficultyConfig): {
    difficulty: Difficulty | null;
    config: DifficultyConfig;
  } {
    if (typeof input === 'string') {
      return {
        difficulty: input,
        config: { ...DIFFICULTY_PRESETS[input] },
      };
    }
    return {
      difficulty: null,
      config: {
        rows: input.rows,
        cols: input.cols,
        mines: input.mines,
      },
    };
  }

  private createInitialState(
    difficulty: Difficulty | null,
    config: DifficultyConfig,
  ): GameState {
    const grid: BoardGrid = [];
    for (let r = 0; r < config.rows; r++) {
      const row: Cell[] = [];
      for (let c = 0; c < config.cols; c++) {
        row.push({
          row: r,
          col: c,
          isRevealed: false,
          isFlagged: false,
          isMine: false,
          adjacentMines: 0,
        });
      }
      grid.push(row);
    }

    return {
      status: 'idle',
      difficulty,
      config,
      grid,
      minesRemaining: config.mines,
      flagCount: 0,
      revealedCount: 0,
      isFirstClick: true,
      startTime: null,
      endTime: null,
    };
  }

  /**
   * 延迟布雷：确保首击格及其周围 8 格安全（若棋盘过小则至少保证首击格安全）
   */
  private placeMines(safeRow: number, safeCol: number): void {
    const { rows, cols, mines } = this.state.config;
    const totalCells = rows * cols;

    const extendedSafeZone = new Set<string>([`${safeRow},${safeCol}`]);
    for (const neighbor of this.getNeighbors(safeRow, safeCol)) {
      extendedSafeZone.add(`${neighbor.row},${neighbor.col}`);
    }

    // 若排除 3x3 安全区后剩余格子足够布雷，则使用完整 3x3 安全区；否则仅排除首击格
    const excludedKeys =
      totalCells - extendedSafeZone.size >= mines
        ? extendedSafeZone
        : new Set<string>([`${safeRow},${safeCol}`]);

    const candidates: Position[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!excludedKeys.has(`${r},${c}`)) {
          candidates.push({ row: r, col: c });
        }
      }
    }

    // Fisher-Yates 洗牌选取前 mines 个位置埋雷
    const minesToPlace = Math.min(mines, candidates.length);
    for (let i = 0; i < minesToPlace; i++) {
      const j = i + Math.floor(Math.random() * (candidates.length - i));
      const temp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = temp;

      const pos = candidates[i];
      this.state.grid[pos.row][pos.col].isMine = true;
    }

    // 计算所有非雷格子的周围雷数
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = this.state.grid[r][c];
        if (!cell.isMine) {
          cell.adjacentMines = this.getNeighbors(r, c).filter((n) => n.isMine).length;
        }
      }
    }
  }

  /**
   * 迭代式 BFS 洪泛展开空白区域，遇到边界数字格停止
   */
  private floodFill(startRow: number, startCol: number): number {
    const startCell = this.state.grid[startRow][startCol];
    if (startCell.isRevealed || startCell.isFlagged || startCell.isMine) {
      return 0;
    }

    const queue: Cell[] = [startCell];
    startCell.isRevealed = true;
    let newlyRevealed = 1;

    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      if (current.adjacentMines !== 0) {
        continue;
      }

      for (const neighbor of this.getNeighbors(current.row, current.col)) {
        if (!neighbor.isRevealed && !neighbor.isFlagged && !neighbor.isMine) {
          neighbor.isRevealed = true;
          newlyRevealed++;
          if (neighbor.adjacentMines === 0) {
            queue.push(neighbor);
          }
        }
      }
    }

    return newlyRevealed;
  }

  private revealAllMines(): void {
    for (const row of this.state.grid) {
      for (const cell of row) {
        if (cell.isMine) {
          cell.isRevealed = true;
        }
      }
    }
  }

  private getNeighbors(row: number, col: number): Cell[] {
    const neighbors: Cell[] = [];
    for (const [dr, dc] of NEIGHBOR_OFFSETS) {
      const nr = row + dr;
      const nc = col + dc;
      if (this.isInBounds(nr, nc)) {
        neighbors.push(this.state.grid[nr][nc]);
      }
    }
    return neighbors;
  }

  private isInBounds(row: number, col: number): boolean {
    const { rows, cols } = this.state.config;
    return row >= 0 && row < rows && col >= 0 && col < cols;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
