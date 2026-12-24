/** Shared WebSocket JSON protocol for the web client, tests, and Unity starter. */

export const PROTOCOL_VERSION = 1;

export type Phase =
  | "LOBBY"
  | "TURN_START"
  | "PRE_ROLL"
  | "ROLLING"
  | "MOVING"
  | "TILE_ACTION"
  | "END_TURN"
  | "GAME_OVER";

export type TileKind =
  | "start"
  | "property"
  | "bank"
  | "hospital"
  | "prison"
  | "card_shop"
  | "chance"
  | "fate"
  | "stock";

export type PropertyKind = "residential" | "commercial";

export type CardId =
  | "remote_dice"
  | "roadblock"
  | "steal"
  | "missile"
  | "stay"
  | "equalize";

export type GodId = "wealth" | "fortune" | "decay" | "poverty";

export type PendingKind =
  | "buy_property"
  | "upgrade"
  | "card_shop"
  | "bank"
  | "stock"
  | "choose_dice";

export interface TileDef {
  index: number;
  name: string;
  kind: TileKind;
  districtId?: string;
  districtName?: string;
  propertyKind?: PropertyKind;
  price?: number;
}

export interface CardDef {
  id: CardId;
  name: string;
  description: string;
}

export interface GodDef {
  id: GodId;
  name: string;
  description: string;
}

export interface StockDef {
  id: string;
  name: string;
}

export interface PlayerStock {
  stockId: string;
  shares: number;
}

export interface PlayerCard {
  instanceId: string;
  cardId: CardId;
}

export interface GodAttachment {
  godId: GodId;
  turnsLeft: number;
}

export interface PlayerState {
  id: string;
  name: string;
  seat: number;
  color: string;
  isBot: boolean;
  connected: boolean;
  aiTakeover: boolean;
  bankrupt: boolean;
  cash: number;
  deposit: number;
  position: number;
  skipTurns: number;
  cards: PlayerCard[];
  stocks: PlayerStock[];
  god: GodAttachment | null;
  forcedDice: number | null;
  netWorth: number;
}

export interface TileState {
  index: number;
  ownerId: string | null;
  level: number;
  roadblock: boolean;
  godId: GodId | null;
}

export interface StockState {
  id: string;
  name: string;
  price: number;
  previousPrice: number;
  history: number[];
}

export interface PendingAction {
  kind: PendingKind;
  tileIndex?: number;
  price?: number;
  upgradeCost?: number;
}

export interface MoveInfo {
  playerId: string;
  dice: number;
  path: number[];
  stoppedByRoadblock: boolean;
}

export interface LogEntry {
  id: number;
  round: number;
  text: string;
}

export interface GameConfig {
  maxPlayers: number;
  minPlayers: number;
  targetRounds: number;
  startingCash: number;
  startSalary: number;
  bankInterestRate: number;
  cardShopPrice: number;
  maxCards: number;
  dailyLimit: number;
  dividendInterval: number;
}

export interface PublicGameState {
  protocolVersion: number;
  roomCode: string;
  hostId: string;
  phase: Phase;
  round: number;
  currentPlayerId: string | null;
  winnerIds: string[];
  winReason: string | null;
  players: PlayerState[];
  tiles: TileState[];
  stocks: StockState[];
  pending: PendingAction | null;
  lastMove: MoveInfo | null;
  lastDice: number | null;
  log: LogEntry[];
  config: GameConfig;
  board: TileDef[];
  cardCatalog: CardDef[];
  godCatalog: GodDef[];
  stockCatalog: StockDef[];
  turnDeadline: number | null;
}

export type ClientMessage =
  | { type: "hello"; sessionToken?: string; name?: string }
  | { type: "create_room"; name: string }
  | { type: "join_room"; roomCode: string; name: string }
  | { type: "add_bot" }
  | { type: "remove_bot"; playerId: string }
  | { type: "start_game" }
  | { type: "leave_room" }
  | { type: "room.leave" }
  | { type: "player.logout" }
  | { type: "rematch" }
  | { type: "action"; seq: number; action: GameAction }
  | { type: "ping"; t?: number };

export type GameAction =
  | { kind: "roll" }
  | { kind: "use_card"; instanceId: string; tileIndex?: number; targetPlayerId?: string; dice?: number; steal?: "cash" | "card" }
  | { kind: "buy_stock"; stockId: string; shares: number }
  | { kind: "sell_stock"; stockId: string; shares: number }
  | { kind: "deposit"; amount: number }
  | { kind: "withdraw"; amount: number }
  | { kind: "buy_property" }
  | { kind: "skip_buy" }
  | { kind: "upgrade" }
  | { kind: "skip_upgrade" }
  | { kind: "buy_card" }
  | { kind: "skip_card_shop" }
  | { kind: "finish_tile" }
  | { kind: "choose_dice"; value: number };

export type ServerMessage =
  | { type: "welcome"; sessionToken: string; playerId: string; protocolVersion: number }
  | { type: "snapshot"; state: PublicGameState }
  | { type: "error"; message: string }
  | { type: "pong"; t?: number }
  | { type: "left" }
  | { type: "logged_out" };

export const PLAYER_COLORS = ["#e85d4c", "#2f80ed", "#27ae60", "#f2c94c"];
