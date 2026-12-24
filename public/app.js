const TOKEN_KEY = "island-tycoon-session";
const NAME_KEY = "island-tycoon-name";
const MUTE_KEY = "island-tycoon-mute";

const DISTRICT_COLORS = {
  north: "#2f8f7b",
  taipei: "#d4654f",
  hsinchu: "#3d73b5",
  taichung: "#d3923a",
  tainan: "#9a6840",
  kaohsiung: "#2c8a78",
  east: "#4d8a58",
  mountain: "#6d5aa8",
};

const LEVEL_LABEL = ["空地", "小屋", "商辦", "百貨", "地標"];

const els = {
  home: document.getElementById("screen-home"),
  lobby: document.getElementById("screen-lobby"),
  game: document.getElementById("screen-game"),
  over: document.getElementById("screen-over"),
  nameInput: document.getElementById("name-input"),
  codeInput: document.getElementById("code-input"),
  homeError: document.getElementById("home-error"),
  lobbyCode: document.getElementById("lobby-code"),
  lobbyPlayers: document.getElementById("lobby-players"),
  lobbyHint: document.getElementById("lobby-hint"),
  hostControls: document.getElementById("host-controls"),
  board: document.getElementById("board"),
  pawnLayer: document.getElementById("pawn-layer"),
  dice: document.getElementById("dice-face"),
  diceCallout: document.getElementById("dice-callout"),
  centerStatus: document.getElementById("center-status"),
  pending: document.getElementById("pending-bar"),
  banner: document.getElementById("event-banner"),
  hud: document.querySelector(".game-hud"),
  hudRound: document.getElementById("hud-round"),
  hudTurn: document.getElementById("hud-turn"),
  hudCash: document.getElementById("hud-cash"),
  rollBtn: document.getElementById("roll-btn"),
  drawer: document.getElementById("drawer"),
  drawerTitle: document.getElementById("drawer-title"),
  drawerBody: document.getElementById("drawer-body"),
  toast: document.getElementById("toast"),
  overTitle: document.getElementById("over-title"),
  overReason: document.getElementById("over-reason"),
  overRank: document.getElementById("over-rank"),
  menu: document.getElementById("menu"),
  confirm: document.getElementById("confirm"),
  confirmTitle: document.getElementById("confirm-title"),
  confirmText: document.getElementById("confirm-text"),
};

const state = {
  ws: null,
  playerId: null,
  sessionToken: localStorage.getItem(TOKEN_KEY),
  seq: 0,
  snapshot: null,
  prevSnapshot: null,
  drawer: null,
  selectedCard: null,
  reconnectTimer: null,
  muted: localStorage.getItem(MUTE_KEY) === "1",
  audio: null,
  animating: false,
  lastMoveKey: "",
  lastDiceShown: null,
  lastLogId: 0,
  bannerQueue: [],
  pendingConfirm: null,
  intentionalClose: false,
};

function show(screen) {
  els.home.hidden = screen !== "home";
  els.lobby.hidden = screen !== "lobby";
  els.game.hidden = screen !== "game";
  els.over.hidden = screen !== "over";
}

function toast(text) {
  els.toast.hidden = false;
  els.toast.textContent = text;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2200);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function money(value) {
  return `$${Number(value || 0).toLocaleString("zh-Hant")}`;
}

function myName() {
  return (els.nameInput.value || localStorage.getItem(NAME_KEY) || "島民").trim().slice(0, 12);
}

