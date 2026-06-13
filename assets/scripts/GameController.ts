import {
  _decorator,
  AudioClip,
  AudioSource,
  Button,
  Color,
  Component,
  Graphics,
  Label,
  Node,
  Size,
  sys,
  tween,
  Tween,
  UITransform,
  UIOpacity,
  Vec3,
} from "cc";
import { DifficultyId, MazeCell, MineMazeCore } from "./MineMazeCore";

const { ccclass, property } = _decorator;

const CELL_SIZE = 42;
const CELL_GAP = 5;
const HUD_Y = 322;
const BUTTON_Y = -326;
const ONE = new Vec3(1, 1, 1);
const INK = new Color(35, 29, 24, 255);
const CREAM = new Color(255, 246, 222, 255);
const GOLD = new Color(255, 198, 82, 255);
const MINT = new Color(82, 218, 157, 255);
const SKY = new Color(96, 177, 255, 255);
const VIOLET = new Color(181, 134, 255, 255);
const DANGER = new Color(222, 64, 54, 255);

interface RankEntry {
  score: number;
  steps: number;
  combo: number;
  difficulty: DifficultyId;
  mode: string;
  date: string;
  seed: string;
}

type SoundKey = "move" | "probe" | "safe" | "mine" | "insight" | "win" | "click" | "revive" | "share";

@ccclass("GameController")
export class GameController extends Component {
  @property(Node)
  public boardRoot: Node | null = null;

  @property(AudioClip)
  public moveClip: AudioClip | null = null;

  @property(AudioClip)
  public probeClip: AudioClip | null = null;

  @property(AudioClip)
  public mineClip: AudioClip | null = null;

  @property(AudioClip)
  public winClip: AudioClip | null = null;

  private core = new MineMazeCore("normal");
  private cellNodes: Node[][] = [];
  private backgroundRoot: Node | null = null;
  private fxRoot: Node | null = null;
  private playerNode: Node | null = null;
  private overlayNode: Node | null = null;
  private audioSource: AudioSource | null = null;
  private probeMode = false;
  private timerWarningActive = false;
  private bestScore = 0;

  private statusLabel: Label | null = null;
  private timerLabel: Label | null = null;
  private probeLabel: Label | null = null;
  private reviveLabel: Label | null = null;
  private scoreLabel: Label | null = null;
  private comboLabel: Label | null = null;
  private tacticLabel: Label | null = null;
  private hintLabel: Label | null = null;

  protected start(): void {
    this.bestScore = this.loadBestScore();
    this.audioSource = this.node.getComponent(AudioSource) ?? this.node.addComponent(AudioSource);
    this.ensureSceneUi();
    this.newGame("normal");
  }

  protected update(deltaTime: number): void {
    if (this.core.status !== "playing") {
      return;
    }

    const previousStatus = this.core.status;
    this.core.tick(deltaTime);
    if (this.core.status !== previousStatus) {
      this.showEndHint();
      this.showResultOverlay();
    }
    this.renderHud();
  }

  public newGame(difficulty: DifficultyId = this.core.difficulty): void {
    this.stopTimerWarning();
    this.hideOverlay();
    this.core.reset(difficulty);
    this.probeMode = false;
    this.buildBoard();
    this.setHint("已知安全块会发绿光。优先走绿色块，遇到岔路用数字和探测判断路线。");
    this.renderAll();
    this.playBoardIntro();
    this.pulsePlayerLoop();
    this.playSound("click");
  }

  public startDaily(): void {
    this.stopTimerWarning();
    this.hideOverlay();
    this.core.resetDaily(this.core.difficulty);
    this.probeMode = false;
    this.buildBoard();
    this.setHint(`每日关卡已生成：${this.core.levelSummary.seedText}。今天大家都是同一张图。`);
    this.renderAll();
    this.playBoardIntro();
    this.pulsePlayerLoop();
    this.playSound("share");
  }

  public startEasy(): void {
    this.newGame("easy");
  }

  public startNormal(): void {
    this.newGame("normal");
  }

  public startHard(): void {
    this.newGame("hard");
  }

  public toggleProbeMode(): void {
    if (this.core.status !== "playing") {
      return;
    }

    if (!this.probeMode && this.core.probesRemaining <= 0) {
      this.setHint("探测次数用完了。找绿色安全块，或点分享补给拿一次探测。");
      this.flashHud(this.probeLabel?.node ?? null, DANGER);
      return;
    }

    this.probeMode = !this.probeMode;
    this.setHint(this.probeMode ? "探测模式：点击一个相邻格，确认安全或地雷。" : "已关闭探测模式。");
    this.renderAll();
    this.playSound("probe");
    if (this.probeMode) {
      this.playProbeTargetPulse();
    }
  }

  public claimShareGift(): void {
    const claimed = this.core.claimShareGift();
    if (!claimed) {
      this.setHint("分享补给本局只能领取一次，正式接微信时这里会调用分享。");
      this.flashHud(this.scoreLabel?.node ?? null, DANGER);
      return;
    }

    this.setHint("模拟分享成功：探测 +1，时间 +20 秒，分数 +30。");
    this.renderAll();
    this.playSound("share");
    this.spawnGlobalBurst(MINT, 18);
  }

  public reviveFromShare(): void {
    const result = this.core.revive();
    if (!result.revived) {
      this.setHint("当前不能复活。");
      return;
    }

    this.hideOverlay();
    this.setHint(`模拟分享复活成功：回到上一个安全格，扣 ${result.penalty} 分并少 20 秒。`);
    this.renderAll();
    this.movePlayerAvatar(false);
    this.playSound("revive");
    this.spawnGlobalBurst(SKY, 24);
  }

