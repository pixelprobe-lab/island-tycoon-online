import {
  BOARD,
  CARDS,
  CHAIN_MULTIPLIER,
  DECAY_LOSS,
  GAME_CONFIG,
  GODS,
  HOSPITAL_FEE,
  INITIAL_STOCK_PRICES,
  LEVEL_RENT_RATE,
  MAX_LEVEL,
  STOCKS,
  cardName,
  godName,
  propertyValue,
  tileByIndex,
  upgradeCost,
} from "../shared/catalog.js";
import {
  PLAYER_COLORS,
  PROTOCOL_VERSION,
  type CardId,
  type GameAction,
  type GodId,
  type PublicGameState,
} from "../shared/protocol.js";
import { createRng, pick, randInt, type Rng } from "./rng.js";
import type { ActionResult, EnginePlayer, EngineState } from "./types.js";

const GOD_IDS: GodId[] = ["wealth", "fortune", "decay", "poverty"];
const CARD_IDS: CardId[] = CARDS.map((card) => card.id);

export function createLobbyState(roomCode: string, hostId: string, seed = 1): EngineState {
  return {
    roomCode,
    hostId,
    phase: "LOBBY",
    round: 0,
    currentPlayerId: null,
    winnerIds: [],
    winReason: null,
    players: [],
    tiles: BOARD.map((tile) => ({
      index: tile.index,
      ownerId: null,
      level: 0,
      roadblock: false,
      godId: null,
    })),
    stocks: STOCKS.map((stock) => ({
      id: stock.id,
      name: stock.name,
      price: INITIAL_STOCK_PRICES[stock.id] ?? 50,
      previousPrice: INITIAL_STOCK_PRICES[stock.id] ?? 50,
      history: [INITIAL_STOCK_PRICES[stock.id] ?? 50],
    })),
    pending: null,
    lastMove: null,
    lastDice: null,
    log: [],
    nextLogId: 1,
    nextCardSeq: 1,
    config: { ...GAME_CONFIG },
    board: BOARD,
    started: false,
    lastStockRound: 0,
    lastDividendRound: 0,
    turnDeadline: null,
    // seed stored via closure in GameEngine
  };
}

export class GameEngine {
  state: EngineState;
  rng: Rng;

  constructor(state: EngineState, seed = 1) {
    this.state = state;
    this.rng = createRng(seed);
  }

  static createLobby(roomCode: string, hostId: string, seed = 1): GameEngine {
    return new GameEngine(createLobbyState(roomCode, hostId, seed), seed);
  }

  snapshot(): PublicGameState {
    const state = this.state;
    return {
      protocolVersion: PROTOCOL_VERSION,
      roomCode: state.roomCode,
      hostId: state.hostId,
      phase: state.phase,
      round: state.round,
      currentPlayerId: state.currentPlayerId,
      winnerIds: [...state.winnerIds],
      winReason: state.winReason,
      players: state.players.map((player) => ({
        ...player,
        cards: player.cards.map((card) => ({ ...card })),
        stocks: player.stocks.map((holding) => ({ ...holding })),
        god: player.god ? { ...player.god } : null,
        netWorth: this.netWorth(player),
      })),
      tiles: state.tiles.map((tile) => ({ ...tile })),
      stocks: state.stocks.map((stock) => ({ ...stock, history: [...stock.history] })),
      pending: state.pending ? { ...state.pending } : null,
      lastMove: state.lastMove ? { ...state.lastMove, path: [...state.lastMove.path] } : null,
      lastDice: state.lastDice,
      log: state.log.map((entry) => ({ ...entry })),
      config: { ...state.config },
      board: state.board,
      cardCatalog: CARDS,
      godCatalog: GODS,
      stockCatalog: STOCKS,
      turnDeadline: state.turnDeadline,
    };
  }

  addPlayer(id: string, name: string, isBot: boolean): ActionResult {
    if (this.state.phase !== "LOBBY") return fail("遊戲已開始，無法加入");
    if (this.state.players.length >= this.state.config.maxPlayers) return fail("房間已滿");
    if (this.state.players.some((player) => player.id === id)) return fail("玩家已在房間中");
    const seat = this.state.players.length;
    this.state.players.push({
      id,
      name: sanitizeName(name),
      seat,
      color: PLAYER_COLORS[seat] ?? "#888888",
      isBot,
      connected: !isBot,
      aiTakeover: isBot,
      bankrupt: false,
      cash: this.state.config.startingCash,
      deposit: 0,
      position: 0,
      skipTurns: 0,
      cards: [],
      stocks: [],
      god: null,
      forcedDice: null,
    });
    this.log(`${sanitizeName(name)} 加入房間`);
    return ok();
  }

  removePlayer(playerId: string): ActionResult {
    if (this.state.phase !== "LOBBY") return fail("遊戲已開始，無法移除玩家");
    const index = this.state.players.findIndex((player) => player.id === playerId);
    if (index < 0) return fail("找不到玩家");
    const [removed] = this.state.players.splice(index, 1);
    this.state.players.forEach((player, seat) => {
      player.seat = seat;
      player.color = PLAYER_COLORS[seat] ?? player.color;
    });
    if (this.state.hostId === playerId) {
      const nextHost = this.state.players.find((player) => !player.isBot) ?? this.state.players[0];
      if (nextHost) this.state.hostId = nextHost.id;
    }
    this.log(`${removed?.name ?? "玩家"} 離開房間`);
    return ok();
  }

