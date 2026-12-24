const TOKEN_KEY = "island-tycoon-session";
const NAME_KEY = "island-tycoon-name";

const PHASE_LABEL = {
  LOBBY: "大廳",
  TURN_START: "回合開始",
  PRE_ROLL: "擲骰前",
  ROLLING: "擲骰中",
  MOVING: "移動中",
  TILE_ACTION: "格子行動",
  END_TURN: "回合結束",
  GAME_OVER: "結束",
};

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
  dice: document.getElementById("dice-face"),
  centerStatus: document.getElementById("center-status"),
  pending: document.getElementById("pending-bar"),
  hudRound: document.getElementById("hud-round"),
  hudTurn: document.getElementById("hud-turn"),
  hudPhase: document.getElementById("hud-phase"),
  hudCash: document.getElementById("hud-cash"),
  rollBtn: document.getElementById("roll-btn"),
  drawer: document.getElementById("drawer"),
  drawerTitle: document.getElementById("drawer-title"),
  drawerBody: document.getElementById("drawer-body"),
  toast: document.getElementById("toast"),
  overTitle: document.getElementById("over-title"),
  overReason: document.getElementById("over-reason"),
  overRank: document.getElementById("over-rank"),
};

const state = {
  ws: null,
  playerId: null,
  sessionToken: localStorage.getItem(TOKEN_KEY),
  seq: 0,
  snapshot: null,
  drawer: null,
  selectedCard: null,
  reconnectTimer: null,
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

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  state.ws = ws;
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({ type: "hello", sessionToken: state.sessionToken, name: myName() }));
  });
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "welcome") {
      state.sessionToken = message.sessionToken;
      state.playerId = message.playerId;
      localStorage.setItem(TOKEN_KEY, message.sessionToken);
    } else if (message.type === "snapshot") {
      state.snapshot = message.state;
      render();
    } else if (message.type === "error") {
      toast(message.message);
      els.homeError.hidden = false;
      els.homeError.textContent = message.message;
    } else if (message.type === "left") {
      state.snapshot = null;
      show("home");
    }
  });
  ws.addEventListener("close", () => {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = setTimeout(connect, 900);
  });
}

function send(payload) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    toast("連線中斷，正在重連");
    return;
  }
  state.ws.send(JSON.stringify(payload));
}

function act(action) {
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
    renderGame(snap);
    renderOver(snap);
    show("over");
    return;
  }
  renderGame(snap);
  show("game");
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
  els.hudRound.textContent = `第 ${snap.round} / ${snap.config.targetRounds} 回合`;
  els.hudTurn.textContent = current ? `輪到 ${current.name}` : "進行中";
  els.hudPhase.textContent = PHASE_LABEL[snap.phase] || snap.phase;
  els.hudCash.textContent = money(self?.cash ?? 0);
  els.dice.textContent = snap.lastDice ?? "?";
  els.centerStatus.textContent = current ? `${current.name} 的回合` : "島嶼大亨";
  els.rollBtn.disabled = !(isMyTurn() && snap.phase === "PRE_ROLL");

  const tiles = snap.board.map((def) => {
    const live = snap.tiles[def.index];
    const pos = tilePos(def.index);
    const owner = snap.players.find((player) => player.id === live.ownerId);
    const occupants = snap.players.filter((player) => !player.bankrupt && player.position === def.index);
    const god = snap.godCatalog.find((item) => item.id === live.godId);
    const special = def.kind !== "property";
    const corner = [0, 6, 12, 18].includes(def.index);
    return `<div class="tile ${special ? "special" : ""} ${corner ? "corner" : ""}" data-tile="${def.index}" style="grid-row:${pos.r};grid-column:${pos.c}">
      <div class="name">${escapeHtml(def.name)}</div>
      <div class="meta">${def.kind === "property" ? `${live.level}級` : ""}</div>
      ${live.roadblock ? '<span class="badge">障</span>' : ""}
      ${god ? `<span class="badge">${escapeHtml(god.name)}</span>` : ""}
      <div class="tokens">${occupants.map((player) => `<i class="token" style="background:${player.color}" title="${escapeHtml(player.name)}"></i>`).join("")}</div>
      ${owner ? `<i class="owner" style="background:${owner.color}"></i>` : ""}
    </div>`;
  });
  els.board.innerHTML = tiles.join("");
  renderPending(snap);
}

function renderPending(snap) {
  const pending = snap.pending;
  if (!isMyTurn() || !pending) {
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

function renderOver(snap) {
  const winners = snap.players.filter((player) => snap.winnerIds.includes(player.id));
  els.overTitle.textContent = winners.map((player) => player.name).join("、") + " 獲勝";
  els.overReason.textContent = snap.winReason || "";
  const ranked = [...snap.players].sort((a, b) => b.netWorth - a.netWorth);
  els.overRank.innerHTML = ranked
    .map((player) => `<li><span>${escapeHtml(player.name)}${player.bankrupt ? " · 破產" : ""}</span><strong>${money(player.netWorth)}</strong></li>`)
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
        <div class="muted">地產 ${props.length} · 神明 ${escapeHtml(god || "無")} · ${player.connected || player.isBot ? "在線" : "AI 暫代"}</div>
      </div></div>`;
    })
    .join("");
}

function inviteLink(code) {
  const url = new URL(location.href);
  url.searchParams.set("room", code);
  return url.toString();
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
document.getElementById("leave-lobby").addEventListener("click", () => send({ type: "leave_room" }));
document.getElementById("back-home").addEventListener("click", () => send({ type: "leave_room" }));
document.getElementById("roll-btn").addEventListener("click", () => act({ kind: "roll" }));
document.getElementById("drawer-close").addEventListener("click", closeDrawer);
els.drawer.addEventListener("click", (event) => {
  if (event.target === els.drawer) closeDrawer();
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

els.nameInput.value = localStorage.getItem(NAME_KEY) || "";
const roomFromUrl = new URLSearchParams(location.search).get("room");
if (roomFromUrl) els.codeInput.value = roomFromUrl.toUpperCase();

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
