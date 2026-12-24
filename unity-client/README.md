# 島嶼大亨 Online — Unity 客戶端起步包

這是與網頁版共用**同一套 WebSocket JSON 協定**的 Unity C# 起步專案。伺服器維持權威狀態，Unity 只送行動、收快照。

本專案為原創 IP，請勿使用任何第三方商業大富翁作品的名稱、角色或美術。

## 需求

- Unity **2022.3 LTS** 或 **Unity 6**
- 模組：iOS Build Support（若要出 iOS）
- 套件：`com.unity.nuget.newtonsoft-json`

## 開啟專案

1. 先在倉庫根目錄啟動權威伺服器：

   ```bash
   npm install
   npm run build
   npm start
   ```

   預設聽 `0.0.0.0:3000`，WebSocket 路徑為 `/ws`。

2. 用 Unity Hub 開啟 `unity-client/`。若這是第一次，可新建 3D 專案後把 `Assets/Scripts` 覆寫進來。

3. 選單 **Window > Package Manager > + > Add package by name**，加入：

   ```
   com.unity.nuget.newtonsoft-json
   ```

4. 建立空白場景，放一個空物件 `GameRoot`，掛上：

   - `RichmanWebSocketClient`
   - `GameStateStore`
   - `BoardController`

5. 在 `RichmanWebSocketClient` 的 **Server Url** 填入：

   - 本機測試：`ws://127.0.0.1:3000/ws`
   - 區網手機：`ws://<電腦區網IP>:3000/ws`
   - 已上線的正式環境：`wss://<你的網域>/ws`

6. 按 Play。主控台應看到連線成功；`BoardController` 會生成 24 格與玩家棋子。之後可自行接 UI 按鈕，呼叫：

   - `CreateRoom` / `JoinRoom` / `AddBot` / `StartGame`
   - `SendAction(new GameAction { kind = "roll" })`
   - 買地：`kind = "buy_property"`
   - 用卡：`kind = "use_card"` 並帶 `instanceId`

## 協定重點

客戶端先送：

```json
{ "type": "hello", "sessionToken": "<可省略>", "name": "阿島" }
```

伺服器回：

```json
{ "type": "welcome", "sessionToken": "...", "playerId": "...", "protocolVersion": 1 }
```

之後所有畫面都以 `{ "type": "snapshot", "state": { ... } }` 為準。行動格式：

```json
{ "type": "action", "seq": 1, "action": { "kind": "roll" } }
```

`seq` 必須遞增。重連時帶同一個 `sessionToken`，伺服器會把完整快照送回。心跳請每 15 秒送 `{ "type": "ping" }`。

階段順序：

`LOBBY -> TURN_START -> PRE_ROLL -> ROLLING -> MOVING -> TILE_ACTION -> END_TURN -> GAME_OVER`

## iOS 建置（IL2CPP + Xcode）

1. **File > Build Settings > iOS > Switch Platform**。
2. **Player Settings**：
   - Company / Product Name 使用原創名稱，例如 `Island Tycoon Online`
   - Bundle Identifier 使用你自己的，例如 `com.yourstudio.islandtycoon`
   - Scripting Backend： **IL2CPP**
   - Target minimum iOS Version：15.0 以上較穩
   - 若伺服器是 `ws://` 明文，需在 iOS 允許 App Transport Security 例外；正式上架請改 `wss://`
3. **Build** 產出 Xcode 專案。
4. 用 Xcode 開啟，選你的 Team 與 Signing，實機跑一次確認 WebSocket 能連上正式 `wss`。
5. **Product > Archive**，上傳 App Store Connect。
6. 在 App Store Connect 建立 TestFlight 內部測試，通過後再送審。

## 送審注意（Guideline 4.1）

- 使用原創名稱「島嶼大亨 Online / Island Tycoon Online」
- 不要使用其他廠商的遊戲名稱、角色、地圖或美術
- 隱私權政策需說明暱稱、連線與對局資料用途
- 若有帳號或資料蒐集，補齊 App Privacy 問卷

## 腳本一覽

| 檔案 | 用途 |
| --- | --- |
| `Assets/Scripts/Protocol/ProtocolModels.cs` | 與伺服器完全對齊的 JSON 模型 |
| `Assets/Scripts/Network/RichmanWebSocketClient.cs` | 連線、心跳、重連、行動序號 |
| `Assets/Scripts/Game/GameStateStore.cs` | 本地快照與事件 |
| `Assets/Scripts/Board/BoardController.cs` | 24 格配置、棋子移動、建築等級著色 |
