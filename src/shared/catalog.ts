import type { CardDef, GameConfig, GodDef, StockDef, TileDef } from "./protocol.js";

export const GAME_CONFIG: GameConfig = {
  maxPlayers: 4,
  minPlayers: 2,
  targetRounds: 16,
  startingCash: 20000,
  startSalary: 2000,
  bankInterestRate: 0.05,
  cardShopPrice: 800,
  maxCards: 6,
  dailyLimit: 0.1,
  dividendInterval: 4,
};

export const BOARD: TileDef[] = [
  { index: 0, name: "起點", kind: "start" },
  { index: 1, name: "淡水老街", kind: "property", districtId: "north", districtName: "北岸", propertyKind: "residential", price: 1600 },
  { index: 2, name: "九份山城", kind: "property", districtId: "north", districtName: "北岸", propertyKind: "residential", price: 1500 },
  { index: 3, name: "信義商圈", kind: "property", districtId: "taipei", districtName: "台北", propertyKind: "commercial", price: 2800 },
  { index: 4, name: "銀行", kind: "bank" },
  { index: 5, name: "西門町", kind: "property", districtId: "taipei", districtName: "台北", propertyKind: "commercial", price: 2400 },
  { index: 6, name: "醫院", kind: "hospital" },
  { index: 7, name: "竹北高鐵", kind: "property", districtId: "hsinchu", districtName: "竹科", propertyKind: "commercial", price: 2200 },
  { index: 8, name: "機會", kind: "chance" },
  { index: 9, name: "新竹科學園", kind: "property", districtId: "hsinchu", districtName: "竹科", propertyKind: "commercial", price: 2600 },
  { index: 10, name: "卡片商店", kind: "card_shop" },
  { index: 11, name: "逢甲夜市", kind: "property", districtId: "taichung", districtName: "台中", propertyKind: "commercial", price: 2000 },
  { index: 12, name: "監獄", kind: "prison" },
  { index: 13, name: "台中歌劇院", kind: "property", districtId: "taichung", districtName: "台中", propertyKind: "commercial", price: 2300 },
  { index: 14, name: "命運", kind: "fate" },
  { index: 15, name: "府城古街", kind: "property", districtId: "tainan", districtName: "台南", propertyKind: "residential", price: 1700 },
  { index: 16, name: "證券交易所", kind: "stock" },
  { index: 17, name: "安平古堡", kind: "property", districtId: "tainan", districtName: "台南", propertyKind: "residential", price: 1800 },
  { index: 18, name: "駁二特區", kind: "property", districtId: "kaohsiung", districtName: "高雄", propertyKind: "commercial", price: 2100 },
  { index: 19, name: "愛河畔", kind: "property", districtId: "kaohsiung", districtName: "高雄", propertyKind: "residential", price: 1600 },
  { index: 20, name: "花蓮海岸", kind: "property", districtId: "east", districtName: "東岸", propertyKind: "residential", price: 1400 },
  { index: 21, name: "太魯閣口", kind: "property", districtId: "east", districtName: "東岸", propertyKind: "residential", price: 1500 },
  { index: 22, name: "阿里山站", kind: "property", districtId: "mountain", districtName: "山城", propertyKind: "residential", price: 1700 },
  { index: 23, name: "日月潭畔", kind: "property", districtId: "mountain", districtName: "山城", propertyKind: "residential", price: 1900 },
];

export const CARDS: CardDef[] = [
  { id: "remote_dice", name: "遙控骰子", description: "指定下一次擲出 1 到 6 點。" },
  { id: "roadblock", name: "路障卡", description: "在任一格子放置路障，經過的玩家會被攔下。" },
  { id: "steal", name: "搶奪卡", description: "向另一位玩家搶奪現金或一張卡片。" },
  { id: "missile", name: "飛彈卡", description: "將指定地產降低 1 級；0 級則收回空地。" },
  { id: "stay", name: "停留卡", description: "本回合不移動，並再次處理目前格子。" },
  { id: "equalize", name: "均富卡", description: "將所有未破產玩家的現金重新平均分配。" },
];

export const GODS: GodDef[] = [
  { id: "wealth", name: "財神", description: "附身期間免付租金，收取租金時額外 +30%。" },
  { id: "fortune", name: "福神", description: "附身時可免費升級一處地產，或獲得一張卡片。" },
  { id: "decay", name: "衰神", description: "附身期間每回合開始損失現金。" },
  { id: "poverty", name: "窮神", description: "附身期間支付租金時額外 +50%。" },
];

export const STOCKS: StockDef[] = [
  { id: "wafer", name: "晶圓科技" },
  { id: "ship", name: "島嶼航運" },
  { id: "pearl", name: "珍珠餐飲" },
  { id: "green", name: "綠能光電" },
  { id: "cult", name: "文創娛樂" },
];

export const INITIAL_STOCK_PRICES: Record<string, number> = {
  wafer: 120,
  ship: 80,
  pearl: 64,
  green: 96,
  cult: 72,
};

export const LEVEL_RENT_RATE = [0.12, 0.28, 0.5, 0.9, 1.45];
export const CHAIN_MULTIPLIER = 2;
export const HOSPITAL_FEE = 500;
export const DECAY_LOSS = 600;
export const MAX_LEVEL = 4;

export function tileByIndex(index: number): TileDef {
  const tile = BOARD[index];
  if (!tile) throw new Error(`未知格子 ${index}`);
  return tile;
}

export function cardName(cardId: string): string {
  return CARDS.find((card) => card.id === cardId)?.name ?? cardId;
}

export function godName(godId: string): string {
  return GODS.find((god) => god.id === godId)?.name ?? godId;
}

export function upgradeCost(price: number): number {
  return Math.round(price * 0.5);
}

export function propertyValue(price: number, level: number): number {
  return price + upgradeCost(price) * level;
}
