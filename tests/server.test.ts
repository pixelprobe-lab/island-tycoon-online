import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createGameServer } from "../src/server/index.js";
import type { ServerMessage } from "../src/shared/protocol.js";

function waitFor(socket: WebSocket, predicate: (message: ServerMessage) => boolean, timeoutMs = 4000): Promise<ServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout waiting for message")), timeoutMs);
    const onMessage = (raw: WebSocket.RawData) => {
      const message = JSON.parse(String(raw)) as ServerMessage;
      if (predicate(message)) {
        clearTimeout(timer);
        socket.off("message", onMessage);
        resolve(message);
      }
    };
    socket.on("message", onMessage);
  });
}

describe("websocket server", () => {
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    if (close) await close();
  });

  it("creates a room, adds a bot, starts, and accepts a dice roll", async () => {
    process.env.AI_STEP_MS = "20";
    process.env.TURN_TIMEOUT_MS = "60000";
    const { server } = createGameServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    close = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));

    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });

    socket.send(JSON.stringify({ type: "hello", name: "測試島民" }));
    const welcome = await waitFor(socket, (message) => message.type === "welcome");
    expect(welcome.type).toBe("welcome");

    socket.send(JSON.stringify({ type: "create_room", name: "測試島民" }));
    const lobby = await waitFor(socket, (message) => message.type === "snapshot" && message.state.phase === "LOBBY");
    expect(lobby.type).toBe("snapshot");
    if (lobby.type !== "snapshot") throw new Error("expected snapshot");
    expect(lobby.state.roomCode).toHaveLength(4);

    socket.send(JSON.stringify({ type: "add_bot" }));
    await waitFor(socket, (message) => message.type === "snapshot" && message.state.players.length === 2);

    socket.send(JSON.stringify({ type: "start_game" }));
    const started = await waitFor(socket, (message) => message.type === "snapshot" && message.state.phase === "PRE_ROLL");
    if (started.type !== "snapshot") throw new Error("expected snapshot");

    socket.send(JSON.stringify({ type: "action", seq: 1, action: { kind: "roll" } }));
    const afterRoll = await waitFor(
      socket,
      (message) => message.type === "snapshot" && message.state.lastDice !== null,
    );
    if (afterRoll.type !== "snapshot") throw new Error("expected snapshot");
    expect(afterRoll.state.lastDice).toBeGreaterThanOrEqual(1);

    socket.close();
  });
});