  convertToBot(playerId: string): ActionResult {
    const player = this.player(playerId);
    if (!player) return fail("找不到玩家");
    if (!player.isBot) {
      player.isBot = true;
      player.connected = false;
      player.aiTakeover = true;
      this.log(`${player.name} 離開對局，由電腦接手`);
    }
    if (this.state.hostId === playerId) {
      const nextHost = this.state.players.find((item) => !item.isBot);
      if (nextHost) this.state.hostId = nextHost.id;
    }
    return ok();
  }

  resetToLobby(requesterId: string): ActionResult {
    if (this.state.phase !== "GAME_OVER") return fail("遊戲尚未結束");
    const requester = this.player(requesterId);
    if (!requester || requester.isBot) return fail("只有仍在房間的玩家可以再來一局");
    this.state.phase = "LOBBY";
    this.state.started = false;
    this.state.round = 0;
    this.state.currentPlayerId = null;
    this.state.winnerIds = [];
    this.state.winReason = null;
    this.state.pending = null;
    this.state.lastMove = null;
    this.state.lastDice = null;
    this.state.turnDeadline = null;
    this.state.lastStockRound = 0;
    this.state.lastDividendRound = 0;
    for (const tile of this.state.tiles) {
      tile.ownerId = null;
      tile.level = 0;
      tile.roadblock = false;
      tile.godId = null;
    }
    this.state.stocks = STOCKS.map((stock) => ({
      id: stock.id,
      name: stock.name,
      price: INITIAL_STOCK_PRICES[stock.id] ?? 50,
      previousPrice: INITIAL_STOCK_PRICES[stock.id] ?? 50,
      history: [INITIAL_STOCK_PRICES[stock.id] ?? 50],
    }));
    for (const player of this.state.players) {
      player.bankrupt = false;
      player.cash = this.state.config.startingCash;
      player.deposit = 0;
      player.position = 0;
      player.skipTurns = 0;
      player.cards = [];
      player.stocks = [];
      player.god = null;
      player.forcedDice = null;
      player.connected = player.isBot ? false : true;
      player.aiTakeover = player.isBot;
    }
    this.log("回到大廳，準備再來一局");
    return ok();
  }

  setConnected(playerId: string, connected: boolean): void {
    const player = this.player(playerId);
    if (!player || player.isBot) return;
    player.connected = connected;
    if (!connected && this.state.started && this.state.phase !== "GAME_OVER") {
      player.aiTakeover = true;
      this.log(`${player.name} 斷線，由 AI 暫代`);
    }
    if (connected) {
      player.aiTakeover = player.isBot;
      this.log(`${player.name} 重新連線`);
    }
  }

  startGame(requesterId: string): ActionResult {
    if (this.state.phase !== "LOBBY") return fail("遊戲已開始");
    if (requesterId !== this.state.hostId) return fail("只有房主可以開始遊戲");
    if (this.state.players.length < this.state.config.minPlayers) return fail("至少需要 2 位玩家");
    this.state.started = true;
    this.state.round = 1;
    this.state.phase = "TURN_START";
    this.state.currentPlayerId = this.state.players[0]!.id;
    for (const player of this.state.players) {
      player.cash = this.state.config.startingCash;
      player.deposit = 0;
      player.position = 0;
      player.cards = [this.drawCard(), this.drawCard()];
    }
    this.spawnGods(2);
    this.log("遊戲開始！目標回合結束時以淨資產決勝負。");
    this.resolveTurnStart();
    return ok();
  }

  applyAction(playerId: string, action: GameAction): ActionResult {
    if (this.state.phase === "LOBBY" || this.state.phase === "GAME_OVER") {
      return fail("目前無法行動");
    }
    if (this.state.currentPlayerId !== playerId) return fail("還沒輪到你");
    const player = this.player(playerId);
    if (!player || player.bankrupt) return fail("玩家無法行動");

    switch (action.kind) {
      case "use_card":
        return this.useCard(player, action);
      case "buy_stock":
        return this.tradeStock(player, action.stockId, action.shares, "buy");
      case "sell_stock":
        return this.tradeStock(player, action.stockId, action.shares, "sell");
      case "deposit":
        return this.bankMove(player, action.amount, "deposit");
      case "withdraw":
        return this.bankMove(player, action.amount, "withdraw");
      case "choose_dice":
        return this.chooseDice(player, action.value);
      case "roll":
        return this.roll(player);
      case "buy_property":
        return this.buyProperty(player);
      case "skip_buy":
        return this.skipBuy(player);
      case "upgrade":
        return this.upgradeProperty(player);
      case "skip_upgrade":
        return this.skipUpgrade(player);
      case "buy_card":
        return this.buyCard(player);
      case "skip_card_shop":
        return this.skipCardShop(player);
      case "finish_tile":
        return this.finishTile(player);
      default:
        return fail("未知行動");
    }
  }

  /** Drive automatic phases and AI/timeout decisions until a human must act or the game ends. */
  autoAdvance(options?: { stopWhenTurnChanges?: boolean }): void {
    const actingId = this.state.currentPlayerId;
    let guard = 0;
    while (guard < 400) {
      guard += 1;
      if (this.state.phase === "GAME_OVER" || this.state.phase === "LOBBY") return;
      if (options?.stopWhenTurnChanges && this.state.currentPlayerId !== actingId) return;
      if (this.state.phase === "TURN_START") {
        this.resolveTurnStart();
        continue;
      }
      if (this.state.phase === "END_TURN") {
        this.resolveEndTurn();
        continue;
      }
      if (this.state.phase === "ROLLING" || this.state.phase === "MOVING") {
        continue;
      }
      const current = this.current();
      if (!current) return;
      const aiControlled = current.isBot || current.aiTakeover || !current.connected;
      if (!aiControlled) return;
      const acted = this.playAiStep(current);
      if (!acted) return;
    }
  }

