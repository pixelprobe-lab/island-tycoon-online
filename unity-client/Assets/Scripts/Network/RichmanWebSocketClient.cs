using System;
using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using IslandTycoon.Protocol;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;
using UnityEngine;

namespace IslandTycoon.Network
{
    /// <summary>
    /// WebSocket client for 島嶼大亨 Online. Handles hello/session tokens,
    /// heartbeat pings, reconnect, and monotonically increasing action sequence numbers.
    /// </summary>
    public class RichmanWebSocketClient : MonoBehaviour
    {
        [SerializeField] string serverUrl = "ws://127.0.0.1:3000/ws";
        [SerializeField] string playerName = "島民";
        [SerializeField] float heartbeatSeconds = 15f;
        [SerializeField] float reconnectSeconds = 1.2f;

        public event Action<ServerEnvelope> MessageReceived;
        public event Action Connected;
        public event Action Disconnected;

        public string SessionToken { get; private set; }
        public string PlayerId { get; private set; }
        public bool IsConnected => socket != null && socket.State == WebSocketState.Open;

        readonly ConcurrentQueue<string> inbox = new ConcurrentQueue<string>();
        readonly JsonSerializerSettings jsonSettings = new JsonSerializerSettings
        {
            ContractResolver = new CamelCasePropertyNamesContractResolver(),
            NullValueHandling = NullValueHandling.Ignore
        };

        ClientWebSocket socket;
        CancellationTokenSource lifetime;
        int actionSeq;
        float heartbeatTimer;
        bool reconnecting;
        bool helloSent;

        const string TokenPref = "island-tycoon-session";

        void Awake()
        {
            SessionToken = PlayerPrefs.GetString(TokenPref, string.Empty);
        }

        async void Start()
        {
            await ConnectAsync();
        }

        void Update()
        {
            while (inbox.TryDequeue(out var json))
            {
                HandleJson(json);
            }

            if (!IsConnected) return;
            heartbeatTimer += Time.unscaledDeltaTime;
            if (heartbeatTimer >= heartbeatSeconds)
            {
                heartbeatTimer = 0f;
                Send(new ClientEnvelope { type = MessageTypes.Ping, t = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
            }
        }

        async void OnDestroy()
        {
            await CloseAsync();
        }

        public void SetServerUrl(string url)
        {
            serverUrl = url;
        }

        public async Task ConnectAsync()
        {
            await CloseAsync();
            lifetime = new CancellationTokenSource();
            socket = new ClientWebSocket();
            try
            {
                await socket.ConnectAsync(new Uri(serverUrl), lifetime.Token);
                helloSent = false;
                Connected?.Invoke();
                _ = ReceiveLoop(lifetime.Token);
                SendHello();
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"WebSocket connect failed: {ex.Message}");
                ScheduleReconnect();
            }
        }

        public void CreateRoom(string name)
        {
            playerName = name;
            Send(new ClientEnvelope { type = MessageTypes.CreateRoom, name = name });
        }

        public void JoinRoom(string roomCode, string name)
        {
            playerName = name;
            Send(new ClientEnvelope { type = MessageTypes.JoinRoom, roomCode = roomCode, name = name });
        }

        public void AddBot() => Send(new ClientEnvelope { type = MessageTypes.AddBot });

        public void RemoveBot(string playerId) => Send(new ClientEnvelope { type = MessageTypes.RemoveBot, playerId = playerId });

        public void StartGame() => Send(new ClientEnvelope { type = MessageTypes.StartGame });

        public void LeaveRoom() => Send(new ClientEnvelope { type = MessageTypes.LeaveRoom });

        public void SendAction(GameAction action)
        {
            actionSeq += 1;
            Send(new ClientEnvelope { type = MessageTypes.Action, seq = actionSeq, action = action });
        }

        public void Roll() => SendAction(new GameAction { kind = "roll" });

        void SendHello()
        {
            if (helloSent) return;
            helloSent = true;
            Send(new ClientEnvelope
            {
                type = MessageTypes.Hello,
                sessionToken = string.IsNullOrEmpty(SessionToken) ? null : SessionToken,
                name = playerName
            });
        }

        void Send(ClientEnvelope envelope)
        {
            if (!IsConnected) return;
            var json = JsonConvert.SerializeObject(envelope, jsonSettings);
            var bytes = Encoding.UTF8.GetBytes(json);
            _ = socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, lifetime.Token);
        }

        async Task ReceiveLoop(CancellationToken token)
        {
            var buffer = new byte[16 * 1024];
            var builder = new StringBuilder();
            try
            {
                while (!token.IsCancellationRequested && socket.State == WebSocketState.Open)
                {
                    var result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), token);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        break;
                    }
                    builder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    if (result.EndOfMessage)
                    {
                        inbox.Enqueue(builder.ToString());
                        builder.Clear();
                    }
                }
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"WebSocket receive ended: {ex.Message}");
            }
            finally
            {
                Disconnected?.Invoke();
                ScheduleReconnect();
            }
        }

        void HandleJson(string json)
        {
            ServerEnvelope envelope;
            try
            {
                envelope = JsonConvert.DeserializeObject<ServerEnvelope>(json, jsonSettings);
            }
            catch (Exception ex)
            {
                Debug.LogError($"Invalid server JSON: {ex.Message}");
                return;
            }

            if (envelope == null) return;
            if (envelope.type == MessageTypes.Welcome)
            {
                SessionToken = envelope.sessionToken;
                PlayerId = envelope.playerId;
                PlayerPrefs.SetString(TokenPref, SessionToken ?? string.Empty);
                PlayerPrefs.Save();
            }
            MessageReceived?.Invoke(envelope);
        }

        async void ScheduleReconnect()
        {
            if (reconnecting) return;
            reconnecting = true;
            await Task.Delay(TimeSpan.FromSeconds(reconnectSeconds));
            reconnecting = false;
            if (this == null) return;
            await ConnectAsync();
        }

        async Task CloseAsync()
        {
            try
            {
                lifetime?.Cancel();
                if (socket != null)
                {
                    if (socket.State == WebSocketState.Open)
                    {
                        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None);
                    }
                    socket.Dispose();
                }
            }
            catch
            {
                // ignored on shutdown
            }
            finally
            {
                socket = null;
            }
        }
    }
}
