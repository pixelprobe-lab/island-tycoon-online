using System;
using System.Collections.Generic;

namespace IslandTycoon.Protocol
{
    /// <summary>
    /// JSON models matching the authoritative Node.js WebSocket protocol.
    /// Field names are camelCase to align with the server payloads.
    /// Requires Newtonsoft.Json (com.unity.nuget.newtonsoft-json).
    /// </summary>
    public static class ProtocolVersion
    {
        public const int Current = 1;
    }

    [Serializable]
    public class ClientEnvelope
    {
        public string type;
        public string sessionToken;
        public string name;
        public string roomCode;
        public string playerId;
        public int seq;
        public GameAction action;
        public long t;
    }

    [Serializable]
    public class ServerEnvelope
    {
        public string type;
        public string sessionToken;
        public string playerId;
        public int protocolVersion;
        public string message;
        public long t;
        public PublicGameState state;
    }

    [Serializable]
    public class GameAction
    {
        public string kind;
        public string instanceId;
        public int? tileIndex;
        public string targetPlayerId;
        public int? dice;
        public string steal;
        public string stockId;
        public int? shares;
        public int? amount;
        public int? value;
    }

    [Serializable]
    public class PublicGameState
    {
        public int protocolVersion;
        public string roomCode;
        public string hostId;
        public string phase;
        public int round;
        public string currentPlayerId;
        public List<string> winnerIds = new List<string>();
        public string winReason;
        public List<PlayerState> players = new List<PlayerState>();
        public List<TileState> tiles = new List<TileState>();
        public List<StockState> stocks = new List<StockState>();
        public PendingAction pending;
        public MoveInfo lastMove;
        public int? lastDice;
        public List<LogEntry> log = new List<LogEntry>();
        public GameConfig config;
        public List<TileDef> board = new List<TileDef>();
        public List<CardDef> cardCatalog = new List<CardDef>();
        public List<GodDef> godCatalog = new List<GodDef>();
        public List<StockDef> stockCatalog = new List<StockDef>();
        public long? turnDeadline;
    }

    [Serializable]
    public class GameConfig
    {
        public int maxPlayers;
        public int minPlayers;
        public int targetRounds;
        public int startingCash;
        public int startSalary;
        public float bankInterestRate;
        public int cardShopPrice;
        public int maxCards;
        public float dailyLimit;
        public int dividendInterval;
    }

    [Serializable]
    public class TileDef
    {
        public int index;
        public string name;
        public string kind;
        public string districtId;
        public string districtName;
        public string propertyKind;
        public int? price;
    }

    [Serializable]
    public class CardDef
    {
        public string id;
        public string name;
        public string description;
    }

    [Serializable]
    public class GodDef
    {
        public string id;
        public string name;
        public string description;
    }

    [Serializable]
    public class StockDef
    {
        public string id;
        public string name;
    }

    [Serializable]
    public class PlayerStock
    {
        public string stockId;
        public int shares;
    }

    [Serializable]
    public class PlayerCard
    {
        public string instanceId;
        public string cardId;
    }

    [Serializable]
    public class GodAttachment
    {
        public string godId;
        public int turnsLeft;
    }

    [Serializable]
    public class PlayerState
    {
        public string id;
        public string name;
        public int seat;
        public string color;
        public bool isBot;
        public bool connected;
        public bool aiTakeover;
        public bool bankrupt;
        public int cash;
        public int deposit;
        public int position;
        public int skipTurns;
        public List<PlayerCard> cards = new List<PlayerCard>();
        public List<PlayerStock> stocks = new List<PlayerStock>();
        public GodAttachment god;
        public int? forcedDice;
        public int netWorth;
    }

    [Serializable]
    public class TileState
    {
        public int index;
        public string ownerId;
        public int level;
        public bool roadblock;
        public string godId;
    }

    [Serializable]
    public class StockState
    {
        public string id;
        public string name;
        public int price;
        public int previousPrice;
        public List<int> history = new List<int>();
    }

    [Serializable]
    public class PendingAction
    {
        public string kind;
        public int? tileIndex;
        public int? price;
        public int? upgradeCost;
    }

    [Serializable]
    public class MoveInfo
    {
        public string playerId;
        public int dice;
        public List<int> path = new List<int>();
        public bool stoppedByRoadblock;
    }

    [Serializable]
    public class LogEntry
    {
        public int id;
        public int round;
        public string text;
    }

    public static class Phases
    {
        public const string Lobby = "LOBBY";
        public const string TurnStart = "TURN_START";
        public const string PreRoll = "PRE_ROLL";
        public const string Rolling = "ROLLING";
        public const string Moving = "MOVING";
        public const string TileAction = "TILE_ACTION";
        public const string EndTurn = "END_TURN";
        public const string GameOver = "GAME_OVER";
    }

    public static class MessageTypes
    {
        public const string Hello = "hello";
        public const string CreateRoom = "create_room";
        public const string JoinRoom = "join_room";
        public const string AddBot = "add_bot";
        public const string RemoveBot = "remove_bot";
        public const string StartGame = "start_game";
        public const string LeaveRoom = "leave_room";
        public const string RoomLeave = "room.leave";
        public const string PlayerLogout = "player.logout";
        public const string Rematch = "rematch";
        public const string Action = "action";
        public const string Ping = "ping";
        public const string Welcome = "welcome";
        public const string Snapshot = "snapshot";
        public const string Error = "error";
        public const string Pong = "pong";
        public const string Left = "left";
        public const string LoggedOut = "logged_out";
    }
}
