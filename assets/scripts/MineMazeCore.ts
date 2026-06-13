export type DifficultyId = "easy" | "normal" | "hard";
export type GameMode = "classic" | "daily";
export type GameStatus = "playing" | "won" | "lost-step" | "lost-time";
export type ProbeResult = null | "safe" | "mine";

export interface Point {
  x: number;
  y: number;
}

export interface DifficultyConfig {
  label: string;
  width: number;
  height: number;
  timeLimit: number;
  probeCount: number;
  insightEvery: number;
  safeBeaconEvery: number;
  minMainPathLength: number;
  branchGoalMin: number;
  branchGoalMax: number;
  branchLengthMin: number;
  branchLengthMax: number;
  minDeadEnds: number;
}

export interface MazeCell {
  x: number;
  y: number;
  safe: boolean;
  mine: boolean;
  clue: number;
  visited: boolean;
  discovered: boolean;
  knownSafe: boolean;
  knownMine: boolean;
  inferred: boolean;
  pathHint: boolean;
  safeBeacon: boolean;
  junction: boolean;
  probeResult: ProbeResult;
}

export interface MoveResult {
  moved: boolean;
  status: GameStatus;
  cell?: MazeCell;
  firstVisit?: boolean;
  scoreDelta?: number;
  guidance?: Point | null;
}

export interface ProbeActionResult {
  probed: boolean;
  result?: "safe" | "mine";
  cell?: MazeCell;
  scoreDelta?: number;
}

export interface ReviveResult {
  revived: boolean;
  position?: Point;
  penalty?: number;
}

export interface LevelSummary {
  safeCells: number;
  deadEnds: number;
  junctions: number;
  mainPathLength: number;
  seedText: string;
}

export const difficulties: Record<DifficultyId, DifficultyConfig> = {
  easy: {
    label: "新手",
    width: 10,
    height: 8,
    timeLimit: 300,
    probeCount: 7,
    insightEvery: 3,
    safeBeaconEvery: 4,
    minMainPathLength: 15,
    branchGoalMin: 18,
    branchGoalMax: 26,
    branchLengthMin: 2,
    branchLengthMax: 5,
    minDeadEnds: 7,
  },
  normal: {
    label: "标准",
    width: 12,
    height: 10,
    timeLimit: 300,
    probeCount: 5,
    insightEvery: 4,
    safeBeaconEvery: 5,
    minMainPathLength: 22,
    branchGoalMin: 32,
    branchGoalMax: 46,
    branchLengthMin: 3,
    branchLengthMax: 8,
    minDeadEnds: 12,
  },
  hard: {
    label: "挑战",
    width: 14,
    height: 11,
    timeLimit: 300,
    probeCount: 4,
    insightEvery: 5,
    safeBeaconEvery: 6,
    minMainPathLength: 30,
    branchGoalMin: 48,
    branchGoalMax: 70,
    branchLengthMin: 4,
    branchLengthMax: 10,
    minDeadEnds: 18,
  },
};

export class MineMazeCore {
  public settings: DifficultyConfig;
  public difficulty: DifficultyId;
  public mode: GameMode = "classic";
  public board: MazeCell[][] = [];
  public player: Point = { x: 0, y: 0 };
  public entrance: Point = { x: 0, y: 0 };
  public exit: Point = { x: 0, y: 0 };
  public remainingTime = 0;
  public status: GameStatus = "playing";
  public probesRemaining = 0;
  public probesUsed = 0;
  public revivesRemaining = 1;
  public revivesUsed = 0;
  public shareGiftClaimed = false;
  public steps = 0;
  public safeMoves = 0;
  public combo = 0;
  public bestCombo = 0;
  public score = 0;
  public lastGuidance: Point | null = null;
  public levelSummary: LevelSummary = {
    safeCells: 0,
    deadEnds: 0,
    junctions: 0,
    mainPathLength: 0,
    seedText: "",
  };

  private safeCellKeys = new Set<string>();
  private mainPath: Point[] = [];
  private lastSafePosition: Point = { x: 0, y: 0 };
  private rngState = 1;
  private seedText = "";

