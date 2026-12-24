using System;
using IslandTycoon.Network;
using IslandTycoon.Protocol;
using UnityEngine;

namespace IslandTycoon.Game
{
    /// <summary>
    /// Local reactive cache of the authoritative snapshot. UI and board views
    /// subscribe to StateChanged instead of talking to the socket directly.
    /// </summary>
    public class GameStateStore : MonoBehaviour
    {
        [SerializeField] RichmanWebSocketClient client;

        public PublicGameState State { get; private set; }
        public string LastError { get; private set; }
        public event Action<PublicGameState> StateChanged;
        public event Action<string> ErrorReceived;

        public string LocalPlayerId => client != null ? client.PlayerId : null;

        void OnEnable()
        {
            if (client == null) client = FindObjectOfType<RichmanWebSocketClient>();
            if (client != null) client.MessageReceived += OnMessage;
        }

        void OnDisable()
        {
            if (client != null) client.MessageReceived -= OnMessage;
        }

        public PlayerState LocalPlayer()
        {
            if (State?.players == null || string.IsNullOrEmpty(LocalPlayerId)) return null;
            return State.players.Find(player => player.id == LocalPlayerId);
        }

        public bool IsLocalTurn()
        {
            return State != null && State.currentPlayerId == LocalPlayerId;
        }

        public TileDef TileDefAt(int index)
        {
            if (State?.board == null || index < 0 || index >= State.board.Count) return null;
            return State.board[index];
        }

        public TileState TileAt(int index)
        {
            if (State?.tiles == null || index < 0 || index >= State.tiles.Count) return null;
            return State.tiles[index];
        }

        void OnMessage(ServerEnvelope envelope)
        {
            if (envelope.type == MessageTypes.Snapshot && envelope.state != null)
            {
                State = envelope.state;
                LastError = null;
                StateChanged?.Invoke(State);
            }
            else if (envelope.type == MessageTypes.Error)
            {
                LastError = envelope.message;
                ErrorReceived?.Invoke(LastError);
            }
            else if (envelope.type == MessageTypes.Left)
            {
                State = null;
                StateChanged?.Invoke(null);
            }
        }
    }
}
