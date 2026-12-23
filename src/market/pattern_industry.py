"""
型態選股的產業別 (pattern_industry.py)：幫符合型態的股票補上 industry 欄位，畫面用來分類與篩選。

- 台股：證交所、櫃買中心的公司名冊（官方產業別代碼，兩邊同一套）；ETF 依代號分成「ETF」「債券 ETF」。
- 其他市場：Yahoo 的 11 大類股，名稱和熱力圖相同。不用 Nasdaq 清單附的 sector：它把特斯拉歸工業、Visa 歸非必需消費。
- 只查有出現型態的股票；名冊與類股快取 24 小時。來源暫時拿不到時不影響型態結果，只是少了分類並附提醒。
"""

from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, Iterable, List, Optional

from src.company import stock_info, valuation
from src.market import etf_data, heatmap, markets

UNKNOWN = "未分類"  # 名冊裡沒有這一檔（剛掛牌等）
BATCH = 100  # Yahoo 批次報價一次最多帶幾檔
TTL = 24 * 3600


def _tw_map() -> Dict[str, str]:
    """{代號: 產業名稱}；上市、上櫃名冊各一次請求。"""
    with ThreadPoolExecutor(max_workers=2) as pool:
        listed, otc = pool.submit(stock_info._company_registry), pool.submit(valuation._otc_industry)
        codes = {**otc.result(), **{c: str(r.get("產業別", "")) for c, r in listed.result().items()}}
        complete = bool(listed.result()) and bool(otc.result())
    names = {c: stock_info.INDUSTRY.get(ind.strip().zfill(2), UNKNOWN) for c, ind in codes.items()}
    return names if complete else {**names, "": ""}  # 空代號＝有一邊名冊沒拿到的記號


def _sectors(symbols: Iterable[str]) -> Dict[str, str]:
    """{代號: 類股中文名}；拿不到的不在裡面。"""
    todo, out = sorted(set(symbols)), {}
    for i in range(0, len(todo), BATCH):
        part = todo[i:i + BATCH]
        got = etf_data._cached("pattern_sector:" + ",".join(part),
                               lambda part=part: {s: "ETF" if r.get("quoteType") == "ETF" else r.get("sector") or ""
                                             for s, r in heatmap._yahoo_batch(part).items()} or None, ttl=TTL)
        out.update({s: heatmap.US_SECTOR_ZH.get(sec, sec or UNKNOWN) for s, sec in (got or {}).items()})
    return out


def attach(rows: List[Dict[str, Any]]) -> Optional[str]:
    """就地補上 industry（拿不到為 None）；回傳要顯示的提醒，沒有問題回 None。"""
    tw = [r for r in rows if markets.market_of(r["symbol"]) == "TW"]
    other = [r for r in rows if markets.market_of(r["symbol"]) != "TW"]
    companies = [r for r in tw if not r.get("etf")]
    try:
        names = _tw_map() if companies else {}
        partial = "" in names
        sectors = _sectors(r["symbol"] for r in other) if other else {}
    except Exception as e:
        for r in rows:
            r["industry"] = None
        return f"產業別暫時拿不到，先不分類（{e}）"
    for r in tw:
        r["industry"] = (("債券 ETF" if r["symbol"].endswith("B") else "ETF") if r.get("etf")
                         else names.get(r["symbol"], None if partial else UNKNOWN))
    for r in other:
        r["industry"] = sectors.get(r["symbol"].upper())
    missing = sum(1 for r in rows if r["industry"] is None)
    return f"有 {missing} 檔的產業別暫時拿不到，按「更新」可以再試一次" if missing else None


def with_industry(result: Dict[str, Any]) -> Dict[str, Any]:
    """市場掃描結果（patterns 清單）加上產業別。每次都做、不跟著掃描結果快取，這次沒拿到下次才會補上。"""
    unique = {r["symbol"]: r for p in result["patterns"] for r in p["rows"]}
    rows = {s: dict(r) for s, r in unique.items()}
    warning = attach(list(rows.values()))
    return {**result, "industry_warning": warning,
            "patterns": [{**p, "rows": [rows[r["symbol"]] for r in p["rows"]]} for p in result["patterns"]]}
