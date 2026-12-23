// 回測本金換幣別：標的從台股換成美股（或反過來）時，本金數字要跟著換，不然台幣 100 萬會變成 100 萬美元。
import { cachedJson } from './fetch_cache';

// 固定帶台幣與美元，最常見的台美股互換就能共用同一份快取
const loadRates = (...curs: string[]) =>
  cachedJson('/api/fx', { currencies: [...new Set(['TWD', 'USD', ...curs])] }, 295000);
const warmRates = (cur: string) => {
  loadRates(cur).catch(() => {});
};

// 沒改過的預設本金直接換成另一邊的預設值，數字比較整齊；使用者自己填的才用匯率換算
const DEFAULT_CAPITAL: Record<string, number> = { TWD: 1000000, USD: 10000 };

// 回傳換算後的本金（整數，至少 1）；取不到匯率回 null，呼叫端要保留原數字並提醒使用者
async function convertCapital(amount: number, from: string, to: string): Promise<number | null> {
  if (from === to) return amount;
  if (amount === DEFAULT_CAPITAL[from] && DEFAULT_CAPITAL[to]) return DEFAULT_CAPITAL[to];
  try {
    const d = await loadRates(from, to);
    const a = d?.rates?.[from]?.rate;
    const b = d?.rates?.[to]?.rate;
    return a && b ? Math.max(1, Math.round((amount * a) / b)) : null;
  } catch {
    return null;
  }
}

const capitalText = (before: number, from: string, after: number | null, to: string) =>
  after == null
    ? `⚠️ 取不到 ${from} 兌 ${to} 匯率，本金數字沒有換算，請自行確認（現在的單位是 ${to}）`
    : `本金已從 ${Number(before).toLocaleString()} ${from} 換成 ${after.toLocaleString()} ${to}`;

export { capitalText, convertCapital, warmRates };
