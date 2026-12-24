# 島嶼大亨 Online

原創多人島嶼經營棋盤遊戲 MVP。伺服器權威、手機優先繁中介面，並附 Unity C# 客戶端起步包。本作為原創 IP，未使用任何第三方商業大富翁作品的名稱或美術。

## 功能

- 4 碼房間 + 邀請連結，2 到 4 人
- 可加入 / 移除電腦，單人也能立刻開局
- Session token 斷線重連與完整快照同步
- 逾時或斷線由 AI 暫代
- 24 格台灣意象原創地圖、地產升級 0-4、商圈連鎖租金
- 六張卡片、四位神明、五檔股票、銀行存提與利息
- 破產清算，最後存活或目標回合最高淨資產獲勝

## 本機執行

```bash
npm install
npm test
npm run build
npm start
```

瀏覽器打開 `http://127.0.0.1:3000`。WebSocket 路徑為 `/ws`。

開發時可用：

```bash
npm run dev
```

## 專案結構

- `src/engine` 權威回合狀態機
- `src/server` HTTP + WebSocket 房間伺服器
- `src/shared` 協定與地圖資料
- `public` 手機優先網頁客戶端
- `unity-client` Unity 起步腳本
- `tests` 引擎與連線測試

## Unity

見 [unity-client/README.md](unity-client/README.md)。
