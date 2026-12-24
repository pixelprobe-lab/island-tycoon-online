import { describe, expect, it } from "vitest";
import { RoomManager } from "../src/server/rooms.js";
import type { ServerMessage } from "../src/shared/protocol.js";

function managerWithMessages() {
  const messages: Array<{ playerId: string; message: ServerMessage }> = [];
  const manager = new RoomManager((playerId, message) => {
    messages.push({ playerId, message });
  }, { turnTimeoutMs: 60_000, aiStepMs: 30 });
  return { manager, messages };
}

describe("room.leave and player.logout", () => {
  it("removes a lobby player and transfers host when the host leaves", () => {
    const { manager } = managerWithMessages();
    const host = manager.hello(undefined, "阿島");
    manager.handle(host, { type: "create_room", name: "阿島" });
    const guest = manager.hello(undefined, "小嶼");
    manager.handle(guest, { type: "join_room", roomCode: host.roomCode!, name: "小嶼" });

    const left = manager.handle(host, { type: "room.leave" });
    expect(left).toEqual({ type: "left" });
    expect(host.roomCode).toBeNull();

    const room = [...manager.rooms.values()][0]!;
    expect(room.engine.player(host.playerId)).toBeUndefined();
    expect(room.engine.state.hostId).toBe(guest.playerId);
    expect(room.engine.state.players).toHaveLength(1);
  });

  it("deletes the room when the last human leaves the lobby", () => {
    const { manager } = managerWithMessages();
    const host = manager.hello(undefined, "阿島");
    manager.handle(host, { type: "create_room", name: "阿島" });
    manager.handle(host, { type: "add_bot" });
    const code = host.roomCode!;
    manager.handle(host, { type: "leave_room" });
    expect(manager.rooms.has(code)).toBe(false);
  });

  it("converts a departing player to AI during an active turn and keeps the match moving", async () => {
    const { manager } = managerWithMessages();
    const host = manager.hello(undefined, "阿島");
    manager.handle(host, { type: "create_room", name: "阿島" });
    const guest = manager.hello(undefined, "小嶼");
    manager.handle(guest, { type: "join_room", roomCode: host.roomCode!, name: "小嶼" });
    manager.handle(host, { type: "start_game" });

    const room = manager.rooms.get(host.roomCode!)!;
    expect(room.engine.state.currentPlayerId).toBe(host.playerId);
    expect(room.engine.state.phase).toBe("PRE_ROLL");

    manager.handle(host, { type: "room.leave" });
    const departed = room.engine.player(host.playerId);
    expect(departed?.isBot).toBe(true);
    expect(departed?.aiTakeover).toBe(true);
    expect(room.engine.state.hostId).toBe(guest.playerId);

    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(room.engine.state.phase).not.toBe("LOBBY");
    expect(room.engine.current()?.id === guest.playerId || room.engine.state.phase === "GAME_OVER" || room.engine.state.currentPlayerId === guest.playerId).toBe(true);
    expect(manager.snapshotFor(guest)?.players.find((player) => player.id === host.playerId)?.isBot).toBe(true);
  });

  it("invalidates the session token on logout so hello cannot restore the old seat", () => {
    const { manager } = managerWithMessages();
    const host = manager.hello(undefined, "阿島");
    manager.handle(host, { type: "create_room", name: "阿島" });
    const oldToken = host.token;
    const oldPlayerId = host.playerId;

    const reply = manager.handle(host, { type: "player.logout" });
    expect(reply).toEqual({ type: "logged_out" });
    expect(manager.sessions.has(oldToken)).toBe(false);

    const fresh = manager.hello(oldToken, "新島民");
    expect(fresh.token).not.toBe(oldToken);
    expect(fresh.playerId).not.toBe(oldPlayerId);
    expect(fresh.roomCode).toBeNull();
  });
});