function clearRoomUrl() {
  const url = new URL(location.href);
  if (!url.searchParams.has("room")) return;
  url.searchParams.delete("room");
  history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

function clearLocalSession(options) {
  localStorage.removeItem(TOKEN_KEY);
  state.sessionToken = null;
  state.snapshot = null;
  state.prevSnapshot = null;
  state.playerId = null;
  clearRoomUrl();
  if (options?.clearName) {
    localStorage.removeItem(NAME_KEY);
    els.nameInput.value = "";
  }
}

function unlockAudio() {
  if (!state.audio) state.audio = new (window.AudioContext || window.webkitAudioContext)();
  if (state.audio.state === "suspended") state.audio.resume();
}

function tone(freq, duration, type, gainValue) {
  if (state.muted) return;
  unlockAudio();
  const ctx = state.audio;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type || "sine";
  osc.frequency.value = freq;
  gain.gain.value = gainValue || 0.05;
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
  osc.stop(ctx.currentTime + duration);
}

const sfx = {
  dice() {
    tone(180, 0.08, "square", 0.04);
    setTimeout(() => tone(240, 0.08, "square", 0.04), 70);
    setTimeout(() => tone(160, 0.1, "square", 0.04), 140);
  },
  hop() { tone(520, 0.06, "triangle", 0.04); },
  cash() {
    tone(880, 0.08, "sine", 0.05);
    setTimeout(() => tone(1320, 0.12, "sine", 0.05), 80);
  },
  rent() { tone(220, 0.16, "sawtooth", 0.035); },
  card() { tone(660, 0.1, "triangle", 0.05); setTimeout(() => tone(990, 0.12, "triangle", 0.04), 90); },
  god() { tone(740, 0.14, "sine", 0.05); setTimeout(() => tone(980, 0.18, "sine", 0.04), 100); },
};

function syncMuteButtons() {
  const label = state.muted ? "靜" : "♪";
  document.querySelectorAll("#mute-lobby, #mute-game, #mute-over").forEach((button) => {
    button.textContent = label;
  });
}

function toggleMute() {
  state.muted = !state.muted;
  localStorage.setItem(MUTE_KEY, state.muted ? "1" : "0");
  syncMuteButtons();
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  state.ws = ws;
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({
      type: "hello",
      sessionToken: state.sessionToken || undefined,
      name: myName(),
    }));
  });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "welcome") {
      state.sessionToken = message.sessionToken;
      state.playerId = message.playerId;
      localStorage.setItem(TOKEN_KEY, message.sessionToken);
    } else if (message.type === "snapshot") {
      handleSnapshot(message.state);
    } else if (message.type === "error") {
      toast(message.message);
      els.homeError.hidden = false;
      els.homeError.textContent = message.message;
    } else if (message.type === "left" || message.type === "logged_out") {
      finishExit(message.type === "logged_out");
    }
  });
  ws.addEventListener("close", () => {
    if (state.intentionalClose) {
      state.intentionalClose = false;
      return;
    }
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = setTimeout(connect, 900);
  });
}

function finishExit(loggedOut) {
  clearLocalSession({ clearName: loggedOut });
  show("home");
  state.intentionalClose = true;
  try { state.ws?.close(); } catch { /* ignore */ }
  connect();
}

function send(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    toast("連線中斷，正在重連");
    return;
  }
  state.ws.send(JSON.stringify(payload));
}

function act(action) {
  unlockAudio();
  state.seq += 1;
  send({ type: "action", seq: state.seq, action });
}

function me() {
  return state.snapshot?.players.find((player) => player.id === state.playerId) ?? null;
}

function isMyTurn() {
  return state.snapshot?.currentPlayerId === state.playerId;
}

function tilePos(index) {
  if (index <= 6) return { r: 1, c: index + 1 };
  if (index <= 11) return { r: index - 5, c: 7 };
  if (index <= 18) return { r: 7, c: 19 - index };
  return { r: 25 - index, c: 1 };
}

function handleSnapshot(snap) {
  const previous = state.snapshot;
  const moveKey = snap.lastMove ? `${snap.lastMove.playerId}:${snap.lastMove.path.join(",")}:${snap.log.at(-1)?.id ?? 0}` : "";
  if (previous && snap.lastMove && moveKey !== state.lastMoveKey) {
    state.animating = true;
    state.lastMoveKey = moveKey;
    state.animFrom = previous.players.find((player) => player.id === snap.lastMove.playerId)?.position ?? 0;
  }
  state.prevSnapshot = previous;
  state.snapshot = snap;
  queueEvents(previous, snap);
  render();
  maybeAnimate(previous, snap);
}