  forceTimeoutTakeover(): void {
    const current = this.current();
    if (!current || current.isBot) return;
    const actingId = current.id;
    current.aiTakeover = true;
    this.log(`${current.name} 逾時，由 AI 暫代本回合`);
    this.autoAdvance({ stopWhenTurnChanges: true });
    const timedOut = this.player(actingId);
    if (timedOut?.connected && !timedOut.isBot) timedOut.aiTakeover = false;
  }

  netWorth(player: EnginePlayer): number {
    const stockValue = player.stocks.reduce((sum, holding) => {
      const stock = this.state.stocks.find((item) => item.id === holding.stockId);
      return sum + (stock?.price ?? 0) * holding.shares;
    }, 0);
    const propertySum = this.state.tiles.reduce((sum, tile) => {
      if (tile.ownerId !== player.id) return sum;
      const def = tileByIndex(tile.index);
      return sum + propertyValue(def.price ?? 0, tile.level);
    }, 0);
    return player.cash + player.deposit + stockValue + propertySum;
  }

  ownsDistrict(playerId: string, districtId: string): boolean {
    const districtTiles = BOARD.filter((tile) => tile.districtId === districtId);
    return districtTiles.length > 0 && districtTiles.every((tile) => this.state.tiles[tile.index]?.ownerId === playerId);
  }

  rentFor(tileIndex: number, payer: EnginePlayer, owner: EnginePlayer): number {
    const tile = this.state.tiles[tileIndex]!;
    const def = tileByIndex(tileIndex);
    const price = def.price ?? 0;
    const rate = LEVEL_RENT_RATE[tile.level] ?? LEVEL_RENT_RATE[0]!;
    let rent = Math.round(price * rate);
    if (def.districtId && this.ownsDistrict(owner.id, def.districtId)) {
      rent = Math.round(rent * CHAIN_MULTIPLIER);
    }
    if (owner.god?.godId === "wealth") rent = Math.round(rent * 1.3);
    if (payer.god?.godId === "wealth") return 0;
    if (payer.god?.godId === "poverty") rent = Math.round(rent * 1.5);
    return rent;
  }

  private resolveTurnStart(): void {
    const player = this.current();
    if (!player) return;
    this.state.phase = "TURN_START";
    this.state.pending = null;

    if (this.state.currentPlayerId === this.firstActiveId() && this.state.lastStockRound !== this.state.round) {
      this.tickStocks();
      this.state.lastStockRound = this.state.round;
      if (this.state.round > 1 && this.state.round % this.state.config.dividendInterval === 0 && this.state.lastDividendRound !== this.state.round) {
        this.payDividends();
        this.state.lastDividendRound = this.state.round;
      }
    }

    if (player.deposit > 0) {
      const interest = Math.floor(player.deposit * this.state.config.bankInterestRate);
      if (interest > 0) {
        player.deposit += interest;
        this.log(`${player.name} 獲得銀行利息 ${interest}`);
      }
    }

    if (player.god) {
      if (player.god.godId === "decay") {
        this.charge(player, DECAY_LOSS, "衰神索取香油錢");
      }
      player.god.turnsLeft -= 1;
      if (player.god.turnsLeft <= 0) {
        this.log(`${godName(player.god.godId)} 離開了 ${player.name}`);
        player.god = null;
        this.spawnGods(1);
      }
    }

    this.liquidateIfNeeded(player);
    if (player.bankrupt) {
      this.state.phase = "END_TURN";
      this.resolveEndTurn();
      return;
    }

    if (player.skipTurns > 0) {
      player.skipTurns -= 1;
      const place = tileByIndex(player.position).kind === "hospital" ? "醫院" : "監獄";
      this.log(`${player.name} 在${place}休養，跳過本回合（剩餘 ${player.skipTurns}）`);
      this.state.phase = "END_TURN";
      this.resolveEndTurn();
      return;
    }

    this.state.phase = "PRE_ROLL";
    this.log(`輪到 ${player.name}`);
  }

  private resolveEndTurn(): void {
    this.checkVictory();
    if (this.state.phase === "GAME_OVER") return;
    const next = this.nextActivePlayer();
    if (!next) {
      this.finishByNetWorth("只剩一位玩家");
      return;
    }
    if (next.seat <= (this.current()?.seat ?? 0)) {
      this.state.round += 1;
      if (this.state.round > this.state.config.targetRounds) {
        this.finishByNetWorth(`第 ${this.state.config.targetRounds} 回合結束`);
        return;
      }
    }
    this.state.currentPlayerId = next.id;
    this.state.phase = "TURN_START";
    this.resolveTurnStart();
  }

  private roll(player: EnginePlayer): ActionResult {
    if (this.state.phase !== "PRE_ROLL") return fail("現在不能擲骰");
    this.state.phase = "ROLLING";
    const dice = player.forcedDice ?? randInt(this.rng, 1, 6);
    player.forcedDice = null;
    this.state.lastDice = dice;
    this.log(`${player.name} 擲出 ${dice} 點`);
    this.movePlayer(player, dice);
    return ok();
  }

