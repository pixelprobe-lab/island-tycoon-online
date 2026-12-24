import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from "../shared/protocol.js";
import { RoomManager, type SessionRecord } from "./rooms.js";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT ?? 3000);
const HOST = "0.0.0.0";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
};

interface SocketState {
  socket: WebSocket;
  session: SessionRecord | null;
  alive: boolean;
}

export function createGameServer() {
  const sockets = new Map<string, SocketState>();

  const manager = new RoomManager((playerId, message) => {
    const entry = sockets.get(playerId);
    if (entry && entry.socket.readyState === entry.socket.OPEN) {
      entry.socket.send(JSON.stringify(message));
    }
  });

  const server = createServer((req, res) => {
    void handleHttp(req, res);
  });

  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (socket) => {
    const state: SocketState = { socket, session: null, alive: true };
    socket.on("pong", () => {
      state.alive = true;
    });
    socket.on("message", (raw) => {
      let parsed: ClientMessage;
      try {
        parsed = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        send(socket, { type: "error", message: "訊息格式錯誤" });
        return;
      }
      handleClient(state, parsed);
    });
    socket.on("close", () => {
      if (state.session) {
        const current = sockets.get(state.session.playerId);
        if (current?.socket === socket) {
          sockets.delete(state.session.playerId);
          manager.disconnect(state.session);
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const entry of sockets.values()) {
      if (!entry.alive) {
        entry.socket.terminate();
        continue;
      }
      entry.alive = false;
      entry.socket.ping();
    }
  }, 20000);

  server.on("close", () => clearInterval(heartbeat));

  function handleClient(state: SocketState, message: ClientMessage): void {
    if (message.type === "ping") {
      send(state.socket, { type: "pong", t: message.t });
      return;
    }
    if (message.type === "hello") {
      const session = manager.hello(message.sessionToken, message.name);
      if (state.session && sockets.get(state.session.playerId)?.socket === state.socket) {
        sockets.delete(state.session.playerId);
      }
      state.session = session;
      sockets.set(session.playerId, state);
      send(state.socket, {
        type: "welcome",
        sessionToken: session.token,
        playerId: session.playerId,
        protocolVersion: PROTOCOL_VERSION,
      });
      const restored = manager.reconnect(session);
      if (restored) send(state.socket, { type: "snapshot", state: restored });
      return;
    }
    if (!state.session) {
      send(state.socket, { type: "error", message: "請先完成連線握手" });
      return;
    }
    const reply = manager.handle(state.session, message);
    if (reply) send(state.socket, reply);
    if (message.type === "player.logout" && state.session) {
      sockets.delete(state.session.playerId);
      state.session = null;
    }
  }

  return { server, manager, wss };
}

async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/health" || url.pathname === "/healthz") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, name: "島嶼大亨 Online" }));
    return;
  }

  let relative = decodeURIComponent(url.pathname);
  if (relative === "/") relative = "/index.html";
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    const body = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "cache-control": ext === ".html" ? "no-store" : "public, max-age=60",
    });
    res.end(body);
  } catch {
    const fallback = await readFile(path.join(PUBLIC_DIR, "index.html"));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(fallback);
  }
}

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun && !process.env.VITEST) {
  const { server } = createGameServer();
  server.listen(PORT, HOST, () => {
    console.log(`島嶼大亨 Online listening on http://${HOST}:${PORT}`);
  });
}