  public showLeaderboard(): void {
    this.showLeaderboardOverlay();
    this.playSound("click");
  }

  private ensureSceneUi(): void {
    this.ensureTransform(this.node).setContentSize(new Size(900, 740));
    this.createBackground();

    this.boardRoot = this.boardRoot ?? new Node("BoardRoot");
    if (!this.boardRoot.parent) {
      this.node.addChild(this.boardRoot);
    }
    this.boardRoot.setPosition(new Vec3(0, -28, 0));

    this.fxRoot = this.fxRoot ?? new Node("FxRoot");
    if (!this.fxRoot.parent) {
      this.node.addChild(this.fxRoot);
    }

    this.createTitle();
    this.statusLabel = this.createLabel("Status", new Vec3(-350, HUD_Y, 0), 20, 150);
    this.timerLabel = this.createLabel("Timer", new Vec3(-205, HUD_Y, 0), 20, 150);
    this.probeLabel = this.createLabel("Probe", new Vec3(-62, HUD_Y, 0), 20, 130);
    this.reviveLabel = this.createLabel("Revive", new Vec3(70, HUD_Y, 0), 20, 130);
    this.scoreLabel = this.createLabel("Score", new Vec3(230, HUD_Y, 0), 20, 170);
    this.comboLabel = this.createLabel("Combo", new Vec3(360, HUD_Y - 42, 0), 21, 170);
    this.tacticLabel = this.createLabel("Tactic", new Vec3(-318, HUD_Y - 42, 0), 18, 270);
    this.hintLabel = this.createLabel("Hint", new Vec3(0, HUD_Y - 82, 0), 18, 820);

    this.createTextButton(this.node, "ProbeButton", "探测", new Vec3(-370, BUTTON_Y, 0), () => this.toggleProbeMode(), SKY, 104);
    this.createTextButton(this.node, "ShareButton", "分享补给", new Vec3(-245, BUTTON_Y, 0), () => this.claimShareGift(), MINT, 120);
    this.createTextButton(this.node, "DailyButton", "每日", new Vec3(-115, BUTTON_Y, 0), () => this.startDaily(), VIOLET, 104);
    this.createTextButton(this.node, "EasyButton", "新手", new Vec3(5, BUTTON_Y, 0), () => this.startEasy(), MINT, 104);
    this.createTextButton(this.node, "NormalButton", "标准", new Vec3(125, BUTTON_Y, 0), () => this.startNormal(), GOLD, 104);
    this.createTextButton(this.node, "HardButton", "挑战", new Vec3(245, BUTTON_Y, 0), () => this.startHard(), DANGER, 104);
    this.createTextButton(this.node, "RankButton", "排行榜", new Vec3(370, BUTTON_Y, 0), () => this.showLeaderboard(), CREAM, 112);
  }

  private createBackground(): void {
    if (this.backgroundRoot) {
      return;
    }

    this.backgroundRoot = new Node("BackgroundRoot");
    this.node.addChild(this.backgroundRoot);
    this.backgroundRoot.setSiblingIndex(0);

    const backdrop = new Node("Backdrop");
    const bg = backdrop.addComponent(Graphics);
    bg.fillColor = new Color(13, 25, 39, 255);
    bg.rect(-560, -410, 1120, 820);
    bg.fill();
    this.backgroundRoot.addChild(backdrop);

    this.createGlowBlob("GoldMist", new Vec3(-360, 220, 0), 230, new Color(225, 154, 70, 70));
    this.createGlowBlob("BlueMist", new Vec3(330, -170, 0), 280, new Color(58, 143, 226, 66));
    this.createGlowBlob("MintMist", new Vec3(260, 245, 0), 180, new Color(78, 218, 157, 48));

    for (let i = 0; i < 58; i += 1) {
      const dust = new Node(`Dust_${i}`);
      const graphics = dust.addComponent(Graphics);
      const opacity = dust.addComponent(UIOpacity);
      const radius = 1 + Math.random() * 2.3;
      graphics.fillColor = new Color(255, 244, 201, 170);
      graphics.circle(0, 0, radius);
      graphics.fill();
      dust.setPosition(new Vec3(-450 + Math.random() * 900, -350 + Math.random() * 700, 0));
      this.backgroundRoot.addChild(dust);
      tween(opacity)
        .delay(Math.random() * 0.9)
        .repeatForever(tween().to(1.2 + Math.random(), { opacity: 55 }).to(1.1 + Math.random(), { opacity: 215 }))
        .start();
    }
  }

  private createGlowBlob(name: string, position: Vec3, radius: number, color: Color): void {
    const blob = new Node(name);
    const graphics = blob.addComponent(Graphics);
    graphics.fillColor = color;
    graphics.circle(0, 0, radius);
    graphics.fill();
    blob.setPosition(position);
    this.backgroundRoot?.addChild(blob);
    tween(blob)
      .repeatForever(tween().to(3.1, { scale: new Vec3(1.08, 1.08, 1) }).to(3.1, { scale: ONE }))
      .start();
  }

  private createTitle(): void {
    const oldTitle = this.node.getChildByName("Title");
    if (oldTitle) {
      oldTitle.destroy();
    }

    const titleNode = new Node("Title");
    this.node.addChild(titleNode);
    titleNode.setPosition(0, 370, 0);
    this.ensureTransform(titleNode).setContentSize(new Size(680, 48));
    const title = titleNode.addComponent(Label);
    title.string = "雷境迷踪";
    title.fontSize = 34;
    title.lineHeight = 44;
    title.color = new Color(255, 236, 177, 255);
    title.horizontalAlign = Label.HorizontalAlign.CENTER;
    title.verticalAlign = Label.VerticalAlign.CENTER;
    tween(titleNode)
      .repeatForever(tween().to(1.8, { scale: new Vec3(1.035, 1.035, 1) }).to(1.8, { scale: ONE }))
      .start();
  }