  private movePlayer(player: EnginePlayer, steps: number): void {
    this.state.phase = "MOVING";
    const path: number[] = [];
    let stoppedByRoadblock = false;
    for (let step = 0; step < steps; step += 1) {
      const next = (player.position + 1) % BOARD.length;
      player.position = next;
      path.push(next);
      if (next === 0) {
        player.cash += this.state.config.startSalary;
        this.log(`${player.name} 經過起點，領取薪水 ${this.state.config.startSalary}`);
      }
      this.tryPickupGod(player, next);
      const tile = this.state.tiles[next]!;
      if (tile.roadblock) {
        tile.roadblock = false;
        stoppedByRoadblock = true;
        this.log(`${player.name} 踩到路障，停在 ${tileByIndex(next).name}`);
        break;
      }
    }
    this.state.lastMove = {
      playerId: player.id,
      dice: steps,
      path,
      stoppedByRoadblock,
    };
    this.resolveTile(player);
  }

  private resolveTile(player: EnginePlayer): void {
    this.state.phase = "TILE_ACTION";
    this.state.pending = null;
    const def = tileByIndex(player.position);
    const tile = this.state.tiles[player.position]!;
    this.log(`${player.name} 停在 ${def.name}`);

    switch (def.kind) {
      case "start":
        player.cash += Math.round(this.state.config.startSalary / 2);
        this.log(`${player.name} 停在起點，加碼獎金 ${Math.round(this.state.config.startSalary / 2)}`);
        this.finishTileAction();
        break;
      case "property":
        this.resolveProperty(player, tile.index);
        break;
      case "bank":
        this.state.pending = { kind: "bank", tileIndex: def.index };
        break;
      case "hospital":
        this.sendToCare(player, "hospital");
        this.finishTileAction();
        break;
      case "prison":
        this.sendToCare(player, "prison");
        this.finishTileAction();
        break;
      case "card_shop":
        this.state.pending = { kind: "card_shop", tileIndex: def.index, price: this.state.config.cardShopPrice };
        break;
      case "chance":
        this.applyChance(player);
        this.finishTileAction();
        break;
      case "fate":
        this.applyFate(player);
        this.finishTileAction();
        break;
      case "stock":
        this.state.pending = { kind: "stock", tileIndex: def.index };
        break;
      default:
        this.finishTileAction();
    }
  }

  private resolveProperty(player: EnginePlayer, tileIndex: number): void {
    const tile = this.state.tiles[tileIndex]!;
    const def = tileByIndex(tileIndex);
    if (!tile.ownerId) {
      this.state.pending = { kind: "buy_property", tileIndex, price: def.price };
      return;
    }
    if (tile.ownerId === player.id) {
      if (tile.level < MAX_LEVEL) {
        this.state.pending = {
          kind: "upgrade",
          tileIndex,
          upgradeCost: upgradeCost(def.price ?? 0),
        };
        return;
      }
      this.log(`${def.name} 已達最高等級`);
      this.finishTileAction();
      return;
    }
    const owner = this.player(tile.ownerId);
    if (!owner || owner.bankrupt) {
      tile.ownerId = null;
      tile.level = 0;
      this.state.pending = { kind: "buy_property", tileIndex, price: def.price };
      return;
    }
    const rent = this.rentFor(tileIndex, player, owner);
    if (rent <= 0) {
      this.log(`${player.name} 受財神保佑，免付 ${def.name} 租金`);
    } else {
      this.charge(player, rent, `支付 ${def.name} 租金`);
      owner.cash += rent;
      this.log(`${owner.name} 收取租金 ${rent}`);
    }
    this.finishTileAction();
  }

  private buyProperty(player: EnginePlayer): ActionResult {
    if (this.state.phase !== "TILE_ACTION" || this.state.pending?.kind !== "buy_property") {
      return fail("現在不能購買地產");
    }
    const tileIndex = this.state.pending.tileIndex!;
    const tile = this.state.tiles[tileIndex]!;
    const def = tileByIndex(tileIndex);
    const price = def.price ?? 0;
    if (tile.ownerId) return fail("這塊地已有主人");
    if (player.cash < price) return fail("現金不足，無法購地");
    player.cash -= price;
    tile.ownerId = player.id;
    tile.level = 0;
    this.log(`${player.name} 以 ${price} 買下 ${def.name}`);
    this.finishTileAction();
    return ok();
  }

  private skipBuy(player: EnginePlayer): ActionResult {
    if (this.state.pending?.kind !== "buy_property") return fail("現在沒有購地選項");
    this.log(`${player.name} 放棄購買 ${tileByIndex(player.position).name}`);
    this.finishTileAction();
    return ok();
  }

  private upgradeProperty(player: EnginePlayer): ActionResult {
    if (this.state.pending?.kind !== "upgrade") return fail("現在不能升級");
    const tileIndex = this.state.pending.tileIndex!;
    const tile = this.state.tiles[tileIndex]!;
    const def = tileByIndex(tileIndex);
    if (tile.ownerId !== player.id) return fail("這不是你的地產");
    if (tile.level >= MAX_LEVEL) return fail("已達最高等級");
    const cost = upgradeCost(def.price ?? 0);
    if (player.cash < cost) return fail("現金不足，無法升級");
    player.cash -= cost;
    tile.level += 1;
    this.log(`${player.name} 將 ${def.name} 升級到 ${tile.level} 級`);
    this.finishTileAction();
    return ok();
  }

  private skipUpgrade(player: EnginePlayer): ActionResult {
    if (this.state.pending?.kind !== "upgrade") return fail("現在沒有升級選項");
    this.finishTileAction();
    return ok();
  }