function queueEvents(previous, snap) {
  const fresh = snap.log.filter((entry) => entry.id > (previous ? state.lastLogId : snap.log.at(-1)?.id ?? 0));
  if (!previous) {
    state.lastLogId = snap.log.at(-1)?.id ?? 0;
    return;
  }
  for (const entry of fresh) {
    state.lastLogId = Math.max(state.lastLogId, entry.id);
    const banner = bannerFor(entry.text, snap);
    if (banner) state.bannerQueue.push(banner);
    playFor(entry.text);
  }
  pumpBanner();
}

function bannerFor(text, snap) {
  if (text.includes("擲出")) return `🎲 ${text}`;
  if (text.includes("買下")) return `🏠 ${text}`;
  if (text.includes("租金")) return `💰 ${text}`;
  if (text.includes("附身") || text.includes("財神") || text.includes("福神") || text.includes("衰神") || text.includes("窮神")) return `✨ ${text}`;
  if (text.includes("路障")) return `🚧 ${text}`;
  if (text.includes("股市") || text.includes("買進") || text.includes("賣出")) return `📈 ${text}`;
  if (text.includes("升級")) return `🏗️ ${text}`;
  return null;
}

function playFor(text) {
  if (text.includes("擲出")) sfx.dice();
  else if (text.includes("買下") || text.includes("買進") || text.includes("存款") || text.includes("薪水")) sfx.cash();
  else if (text.includes("租金")) sfx.rent();
  else if (text.includes("使用") || text.includes("卡片")) sfx.card();
  else if (text.includes("附身") || text.includes("財神") || text.includes("福神")) sfx.god();
}

function clearBanners() {
  clearTimeout(pumpBanner.timer);
  state.bannerQueue = [];
  els.banner.hidden = true;
}

function pumpBanner() {
  if (state.snapshot?.phase === "PRE_ROLL" && isMyTurn() && !state.animating) {
    clearBanners();
    return;
  }
  if (!els.banner.hidden || state.bannerQueue.length === 0) return;
  const text = state.bannerQueue.shift();
  els.banner.hidden = false;
  els.banner.textContent = text;
  clearTimeout(pumpBanner.timer);
  pumpBanner.timer = setTimeout(() => {
    els.banner.hidden = true;
    pumpBanner();
  }, 2100);
}

function render() {
  const snap = state.snapshot;
  if (!snap) {
    show("home");
    return;
  }
  if (snap.phase === "LOBBY") {
    renderLobby(snap);
    show("lobby");
    return;
  }
  if (snap.phase === "GAME_OVER") {
    show("game");
    renderGame(snap);
    renderOver(snap);
    show("over");
    return;
  }
  show("game");
  renderGame(snap);
  requestAnimationFrame(() => {
    if (state.snapshot === snap && !state.animating) placePawns(snap);
  });
  if (state.drawer) renderDrawer(state.drawer);
}

function renderLobby(snap) {
  els.lobbyCode.textContent = snap.roomCode;
  const host = snap.hostId === state.playerId;
  els.hostControls.hidden = !host;
  els.lobbyPlayers.innerHTML = snap.players
    .map((player) => `<li><span><i class="swatch" style="background:${player.color}"></i>${escapeHtml(player.name)}</span><span>${player.id === snap.hostId ? "房主" : player.isBot ? "電腦" : ""}</span></li>`)
    .join("");
  els.lobbyHint.textContent = host
    ? snap.players.length < 2
      ? "至少兩位玩家才能開始，可先加入電腦。"
      : "人齊了就可以開始。"
    : "等待房主開始遊戲。";
}

