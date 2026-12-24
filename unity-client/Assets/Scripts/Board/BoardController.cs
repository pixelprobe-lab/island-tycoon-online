using System.Collections.Generic;
using IslandTycoon.Game;
using IslandTycoon.Protocol;
using UnityEngine;

namespace IslandTycoon.Board
{
    /// <summary>
    /// Lays out the 24-tile loop, moves player tokens, and tints owned plots by building level.
    /// Assign tile prefabs in the inspector or let the controller spawn simple cubes at runtime.
    /// </summary>
    public class BoardController : MonoBehaviour
    {
        [SerializeField] GameStateStore store;
        [SerializeField] Transform boardRoot;
        [SerializeField] GameObject tilePrefab;
        [SerializeField] GameObject tokenPrefab;
        [SerializeField] float tileSpacing = 1.15f;
        [SerializeField] float tokenHeight = 0.45f;

        readonly Dictionary<int, Transform> tiles = new Dictionary<int, Transform>();
        readonly Dictionary<string, Transform> tokens = new Dictionary<string, Transform>();
        readonly Dictionary<int, Renderer> tileRenderers = new Dictionary<int, Renderer>();

        static readonly Color[] LevelColors =
        {
            new Color(0.93f, 0.86f, 0.70f),
            new Color(0.76f, 0.86f, 0.62f),
            new Color(0.55f, 0.78f, 0.58f),
            new Color(0.36f, 0.66f, 0.62f),
            new Color(0.85f, 0.55f, 0.28f)
        };

        void OnEnable()
        {
            if (store == null) store = FindObjectOfType<GameStateStore>();
            if (store != null) store.StateChanged += OnStateChanged;
            EnsureBoard();
        }

        void OnDisable()
        {
            if (store != null) store.StateChanged -= OnStateChanged;
        }

        void OnStateChanged(PublicGameState state)
        {
            if (state == null) return;
            EnsureBoard();
            PaintTiles(state);
            MoveTokens(state);
        }

        public static Vector3 TilePosition(int index, float spacing)
        {
            int row;
            int col;
            if (index <= 6)
            {
                row = 0;
                col = index;
            }
            else if (index <= 11)
            {
                row = index - 6;
                col = 6;
            }
            else if (index <= 18)
            {
                row = 6;
                col = 18 - index;
            }
            else
            {
                row = 24 - index;
                col = 0;
            }

            var x = (col - 3) * spacing;
            var z = (3 - row) * spacing;
            return new Vector3(x, 0f, z);
        }

        void EnsureBoard()
        {
            if (boardRoot == null) boardRoot = transform;
            if (tiles.Count == 24) return;
            for (var i = 0; i < 24; i++)
            {
                var go = tilePrefab != null
                    ? Instantiate(tilePrefab, boardRoot)
                    : GameObject.CreatePrimitive(PrimitiveType.Cube);
                go.name = $"Tile_{i:00}";
                go.transform.SetParent(boardRoot, false);
                go.transform.localPosition = TilePosition(i, tileSpacing);
                go.transform.localScale = new Vector3(1f, 0.12f, 1f);
                tiles[i] = go.transform;
                tileRenderers[i] = go.GetComponent<Renderer>();
            }
        }

        void PaintTiles(PublicGameState state)
        {
            for (var i = 0; i < state.tiles.Count; i++)
            {
                var live = state.tiles[i];
                if (!tileRenderers.TryGetValue(i, out var renderer) || renderer == null) continue;
                var def = i < state.board.Count ? state.board[i] : null;
                var color = LevelColors[Mathf.Clamp(live.level, 0, LevelColors.Length - 1)];
                if (def != null && def.kind != "property") color = new Color(0.72f, 0.86f, 0.82f);
                if (!string.IsNullOrEmpty(live.ownerId))
                {
                    var owner = state.players.Find(player => player.id == live.ownerId);
                    if (owner != null && ColorUtility.TryParseHtmlString(owner.color, out var ownerColor))
                    {
                        color = Color.Lerp(color, ownerColor, 0.35f);
                    }
                }
                if (live.roadblock) color = Color.Lerp(color, Color.red, 0.45f);
                if (!string.IsNullOrEmpty(live.godId)) color = Color.Lerp(color, new Color(1f, 0.84f, 0.3f), 0.4f);
                renderer.material.color = color;
            }
        }

        void MoveTokens(PublicGameState state)
        {
            var seen = new HashSet<string>();
            foreach (var player in state.players)
            {
                if (player.bankrupt) continue;
                seen.Add(player.id);
                if (!tokens.TryGetValue(player.id, out var token) || token == null)
                {
                    var go = tokenPrefab != null
                        ? Instantiate(tokenPrefab, boardRoot)
                        : GameObject.CreatePrimitive(PrimitiveType.Sphere);
                    go.name = $"Token_{player.name}";
                    go.transform.SetParent(boardRoot, false);
                    go.transform.localScale = Vector3.one * 0.28f;
                    token = go.transform;
                    tokens[player.id] = token;
                    var renderer = go.GetComponent<Renderer>();
                    if (renderer != null && ColorUtility.TryParseHtmlString(player.color, out var color))
                    {
                        renderer.material.color = color;
                    }
                }

                var target = TilePosition(player.position, tileSpacing) + Vector3.up * tokenHeight;
                var seatOffset = new Vector3((player.seat - 1.5f) * 0.16f, 0f, (player.seat % 2 == 0 ? -0.12f : 0.12f));
                token.localPosition = Vector3.Lerp(token.localPosition, target + seatOffset, 0.35f);
            }

            var stale = new List<string>();
            foreach (var pair in tokens)
            {
                if (!seen.Contains(pair.Key)) stale.Add(pair.Key);
            }
            foreach (var id in stale)
            {
                if (tokens[id] != null) Destroy(tokens[id].gameObject);
                tokens.Remove(id);
            }
        }
    }
}