  private createLabel(name: string, position: Vec3, fontSize: number, width: number): Label {
    const old = this.node.getChildByName(name);
    if (old) {
      old.destroy();
    }

    const labelNode = new Node(name);
    this.node.addChild(labelNode);
    labelNode.setPosition(position);
    this.ensureTransform(labelNode).setContentSize(new Size(width, 34));
    const label = labelNode.addComponent(Label);
    label.fontSize = fontSize;
    label.lineHeight = fontSize + 8;
    label.color = CREAM;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    return label;
  }

  private createTextButton(
    parent: Node,
    name: string,
    text: string,
    position: Vec3,
    onClick: () => void,
    accent: Color,
    width = 120,
  ): Button {
    const old = parent.getChildByName(name);
    if (old) {
      old.destroy();
    }

    const buttonNode = new Node(name);
    parent.addChild(buttonNode);
    buttonNode.setPosition(position);
    this.ensureTransform(buttonNode).setContentSize(new Size(width, 44));

    const graphics = buttonNode.addComponent(Graphics);
    this.drawPanel(graphics, width, 44, new Color(255, 247, 222, 238), accent);

    const labelNode = new Node("Label");
    buttonNode.addChild(labelNode);
    this.ensureTransform(labelNode).setContentSize(new Size(width, 44));
    const label = labelNode.addComponent(Label);
    label.string = text;
    label.fontSize = 18;
    label.lineHeight = 38;
    label.color = INK;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;

    const button = buttonNode.addComponent(Button);
    buttonNode.on(Node.EventType.TOUCH_START, () => {
      Tween.stopAllByTarget(buttonNode);
      tween(buttonNode).to(0.06, { scale: new Vec3(0.93, 0.93, 1) }).start();
    }, this);
    buttonNode.on(Node.EventType.TOUCH_END, () => {
      Tween.stopAllByTarget(buttonNode);
      tween(buttonNode).to(0.12, { scale: ONE }).start();
      this.spawnRing(buttonNode, accent, 1.25);
      this.playSound("click");
      onClick();
    }, this);
    buttonNode.on(Node.EventType.TOUCH_CANCEL, () => {
      Tween.stopAllByTarget(buttonNode);
      tween(buttonNode).to(0.12, { scale: ONE }).start();
    }, this);
    return button;
  }

  private buildBoard(): void {
    if (!this.boardRoot) {
      return;
    }

    this.boardRoot.destroyAllChildren();
    this.cellNodes = [];
    this.playerNode = null;

    const width = this.core.settings.width;
    const height = this.core.settings.height;
    const boardWidth = width * CELL_SIZE + (width - 1) * CELL_GAP;
    const boardHeight = height * CELL_SIZE + (height - 1) * CELL_GAP;

    this.ensureTransform(this.boardRoot).setContentSize(new Size(boardWidth + 34, boardHeight + 34));
    this.createBoardFrame(boardWidth, boardHeight);

    for (let y = 0; y < height; y += 1) {
      const row: Node[] = [];
      for (let x = 0; x < width; x += 1) {
        const cellNode = this.createCellNode(x, y, boardWidth, boardHeight);
        this.boardRoot.addChild(cellNode);
        row.push(cellNode);
      }
      this.cellNodes.push(row);
    }

    this.createExitBeacon();
    this.createPlayerAvatar();
  }

  private createBoardFrame(boardWidth: number, boardHeight: number): void {
    if (!this.boardRoot) {
      return;
    }

    const frame = new Node("BoardFrame");
    const graphics = frame.addComponent(Graphics);
    this.drawPanel(graphics, boardWidth + 34, boardHeight + 34, new Color(21, 39, 57, 226), new Color(255, 214, 117, 190));
    this.boardRoot.addChild(frame);
    frame.setSiblingIndex(0);

    const summary = new Node("LevelSummary");
    this.boardRoot.addChild(summary);
    summary.setPosition(0, -boardHeight / 2 - 28, 0);
    this.ensureTransform(summary).setContentSize(new Size(boardWidth, 28));
    const label = summary.addComponent(Label);
    label.string = `安全 ${this.core.levelSummary.safeCells}  岔路 ${this.core.levelSummary.junctions}  死路 ${this.core.levelSummary.deadEnds}`;
    label.fontSize = 16;
    label.lineHeight = 24;
    label.color = new Color(192, 225, 222, 255);
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
  }

  private createCellNode(x: number, y: number, boardWidth: number, boardHeight: number): Node {
    const cellNode = new Node(`Cell_${x}_${y}`);
    this.ensureTransform(cellNode).setContentSize(new Size(CELL_SIZE, CELL_SIZE));
    cellNode.setScale(new Vec3(0.64, 0.64, 1));
    cellNode.addComponent(UIOpacity).opacity = 0;

    const graphics = cellNode.addComponent(Graphics);
    this.drawCell(graphics, new Color(248, 246, 235, 255), new Color(130, 126, 113, 170), false);

    const labelNode = new Node("Label");
    cellNode.addChild(labelNode);
    this.ensureTransform(labelNode).setContentSize(new Size(CELL_SIZE, CELL_SIZE));
    const label = labelNode.addComponent(Label);
    label.fontSize = 19;
    label.lineHeight = 40;
    label.color = INK;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;

    const markerNode = new Node("Marker");
    cellNode.addChild(markerNode);
    this.ensureTransform(markerNode).setContentSize(new Size(CELL_SIZE, CELL_SIZE));
    markerNode.addComponent(Graphics);

    const posX = -boardWidth / 2 + CELL_SIZE / 2 + x * (CELL_SIZE + CELL_GAP);
    const posY = boardHeight / 2 - CELL_SIZE / 2 - y * (CELL_SIZE + CELL_GAP);
    cellNode.setPosition(new Vec3(posX, posY, 0));
    cellNode.on(Node.EventType.TOUCH_END, () => this.handleCellTap(x, y), this);
    return cellNode;
  }

