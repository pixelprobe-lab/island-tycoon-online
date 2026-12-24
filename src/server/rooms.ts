import { randomBytes, randomUUID } from "node:crypto";
import { GameEngine } from "../engine/engine.js";
import { randomSeed } from "../engine/rng.js";
import type { ClientMessage, GameAction, PublicGameState, ServerMessage } from "../shared/protocol.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TURN_TIMEOUT_MS = Number(process.env.TURN_TIMEOUT_MS ?? 45000);
const AI_STEP_MS = Number(process.env.AI_STEP_MS ?? 650);

export interface SessionRecord {
  token: string;
  playerId: string;
  name: string;
  roomCode: string | null;
}

export interface RoomRecord {
  code: string;
  engine: GameEngine;
  lastSeq: Map<string, number>;
  turnTimer: NodeJS.Timeout | null;
  aiTimer: NodeJS.Timeout | null;
}

type SendFn = (playerId: string, message: ServerMessage) => void;

export class RoomManager {
  rooms = new Map<string, RoomRecord>();
  sessions = new Map<string, SessionRecord>();
  playerRoom = new Map<string, string>();
  send: SendFn;
  now: () => number;
  turnTimeoutMs: number;
  aiStepMs: number;

  constructor(send: SendFn, options?: { now?: () => number; turnTimeoutMs?: number; aiStepMs?: number }) {
    this.send = send;
    this.now = options?.now ?? Date.now;
    this.turnTimeoutMs = options?.turnTimeoutMs ?? TURN_TIMEOUT_MS;
    this.aiStepMs = options?.aiStepMs ?? AI_STEP_MS;
  }

  hello(existingToken: string | undefined, name: string | undefined): SessionRecord {
    if (existingToken) {
      const found = this.sessions.get(existingToken);
      if (found) {
        if (name) found.name = sanitizeName(name);
        return found;
      }
    }
    const session: SessionRecord = {
      token: randomUUID(),
      playerId: randomUUID(),
      name: sanitizeName(name ?? "島民"),
      roomCode: null,
    };
    this.sessions.set(session.token, session);
    return session;
  }

  handle(session: SessionRecord, message: ClientMessage): ServerMessage | null {
    switch (message.type) {
      case "create_room":
        return this.createRoom(session, message.name);
      case "join_room":
        return this.joinRoom(session, message.roomCode, message.name);
      case "add_bot":
        return this.addBot(session);
      case "remove_bot":
        return this.removeBot(session, message.playerId);
      case "start_game":
        return this.startGame(session);
      case "leave_room":
      case "room.leave":
        return this.leaveRoom(session);
      case "player.logout":
        return this.logout(session);
      case "rematch":
        return this.rematch(session);
      case "action":
        return this.action(session, message.seq, message.action);
      default:
        return null;
    }
  }

  reconnect(session: SessionRecord): PublicGameState | null {
    if (!session.roomCode) return null;
    const room = this.rooms.get(session.roomCode);
    if (!room) {
      session.roomCode = null;
      return null;
    }
    room.engine.setConnected(session.playerId, true);
    this.broadcast(room);
    this.scheduleTurn(room);
    return room.engine.snapshot();
  }

  disconnect(session: SessionRecord): void {
    if (!session.roomCode) return;
    const room = this.rooms.get(session.roomCode);
    if (!room) return;
    room.engine.setConnected(session.playerId, false);
    this.broadcast(room);
    this.scheduleTurn(room);
  }

  snapshotFor(session: SessionRecord): PublicGameState | null {
    if (!session.roomCode) return null;
    return this.rooms.get(session.roomCode)?.engine.snapshot() ?? null;
  }

  private createRoom(session: SessionRecord, name: string): ServerMessage | null {
    if (session.roomCode) this.leaveRoom(session);
    session.name = sanitizeName(name);
    const code = this.allocateCode();
    const engine = GameEngine.createLobby(code, session.playerId, randomSeed());
    engine.addPlayer(session.playerId, session.name, false);
    const room: RoomRecord = {
      code,
      engine,
      lastSeq: new Map(),
      turnTimer: null,
      aiTimer: null,
    };
    this.rooms.set(code, room);
    session.roomCode = code;
    this.playerRoom.set(session.playerId, code);
    this.broadcast(room);
    return null;
  }

  private joinRoom(session: SessionRecord, roomCode: string, name: string): ServerMessage | null {
    const code = roomCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) return { type: "error", message: "找不到這個房間" };
    session.name = sanitizeName(name);
    if (session.roomCode && session.roomCode !== code) this.leaveRoom(session);

    const existing = room.engine.player(session.playerId);
    if (existing) {
      session.roomCode = code;
      room.engine.setConnected(session.playerId, true);
      this.broadcast(room);
      this.scheduleTurn(room);
      return null;
    }