  private buyCard(player: EnginePlayer): ActionResult {
    if (this.state.pending?.kind !== "card_shop") return fail("現在不能買卡");
    if (player.cards.length >= this.state.config.maxCards) return fail("卡片已滿");
    if (player.cash < this.state.config.cardShopPrice) return fail("現金不足");
    player.cash -= this.state.config.cardShopPrice;
    const card = this.drawCard();
    player.cards.push(card);
    this.log(`${player.name} 在卡片商店買到 ${cardName(card.cardId)}`);
    this.finishTileAction();
    return ok();
  }

  private skipCardShop(player: EnginePlayer): ActionResult {
    if (this.state.pending?.kind !== "card_shop") return fail("現在沒有卡片商店選項");
    this.finishTileAction();
    return ok();
  }

  private finishTile(player: EnginePlayer): ActionResult {
    if (this.state.phase !== "TILE_ACTION") return fail("現在不能結束格子行動");
    if (this.state.pending?.kind === "buy_property" || this.state.pending?.kind === "upgrade" || this.state.pending?.kind === "card_shop") {
      return fail("請先完成目前的格子選擇");
    }
    this.finishTileAction();
    return ok();
  }

  private finishTileAction(): void {
    const player = this.current();
    if (player) this.liquidateIfNeeded(player);
    this.state.pending = null;
    this.checkVictory();
    if (this.state.phase === "GAME_OVER") return;
    this.state.phase = "END_TURN";
    this.resolveEndTurn();
  }

  private useCard(
    player: EnginePlayer,
    action: Extract<GameAction, { kind: "use_card" }>,
  ): ActionResult {
    if (this.state.phase !== "PRE_ROLL") return fail("只能在擲骰前使用卡片");
    const index = player.cards.findIndex((card) => card.instanceId === action.instanceId);
    if (index < 0) return fail("找不到這張卡片");
    const card = player.cards[index]!;

    if (card.cardId === "remote_dice") {
      const dice = action.dice;
      if (!dice || dice < 1 || dice > 6) {
        this.state.pending = { kind: "choose_dice" };
        return fail("請選擇 1 到 6 點");
      }
      player.cards.splice(index, 1);
      player.forcedDice = dice;
      this.state.pending = null;
      this.log(`${player.name} 使用遙控骰子，指定 ${dice} 點`);
      return ok();
    }

    if (card.cardId === "roadblock") {
      const tileIndex = action.tileIndex;
      if (tileIndex === undefined || tileIndex < 0 || tileIndex >= BOARD.length) return fail("請選擇要放置路障的格子");
      if (this.state.tiles[tileIndex]!.roadblock) return fail("該格已有路障");
      player.cards.splice(index, 1);
      this.state.tiles[tileIndex]!.roadblock = true;
      this.log(`${player.name} 在 ${tileByIndex(tileIndex).name} 放置路障`);
      return ok();
    }

    if (card.cardId === "steal") {
      const target = action.targetPlayerId ? this.player(action.targetPlayerId) : null;
      if (!target || target.id === player.id || target.bankrupt) return fail("請選擇搶奪對象");
      const prefer = action.steal ?? (target.cards.length > 0 ? "card" : "cash");
      if (prefer === "card") {
        if (target.cards.length === 0) return fail("對方沒有卡片");
        if (player.cards.length >= this.state.config.maxCards) return fail("你的卡片已滿");
        const stolenIndex = Math.floor(this.rng() * target.cards.length);
        const [stolen] = target.cards.splice(stolenIndex, 1);
        player.cards.splice(index, 1);
        if (stolen) player.cards.push(stolen);
        this.log(`${player.name} 從 ${target.name} 搶到 ${cardName(stolen?.cardId ?? "")}`);
        return ok();
      }
      const amount = Math.min(1500, Math.max(0, target.cash));
      if (amount <= 0) return fail("對方沒有現金可搶");
      player.cards.splice(index, 1);
      target.cash -= amount;
      player.cash += amount;
      this.log(`${player.name} 從 ${target.name} 搶得現金 ${amount}`);
      this.liquidateIfNeeded(target);
      return ok();
    }

    if (card.cardId === "missile") {
      const tileIndex = action.tileIndex;
      if (tileIndex === undefined) return fail("請選擇飛彈目標");
      const tile = this.state.tiles[tileIndex];
      const def = BOARD[tileIndex];
      if (!tile || !def || def.kind !== "property" || !tile.ownerId) return fail("只能轟炸有主的地產");
      player.cards.splice(index, 1);
      if (tile.level > 0) {
        tile.level -= 1;
        this.log(`${player.name} 用飛彈卡將 ${def.name} 降為 ${tile.level} 級`);
      } else {
        const owner = this.player(tile.ownerId);
        tile.ownerId = null;
        this.log(`${player.name} 用飛彈卡收回 ${owner?.name ?? "對手"} 的 ${def.name}`);
      }
      return ok();
    }

    if (card.cardId === "stay") {
      player.cards.splice(index, 1);
      this.log(`${player.name} 使用停留卡，留在 ${tileByIndex(player.position).name}`);
      this.resolveTile(player);
      return ok();
    }

    if (card.cardId === "equalize") {
      player.cards.splice(index, 1);
      const alive = this.state.players.filter((item) => !item.bankrupt);
      const total = alive.reduce((sum, item) => sum + item.cash, 0);
      const share = Math.floor(total / alive.length);
      let remainder = total - share * alive.length;
      for (const item of alive) {
        item.cash = share + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder -= 1;
      }
      this.log(`${player.name} 使用均富卡，現金重新分配為每人 ${share}`);
      return ok();
    }

    return fail("未知卡片");
  }