  private createPlayerAvatar(): void {
    if (!this.boardRoot) {
      return;
    }

    const player = new Node("PlayerAvatar");
    const graphics = player.addComponent(Graphics);
    graphics.fillColor = new Color(255, 177, 74, 116);
    graphics.circle(0, 0, CELL_SIZE * 0.52);
    graphics.fill();
    graphics.fillColor = new Color(255, 234, 163, 255);
    graphics.circle(0, 3, CELL_SIZE * 0.25);
    graphics.fill();
    graphics.fillColor = new Color(67, 43, 29, 255);
    graphics.circle(-5, 5, 2.2);
    graphics.circle(5, 5, 2.2);
    graphics.fill();
    player.addComponent(UIOpacity).opacity = 244;
    this.playerNode = player;
    this.boardRoot.addChild(player);
    this.movePlayerAvatar(false);
  }

  private createExitBeacon(): void {
    const exitCell = this.cellNodes[this.core.exit.y]?.[this.core.exit.x];
    if (!exitCell) {
      return;
    }

    const beacon = new Node("ExitBeacon");
    const graphics = beacon.addComponent(Graphics);
    graphics.strokeColor = new Color(255, 221, 113, 230);
    graphics.lineWidth = 4;
    graphics.circle(0, 0, CELL_SIZE * 0.44);
    graphics.stroke();
    beacon.setPosition(exitCell.position);
    this.boardRoot?.addChild(beacon);
    tween(beacon)
      .repeatForever(tween().to(0.72, { scale: new Vec3(1.25, 1.25, 1) }).to(0.72, { scale: ONE }))
      .start();
  }

  private handleCellTap(x: number, y: number): void {
    if (this.core.status !== "playing") {
      return;
    }

    if (this.probeMode) {
      const result = this.core.probe(x, y);
      if (!result.probed) {
        this.setHint("探测只能点相邻格，并且需要剩余探测次数。");
        return;
      }

      this.probeMode = false;
      this.renderAll();
      this.playProbeResult(x, y, result.result === "mine", result.scoreDelta ?? 0);
      this.setHint(result.result === "mine" ? "已确认地雷。红色标记就是明确不能走的块。" : `已确认安全。该格九宫格雷数是 ${result.cell?.clue ?? 0}。`);
      this.playSound("probe");
      return;
    }

    const result = this.core.move(x, y);
    if (!result.moved) {
      this.setHint("只能走上下左右相邻格。绿色块是已知安全，优先从那里推进。");
      return;
    }

    this.movePlayerAvatar(true);
    if (this.core.status === "playing") {
      this.renderAll(false);
      if (result.firstVisit) {
        this.playPlayerStep(x, y, result.scoreDelta ?? 0);
      }
      if (result.guidance) {
        this.playInsight(result.guidance.x, result.guidance.y);
        this.setHint("连击触发灵感：蓝色闪光格是更接近出口的安全方向。");
      } else if (this.core.getKnownSafeAdjacentCount() > 1) {
        this.setHint("出现岔路：绿色都是安全路，但只有一条通向出口。用数字、死路和探测来选。");
      } else {
        this.setHint("继续沿已知安全块推进。发亮星标通常是路线节奏点。");
      }
      this.playSound(result.firstVisit ? "safe" : "move");
      return;
    }

    this.renderAll(false);
    this.showEndHint();
    if (this.core.status === "lost-step") {
      this.playMineExplosion(x, y);
    } else if (this.core.status === "won") {
      this.recordWin();
      this.playVictoryBurst();
    }
    this.showResultOverlay();
  }

  private renderAll(syncPlayer = true): void {
    this.renderHud();
    this.renderBoard();
    if (syncPlayer) {
      this.movePlayerAvatar(false);
    }
  }

  private renderHud(): void {
    this.statusLabel!.string = this.statusText();
    this.timerLabel!.string = `时间 ${this.formatTime(this.core.remainingTime)}`;
    this.probeLabel!.string = `探测 ${this.core.probesRemaining}`;
    this.reviveLabel!.string = `复活 ${this.core.revivesRemaining}`;
    this.scoreLabel!.string = `分数 ${this.core.score}`;
    this.comboLabel!.string = this.core.combo > 1 ? `连击 x${this.core.combo}` : `最高 ${this.bestScore}`;
    this.tacticLabel!.string = `已知安全 ${this.core.getKnownSafeAdjacentCount()}  灵感 ${this.core.combo % this.core.settings.insightEvery}/${this.core.settings.insightEvery}`;

    this.timerLabel!.color = this.core.remainingTime <= 30 ? new Color(255, 104, 91, 255) : CREAM;
    if (this.core.remainingTime <= 30) {
      this.startTimerWarning();
    }
  }

  private renderBoard(): void {
    for (let y = 0; y < this.core.settings.height; y += 1) {
      for (let x = 0; x < this.core.settings.width; x += 1) {
        const cell = this.core.board[y][x];
        const node = this.cellNodes[y]?.[x];
        if (node) {
          this.renderCell(node, cell);
        }
      }
    }
  }