  public constructor(difficulty: DifficultyId = "normal") {
    this.difficulty = difficulty;
    this.settings = { ...difficulties[difficulty] };
    this.reset(difficulty);
  }

  public reset(difficulty: DifficultyId = this.difficulty, seedText = ""): void {
    this.mode = seedText ? "daily" : "classic";
    this.difficulty = difficulty;
    this.settings = { ...difficulties[difficulty] };
    this.seedText = seedText || `classic-${Date.now()}-${Math.random()}`;
    this.rngState = this.hashSeed(`${difficulty}-${this.seedText}`);

    const level = this.generateLevel();
    this.board = level.board;
    this.safeCellKeys = level.safeCellKeys;
    this.mainPath = level.mainPath;
    this.entrance = level.entrance;
    this.exit = level.exit;
    this.player = { ...level.entrance };
    this.lastSafePosition = { ...level.entrance };
    this.remainingTime = this.settings.timeLimit;
    this.status = "playing";
    this.probesRemaining = this.settings.probeCount;
    this.probesUsed = 0;
    this.revivesRemaining = 1;
    this.revivesUsed = 0;
    this.shareGiftClaimed = false;
    this.steps = 0;
    this.safeMoves = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.score = 0;
    this.lastGuidance = null;
    this.levelSummary = level.summary;
    this.refreshTacticalInfo();
  }

  public resetDaily(difficulty: DifficultyId = this.difficulty, date = new Date()): void {
    this.reset(difficulty, this.getDailySeedText(date));
  }