function renderGame(snap) {
  const self = me();
  const current = snap.players.find((player) => player.id === snap.currentPlayerId);
  const mine = isMyTurn();
  const aiThinking = current && (current.isBot || current.aiTakeover || !current.connected);
  els.hudRound.textContent = `第 ${snap.round} / ${snap.config.targetRounds} 回合`;
  els.hudTurn.textContent = mine ? "輪到你了！" : aiThinking ? "AI 思考中..." : current ? `輪到 ${current.name}` : "進行中";
  els.hud.classList.toggle("my-turn", mine);
  els.hudCash.textContent = money(self?.cash ?? 0);
  if (!state.animating) {
    els.dice.textContent = snap.lastDice ?? "?";
    if (snap.phase === "PRE_ROLL") {
    els.diceCallout.hidden = true;
    if (isMyTurn()) clearBanners();
  }
  }
  els.centerStatus.textContent = mine ? "輪到你了！" : aiThinking ? "AI 思考中..." : current ? `${current.name} 的回合` : "島嶼大亨";
  const canRoll = mine && snap.phase === "PRE_ROLL";
  els.rollBtn.disabled = !canRoll;
  els.rollBtn.classList.toggle("glow", canRoll);
  els.rollBtn.textContent = canRoll ? "擲骰" : aiThinking ? "等待" : "擲骰";

  els.board.innerHTML = snap.board.map((def) => {
    const live = snap.tiles[def.index];
    const pos = tilePos(def.index);
    const owner = snap.players.find((player) => player.id === live.ownerId);
    const god = snap.godCatalog.find((item) => item.id === live.godId);
    const special = def.kind !== "property";
    const corner = [0, 6, 12, 18].includes(def.index);
    const band = def.districtId ? `<i class="band" style="background:${DISTRICT_COLORS[def.districtId] || "#888"}"></i>` : "";
    const pips = def.kind === "property"
      ? `<div class="pips">${[1, 2, 3, 4].map((level) => `<i class="pip ${live.level >= level ? "on" : ""}"></i>`).join("")}</div>`
      : "";
    return `<div class="tile ${special ? "special" : ""} ${corner ? "corner" : ""}" data-tile="${def.index}" style="grid-row:${pos.r};grid-column:${pos.c}">
      ${band}
      <div class="name">${escapeHtml(def.name)}</div>
      <div class="meta">${def.kind === "property" ? LEVEL_LABEL[live.level] || `${live.level}級` : ""}</div>
      ${pips}
      ${live.roadblock ? '<i class="cone" title="路障"></i>' : ""}
      ${god ? `<span class="god-chip">${escapeHtml(god.name)}</span>` : ""}
      ${owner ? `<i class="owner" style="border-color:${owner.color}"></i>` : ""}
    </div>`;
  }).join("");
  placePawns(snap);
  renderPending(snap);
}

function placePawns(snap, override) {
  const wrap = els.pawnLayer.getBoundingClientRect();
  els.pawnLayer.innerHTML = snap.players
    .filter((player) => !player.bankrupt)
    .map((player) => {
      let tileIndex = player.position;
      if (override && override.playerId === player.id) tileIndex = override.tile;
      else if (state.animating && state.snapshot?.lastMove?.playerId === player.id && state.animFrom != null) tileIndex = state.animFrom;
      const tile = els.board.querySelector(`[data-tile="${tileIndex}"]`);
      if (!tile) return "";
      const rect = tile.getBoundingClientRect();
      const left = rect.left - wrap.left + rect.width * (0.35 + player.seat * 0.12);
      const top = rect.top - wrap.top + rect.height * 0.72;
      return `<i class="pawn" data-pawn="${player.id}" style="left:${left}px;top:${top}px;background:${player.color}"></i>`;
    })
    .join("");
}

async function maybeAnimate(previous, snap) {
  if (!previous || !snap.lastMove || !state.animating) return;
  const key = `${snap.lastMove.playerId}:${snap.lastMove.path.join(",")}:${snap.log.at(-1)?.id ?? 0}`;
  if (state.animatingKey === key) return;
  state.animatingKey = key;
  placePawns(snap);
  await rollDice(snap.lastMove.dice);
  const mover = snap.players.find((player) => player.id === snap.lastMove.playerId);
  if (mover) {
    for (const tile of snap.lastMove.path) {
      placePawns(state.snapshot || snap, { playerId: mover.id, tile });
      const pawn = els.pawnLayer.querySelector(`[data-pawn="${mover.id}"]`);
      pawn?.classList.add("hop");
      sfx.hop();
      await wait(170);
    }
  }
  state.animating = false;
  state.animFrom = null;
  const latest = state.snapshot || snap;
  els.dice.textContent = latest.lastDice ?? "?";
  if (latest.phase === "PRE_ROLL") {
    els.diceCallout.hidden = true;
    if (latest.currentPlayerId === state.playerId) clearBanners();
  }
  placePawns(latest);
  renderPending(latest);
}