  private chooseDice(player: EnginePlayer, value: number): ActionResult {
    if (this.state.pending?.kind !== "choose_dice") return fail("現在不用選擇點數");
    if (value < 1 || value > 6) return fail("點數必須是 1 到 6");
    player.forcedDice = value;
    this.state.pending = null;
    this.log(`${player.name} 指定下一次骰子為 ${value} 點`);
    return ok();
  }

  private tradeStock(player: EnginePlayer, stockId: string, shares: number, side: "buy" | "sell"): ActionResult {
    if (!this.canManageAssets()) return fail("現在不能交易股票");
    if (!Number.isInteger(shares) || shares <= 0) return fail("股數必須是正整數");
    const stock = this.state.stocks.find((item) => item.id === stockId);
    if (!stock) return fail("找不到股票");
    const holding = player.stocks.find((item) => item.stockId === stockId);
    if (side === "buy") {
      const cost = stock.price * shares;
      if (player.cash < cost) return fail("現金不足，無法買股");
      player.cash -= cost;
      if (holding) holding.shares += shares;
      else player.stocks.push({ stockId, shares });
      this.log(`${player.name} 買進 ${stock.name} ${shares} 股，花費 ${cost}`);
      return ok();
    }
    if (!holding || holding.shares < shares) return fail("持股不足");
    holding.shares -= shares;
    const income = stock.price * shares;
    player.cash += income;
    if (holding.shares === 0) player.stocks = player.stocks.filter((item) => item.stockId !== stockId);
    this.log(`${player.name} 賣出 ${stock.name} ${shares} 股，獲得 ${income}`);
    return ok();
  }

  private bankMove(player: EnginePlayer, amount: number, side: "deposit" | "withdraw"): ActionResult {
    if (!this.canManageAssets()) return fail("現在不能使用銀行");
    if (!Number.isInteger(amount) || amount <= 0) return fail("金額必須是正整數");
    if (side === "deposit") {
      if (player.cash < amount) return fail("現金不足");
      player.cash -= amount;
      player.deposit += amount;
      this.log(`${player.name} 存款 ${amount}`);
      return ok();
    }
    if (player.deposit < amount) return fail("存款不足");
    player.deposit -= amount;
    player.cash += amount;
    this.log(`${player.name} 提款 ${amount}`);
    return ok();
  }

  private canManageAssets(): boolean {
    if (this.state.phase === "PRE_ROLL") return true;
    if (this.state.phase === "TILE_ACTION" && (this.state.pending?.kind === "bank" || this.state.pending?.kind === "stock")) {
      return true;
    }
    return false;
  }

  private applyChance(player: EnginePlayer): void {
    const roll = randInt(this.rng, 1, 5);
    if (roll === 1) {
      player.cash += 1500;
      this.log(`機會：${player.name} 撿到觀光財，獲得 1500`);
    } else if (roll === 2) {
      this.charge(player, 800, "機會：支付島嶼維修費");
    } else if (roll === 3) {
      this.giveCard(player, "機會");
    } else if (roll === 4) {
      this.sendToCare(player, "hospital");
    } else {
      player.position = 0;
      player.cash += this.state.config.startSalary;
      this.log(`機會：${player.name} 被送回起點並領取薪水`);
    }
  }

  private applyFate(player: EnginePlayer): void {
    const roll = randInt(this.rng, 1, 5);
    if (roll === 1) {
      for (const other of this.state.players) {
        if (other.id === player.id || other.bankrupt) continue;
        this.charge(player, 300, `命運：向 ${other.name} 支付`);
        other.cash += 300;
      }
    } else if (roll === 2) {
      for (const other of this.state.players) {
        if (other.id === player.id || other.bankrupt) continue;
        const amount = Math.min(300, Math.max(0, other.cash));
        other.cash -= amount;
        player.cash += amount;
        this.liquidateIfNeeded(other);
      }
      this.log(`命運：${player.name} 向每位玩家收取紅包`);
    } else if (roll === 3) {
      this.freeUpgradeOrCard(player, "命運");
    } else if (roll === 4) {
      if (player.cards.length > 0) {
        const lost = player.cards.pop();
        this.log(`命運：${player.name} 遺失 ${cardName(lost?.cardId ?? "")}`);
      } else {
        this.charge(player, 500, "命運：遺失錢包");
      }
    } else {
      const stock = pick(this.rng, this.state.stocks);
      const holding = player.stocks.find((item) => item.stockId === stock.id);
      if (holding && holding.shares > 0) {
        const gain = Math.round(stock.price * holding.shares * 0.1);
        player.cash += gain;
        this.log(`命運：${stock.name} 配發額外收益 ${gain}`);
      } else {
        player.cash += 1000;
        this.log(`命運：${player.name} 獲得投資津貼 1000`);
      }
    }
  }

  private sendToCare(player: EnginePlayer, kind: "hospital" | "prison"): void {
    player.position = kind === "hospital" ? 6 : 12;
    player.skipTurns = 2;
    if (kind === "hospital") this.charge(player, HOSPITAL_FEE, "支付住院費");
    this.log(`${player.name} 被送進${kind === "hospital" ? "醫院" : "監獄"}，停留 2 回合`);
  }

