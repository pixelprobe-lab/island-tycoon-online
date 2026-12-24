import { describe, expect, it } from "vitest";
import { GameEngine, createStartedGame } from "../src/engine/engine.js";
import { BOARD, CHAIN_MULTIPLIER, LEVEL_RENT_RATE } from "../src/shared/catalog.js";
import { RoomManager } from "../src/server/rooms.js";
import type { ServerMessage } from "../src/shared/protocol.js";

function twoHumans(seed = 11): GameEngine {
  const engine = GameEngine.createLobby("ABCD", "p0", seed);
  engine.addPlayer("p0", "阿島", false);
  engine.addPlayer("p1", "小嶼", false);
  engine.startGame("p0");
  return engine;
}

function giveCard(engine: GameEngine, playerId: string, cardId: "remote_dice" | "roadblock" | "steal" | "missile" | "stay" | "equalize") {
  const player = engine.player(playerId)!;
  const instanceId = `test-${cardId}-${player.cards.length}`;
  player.cards.push({ instanceId, cardId });
  return instanceId;
}

describe("turn state machine", () => {
  it("moves LOBBY -> PRE_ROLL after start, then ROLLING/MOVING/TILE_ACTION/END_TURN", () => {
    const engine = twoHumans();
    expect(engine.state.phase).toBe("PRE_ROLL");
    expect(engine.state.round).toBe(1);
    expect(engine.state.players[0]?.cards.length).toBe(2);

    engine.state.tiles.forEach((tile) => {
      tile.godId = null;
    });
    engine.player("p0")!.forcedDice = 4;
    const rolled = engine.applyAction("p0", { kind: "roll" });
    expect(rolled.ok).toBe(true);
    expect(engine.state.lastDice).toBe(4);
    expect(["TILE_ACTION", "PRE_ROLL", "GAME_OVER"]).toContain(engine.state.phase);

    if (engine.state.phase === "TILE_ACTION" && engine.state.pending?.kind === "buy_property") {
      engine.applyAction("p0", { kind: "skip_buy" });
    } else if (engine.state.phase === "TILE_ACTION" && engine.state.pending) {
      engine.applyAction("p0", { kind: "finish_tile" });
    }

    expect(engine.state.currentPlayerId).toBe("p1");
    expect(engine.state.phase).toBe("PRE_ROLL");
  });

  it("rejects actions from the player whose turn it is not", () => {
    const engine = twoHumans();
    const result = engine.applyAction("p1", { kind: "roll" });
    expect(result.ok).toBe(false);
  });

  it("pays bank interest and ticks stocks at turn start of a new round", () => {
    const engine = twoHumans(21);
    const p0 = engine.player("p0")!;
    p0.cash = 10000;
    p0.deposit = 2000;
    const before = engine.state.stocks.map((stock) => stock.price);
    engine.player("p0")!.forcedDice = 1;
    engine.state.tiles[1]!.godId = null;
    engine.applyAction("p0", { kind: "roll" });
    if (engine.state.pending?.kind === "buy_property") engine.applyAction("p0", { kind: "skip_buy" });
    else if (engine.state.pending) engine.applyAction("p0", { kind: "finish_tile" });

    engine.player("p1")!.forcedDice = 1;
    engine.applyAction("p1", { kind: "roll" });
    if (engine.state.pending?.kind === "buy_property") engine.applyAction("p1", { kind: "skip_buy" });
    else if (engine.state.pending) engine.applyAction("p1", { kind: "finish_tile" });

    expect(engine.state.round).toBe(2);
    expect(engine.player("p0")!.deposit).toBeGreaterThanOrEqual(2000);
    const after = engine.state.stocks.map((stock) => stock.price);
    expect(after.some((price, index) => price !== before[index]) || engine.state.lastStockRound === 2).toBe(true);
    for (const stock of engine.state.stocks) {
      const prev = stock.previousPrice;
      expect(stock.price).toBeGreaterThanOrEqual(Math.round(prev * 0.9) - 1);
      expect(stock.price).toBeLessThanOrEqual(Math.round(prev * 1.1) + 1);
    }
  });
});