  private renderCell(node: Node, cell: MazeCell): void {
    const graphics = node.getComponent(Graphics);
    const label = node.getChildByName("Label")?.getComponent(Label);
    const marker = node.getChildByName("Marker")?.getComponent(Graphics);
    if (!graphics || !label || !marker) {
      return;
    }

    const visible = this.shouldShowClue(cell);
    this.drawCell(graphics, this.cellColor(cell), this.cellStroke(cell), cell.knownSafe || cell.knownMine || cell.pathHint);
    label.string = this.cellText(cell, visible);
    label.color = cell.knownMine || cell.probeResult === "mine" || (this.core.status !== "playing" && cell.mine)
      ? Color.WHITE
      : this.clueColor(cell.clue);
    this.drawMarker(marker, cell);
  }

  private shouldShowClue(cell: MazeCell): boolean {
    return this.core.isVisibleCell(cell.x, cell.y)
      || cell.knownSafe
      || cell.knownMine
      || cell.probeResult !== null
      || cell.pathHint
      || cell.safeBeacon
      || this.core.status !== "playing";
  }

  private cellColor(cell: MazeCell): Color {
    if (this.core.status !== "playing" && cell.mine) {
      return new Color(176, 42, 44, 255);
    }
    if (cell.knownMine || cell.probeResult === "mine") {
      return new Color(176, 42, 44, 255);
    }
    if (cell.pathHint) {
      return new Color(105, 196, 255, 255);
    }
    if (cell.x === this.core.player.x && cell.y === this.core.player.y) {
      return new Color(255, 191, 92, 255);
    }
    if (cell.knownSafe) {
      return cell.inferred ? new Color(194, 246, 221, 255) : new Color(181, 244, 205, 255);
    }
    if (cell.visited) {
      return new Color(254, 234, 177, 255);
    }
    if (this.core.isAdjacentMove(cell.x, cell.y) && this.probeMode) {
      return new Color(181, 223, 255, 255);
    }
    if (this.core.isVisibleCell(cell.x, cell.y)) {
      return new Color(255, 251, 233, 255);
    }
    return new Color(244, 245, 239, 255);
  }

  private cellStroke(cell: MazeCell): Color {
    if (cell.x === this.core.entrance.x && cell.y === this.core.entrance.y) {
      return MINT;
    }
    if (cell.x === this.core.exit.x && cell.y === this.core.exit.y) {
      return GOLD;
    }
    if (cell.pathHint) {
      return SKY;
    }
    if (cell.knownMine) {
      return DANGER;
    }
    if (cell.knownSafe) {
      return MINT;
    }
    if (this.core.isAdjacentMove(cell.x, cell.y)) {
      return new Color(255, 219, 126, 225);
    }
    return new Color(37, 63, 82, 140);
  }

  private cellText(cell: MazeCell, visible: boolean): string {
    if (this.core.status !== "playing" && cell.mine) {
      return "雷";
    }
    if (cell.knownMine || cell.probeResult === "mine") {
      return "雷";
    }
    if (cell.x === this.core.entrance.x && cell.y === this.core.entrance.y) {
      return "入";
    }
    if (cell.x === this.core.exit.x && cell.y === this.core.exit.y) {
      return "出";
    }
    if (!visible) {
      return "";
    }
    return String(cell.clue);
  }

  private drawMarker(graphics: Graphics, cell: MazeCell): void {
    graphics.clear();
    if (cell.safeBeacon) {
      graphics.fillColor = new Color(255, 214, 96, 230);
      this.drawStar(graphics, 0, 14, 4, 8);
      graphics.fill();
    }
    if (cell.junction && cell.knownSafe) {
      graphics.strokeColor = new Color(48, 126, 104, 180);
      graphics.lineWidth = 2;
      graphics.circle(0, 0, CELL_SIZE * 0.33);
      graphics.stroke();
    }
    if (cell.inferred && !cell.safeBeacon) {
      graphics.fillColor = new Color(53, 101, 91, 155);
      graphics.circle(13, -13, 3);
      graphics.fill();
    }
  }

  private drawStar(graphics: Graphics, x: number, y: number, inner: number, outer: number): void {
    for (let i = 0; i < 10; i += 1) {
      const radius = i % 2 === 0 ? outer : inner;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = x + Math.cos(angle) * radius;
      const py = y + Math.sin(angle) * radius;
      if (i === 0) {
        graphics.moveTo(px, py);
      } else {
        graphics.lineTo(px, py);
      }
    }
    graphics.close();
  }

  private clueColor(clue: number): Color {
    if (clue <= 2) {
      return new Color(38, 120, 83, 255);
    }
    if (clue <= 4) {
      return new Color(43, 94, 170, 255);
    }
    if (clue <= 6) {
      return new Color(184, 97, 37, 255);
    }
    return new Color(190, 44, 45, 255);
  }

  private statusText(): string {
    if (this.core.status === "won") {
      return "已通关";
    }
    if (this.core.status === "lost-step") {
      return "踩雷";
    }
    if (this.core.status === "lost-time") {
      return "时间到";
    }
    const mode = this.core.mode === "daily" ? "每日" : this.core.settings.label;
    return this.probeMode ? "探测中" : `${mode}局`;
  }

  private showEndHint(): void {
    if (this.core.status === "won") {
      this.bestScore = Math.max(this.bestScore, this.core.score);
      this.saveBestScore(this.bestScore);
      this.setHint(`通关成功！分数 ${this.core.score}，最佳连击 ${this.core.bestCombo}，最高分 ${this.bestScore}。`);
    } else if (this.core.status === "lost-step") {
      this.setHint("踩雷了。可以模拟分享复活，或重开挑战更高分。");
    } else if (this.core.status === "lost-time") {
      this.setHint("倒计时结束，所有地雷爆炸。");
      this.playBoardShake();
    }
  }