  private tryPickupGod(player: EnginePlayer, tileIndex: number): void {
    const tile = this.state.tiles[tileIndex]!;
    if (!tile.godId) return;
    const godId = tile.godId;
    tile.godId = null;
    const turns = randInt(this.rng, 3, 4);
    player.god = { godId, turnsLeft: turns };
    this.log(`${player.name} 遇到${godName(godId)}，附身 ${turns} 回合`);
    if (godId === "fortune") this.freeUpgradeOrCard(player, "福神");
  }

  private freeUpgradeOrCard(player: EnginePlayer, source: string): void {
    const owned = this.state.tiles.filter((tile) => tile.ownerId === player.id && tile.level < MAX_LEVEL);
    if (owned.length > 0) {
      const tile = owned.sort((a, b) => a.level - b.level)[0]!;
      tile.level += 1;
      this.log(`${source}：${player.name} 免費將 ${tileByIndex(tile.index).name} 升到 ${tile.level} 級`);
      return;
    }
    this.giveCard(player, source);
  }

  private giveCard(player: EnginePlayer, source: string): void {
    if (player.cards.length >= this.state.config.maxCards) {
      player.cash += 400;
      this.log(`${source}：${player.name} 卡片已滿，改領 400`);
      return;
    }
    const card = this.drawCard();
    player.cards.push(card);
    this.log(`${source}：${player.name} 獲得 ${cardName(card.cardId)}`);
  }

  private spawnGods(count: number): void {
    const occupied = new Set(this.state.tiles.filter((tile) => tile.godId).map((tile) => tile.index));
    const open = this.state.tiles.filter((tile) => !occupied.has(tile.index) && tile.index !== 0);
    for (let i = 0; i < count && open.length > 0; i += 1) {
      const tile = pick(this.rng, open);
      tile.godId = pick(this.rng, GOD_IDS);
      const idx = open.findIndex((item) => item.index === tile.index);
      if (idx >= 0) open.splice(idx, 1);
      this.log(`${godName(tile.godId)} 降臨在 ${tileByIndex(tile.index).name}`);
    }
  }

  private tickStocks(): void {
    for (const stock of this.state.stocks) {
      const delta = (this.rng() * 2 - 1) * this.state.config.dailyLimit;
      const next = Math.max(8, Math.round(stock.price * (1 + delta)));
      const limited = Math.min(
        Math.round(stock.price * (1 + this.state.config.dailyLimit)),
        Math.max(Math.round(stock.price * (1 - this.state.config.dailyLimit)), next),
      );
      stock.previousPrice = stock.price;
      stock.price = Math.max(8, limited);
      stock.history.push(stock.price);
      if (stock.history.length > 24) stock.history.shift();
    }
    this.log(`股市開盤：本回合股價已更新`);
  }

  private payDividends(): void {
    for (const player of this.state.players) {
      if (player.bankrupt) continue;
      let total = 0;
      for (const holding of player.stocks) {
        const stock = this.state.stocks.find((item) => item.id === holding.stockId);
        if (!stock) continue;
        total += Math.round(stock.price * holding.shares * 0.05);
      }
      if (total > 0) {
        player.cash += total;
        this.log(`${player.name} 領取股息 ${total}`);
      }
    }
  }

  private charge(player: EnginePlayer, amount: number, reason: string): void {
    if (amount <= 0) return;
    player.cash -= amount;
    this.log(`${player.name} ${reason} ${amount}`);
    this.liquidateIfNeeded(player);
  }

  liquidateIfNeeded(player: EnginePlayer): void {
    if (player.bankrupt) return;
    if (player.cash + player.deposit >= 0) return;

    if (player.cash < 0 && player.deposit > 0) {
      const need = Math.min(player.deposit, -player.cash);
      player.deposit -= need;
      player.cash += need;
      this.log(`${player.name} 緊急提領存款 ${need}`);
    }

    const holdings = [...player.stocks];
    for (const holding of holdings) {
      if (player.cash + player.deposit >= 0) break;
      const stock = this.state.stocks.find((item) => item.id === holding.stockId);
      if (!stock || holding.shares <= 0) continue;
      const income = stock.price * holding.shares;
      player.cash += income;
      this.log(`${player.name} 清算賣出 ${stock.name} ${holding.shares} 股，獲得 ${income}`);
      holding.shares = 0;
    }
    player.stocks = player.stocks.filter((item) => item.shares > 0);

    const owned = this.state.tiles
      .filter((tile) => tile.ownerId === player.id)
      .sort((a, b) => propertyValue(tileByIndex(a.index).price ?? 0, a.level) - propertyValue(tileByIndex(b.index).price ?? 0, b.level));
    for (const tile of owned) {
      if (player.cash + player.deposit >= 0) break;
      const def = tileByIndex(tile.index);
      const refund = Math.round(propertyValue(def.price ?? 0, tile.level) * 0.5);
      tile.ownerId = null;
      tile.level = 0;
      player.cash += refund;
      this.log(`${player.name} 清算出售 ${def.name}，獲得 ${refund}`);
    }

    if (player.cash + player.deposit < 0) {
      player.bankrupt = true;
      player.cash = 0;
      player.deposit = 0;
      player.cards = [];
      player.stocks = [];
      player.god = null;
      for (const tile of this.state.tiles) {
        if (tile.ownerId === player.id) {
          tile.ownerId = null;
          tile.level = 0;
        }
      }
      this.log(`${player.name} 宣告破產`);
    }
  }

  private checkVictory(): void {
    const alive = this.state.players.filter((player) => !player.bankrupt);
    if (this.state.started && alive.length <= 1) {
      this.finishByNetWorth("其他玩家皆已破產");
    }
  }