describe("rent and district chain bonus", () => {
  it("charges base rent and doubles it when the owner holds the whole district", () => {
    const engine = twoHumans();
    const owner = engine.player("p1")!;
    const payer = engine.player("p0")!;
    engine.state.tiles[1]!.ownerId = "p1";
    engine.state.tiles[1]!.level = 0;
    const base = engine.rentFor(1, payer, owner);
    const price = BOARD[1]!.price!;
    expect(base).toBe(Math.round(price * LEVEL_RENT_RATE[0]!));

    engine.state.tiles[2]!.ownerId = "p1";
    expect(engine.ownsDistrict("p1", "north")).toBe(true);
    const chained = engine.rentFor(1, payer, owner);
    expect(chained).toBe(Math.round(base * CHAIN_MULTIPLIER));
  });

  it("lets a player buy land and upgrade from level 0 to 4", () => {
    const engine = twoHumans();
    const p0 = engine.player("p0")!;
    p0.position = 1;
    p0.cash = 20000;
    engine.state.phase = "TILE_ACTION";
    engine.state.pending = { kind: "buy_property", tileIndex: 1, price: BOARD[1]!.price };
    expect(engine.applyAction("p0", { kind: "buy_property" }).ok).toBe(true);
    expect(engine.state.tiles[1]!.ownerId).toBe("p0");
    expect(engine.state.tiles[1]!.level).toBe(0);

    for (let level = 1; level <= 4; level += 1) {
      engine.state.currentPlayerId = "p0";
      engine.state.phase = "TILE_ACTION";
      engine.state.pending = { kind: "upgrade", tileIndex: 1, upgradeCost: 800 };
      p0.cash = 20000;
      expect(engine.applyAction("p0", { kind: "upgrade" }).ok).toBe(true);
      expect(engine.state.tiles[1]!.level).toBe(level);
    }
  });
});

describe("cards", () => {
  it("uses remote dice, roadblock, steal, missile, stay, and equalize", () => {
    const engine = twoHumans(3);
    const p0 = engine.player("p0")!;
    const p1 = engine.player("p1")!;
    p0.cards = [];
    p1.cards = [];

    const remote = giveCard(engine, "p0", "remote_dice");
    expect(engine.applyAction("p0", { kind: "use_card", instanceId: remote, dice: 6 }).ok).toBe(true);
    expect(p0.forcedDice).toBe(6);

    const roadblock = giveCard(engine, "p0", "roadblock");
    expect(engine.applyAction("p0", { kind: "use_card", instanceId: roadblock, tileIndex: 3 }).ok).toBe(true);
    expect(engine.state.tiles[3]!.roadblock).toBe(true);

    p1.cash = 5000;
    const steal = giveCard(engine, "p0", "steal");
    const cashBefore = p0.cash;
    expect(engine.applyAction("p0", { kind: "use_card", instanceId: steal, targetPlayerId: "p1", steal: "cash" }).ok).toBe(true);
    expect(p0.cash).toBe(cashBefore + 1500);
    expect(p1.cash).toBe(3500);

    engine.state.tiles[5]!.ownerId = "p1";
    engine.state.tiles[5]!.level = 2;
    const missile = giveCard(engine, "p0", "missile");
    expect(engine.applyAction("p0", { kind: "use_card", instanceId: missile, tileIndex: 5 }).ok).toBe(true);
    expect(engine.state.tiles[5]!.level).toBe(1);

    p0.cash = 9000;
    p1.cash = 1000;
    const equalize = giveCard(engine, "p0", "equalize");
    expect(engine.applyAction("p0", { kind: "use_card", instanceId: equalize }).ok).toBe(true);
    expect(p0.cash).toBe(p1.cash);

    p0.position = 4;
    const stay = giveCard(engine, "p0", "stay");
    engine.state.phase = "PRE_ROLL";
    engine.state.currentPlayerId = "p0";
    expect(engine.applyAction("p0", { kind: "use_card", instanceId: stay }).ok).toBe(true);
    expect(p0.position).toBe(4);
  });

  it("stops movement when a roadblock is encountered", () => {
    const engine = twoHumans(5);
    engine.state.tiles.forEach((tile) => {
      tile.godId = null;
      tile.roadblock = false;
    });
    engine.state.tiles[2]!.roadblock = true;
    engine.player("p0")!.position = 0;
    engine.player("p0")!.forcedDice = 5;
    engine.applyAction("p0", { kind: "roll" });
    expect(engine.player("p0")!.position).toBe(2);
    expect(engine.state.lastMove?.stoppedByRoadblock).toBe(true);
    expect(engine.state.tiles[2]!.roadblock).toBe(false);
  });
});