async function rollDice(value) {
  els.dice.classList.add("rolling");
  els.diceCallout.hidden = true;
  for (let i = 0; i < 8; i += 1) {
    els.dice.textContent = String(1 + (i % 6));
    await wait(50);
  }
  els.dice.classList.remove("rolling");
  els.dice.textContent = String(value);
  els.diceCallout.hidden = false;
  els.diceCallout.textContent = `擲出 ${value} 點！`;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function renderPending(snap) {
  const pending = snap.pending;
  if (state.animating || !isMyTurn() || !pending) {
    els.pending.hidden = true;
    els.pending.innerHTML = "";
    return;
  }
  els.pending.hidden = false;
  if (pending.kind === "buy_property") {
    const tile = snap.board[pending.tileIndex];
    els.pending.innerHTML = `<strong>購買 ${escapeHtml(tile.name)}？ ${money(pending.price)}</strong>
      <div class="row"><button class="btn primary" data-act="buy_property">購買</button><button class="btn" data-act="skip_buy">放棄</button></div>`;
  } else if (pending.kind === "upgrade") {
    const tile = snap.board[pending.tileIndex];
    els.pending.innerHTML = `<strong>升級 ${escapeHtml(tile.name)}？ ${money(pending.upgradeCost)}</strong>
      <div class="row"><button class="btn primary" data-act="upgrade">升級</button><button class="btn" data-act="skip_upgrade">略過</button></div>`;
  } else if (pending.kind === "card_shop") {
    els.pending.innerHTML = `<strong>卡片商店 ${money(pending.price)}</strong>
      <div class="row"><button class="btn primary" data-act="buy_card">買一張</button><button class="btn" data-act="skip_card_shop">離開</button></div>`;
  } else if (pending.kind === "bank" || pending.kind === "stock") {
    els.pending.innerHTML = `<strong>${pending.kind === "bank" ? "銀行服務" : "證券交易所"}</strong>
      <div class="row"><button class="btn" data-drawer="${pending.kind === "bank" ? "bank" : "stocks"}">打開面板</button><button class="btn primary" data-act="finish_tile">完成</button></div>`;
  } else if (pending.kind === "choose_dice") {
    els.pending.innerHTML = `<strong>選擇遙控點數</strong><div class="choice-grid">${[1, 2, 3, 4, 5, 6]
      .map((n) => `<button class="btn" data-dice="${n}">${n}</button>`)
      .join("")}</div>`;
  }
}

function stockValue(player, snap) {
  return player.stocks.reduce((sum, holding) => {
    const stock = snap.stocks.find((item) => item.id === holding.stockId);
    return sum + (stock?.price ?? 0) * holding.shares;
  }, 0);
}

function renderOver(snap) {
  const winners = snap.players.filter((player) => snap.winnerIds.includes(player.id));
  els.overTitle.textContent = `${winners.map((player) => player.name).join("、")} 獲勝`;
  els.overReason.textContent = snap.winReason || "";
  const ranked = [...snap.players].sort((a, b) => b.netWorth - a.netWorth);
  els.overRank.innerHTML = ranked
    .map((player) => {
      const stocks = stockValue(player, snap);
      const props = player.netWorth - player.cash - player.deposit - stocks;
      return `<li><span>${escapeHtml(player.name)}${player.bankrupt ? " · 破產" : ""}<span class="breakdown">現金 ${money(player.cash)} · 存款 ${money(player.deposit)} · 股票 ${money(stocks)} · 地產 ${money(props)}</span></span><strong>${money(player.netWorth)}</strong></li>`;
    })
    .join("");
}

function openDrawer(name) {
  state.drawer = name;
  els.drawer.hidden = false;
  renderDrawer(name);
}

function closeDrawer() {
  state.drawer = null;
  state.selectedCard = null;
  els.drawer.hidden = true;
}

function renderDrawer(name) {
  const snap = state.snapshot;
  if (!snap) return;
  const titles = { cards: "卡片", stocks: "股市", bank: "銀行", assets: "玩家資產", log: "回合日誌" };
  els.drawerTitle.textContent = titles[name] || "面板";
  if (name === "cards") els.drawerBody.innerHTML = renderCards(snap);
  if (name === "stocks") els.drawerBody.innerHTML = renderStocks(snap);
  if (name === "bank") els.drawerBody.innerHTML = renderBank(snap);
  if (name === "assets") els.drawerBody.innerHTML = renderAssets(snap);
  if (name === "log") els.drawerBody.innerHTML = snap.log.slice().reverse().map((entry) => `<div class="muted">R${entry.round} · ${escapeHtml(entry.text)}</div>`).join("");
}

function renderCards(snap) {
  const self = me();
  if (!self) return "";
  const canUse = isMyTurn() && snap.phase === "PRE_ROLL";
  const catalog = Object.fromEntries(snap.cardCatalog.map((card) => [card.id, card]));
  if (self.cards.length === 0) return `<p class="muted">目前沒有卡片。可到卡片商店或機會格取得。</p>`;
  return self.cards
    .map((card) => {
      const def = catalog[card.cardId];
      return `<div class="card-row"><div><strong>${escapeHtml(def?.name || card.cardId)}</strong><div class="muted">${escapeHtml(def?.description || "")}</div></div>
        <button class="btn" data-card="${escapeHtml(card.instanceId)}" ${canUse ? "" : "disabled"}>使用</button></div>`;
    })
    .join("") + (state.selectedCard ? renderCardTarget(snap) : "");
}

function renderCardTarget(snap) {
  const self = me();
  const card = self.cards.find((item) => item.instanceId === state.selectedCard);
  if (!card) return "";
  if (card.cardId === "remote_dice") {
    return `<p>選擇點數</p><div class="choice-grid">${[1, 2, 3, 4, 5, 6].map((n) => `<button class="btn" data-use-dice="${n}">${n}</button>`).join("")}</div>`;
  }
  if (card.cardId === "roadblock") {
    return `<p>選擇要放路障的格子</p>${snap.board.map((tile) => `<button class="btn" data-use-tile="${tile.index}">${tile.index} ${escapeHtml(tile.name)}</button>`).join("")}`;
  }
  if (card.cardId === "missile") {
    const targets = snap.tiles.filter((tile) => tile.ownerId && snap.board[tile.index].kind === "property");
    return `<p>選擇飛彈目標</p>${targets.map((tile) => `<button class="btn" data-use-tile="${tile.index}">${escapeHtml(snap.board[tile.index].name)} · ${tile.level}級</button>`).join("") || "<p class='muted'>沒有可轟炸的地產</p>"}`;
  }
  if (card.cardId === "steal") {
    const targets = snap.players.filter((player) => player.id !== self.id && !player.bankrupt);
    return `<p>選擇搶奪對象</p>${targets
      .map((player) => `<div class="row" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <button class="btn" data-steal="${player.id}" data-steal-kind="cash">搶 ${escapeHtml(player.name)} 現金</button>
        <button class="btn" data-steal="${player.id}" data-steal-kind="card">搶 ${escapeHtml(player.name)} 卡片</button>
      </div>`)
      .join("")}`;
  }
  return "";
}

function sparkline(history) {
  const w = 72;
  const h = 24;
  const min = Math.min(...history);
  const max = Math.max(...history);
  const span = Math.max(1, max - min);
  const points = history
    .map((value, index) => {
      const x = (index / Math.max(1, history.length - 1)) * w;
      const y = h - ((value - min) / span) * h;
      return `${x},${y}`;
    })
    .join(" ");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="#1f7a6b" stroke-width="2" points="${points}"></polyline></svg>`;
}

function renderStocks(snap) {
  const self = me();
  const canTrade = isMyTurn() && (snap.phase === "PRE_ROLL" || snap.pending?.kind === "stock");
  return snap.stocks
    .map((stock) => {
      const holding = self?.stocks.find((item) => item.stockId === stock.id)?.shares ?? 0;
      const delta = stock.price - stock.previousPrice;
      return `<div class="stock-row">
        <div><strong>${escapeHtml(stock.name)}</strong><div class="muted">${stock.price} (${delta >= 0 ? "+" : ""}${delta}) · 持有 ${holding}</div></div>
        ${sparkline(stock.history)}
        <div>
          <button class="btn" data-buy="${stock.id}" ${canTrade ? "" : "disabled"}>買 1</button>
          <button class="btn" data-sell="${stock.id}" ${canTrade && holding > 0 ? "" : "disabled"}>賣 1</button>
        </div>
      </div>`;
    })
    .join("");
}

function renderBank(snap) {
  const self = me();
  const canUse = isMyTurn() && (snap.phase === "PRE_ROLL" || snap.pending?.kind === "bank");
  return `<p>現金 ${money(self?.cash)} · 存款 ${money(self?.deposit)} · 利率 ${Math.round(snap.config.bankInterestRate * 100)}%</p>
    <div class="share-row">
      <button class="btn" data-bank="deposit" data-amount="1000" ${canUse ? "" : "disabled"}>存 1000</button>
      <button class="btn" data-bank="withdraw" data-amount="1000" ${canUse ? "" : "disabled"}>提 1000</button>
    </div>
    <div class="share-row">
      <button class="btn" data-bank="deposit" data-amount="${self?.cash || 0}" ${canUse ? "" : "disabled"}>全部存入</button>
      <button class="btn" data-bank="withdraw" data-amount="${self?.deposit || 0}" ${canUse ? "" : "disabled"}>全部提出</button>
    </div>`;
}

function renderAssets(snap) {
  return snap.players
    .map((player) => {
      const props = snap.tiles.filter((tile) => tile.ownerId === player.id);
      const god = player.god ? snap.godCatalog.find((item) => item.id === player.god.godId)?.name : "無";
      return `<div class="asset-row"><div>
        <strong><i class="swatch" style="background:${player.color}"></i>${escapeHtml(player.name)}</strong>
        <div class="muted">現金 ${money(player.cash)} · 存款 ${money(player.deposit)} · 淨資產 ${money(player.netWorth)}</div>
        <div class="muted">地產 ${props.length} · 神明 ${escapeHtml(god || "無")} · ${player.isBot ? "電腦" : player.connected ? "在線" : "AI 暫代"}</div>
      </div></div>`;
    })
    .join("");
}

function inviteLink(code) {
  const url = new URL(location.href);
  url.searchParams.set("room", code);
  return url.toString();
}

function openMenu() {
  els.menu.hidden = false;
}

function closeMenu() {
  els.menu.hidden = true;
}

function askConfirm(title, text, onYes) {
  els.confirmTitle.textContent = title;
  els.confirmText.textContent = text;
  state.pendingConfirm = onYes;
  els.confirm.hidden = false;
}

function leaveRoom() {
  askConfirm("離開房間", "離開後這個座位會交給電腦，重新整理也不會自動回到這局。", () => {
    send({ type: "room.leave" });
  });
}

function logout() {
  askConfirm("登出／更換暱稱", "會離開目前房間，並清除已記住的暱稱與登入狀態。", () => {
    send({ type: "player.logout" });
  });
}

document.getElementById("home-form").addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem(NAME_KEY, myName());
  els.homeError.hidden = true;
  send({ type: "create_room", name: myName() });
});

document.getElementById("join-btn").addEventListener("click", () => {
  localStorage.setItem(NAME_KEY, myName());
  send({ type: "join_room", roomCode: els.codeInput.value, name: myName() });
});

document.getElementById("copy-code").addEventListener("click", async () => {
  await navigator.clipboard.writeText(state.snapshot.roomCode);
  toast("已複製房間代碼");
});

document.getElementById("copy-link").addEventListener("click", async () => {
  await navigator.clipboard.writeText(inviteLink(state.snapshot.roomCode));
  toast("已複製邀請連結");
});

document.getElementById("add-bot").addEventListener("click", () => send({ type: "add_bot" }));
document.getElementById("start-game").addEventListener("click", () => send({ type: "start_game" }));
document.getElementById("leave-lobby").addEventListener("click", openMenu);
document.getElementById("lobby-menu-btn").addEventListener("click", openMenu);
document.getElementById("game-menu-btn").addEventListener("click", openMenu);
document.getElementById("over-menu-btn").addEventListener("click", openMenu);
document.getElementById("menu-leave").addEventListener("click", () => { closeMenu(); leaveRoom(); });
document.getElementById("menu-logout").addEventListener("click", () => { closeMenu(); logout(); });
document.getElementById("menu-close").addEventListener("click", closeMenu);
document.getElementById("confirm-no").addEventListener("click", () => { els.confirm.hidden = true; state.pendingConfirm = null; });
document.getElementById("confirm-yes").addEventListener("click", () => {
  els.confirm.hidden = true;
  const action = state.pendingConfirm;
  state.pendingConfirm = null;
  action?.();
});
document.getElementById("rematch-btn").addEventListener("click", () => send({ type: "rematch" }));
document.getElementById("back-home").addEventListener("click", () => send({ type: "room.leave" }));
document.getElementById("roll-btn").addEventListener("click", () => act({ kind: "roll" }));
document.getElementById("drawer-close").addEventListener("click", closeDrawer);
document.querySelectorAll("#mute-lobby, #mute-game, #mute-over").forEach((button) => {
  button.addEventListener("click", toggleMute);
});
els.drawer.addEventListener("click", (event) => {
  if (event.target === els.drawer) closeDrawer();
});
els.menu.addEventListener("click", (event) => {
  if (event.target === els.menu) closeMenu();
});

document.querySelectorAll("[data-drawer]").forEach((button) => {
  button.addEventListener("click", () => openDrawer(button.getAttribute("data-drawer")));
});

document.body.addEventListener("click", (event) => {
  const target = event.target.closest("button");
  if (!target) return;
  if (target.dataset.act) act({ kind: target.dataset.act });
  if (target.dataset.drawer && target.closest("#pending-bar")) openDrawer(target.dataset.drawer);
  if (target.dataset.dice) act({ kind: "choose_dice", value: Number(target.dataset.dice) });
  if (target.dataset.buy) act({ kind: "buy_stock", stockId: target.dataset.buy, shares: 1 });
  if (target.dataset.sell) act({ kind: "sell_stock", stockId: target.dataset.sell, shares: 1 });
  if (target.dataset.bank) {
    const amount = Number(target.dataset.amount);
    if (amount > 0) act({ kind: target.dataset.bank, amount });
  }
  if (target.dataset.card) {
    const self = me();
    const card = self.cards.find((item) => item.instanceId === target.dataset.card);
    if (!card) return;
    if (card.cardId === "stay" || card.cardId === "equalize") {
      act({ kind: "use_card", instanceId: card.instanceId });
      closeDrawer();
    } else {
      state.selectedCard = card.instanceId;
      renderDrawer("cards");
    }
  }
  if (target.dataset.useDice) {
    act({ kind: "use_card", instanceId: state.selectedCard, dice: Number(target.dataset.useDice) });
    closeDrawer();
  }
  if (target.dataset.useTile) {
    act({ kind: "use_card", instanceId: state.selectedCard, tileIndex: Number(target.dataset.useTile) });
    closeDrawer();
  }
  if (target.dataset.steal) {
    act({
      kind: "use_card",
      instanceId: state.selectedCard,
      targetPlayerId: target.dataset.steal,
      steal: target.dataset.stealKind,
    });
    closeDrawer();
  }
});

document.body.addEventListener("pointerdown", unlockAudio, { once: true });
window.addEventListener("resize", () => {
  if (state.snapshot && state.snapshot.phase !== "LOBBY") placePawns(state.snapshot);
});

els.nameInput.value = localStorage.getItem(NAME_KEY) || "";
const roomFromUrl = new URLSearchParams(location.search).get("room");
if (roomFromUrl) els.codeInput.value = roomFromUrl.toUpperCase();
syncMuteButtons();

connect();
setInterval(() => {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "ping", t: Date.now() }));
  }
}, 15000);

if (roomFromUrl) {
  const tryJoin = setInterval(() => {
    if (state.playerId && !state.snapshot) {
      send({ type: "join_room", roomCode: roomFromUrl, name: myName() });
      clearInterval(tryJoin);
    }
  }, 250);
  setTimeout(() => clearInterval(tryJoin), 4000);
}