  public getDailySeedText(date = new Date()): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `daily-${year}-${month}-${day}`;
  }

  public tick(seconds = 1): GameStatus {
    if (this.status !== "playing") {
      return this.status;
    }

    this.remainingTime = Math.max(0, this.remainingTime - seconds);
    if (this.remainingTime === 0) {
      this.status = "lost-time";
      this.combo = 0;
    }
    return this.status;
  }

  public move(targetX: number, targetY: number): MoveResult {
    if (this.status !== "playing" || !this.isAdjacentMove(targetX, targetY)) {
      return { moved: false, status: this.status };
    }

    this.clearPathHints();
    const cell = this.board[targetY][targetX];
    this.player = { x: targetX, y: targetY };
    this.steps += 1;

    if (cell.mine) {
      cell.discovered = true;
      cell.knownMine = true;
      cell.inferred = true;
      this.combo = 0;
      this.score = Math.max(0, this.score - 90);
      this.status = "lost-step";
      return { moved: true, status: this.status, cell, scoreDelta: -90 };
    }

    const firstVisit = !cell.visited;
    cell.visited = true;
    cell.knownSafe = true;
    cell.discovered = true;
    this.lastSafePosition = { x: targetX, y: targetY };

    let scoreDelta = 0;
    if (firstVisit) {
      this.safeMoves += 1;
      this.combo += 1;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      scoreDelta = 16 + Math.min(this.combo, 14) * 4;
      if (cell.safeBeacon) {
        scoreDelta += 12;
      }
      this.score += scoreDelta;
    }

    if (targetX === this.exit.x && targetY === this.exit.y) {
      this.status = "won";
      const timeBonus = Math.ceil(this.remainingTime) * 2;
      const probeBonus = this.probesRemaining * 45;
      const comboBonus = this.bestCombo * 10;
      scoreDelta += timeBonus + probeBonus + comboBonus;
      this.score += timeBonus + probeBonus + comboBonus;
      this.refreshTacticalInfo();
      return { moved: true, status: this.status, cell, firstVisit, scoreDelta };
    }

    this.refreshTacticalInfo();
    const guidance = firstVisit ? this.updateGuidance() : null;
    return { moved: true, status: this.status, cell, firstVisit, scoreDelta, guidance };
  }

  public probe(targetX: number, targetY: number): ProbeActionResult {
    if (this.status !== "playing" || this.probesRemaining <= 0 || !this.isAdjacentMove(targetX, targetY)) {
      return { probed: false };
    }

    const cell = this.board[targetY][targetX];
    this.probesRemaining -= 1;
    this.probesUsed += 1;
    cell.discovered = true;
    cell.probeResult = cell.mine ? "mine" : "safe";
    cell.knownMine = cell.mine;
    cell.knownSafe = !cell.mine;
    cell.inferred = true;
    this.refreshTacticalInfo();

    const scoreDelta = cell.mine ? 12 : 6;
    this.score += scoreDelta;

    return {
      probed: true,
      result: cell.probeResult,
      cell,
      scoreDelta,
    };
  }

  public revive(): ReviveResult {
    if (this.status !== "lost-step" || this.revivesRemaining <= 0) {
      return { revived: false };
    }

    this.revivesRemaining -= 1;
    this.revivesUsed += 1;
    const penalty = 120;
    this.score = Math.max(0, this.score - penalty);
    this.remainingTime = Math.max(20, this.remainingTime - 20);
    this.player = { ...this.lastSafePosition };
    this.status = "playing";
    this.combo = 0;
    this.refreshTacticalInfo();
    return { revived: true, position: { ...this.player }, penalty };
  }

  public claimShareGift(): boolean {
    if (this.shareGiftClaimed || this.status !== "playing") {
      return false;
    }

    this.shareGiftClaimed = true;
    this.probesRemaining += 1;
    this.remainingTime = Math.min(this.settings.timeLimit, this.remainingTime + 20);
    this.score += 30;
    return true;
  }

  public isVisibleCell(x: number, y: number): boolean {
    const dx = Math.abs(x - this.player.x);
    const dy = Math.abs(y - this.player.y);
    return dx <= 1 && dy <= 1;
  }

  public isAdjacentMove(x: number, y: number): boolean {
    const dx = Math.abs(x - this.player.x);
    const dy = Math.abs(y - this.player.y);
    return dx + dy === 1;
  }

  public getAdjacentCells(): Point[] {
    return this.getOrthogonalNeighbors(this.player.x, this.player.y);
  }

  public getNextStepToExit(): Point | null {
    const queue: Point[] = [{ ...this.player }];
    const parent = new Map<string, string | null>();
    parent.set(this.keyOf(this.player.x, this.player.y), null);

    while (queue.length) {
      const current = queue.shift();
      if (!current) {
        break;
      }

      if (current.x === this.exit.x && current.y === this.exit.y) {
        break;
      }

      for (const next of this.getOrthogonalNeighbors(current.x, current.y)) {
        const nextKey = this.keyOf(next.x, next.y);
        if (parent.has(nextKey) || !this.safeCellKeys.has(nextKey)) {
          continue;
        }
        parent.set(nextKey, this.keyOf(current.x, current.y));
        queue.push(next);
      }
    }

    const exitKey = this.keyOf(this.exit.x, this.exit.y);
    if (!parent.has(exitKey)) {
      return null;
    }

    let currentKey = exitKey;
    let previousKey = parent.get(currentKey);
    const playerKey = this.keyOf(this.player.x, this.player.y);

    while (previousKey && previousKey !== playerKey) {
      currentKey = previousKey;
      previousKey = parent.get(currentKey) ?? null;
    }

    return previousKey === playerKey ? this.parseKey(currentKey) : null;
  }

  public getProgressRatio(): number {
    const totalSafeCells = Math.max(1, this.safeCellKeys.size);
    return Math.min(1, this.safeMoves / totalSafeCells);
  }

  public getKnownSafeAdjacentCount(): number {
    return this.getAdjacentCells().filter((cell) => this.board[cell.y][cell.x].knownSafe).length;
  }

  private refreshTacticalInfo(): void {
    this.revealAroundPlayer();
    this.markGuaranteedSafeMoves();
    this.runLocalInference();
  }

  private revealAroundPlayer(): void {
    for (let y = 0; y < this.settings.height; y += 1) {
      for (let x = 0; x < this.settings.width; x += 1) {
        if (this.isVisibleCell(x, y)) {
          this.board[y][x].discovered = true;
        }
      }
    }
  }

  private markGuaranteedSafeMoves(): void {
    const current = this.board[this.player.y][this.player.x];
    current.knownSafe = true;
    current.discovered = true;

    // The game should rarely force blind guessing: all directly walkable safe exits
    // from the current tile are shown as known-safe options.
    for (const next of this.getAdjacentCells()) {
      const cell = this.board[next.y][next.x];
      if (cell.safe) {
        cell.knownSafe = true;
        cell.discovered = true;
      }
    }
  }

  private runLocalInference(): void {
    for (let pass = 0; pass < 3; pass += 1) {
      let changed = false;

      for (let y = 0; y < this.settings.height; y += 1) {
        for (let x = 0; x < this.settings.width; x += 1) {
          const clueCell = this.board[y][x];
          if (!clueCell.discovered || clueCell.knownMine) {
            continue;
          }

          const neighbors = this.getAllNeighbors(x, y).map((point) => this.board[point.y][point.x]);
          const knownMines = neighbors.filter((cell) => cell.knownMine).length;
          const unknown = neighbors.filter((cell) => !cell.knownMine && !cell.knownSafe);
          const minesLeft = clueCell.clue - knownMines;

          if (unknown.length === 0 || minesLeft < 0) {
            continue;
          }

          if (minesLeft === 0) {
            for (const cell of unknown) {
              if (!cell.knownSafe) {
                cell.knownSafe = true;
                cell.inferred = true;
                cell.discovered = true;
                changed = true;
              }
            }
          } else if (minesLeft === unknown.length) {
            for (const cell of unknown) {
              if (!cell.knownMine) {
                cell.knownMine = true;
                cell.inferred = true;
                cell.discovered = true;
                changed = true;
              }
            }
          }
        }
      }

      if (!changed) {
        return;
      }
    }
  }

  private updateGuidance(): Point | null {
    if (this.combo < 2 || this.combo % this.settings.insightEvery !== 0) {
      this.lastGuidance = null;
      return null;
    }

    const nextStep = this.getNextStepToExit();
    if (!nextStep) {
      this.lastGuidance = null;
      return null;
    }

    this.board[nextStep.y][nextStep.x].pathHint = true;
    this.board[nextStep.y][nextStep.x].discovered = true;
    this.board[nextStep.y][nextStep.x].knownSafe = true;
    this.lastGuidance = nextStep;
    return nextStep;
  }

  private clearPathHints(): void {
    this.lastGuidance = null;
    for (const row of this.board) {
      for (const cell of row) {
        cell.pathHint = false;
      }
    }
  }

  private keyOf(x: number, y: number): string {
    return `${x},${y}`;
  }

  private parseKey(key: string): Point {
    const [x, y] = key.split(",").map(Number);
    return { x, y };
  }

  private hashSeed(seed: string): number {
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0 || 1;
  }

  private random(): number {
    this.rngState = Math.imul(1664525, this.rngState) + 1013904223;
    return (this.rngState >>> 0) / 4294967296;
  }

  private randomInt(min: number, max: number): number {
    return Math.floor(this.random() * (max - min + 1)) + min;
  }

  private shuffle<T>(list: T[]): T[] {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  private inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.settings.width && y >= 0 && y < this.settings.height;
  }

  private getOrthogonalNeighbors(x: number, y: number): Point[] {
    return [
      { x: x + 1, y },
      { x: x - 1, y },
      { x, y: y + 1 },
      { x, y: y - 1 },
    ].filter((cell) => this.inBounds(cell.x, cell.y));
  }

  private getAllNeighbors(x: number, y: number): Point[] {
    const cells: Point[] = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx;
        const ny = y + dy;
        if (this.inBounds(nx, ny)) {
          cells.push({ x: nx, y: ny });
        }
      }
    }
    return cells;
  }

  private generateMainPath(): null | { entrance: Point; exit: Point; path: Point[] } {
    for (let attempt = 0; attempt < 280; attempt += 1) {
      const entrance = { x: 0, y: this.randomInt(1, this.settings.height - 2) };
      const visited = new Set([this.keyOf(entrance.x, entrance.y)]);
      const path = [entrance];
      const maxSteps = Math.floor(this.settings.width * this.settings.height * 0.82);

      while (path.length < maxSteps) {
        const current = path[path.length - 1];
        if (current.x === this.settings.width - 1 && path.length >= this.settings.minMainPathLength) {
          return {
            entrance,
            exit: current,
            path,
          };
        }

        const candidates = this.getOrthogonalNeighbors(current.x, current.y)
          .filter((candidate) => !visited.has(this.keyOf(candidate.x, candidate.y)))
          .filter((candidate) => {
            const touchedVisited = this.getOrthogonalNeighbors(candidate.x, candidate.y)
              .filter((neighbor) => visited.has(this.keyOf(neighbor.x, neighbor.y)));
            return touchedVisited.length === 1
              && touchedVisited[0].x === current.x
              && touchedVisited[0].y === current.y;
          })
          .map((candidate) => {
            const rightward = candidate.x - current.x;
            const centerPull = -Math.abs(candidate.y - Math.floor(this.settings.height / 2)) * 0.08;
            const earlyExitPenalty = candidate.x === this.settings.width - 1 && path.length < this.settings.minMainPathLength ? -2.4 : 0;
            const backtrackPenalty = rightward < 0 ? -0.95 : 0;
            const score = rightward * 1.25 + centerPull + earlyExitPenalty + backtrackPenalty + this.random() * 0.95;
            return { candidate, score };
          })
          .sort((a, b) => b.score - a.score);

        if (!candidates.length) {
          break;
        }

        const pickIndex = this.randomInt(0, Math.min(2, candidates.length - 1));
        const next = candidates[pickIndex].candidate;
        visited.add(this.keyOf(next.x, next.y));
        path.push(next);
      }
    }

    return null;
  }

  private canAttachSafeCell(candidate: Point, parent: Point, safeCells: Set<string>): boolean {
    if (!this.inBounds(candidate.x, candidate.y)) {
      return false;
    }

    const candidateKey = this.keyOf(candidate.x, candidate.y);
    if (safeCells.has(candidateKey)) {
      return false;
    }

    const safeNeighbors = this.getOrthogonalNeighbors(candidate.x, candidate.y)
      .filter((neighbor) => safeCells.has(this.keyOf(neighbor.x, neighbor.y)));

    return safeNeighbors.length === 1
      && safeNeighbors[0].x === parent.x
      && safeNeighbors[0].y === parent.y;
  }

  private growBranches(safeCells: Set<string>, lockedCells: Set<string>): void {
    const goal = this.randomInt(this.settings.branchGoalMin, this.settings.branchGoalMax);
    let created = 0;
    let attempts = 0;

    while (created < goal && attempts < 1800) {
      attempts += 1;
      const currentSafeKeys = [...safeCells].filter((cellKey) => !lockedCells.has(cellKey));
      const startKey = currentSafeKeys[this.randomInt(0, currentSafeKeys.length - 1)];
      const start = this.parseKey(startKey);

      const firstStepOptions = this.shuffle(this.getOrthogonalNeighbors(start.x, start.y))
        .filter((candidate) => this.canAttachSafeCell(candidate, start, safeCells));

      if (!firstStepOptions.length) {
        continue;
      }

      let previous = start;
      let current = firstStepOptions[0];
      safeCells.add(this.keyOf(current.x, current.y));
      created += 1;

      const branchLength = this.randomInt(this.settings.branchLengthMin, this.settings.branchLengthMax);

      for (let i = 1; i < branchLength; i += 1) {
        const nextOptions = this.shuffle(this.getOrthogonalNeighbors(current.x, current.y))
          .filter((candidate) => candidate.x !== previous.x || candidate.y !== previous.y)
          .filter((candidate) => this.canAttachSafeCell(candidate, current, safeCells));

        if (!nextOptions.length) {
          break;
        }

        previous = current;
        current = nextOptions[0];
        safeCells.add(this.keyOf(current.x, current.y));
        created += 1;
      }
    }
  }

  private analyzeSafeGraph(safeCells: Set<string>, mainPath: Point[]): LevelSummary {
    let deadEnds = 0;
    let junctions = 0;

    for (const key of safeCells) {
      const point = this.parseKey(key);
      const degree = this.getOrthogonalNeighbors(point.x, point.y)
        .filter((neighbor) => safeCells.has(this.keyOf(neighbor.x, neighbor.y)))
        .length;
      if (degree === 1) {
        deadEnds += 1;
      }
      if (degree >= 3) {
        junctions += 1;
      }
    }

    return {
      safeCells: safeCells.size,
      deadEnds,
      junctions,
      mainPathLength: mainPath.length,
      seedText: this.seedText,
    };
  }

  private validateLevel(safeCells: Set<string>, mainPath: Point[], relaxed: boolean): boolean {
    const summary = this.analyzeSafeGraph(safeCells, mainPath);
    const minDeadEnds = relaxed ? Math.max(5, Math.floor(this.settings.minDeadEnds * 0.65)) : this.settings.minDeadEnds;
    const minJunctions = relaxed ? Math.max(2, Math.floor(minDeadEnds / 5)) : Math.max(3, Math.floor(this.settings.minDeadEnds / 4));

    if (summary.deadEnds < minDeadEnds) {
      return false;
    }
    if (summary.junctions < minJunctions) {
      return false;
    }

    // A tree guarantees there is only one safe route between entrance and exit.
    const edgeCount = [...safeCells].reduce((count, key) => {
      const point = this.parseKey(key);
      const degree = this.getOrthogonalNeighbors(point.x, point.y)
        .filter((neighbor) => safeCells.has(this.keyOf(neighbor.x, neighbor.y)))
        .length;
      return count + degree;
    }, 0) / 2;

    return edgeCount === safeCells.size - 1;
  }

  private generateLevel(): {
    board: MazeCell[][];
    entrance: Point;
    exit: Point;
    player: Point;
    safeCellKeys: Set<string>;
    mainPath: Point[];
    summary: LevelSummary;
  } {
    for (let attempt = 0; attempt < 320; attempt += 1) {
      const mainPathResult = this.generateMainPath();
      if (!mainPathResult) {
        continue;
      }

      const safeCells = new Set(mainPathResult.path.map((cell) => this.keyOf(cell.x, cell.y)));
      const lockedCells = new Set([
        this.keyOf(mainPathResult.entrance.x, mainPathResult.entrance.y),
        this.keyOf(mainPathResult.exit.x, mainPathResult.exit.y),
      ]);

      this.growBranches(safeCells, lockedCells);
      if (!this.validateLevel(safeCells, mainPathResult.path, attempt > 180)) {
        continue;
      }

      const board: MazeCell[][] = [];
      for (let y = 0; y < this.settings.height; y += 1) {
        const row: MazeCell[] = [];
        for (let x = 0; x < this.settings.width; x += 1) {
          const safe = safeCells.has(this.keyOf(x, y));
          row.push({
            x,
            y,
            safe,
            mine: !safe,
            clue: 0,
            visited: false,
            discovered: false,
            knownSafe: false,
            knownMine: false,
            inferred: false,
            pathHint: false,
            safeBeacon: false,
            junction: false,
            probeResult: null,
          });
        }
        board.push(row);
      }

      for (let y = 0; y < this.settings.height; y += 1) {
        for (let x = 0; x < this.settings.width; x += 1) {
          board[y][x].clue = this.getAllNeighbors(x, y)
            .filter((neighbor) => board[neighbor.y][neighbor.x].mine)
            .length;
        }
      }

      for (const key of safeCells) {
        const point = this.parseKey(key);
        const degree = this.getOrthogonalNeighbors(point.x, point.y)
          .filter((neighbor) => safeCells.has(this.keyOf(neighbor.x, neighbor.y)))
          .length;
        board[point.y][point.x].junction = degree >= 3;
      }

      mainPathResult.path.forEach((point, index) => {
        if (index <= 2 || index % this.settings.safeBeaconEvery === 0 || index === mainPathResult.path.length - 1) {
          const cell = board[point.y][point.x];
          cell.safeBeacon = true;
          cell.knownSafe = true;
          cell.discovered = true;
        }
      });

      const entranceCell = board[mainPathResult.entrance.y][mainPathResult.entrance.x];
      entranceCell.visited = true;
      entranceCell.knownSafe = true;
      entranceCell.discovered = true;

      return {
        board,
        entrance: mainPathResult.entrance,
        exit: mainPathResult.exit,
        player: { ...mainPathResult.entrance },
        safeCellKeys: safeCells,
        mainPath: mainPathResult.path,
        summary: this.analyzeSafeGraph(safeCells, mainPathResult.path),
      };
    }

    throw new Error("Unable to generate a stable unique-path level.");
  }
}