describe("gods", () => {
  it("attaches a god on pass/land and applies wealth, poverty, decay, and fortune effects", () => {
    const engine = twoHumans(9);
    engine.state.tiles.forEach((tile) => {
      tile.godId = null;
    });
    engine.state.tiles[2]!.godId = "wealth";
    engine.player("p0")!.position = 0;
    engine.player("p0")!.forcedDice = 2;
    engine.applyAction("p0", { kind: "roll" });
    expect(engine.player("p0")!.god?.godId).toBe("wealth");
    expect(engine.state.tiles[2]!.godId).toBeNull();

    const owner = engine.player("p1")!;
    const payer = engine.player("p0")!;
    engine.state.tiles[3]!.ownerId = "p1";
    engine.state.tiles[3]!.level = 1;
    expect(engine.rentFor(3, payer, owner)).toBe(0);

    payer.god = { godId: "poverty", turnsLeft: 3 };
    owner.god = null;
    const poorRent = engine.rentFor(3, payer, owner);
    payer.god = null;
    const normal = engine.rentFor(3, payer, owner);
    expect(poorRent).toBe(Math.round(normal * 1.5));

    owner.god = { godId: "wealth", turnsLeft: 3 };
    const boosted = engine.rentFor(3, payer, owner);
    expect(boosted).toBe(Math.round(normal * 1.3));

    const decayPlayer = engine.player("p0")!;
    decayPlayer.god = { godId: "decay", turnsLeft: 2 };
    decayPlayer.cash = 5000;
    engine.state.currentPlayerId = "p0";
    engine.state.phase = "TURN_START";
    engine.state.round = 3;
    engine.state.lastStockRound = 3;
    (engine as unknown as { resolveTurnStart: () => void }).resolveTurnStart();
    expect(decayPlayer.cash).toBe(4400);

    const fortune = engine.player("p1")!;
    engine.state.tiles[1]!.ownerId = "p1";
    engine.state.tiles[1]!.level = 0;
    engine.state.tiles[7]!.godId = "fortune";
    engine.state.tiles[7]!.roadblock = false;
    fortune.position = 6;
    engine.state.currentPlayerId = "p1";
    engine.state.phase = "PRE_ROLL";
    fortune.forcedDice = 1;
    engine.applyAction("p1", { kind: "roll" });
    expect(fortune.god?.godId).toBe("fortune");
    expect(engine.state.tiles[1]!.level).toBe(1);
  });
});

describe("stock trading", () => {
  it("buys and sells shares during PRE_ROLL and updates cash", () => {
    const engine = twoHumans();
    const p0 = engine.player("p0")!;
    const stock = engine.state.stocks[0]!;
    const cash = p0.cash;
    expect(engine.applyAction("p0", { kind: "buy_stock", stockId: stock.id, shares: 10 }).ok).toBe(true);
    expect(p0.cash).toBe(cash - stock.price * 10);
    expect(p0.stocks[0]?.shares).toBe(10);
    expect(engine.applyAction("p0", { kind: "sell_stock", stockId: stock.id, shares: 4 }).ok).toBe(true);
    expect(p0.stocks[0]?.shares).toBe(6);
    expect(engine.netWorth(p0)).toBeGreaterThan(p0.cash);
  });
});