  private finishByNetWorth(reason: string): void {
    const ranked = [...this.state.players].sort((a, b) => this.netWorth(b) - this.netWorth(a));
    const best = ranked[0];
    const winners = ranked.filter((player) => this.netWorth(player) === this.netWorth(best!) && !player.bankrupt);
    this.state.phase = "GAME_OVER";
    this.state.pending = null;
    this.state.winnerIds = (winners.length > 0 ? winners : ranked.slice(0, 1)).map((player) => player.id);
    this.state.winReason = reason;
    const names = this.state.winnerIds
      .map((id) => this.player(id)?.name)
      .filter(Boolean)
      .join("、");
    this.log(`遊戲結束（${reason}），勝者：${names}`);
  }

  private playAiStep(player: EnginePlayer): boolean {
    if (this.state.phase === "PRE_ROLL") {
      this.playAiPreRoll(player);
      if (this.state.phase === "PRE_ROLL" && this.state.currentPlayerId === player.id) {
        this.roll(player);
      }
      return true;
    }
    if (this.state.phase === "TILE_ACTION") {
      const pending = this.state.pending;
      if (!pending) {
        this.finishTileAction();
        return true;
      }
      if (pending.kind === "buy_property") {
        const price = pending.price ?? 0;
        if (player.cash >= price + 2500) this.buyProperty(player);
        else this.skipBuy(player);
        return true;
      }
      if (pending.kind === "upgrade") {
        const cost = pending.upgradeCost ?? 0;
        if (player.cash >= cost + 3000) this.upgradeProperty(player);
        else this.skipUpgrade(player);
        return true;
      }
      if (pending.kind === "card_shop") {
        if (player.cash >= this.state.config.cardShopPrice + 4000 && player.cards.length < this.state.config.maxCards) {
          this.buyCard(player);
        } else this.skipCardShop(player);
        return true;
      }
      if (pending.kind === "bank" || pending.kind === "stock") {
        this.playAiAssets(player);
        this.finishTileAction();
        return true;
      }
    }
    return false;
  }

  private playAiPreRoll(player: EnginePlayer): void {
    this.playAiAssets(player);
    const missile = player.cards.find((card) => card.cardId === "missile");
    if (missile) {
      const target = this.state.tiles.find((tile) => tile.ownerId && tile.ownerId !== player.id);
      if (target) {
        this.useCard(player, { kind: "use_card", instanceId: missile.instanceId, tileIndex: target.index });
      }
    }
    const steal = player.cards.find((card) => card.cardId === "steal");
    if (steal) {
      const target = this.state.players.find((item) => item.id !== player.id && !item.bankrupt && (item.cash > 0 || item.cards.length > 0));
      if (target) {
        this.useCard(player, {
          kind: "use_card",
          instanceId: steal.instanceId,
          targetPlayerId: target.id,
          steal: target.cards.length > 0 ? "card" : "cash",
        });
      }
    }
    const remote = player.cards.find((card) => card.cardId === "remote_dice");
    if (remote && this.rng() < 0.35) {
      this.useCard(player, { kind: "use_card", instanceId: remote.instanceId, dice: randInt(this.rng, 1, 6) });
    }
  }

  private playAiAssets(player: EnginePlayer): void {
    if (player.cash > 8000) {
      const cheap = [...this.state.stocks].sort((a, b) => a.price - b.price)[0];
      if (cheap) {
        const shares = Math.min(5, Math.floor((player.cash - 6000) / cheap.price));
        if (shares > 0) this.tradeStock(player, cheap.id, shares, "buy");
      }
    }
    if (player.cash > 10000) {
      this.bankMove(player, 2000, "deposit");
    }
  }

  private drawCard() {
    const cardId = pick(this.rng, CARD_IDS);
    const instanceId = `c${this.state.nextCardSeq}`;
    this.state.nextCardSeq += 1;
    return { instanceId, cardId };
  }

  private log(text: string): void {
    this.state.log.push({ id: this.state.nextLogId, round: this.state.round, text });
    this.state.nextLogId += 1;
    if (this.state.log.length > 80) this.state.log.shift();
  }

  player(id: string): EnginePlayer | undefined {
    return this.state.players.find((player) => player.id === id);
  }

  current(): EnginePlayer | undefined {
    return this.state.currentPlayerId ? this.player(this.state.currentPlayerId) : undefined;
  }

  private firstActiveId(): string | null {
    return this.state.players.find((player) => !player.bankrupt)?.id ?? null;
  }

  private nextActivePlayer(): EnginePlayer | undefined {
    const current = this.current();
    if (!current) return this.state.players.find((player) => !player.bankrupt);
    for (let step = 1; step <= this.state.players.length; step += 1) {
      const next = this.state.players[(current.seat + step) % this.state.players.length]!;
      if (!next.bankrupt) return next;
    }
    return undefined;
  }
}

function ok(): ActionResult {
  return { ok: true };
}

function fail(error: string): ActionResult {
  return { ok: false, error };
}

function sanitizeName(name: string): string {
  const trimmed = name.replace(/\s+/g, " ").trim().slice(0, 12);
  return trimmed || "島民";
}

export function createStartedGame(names: string[], seed = 7): GameEngine {
  const engine = GameEngine.createLobby("TEST", "p0", seed);
  names.forEach((name, index) => {
    engine.addPlayer(`p${index}`, name, index > 0);
  });
  engine.startGame("p0");
  engine.autoAdvance();
  return engine;
}