    if (room.engine.state.phase !== "LOBBY") {
      return { type: "error", message: "遊戲已開始，請用原本的連線重新加入" };
    }
    const added = room.engine.addPlayer(session.playerId, session.name, false);
    if (!added.ok) return { type: "error", message: added.error ?? "無法加入" };
    session.roomCode = code;
    this.playerRoom.set(session.playerId, code);
    this.broadcast(room);
    return null;
  }

  private addBot(session: SessionRecord): ServerMessage | null {
    const room = this.requireHostRoom(session);
    if ("error" in room) return room.error;
    const botNumber = room.record.engine.state.players.filter((player) => player.isBot).length + 1;
    const id = `bot-${randomUUID()}`;
    const added = room.record.engine.addPlayer(id, `電腦${botNumber}`, true);
    if (!added.ok) return { type: "error", message: added.error ?? "無法加入電腦" };
    this.broadcast(room.record);
    return null;
  }

  private removeBot(session: SessionRecord, playerId: string): ServerMessage | null {
    const room = this.requireHostRoom(session);
    if ("error" in room) return room.error;
    const target = room.record.engine.player(playerId);
    if (!target?.isBot) return { type: "error", message: "只能移除電腦玩家" };
    const removed = room.record.engine.removePlayer(playerId);
    if (!removed.ok) return { type: "error", message: removed.error ?? "無法移除" };
    this.broadcast(room.record);
    return null;
  }

  private startGame(session: SessionRecord): ServerMessage | null {
    const room = this.requireHostRoom(session);
    if ("error" in room) return room.error;
    const started = room.record.engine.startGame(session.playerId);
    if (!started.ok) return { type: "error", message: started.error ?? "無法開始" };
    this.broadcast(room.record);
    this.scheduleTurn(room.record);
    return null;
  }

  private leaveRoom(session: SessionRecord): ServerMessage | null {
    if (!session.roomCode) return { type: "left" };
    const room = this.rooms.get(session.roomCode);
    session.roomCode = null;
    this.playerRoom.delete(session.playerId);
    if (!room) return { type: "left" };

    if (room.engine.state.phase === "LOBBY") {
      room.engine.removePlayer(session.playerId);
    } else {
      room.engine.convertToBot(session.playerId);
    }

    const humans = room.engine.state.players.filter((player) => !player.isBot);
    if (humans.length === 0) {
      this.clearTimers(room);
      this.rooms.delete(room.code);
      return { type: "left" };
    }

    this.broadcast(room);
    this.scheduleTurn(room);
    return { type: "left" };
  }

  private logout(session: SessionRecord): ServerMessage | null {
    this.leaveRoom(session);
    this.sessions.delete(session.token);
    return { type: "logged_out" };
  }

  private rematch(session: SessionRecord): ServerMessage | null {
    if (!session.roomCode) return { type: "error", message: "尚未加入房間" };
    const room = this.rooms.get(session.roomCode);
    if (!room) return { type: "error", message: "房間已關閉" };
    const reset = room.engine.resetToLobby(session.playerId);
    if (!reset.ok) return { type: "error", message: reset.error ?? "無法再來一局" };
    this.broadcast(room);
    this.scheduleTurn(room);
    return null;
  }

  private action(session: SessionRecord, seq: number, action: GameAction): ServerMessage | null {
    if (!session.roomCode) return { type: "error", message: "尚未加入房間" };
    const room = this.rooms.get(session.roomCode);
    if (!room) return { type: "error", message: "房間已關閉" };
    const last = room.lastSeq.get(session.playerId) ?? 0;
    if (seq <= last) return null;
    room.lastSeq.set(session.playerId, seq);
    const result = room.engine.applyAction(session.playerId, action);
    if (!result.ok) {
      this.broadcast(room);
      return { type: "error", message: result.error ?? "行動失敗" };
    }
    this.broadcast(room);
    this.scheduleTurn(room);
    return null;
  }

  private requireHostRoom(session: SessionRecord): { record: RoomRecord } | { error: ServerMessage } {
    if (!session.roomCode) return { error: { type: "error", message: "尚未加入房間" } };
    const record = this.rooms.get(session.roomCode);
    if (!record) return { error: { type: "error", message: "房間已關閉" } };
    if (record.engine.state.hostId !== session.playerId) {
      return { error: { type: "error", message: "只有房主可以操作" } };
    }
    return { record };
  }

  scheduleTurn(room: RoomRecord): void {
    this.clearTimers(room);
    const engine = room.engine;
    if (!engine.state.started || engine.state.phase === "GAME_OVER" || engine.state.phase === "LOBBY") {
      engine.state.turnDeadline = null;
      return;
    }
    const current = engine.current();
    if (!current) return;
    const aiControlled = current.isBot || current.aiTakeover || !current.connected;
    if (aiControlled) {
      engine.state.turnDeadline = null;
      room.aiTimer = setTimeout(() => {
        engine.autoAdvance({ stopWhenTurnChanges: true });
        this.broadcast(room);
        this.scheduleTurn(room);
      }, this.aiStepMs);
      return;
    }
    engine.state.turnDeadline = this.now() + this.turnTimeoutMs;
    this.broadcast(room);
    room.turnTimer = setTimeout(() => {
      engine.forceTimeoutTakeover();
      this.broadcast(room);
      this.scheduleTurn(room);
    }, this.turnTimeoutMs);
  }

  broadcast(room: RoomRecord): void {
    const state = room.engine.snapshot();
    for (const player of room.engine.state.players) {
      if (!player.isBot) this.send(player.id, { type: "snapshot", state });
    }
  }

  private allocateCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = "";
      const bytes = randomBytes(4);
      for (let i = 0; i < 4; i += 1) code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
      if (!this.rooms.has(code)) return code;
    }
    return randomUUID().slice(0, 4).toUpperCase();
  }

  private clearTimers(room: RoomRecord): void {
    if (room.turnTimer) clearTimeout(room.turnTimer);
    if (room.aiTimer) clearTimeout(room.aiTimer);
    room.turnTimer = null;
    room.aiTimer = null;
  }
}

function sanitizeName(name: string): string {
  const trimmed = name.replace(/\s+/g, " ").trim().slice(0, 12);
  return trimmed || "島民";
}