describe("bankruptcy", () => {
  it("auto-sells stocks and properties when cash plus deposit goes negative", () => {
    const engine = twoHumans();
    const p0 = engine.player("p0")!;
    p0.cash = -100;
    p0.deposit = 0;
    p0.stocks = [{ stockId: "wafer", shares: 2 }];
    engine.state.tiles[1]!.ownerId = "p0";
    engine.state.tiles[1]!.level = 1;
    engine.liquidateIfNeeded(p0);
    expect(p0.cash + p0.deposit).toBeGreaterThanOrEqual(0);
    expect(p0.stocks.length).toBe(0);
  });

  it("declares bankruptcy when liquidation cannot restore solvency", () => {
    const engine = twoHumans();
    const p0 = engine.player("p0")!;
    p0.cash = -50000;
    p0.deposit = 0;
    p0.stocks = [];
    engine.liquidateIfNeeded(p0);
    expect(p0.bankrupt).toBe(true);
  });
});

describe("reconnect and rooms", () => {
  it("restores a session snapshot after reconnect", () => {
    const messages: Array<{ playerId: string; message: ServerMessage }> = [];
    const manager = new RoomManager((playerId, message) => {
      messages.push({ playerId, message });
    }, { turnTimeoutMs: 60_000, aiStepMs: 10_000 });

    const host = manager.hello(undefined, "阿島");
    manager.handle(host, { type: "create_room", name: "阿島" });
    const guest = manager.hello(undefined, "小嶼");
    manager.handle(guest, { type: "join_room", roomCode: host.roomCode!, name: "小嶼" });
    manager.handle(host, { type: "start_game" });

    const before = manager.snapshotFor(host);
    expect(before?.phase).toBe("PRE_ROLL");
    manager.disconnect(host);
    const room = manager.rooms.get(host.roomCode!)!;
    expect(room.engine.player(host.playerId)?.connected).toBe(false);
    expect(room.engine.player(host.playerId)?.aiTakeover).toBe(true);

    const restored = manager.reconnect(host);
    expect(restored?.roomCode).toBe(before?.roomCode);
    expect(restored?.players.find((player) => player.id === host.playerId)?.connected).toBe(true);
    expect(manager.hello(host.token, "阿島").playerId).toBe(host.playerId);
  });

  it("lets a solo tester add AI bots and start", () => {
    const manager = new RoomManager(() => undefined, { turnTimeoutMs: 60_000, aiStepMs: 10_000 });
    const host = manager.hello(undefined, "測試");
    manager.handle(host, { type: "create_room", name: "測試" });
    manager.handle(host, { type: "add_bot" });
    const started = manager.handle(host, { type: "start_game" });
    expect(started).toBeNull();
    expect(manager.snapshotFor(host)?.players.length).toBe(2);
    expect(manager.snapshotFor(host)?.phase).toBe("PRE_ROLL");
  });
});

describe("started game helper", () => {
  it("can create a mixed human and AI table", () => {
    const engine = createStartedGame(["真人", "電腦甲", "電腦乙"], 42);
    expect(engine.state.players).toHaveLength(3);
    expect(engine.state.phase).toBe("PRE_ROLL");
  });

  it("returns control to the human after AI turns instead of finishing the match", () => {
    const engine = GameEngine.createLobby("ABCD", "p0", 19);
    engine.addPlayer("p0", "真人", false);
    engine.addPlayer("p1", "電腦甲", true);
    engine.addPlayer("p2", "電腦乙", true);
    engine.startGame("p0");
    engine.autoAdvance();
    expect(engine.state.currentPlayerId).toBe("p0");
    expect(engine.state.phase).toBe("PRE_ROLL");

    engine.state.tiles.forEach((tile) => {
      tile.godId = null;
      tile.roadblock = false;
    });
    engine.player("p0")!.forcedDice = 1;
    engine.applyAction("p0", { kind: "roll" });
    if (engine.state.pending?.kind === "buy_property") engine.applyAction("p0", { kind: "skip_buy" });
    else if (engine.state.pending) engine.applyAction("p0", { kind: "finish_tile" });

    engine.autoAdvance({ stopWhenTurnChanges: true });
    engine.autoAdvance({ stopWhenTurnChanges: true });
    engine.autoAdvance();

    expect(engine.state.phase).toBe("PRE_ROLL");
    expect(engine.state.currentPlayerId).toBe("p0");
    expect(engine.state.round).toBe(2);
    expect(engine.state.phase).not.toBe("GAME_OVER");
  });
});
