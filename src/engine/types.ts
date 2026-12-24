import type {
  CardId,
  GameConfig,
  GodAttachment,
  GodId,
  LogEntry,
  MoveInfo,
  PendingAction,
  Phase,
  PlayerCard,
  PlayerStock,
  PublicGameState,
  TileDef,
  TileState,
  StockState,
} from "../shared/protocol.js";

export interface EnginePlayer {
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
}

export interface EngineState {
  roomCode: string;
  hostId: string;
  phase: Phase;
  round: number;
  currentPlayerId: string | null;
  winnerIds: string[];
  winReason: string | null;
  players: EnginePlayer[];
  tiles: TileState[];
  stocks: StockState[];
  pending: PendingAction | null;
  lastMove: MoveInfo | null;
  lastDice: number | null;
  log: LogEntry[];
  nextLogId: number;
  nextCardSeq: number;
  config: GameConfig;
  board: TileDef[];
  started: boolean;
  lastStockRound: number;
  lastDividendRound: number;
  turnDeadline: number | null;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export type { CardId, GodId, PublicGameState };