  private setHint(text: string): void {
    if (this.hintLabel) {
      this.hintLabel.string = text;
    }
  }

  private formatTime(totalSeconds: number): string {
    const secondsInt = Math.ceil(totalSeconds);
    const minutes = Math.floor(secondsInt / 60);
    const seconds = secondsInt % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  private ensureTransform(node: Node): UITransform {
    return node.getComponent(UITransform) ?? node.addComponent(UITransform);
  }

  private playBoardIntro(): void {
    let index = 0;
    for (const row of this.cellNodes) {
      for (const node of row) {
        const opacity = node.getComponent(UIOpacity);
        const delay = index * 0.008;
        Tween.stopAllByTarget(node);
        if (opacity) {
          Tween.stopAllByTarget(opacity);
          opacity.opacity = 0;
          tween(opacity).delay(delay).to(0.13, { opacity: 255 }).start();
        }
        node.setScale(new Vec3(0.52, 0.52, 1));
        tween(node)
          .delay(delay)
          .to(0.17, { scale: new Vec3(1.08, 1.08, 1) })
          .to(0.09, { scale: ONE })
          .start();
        index += 1;
      }
    }
  }

  private movePlayerAvatar(animated: boolean): void {
    if (!this.playerNode) {
      return;
    }

    const target = this.cellNodes[this.core.player.y]?.[this.core.player.x];
    if (!target) {
      return;
    }

    Tween.stopAllByTarget(this.playerNode);
    if (animated) {
      tween(this.playerNode)
        .to(0.15, { position: target.position, scale: new Vec3(1.1, 1.1, 1) })
        .to(0.1, { scale: ONE })
        .call(() => this.pulsePlayerLoop())
        .start();
      return;
    }
    this.playerNode.setPosition(target.position);
  }

  private pulsePlayerLoop(): void {
    if (!this.playerNode) {
      return;
    }
    Tween.stopAllByTarget(this.playerNode);
    tween(this.playerNode)
      .repeatForever(tween().to(0.72, { scale: new Vec3(1.06, 1.06, 1) }).to(0.72, { scale: ONE }))
      .start();
  }

  private playPlayerStep(x: number, y: number, scoreDelta: number): void {
    const node = this.cellNodes[y]?.[x];
    if (!node) {
      return;
    }
    this.popNode(node, 1.16);
    this.spawnFloatingText(node, `+${scoreDelta}`, GOLD);
    if (this.core.combo >= 3) {
      this.spawnFloatingText(node, `x${this.core.combo}`, MINT, 34);
      this.flashHud(this.comboLabel?.node ?? null, GOLD);
    }
  }

  private playProbeTargetPulse(): void {
    for (const cell of this.core.getAdjacentCells()) {
      const node = this.cellNodes[cell.y]?.[cell.x];
      if (node) {
        this.popNode(node, 1.1);
        this.spawnRing(node, SKY, 1.2);
      }
    }
  }

  private playProbeResult(x: number, y: number, isMine: boolean, scoreDelta: number): void {
    const node = this.cellNodes[y]?.[x];
    if (!node) {
      return;
    }
    this.popNode(node, isMine ? 1.24 : 1.16);
    this.spawnRing(node, isMine ? DANGER : MINT, isMine ? 1.8 : 1.45);
    this.spawnFloatingText(node, isMine ? "有雷" : `安全 +${scoreDelta}`, isMine ? DANGER : MINT);
  }

  private playInsight(x: number, y: number): void {
    const node = this.cellNodes[y]?.[x];
    if (!node) {
      return;
    }
    this.spawnRing(node, SKY, 2.0);
    this.spawnFloatingText(node, "灵感", SKY, 46);
    this.popNode(node, 1.22);
    this.playSound("insight");
  }

  private playMineExplosion(x: number, y: number): void {
    const node = this.cellNodes[y]?.[x];
    if (node) {
      this.spawnRing(node, DANGER, 2.2);
      this.spawnFloatingText(node, "BOOM", DANGER, 48);
      for (let i = 0; i < 20; i += 1) {
        this.spawnShard(node, DANGER, i);
      }
    }
    this.playSound("mine");
    this.playBoardShake();
  }

  private playVictoryBurst(): void {
    const origin = this.cellNodes[this.core.player.y]?.[this.core.player.x];
    if (!origin) {
      return;
    }
    for (let i = 0; i < 48; i += 1) {
      this.spawnShard(origin, [GOLD, MINT, SKY, VIOLET][i % 4], i, true);
    }
    this.spawnFloatingText(origin, "通关!", GOLD, 64);
    this.playSound("win");
  }

  private spawnShard(source: Node, color: Color, index: number, wide = false): void {
    if (!source.parent) {
      return;
    }
    const piece = new Node(`Shard_${index}`);
    const graphics = piece.addComponent(Graphics);
    const opacity = piece.addComponent(UIOpacity);
    const size = 5 + Math.random() * 7;
    graphics.fillColor = color;
    graphics.rect(-size / 2, -size / 2, size, size);
    graphics.fill();
    piece.setPosition(source.position);
    source.parent.addChild(piece);

    const angle = (Math.PI * 2 * index) / (wide ? 48 : 20);
    const distance = (wide ? 110 : 58) + Math.random() * (wide ? 150 : 68);
    const target = new Vec3(source.position.x + Math.cos(angle) * distance, source.position.y + Math.sin(angle) * distance, 0);
    tween(piece)
      .to(0.44 + Math.random() * 0.3, { position: target, angle: 180 + Math.random() * 360 })
      .call(() => piece.destroy())
      .start();
    tween(opacity).delay(0.18).to(0.34, { opacity: 0 }).start();
  }

  private playBoardShake(): void {
    if (!this.boardRoot) {
      return;
    }
    const base = this.boardRoot.position.clone();
    Tween.stopAllByTarget(this.boardRoot);
    tween(this.boardRoot)
      .to(0.04, { position: new Vec3(base.x + 13, base.y + 4, 0) })
      .to(0.04, { position: new Vec3(base.x - 13, base.y - 3, 0) })
      .to(0.04, { position: new Vec3(base.x + 8, base.y - 6, 0) })
      .to(0.05, { position: base })
      .start();
  }

  private startTimerWarning(): void {
    if (this.timerWarningActive || !this.timerLabel) {
      return;
    }
    this.timerWarningActive = true;
    const timerNode = this.timerLabel.node;
    Tween.stopAllByTarget(timerNode);
    tween(timerNode).repeatForever(tween().to(0.22, { scale: new Vec3(1.14, 1.14, 1) }).to(0.22, { scale: ONE })).start();
  }

  private stopTimerWarning(): void {
    this.timerWarningActive = false;
    if (!this.timerLabel) {
      return;
    }
    Tween.stopAllByTarget(this.timerLabel.node);
    this.timerLabel.node.setScale(ONE);
    this.timerLabel.color = CREAM;
  }

  private popNode(node: Node, scale = 1.12): void {
    Tween.stopAllByTarget(node);
    tween(node).to(0.06, { scale: new Vec3(scale, scale, 1) }).to(0.12, { scale: ONE }).start();
  }

  private flashHud(node: Node | null, color: Color): void {
    if (!node) {
      return;
    }
    this.spawnFloatingText(node, "!", color, 24);
    Tween.stopAllByTarget(node);
    tween(node).to(0.08, { scale: new Vec3(1.16, 1.16, 1) }).to(0.18, { scale: ONE }).start();
  }

  private spawnRing(source: Node, color: Color, maxScale = 1.45): void {
    const parent = source.parent ?? this.fxRoot;
    if (!parent) {
      return;
    }
    const ring = new Node("Ring");
    const graphics = ring.addComponent(Graphics);
    const opacity = ring.addComponent(UIOpacity);
    ring.setPosition(source.position);
    ring.setScale(new Vec3(0.48, 0.48, 1));
    graphics.strokeColor = color;
    graphics.lineWidth = 4;
    graphics.circle(0, 0, CELL_SIZE * 0.5);
    graphics.stroke();
    parent.addChild(ring);
    tween(ring).to(0.36, { scale: new Vec3(maxScale, maxScale, 1) }).call(() => ring.destroy()).start();
    tween(opacity).to(0.36, { opacity: 0 }).start();
  }

  private spawnFloatingText(source: Node, text: string, color: Color, offsetY = 40): void {
    const parent = source.parent ?? this.fxRoot;
    if (!parent) {
      return;
    }
    const floatNode = new Node("FloatText");
    const opacity = floatNode.addComponent(UIOpacity);
    this.ensureTransform(floatNode).setContentSize(new Size(140, 42));
    const label = floatNode.addComponent(Label);
    label.string = text;
    label.fontSize = text.length > 4 ? 18 : 21;
    label.lineHeight = 30;
    label.color = color;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    floatNode.setPosition(source.position.x, source.position.y + 14, 0);
    parent.addChild(floatNode);
    tween(floatNode)
      .to(0.46, { position: new Vec3(source.position.x, source.position.y + offsetY, 0), scale: new Vec3(1.12, 1.12, 1) })
      .call(() => floatNode.destroy())
      .start();
    tween(opacity).delay(0.2).to(0.26, { opacity: 0 }).start();
  }

  private spawnGlobalBurst(color: Color, count: number): void {
    const source = this.playerNode ?? this.node;
    for (let i = 0; i < count; i += 1) {
      this.spawnShard(source, color, i, true);
    }
  }

  private playSound(key: SoundKey): void {
    const clip = key === "move" || key === "safe" ? this.moveClip : key === "probe" ? this.probeClip : key === "mine" ? this.mineClip : key === "win" ? this.winClip : null;
    if (clip && this.audioSource) {
      this.audioSource.playOneShot(clip, 0.85);
      return;
    }

    // No audio assets are required for the prototype. This gives visible feedback
    // until real SFX files are dragged into the Inspector.
    const color = key === "mine" ? DANGER : key === "win" ? GOLD : key === "share" || key === "revive" ? SKY : MINT;
    if (key !== "click") {
      this.spawnFloatingText(this.node, `SFX ${key}`, color, 18);
    }
  }

  private showResultOverlay(): void {
    this.hideOverlay();
    const overlay = this.createOverlayBase(540, this.core.status === "lost-step" ? 300 : 260);
    const accent = this.core.status === "won" ? GOLD : DANGER;
    this.createOverlayLabel(overlay, this.core.status === "won" ? "通关成功" : "本局结束", new Vec3(0, 92, 0), 30, accent);
    this.createOverlayLabel(overlay, `分数 ${this.core.score}   最高 ${this.bestScore}`, new Vec3(0, 42, 0), 22, CREAM);
    this.createOverlayLabel(overlay, `步数 ${this.core.steps}   连击 ${this.core.bestCombo}   探测 ${this.core.probesRemaining}`, new Vec3(0, 0, 0), 19, new Color(206, 230, 231, 255));

    if (this.core.status === "lost-step" && this.core.revivesRemaining > 0) {
      this.createTextButton(overlay, "ReviveButton", "分享复活", new Vec3(-85, -88, 0), () => this.reviveFromShare(), SKY, 130);
      this.createTextButton(overlay, "RestartButton", "重开", new Vec3(95, -88, 0), () => this.newGame(), GOLD, 116);
    } else {
      this.createTextButton(overlay, "RestartButton", "再来一局", new Vec3(-80, -78, 0), () => this.newGame(), GOLD, 132);
      this.createTextButton(overlay, "RankButton", "看排行", new Vec3(95, -78, 0), () => this.showLeaderboard(), CREAM, 116);
    }
    this.showOverlay(overlay);
  }

  private showLeaderboardOverlay(): void {
    this.hideOverlay();
    const overlay = this.createOverlayBase(600, 360);
    this.createOverlayLabel(overlay, "本地排行榜", new Vec3(0, 130, 0), 30, GOLD);
    const ranks = this.loadRanks();
    const lines = ranks.length
      ? ranks.slice(0, 6).map((entry, index) => `${index + 1}. ${entry.score}分  ${entry.difficulty}/${entry.mode}  ${entry.steps}步  x${entry.combo}`).join("\n")
      : "还没有通关记录。先赢一局，我们就把它写进榜单。";
    this.createOverlayLabel(overlay, lines, new Vec3(0, 30, 0), 19, CREAM, 540, 170);
    this.createTextButton(overlay, "CloseButton", "关闭", new Vec3(0, -130, 0), () => this.hideOverlay(), GOLD, 120);
    this.showOverlay(overlay);
  }

  private createOverlayBase(width: number, height: number): Node {
    const overlay = new Node("Overlay");
    this.ensureTransform(overlay).setContentSize(new Size(width, height));
    overlay.setPosition(0, 0, 0);
    overlay.addComponent(UIOpacity).opacity = 0;
    const graphics = overlay.addComponent(Graphics);
    this.drawPanel(graphics, width, height, new Color(20, 35, 51, 244), new Color(255, 214, 117, 210));
    return overlay;
  }

  private createOverlayLabel(parent: Node, text: string, position: Vec3, fontSize: number, color: Color, width = 500, height = 40): Label {
    const labelNode = new Node("OverlayLabel");
    parent.addChild(labelNode);
    labelNode.setPosition(position);
    this.ensureTransform(labelNode).setContentSize(new Size(width, height));
    const label = labelNode.addComponent(Label);
    label.string = text;
    label.fontSize = fontSize;
    label.lineHeight = fontSize + 8;
    label.color = color;
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    return label;
  }

  private showOverlay(overlay: Node): void {
    this.node.addChild(overlay);
    this.overlayNode = overlay;
    const opacity = overlay.getComponent(UIOpacity);
    overlay.setScale(new Vec3(0.82, 0.82, 1));
    if (opacity) {
      tween(opacity).to(0.16, { opacity: 255 }).start();
    }
    tween(overlay).to(0.18, { scale: ONE }).start();
  }

  private hideOverlay(): void {
    if (this.overlayNode) {
      this.overlayNode.destroy();
      this.overlayNode = null;
    }
  }

  private recordWin(): void {
    const entry: RankEntry = {
      score: this.core.score,
      steps: this.core.steps,
      combo: this.core.bestCombo,
      difficulty: this.core.difficulty,
      mode: this.core.mode,
      date: new Date().toLocaleDateString(),
      seed: this.core.levelSummary.seedText,
    };
    const ranks = [entry, ...this.loadRanks()]
      .sort((a, b) => b.score - a.score || a.steps - b.steps)
      .slice(0, 20);
    sys.localStorage.setItem("minemaze_rankings", JSON.stringify(ranks));
    this.bestScore = Math.max(this.bestScore, this.core.score);
    this.saveBestScore(this.bestScore);
  }

  private loadRanks(): RankEntry[] {
    try {
      const raw = sys.localStorage.getItem("minemaze_rankings");
      return raw ? JSON.parse(raw) as RankEntry[] : [];
    } catch {
      return [];
    }
  }

  private loadBestScore(): number {
    return Number(sys.localStorage.getItem("minemaze_best_score") ?? "0");
  }

  private saveBestScore(score: number): void {
    sys.localStorage.setItem("minemaze_best_score", String(score));
  }

  private drawCell(graphics: Graphics, color: Color, stroke: Color, glow: boolean): void {
    graphics.clear();
    if (glow) {
      graphics.fillColor = new Color(stroke.r, stroke.g, stroke.b, 58);
      graphics.roundRect(-CELL_SIZE / 2 - 4, -CELL_SIZE / 2 - 4, CELL_SIZE + 8, CELL_SIZE + 8, 10);
      graphics.fill();
    }
    graphics.fillColor = color;
    graphics.roundRect(-CELL_SIZE / 2, -CELL_SIZE / 2, CELL_SIZE, CELL_SIZE, 8);
    graphics.fill();
    graphics.strokeColor = stroke;
    graphics.lineWidth = glow ? 3 : 2;
    graphics.roundRect(-CELL_SIZE / 2, -CELL_SIZE / 2, CELL_SIZE, CELL_SIZE, 8);
    graphics.stroke();
  }

  private drawPanel(graphics: Graphics, width: number, height: number, color: Color, stroke: Color): void {
    graphics.clear();
    graphics.fillColor = color;
    graphics.roundRect(-width / 2, -height / 2, width, height, 12);
    graphics.fill();
    graphics.strokeColor = stroke;
    graphics.lineWidth = 3;
    graphics.roundRect(-width / 2, -height / 2, width, height, 12);
    graphics.stroke();
  }
}
