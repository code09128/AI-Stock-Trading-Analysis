"""
型態選股 (pattern_screener.py)：用每日盤後「全市場一次給」的資料，找出今天符合 K 棒型態的股票。

- 上市：證交所 MI_INDEX（type=ALLBUT0999）；上櫃：櫃買中心 dailyQuotes。一天各一次請求，不逐檔查。
- 判斷型態需要前 10 根平均實體，所以要最近 KEEP_DAYS 個交易日；第一次約 28 次請求（壓縮後約 6 MB，
  半分鐘左右），之後每個交易日只多 2 次。已經抓過的日子存在 data/market_daily/<日期>.json，不再重抓。
- 補歷史時同時進行 DOWNLOAD_WORKERS 天，但每天的起跑至少隔 START_GAP_SEC 秒，不會一次打很多請求；任何一天失敗就不再送新的。
- 「休市」會永久存檔，所以要兩邊都明確回「這天沒有資料」才算；其他空回應（系統忙碌、限流訊息、日期不符）一律當失敗。
- 交易日必須連續：中間有一天抓不到就直接回報失敗，不跳過那天硬算（會把不相鄰的兩根當成相鄰）。
- 只留股票（4 碼）與 ETF（00 開頭）；權證、ETN、特別股、可轉債不列。
- 除權息、減資恢復交易那天：交易所不給漲跌（上市標 X、上櫃寫「除息」等文字），或參考價和前一天收盤不同，
  跨過那天的型態不判，那幾檔另外計數。
- 美股只掃市值前 500 大（pattern_screener_us.py）；自選股與持股裡的美股、港股等逐檔查（scan_symbols，Yahoo 還權日 K）。
限制：盤後資料，盤中不會變；當天資料約 14:30 以後才有。
"""

import re
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from src.market import bar_store, market_calendar, markets
from src.market.bar import Bar
from src.market.cache import TTLCache
from src.market.data_adapter import is_partial_session
from src.market.net import http_json
from src.market.tz import zone
from src.technical import candle_patterns
from src.technical.pattern_stats import STATS

KEEP_DAYS = 14  # 前 10 根平均實體＋最長的型態 4 根
MAX_BACK = 40  # 最多往回找幾個日曆天（農曆年連假約 11 天）
PUBLISH_HM = "14:30"  # 這個時間以前不問當天資料
MIN_ROWS = {"TWSE": 800, "TPEX": 500}  # 當天資料少於這個檔數＝還沒出齊
DOWNLOAD_WORKERS = 3
START_GAP_SEC = 1.7  # 證交所對同一個 IP 約 5 秒 3 次，超過會暫時封鎖
RESULT_TTL = 600
RETRY_TTL = 60  # 今天的資料還沒出時，多久後可以再問一次
GZIP = {"Accept-Encoding": "gzip"}  # 上櫃一天約 2 MB，壓縮後約 350 KB
MAX_SYMBOLS = 60
STORE_KIND = "market_daily"

_STOCK = re.compile(r"^[1-9]\d{3}$")
_ETF = re.compile(r"^00\d{2,4}[A-Z]?$")
_CACHE = TTLCache()
_DAYS: Dict[str, Dict[str, list]] = {}  # 日期 → {代號: [名稱, 市場, 開, 高, 低, 收, 成交股數, 參考價或 None]}
_PACE_LOCK = threading.Lock()
_next_start = 0.0
_progress = {"done": 0, "total": 0}  # 正在補的天數；total＝0 表示沒有在下載


def _num(s: Any) -> Optional[float]:
    try:
        return float(re.sub(r"<[^>]+>|,", "", str(s)).strip())
    except ValueError:
        return None


def _row(code: str, name: str, market: str, o: Any, h: Any, l: Any, c: Any, vol: Any, ref: Optional[float]) -> Optional[list]:
    code = code.strip()
    if not (_STOCK.match(code) or _ETF.match(code)):
        return None
    prices = [_num(x) for x in (o, h, l, c)]
    if None in prices or min(prices) <= 0:  # 當天沒有成交
        return None
    return [name.strip(), market, *prices, _num(vol) or 0, ref]


def parse_twse(payload: Dict[str, Any]) -> Dict[str, list]:
    table = next((t for t in payload.get("tables") or [] if "開盤價" in (t.get("fields") or [])), None)
    if not table:
        return {}
    at = {f: i for i, f in enumerate(table["fields"])}
    out = {}
    for r in table.get("data") or []:
        sign = re.sub(r"<[^>]+>", "", str(r[at["漲跌(+/-)"]])).strip()
        close, diff = _num(r[at["收盤價"]]), _num(r[at["漲跌價差"]])
        ref = None
        if sign != "X" and close is not None and diff is not None:
            ref = round(close - (-diff if sign == "-" else diff), 2)
        row = _row(str(r[at["證券代號"]]), str(r[at["證券名稱"]]), "上市", r[at["開盤價"]], r[at["最高價"]], r[at["最低價"]],
                   r[at["收盤價"]], r[at["成交股數"]], ref)
        if row:
            out[str(r[at["證券代號"]]).strip()] = row
    return out


def parse_tpex(payload: Dict[str, Any]) -> Dict[str, list]:
    table = next((t for t in payload.get("tables") or [] if t.get("data")), None)
    if not table:
        return {}
    at = {str(f).strip(): i for i, f in enumerate(table["fields"])}
    out = {}
    for r in table["data"]:
        close, diff = _num(r[at["收盤"]]), _num(r[at["漲跌"]])  # 除權息日「漲跌」是文字
        ref = round(close - diff, 2) if close is not None and diff is not None else None
        row = _row(str(r[at["代號"]]), str(r[at["名稱"]]), "上櫃", r[at["開盤"]], r[at["最高"]], r[at["最低"]],
                   r[at["收盤"]], r[at["成交股數"]], ref)
        if row:
            out[str(r[at["代號"]]).strip()] = row
    return out


def _pace() -> None:
    """排隊取得起跑時間：先在鎖裡預約，再到鎖外等，多個執行緒也會固定間隔。"""
    global _next_start
    with _PACE_LOCK:
        start = max(time.monotonic(), _next_start)
        _next_start = start + START_GAP_SEC
    time.sleep(max(0.0, start - time.monotonic()))


def _download(d: date) -> Dict[str, list]:
    """一天的全市場資料；休市回 {}。只拿到一邊、檔數太少（還沒出齊）、日期不符或回應看不懂就丟錯誤，不存不完整的資料。"""
    day = f"{d:%Y%m%d}"
    _pace()
    raw = http_json(f"https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?response=json&date={day}&type=ALLBUT0999",
                    timeout=20, headers=GZIP)
    stat = str(raw.get("stat") or "")
    if stat == "OK" and str(raw.get("date")) == day:
        twse = parse_twse(raw)
    elif "沒有符合條件" in stat:
        twse = {}
    else:
        raise RuntimeError(f"證交所回應異常：{stat or '沒有狀態'}（資料日期 {raw.get('date')}）")
    raw = http_json("https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?"
                    f"date={urllib.parse.quote(d.strftime('%Y/%m/%d'), safe='')}&response=json", timeout=30, headers=GZIP)
    if str(raw.get("stat")).lower() != "ok" or str(raw.get("date")) != day or not raw.get("tables"):
        raise RuntimeError(f"櫃買中心回應異常：{raw.get('stat') or '沒有狀態'}（資料日期 {raw.get('date')}）")
    tpex = parse_tpex(raw)
    if not twse and not tpex:
        return {}
    if len(twse) < MIN_ROWS["TWSE"] or len(tpex) < MIN_ROWS["TPEX"]:
        raise RuntimeError(f"{d.isoformat()} 的盤後資料還沒出齊（上市 {len(twse)} 檔、上櫃 {len(tpex)} 檔）")
    return {**twse, **tpex}


def _day(d: date, today: date) -> Dict[str, list]:
    key = d.isoformat()
    if key in _DAYS:
        return _DAYS[key]

    def load() -> Dict[str, list]:
        got = _download(d)
        if not got and d == today:
            raise RuntimeError("今天的盤後資料還沒公布")  # 不能當成休市存起來
        return got
    got = bar_store.daily(STORE_KIND, key, load, max_age=10 * 365 * 86400)  # 過去的日子不會再變
    _DAYS[key] = got
    return got


def progress() -> Dict[str, int]:
    return dict(_progress)


def _fetch_days(dates: List[date], today: date) -> Dict[date, Dict[str, list]]:
    """同時取好幾天；有一天失敗就取消還沒開始的，等進行中的結束後把錯誤丟出去（成功的已存檔，下次不用重抓）。"""
    _progress.update(done=0, total=sum(d.isoformat() not in _DAYS for d in dates))
    out: Dict[date, Dict[str, list]] = {}
    failed: Optional[Tuple[date, Exception]] = None
    pool = ThreadPoolExecutor(max_workers=DOWNLOAD_WORKERS)
    try:
        jobs = {pool.submit(_day, d, today): d for d in dates}
        for job in as_completed(jobs):
            try:
                out[jobs[job]] = job.result()
                _progress["done"] = min(_progress["done"] + 1, _progress["total"])
            except Exception as e:
                failed = (jobs[job], e)
                break
    finally:
        pool.shutdown(wait=True, cancel_futures=True)
        _progress.update(done=0, total=0)
    if failed:
        d, e = failed
        raise RuntimeError(f"{d.isoformat()} 的全市場資料抓取失敗，請稍後再試（已抓好的日子會保留）：{e}") from e
    return out


def _recent_days(now: datetime) -> Tuple[List[Tuple[str, Dict[str, list]]], Optional[str]]:
    """最近 KEEP_DAYS 個交易日（舊到新）與提醒文字。當天抓不到就用前一個交易日；更早的日子抓不到則整個失敗。"""
    today, warning = now.date(), None
    holidays = market_calendar.tw_holidays() or set()
    todo = [d for d in (today - timedelta(days=back) for back in range(MAX_BACK)) if d.weekday() < 5 and d not in holidays]
    got: Dict[date, Dict[str, list]] = {}
    if todo and todo[0] == today:
        todo.pop(0)
        if now.strftime("%H:%M") >= PUBLISH_HM:
            try:
                got[today] = _day(today, today)
            except Exception as e:
                warning = f"今天的盤後資料還拿不到，先用前一個交易日（{e}）"
    while len(got) < KEEP_DAYS and todo:  # 一批抓剛好缺的天數；其中有臨時停市（颱風）的，再往前補
        need = KEEP_DAYS - len(got)
        batch, todo = todo[:need], todo[need:]
        got.update({d: rows for d, rows in _fetch_days(batch, today).items() if rows})
    if len(got) < KEEP_DAYS:
        raise RuntimeError(f"只找到 {len(got)} 個交易日的資料，不足 {KEEP_DAYS} 個，無法判斷型態")
    days = [(d.isoformat(), got[d]) for d in sorted(got)]
    for old in [k for k in _DAYS if k < days[0][0]]:
        _DAYS.pop(old, None)
    bar_store.prune(STORE_KIND, days[0][0])
    return days, warning


def _is_break(prev: list, cur: list) -> bool:
    """cur 那天和前一天的收盤不能直接比（除權息、減資恢復交易）。"""
    return cur[7] is None or abs(cur[7] - prev[5]) > 0.011  # 兩邊都是兩位小數，0.011 只容許捨入誤差


def pattern_list(hits: Dict[str, List[Dict[str, Any]]], stats: Dict[str, Any] = STATS) -> List[Dict[str, Any]]:
    out = []
    for p in candle_patterns.PATTERNS:
        rows = sorted(hits.get(p["id"], []), key=lambda r: -(r.get("turnover") or 0))
        out.append({**{k: p[k] for k in ("id", "name", "bias", "rule", "shape")}, "count": len(rows), "rows": rows,
                    "stats": stats["patterns"].get(p["id"])})
    return out


def screen(days: List[Tuple[str, Dict[str, list]]]) -> Dict[str, Any]:
    """days＝舊到新的連續交易日。只看最後一天有成交的股票；中間有一天沒成交就從那天之後開始算（不把不相鄰的兩根接起來）。"""
    hits: Dict[str, List[Dict[str, Any]]] = {}
    adjusted = 0
    for code, last in days[-1][1].items():
        seq = []
        for d, rows in reversed(days):
            if code not in rows:
                break
            seq.append((d, rows[code]))
        seq.reverse()
        bars = [Bar(d, r[2], r[3], r[4], r[5], r[6]) for d, r in seq]
        breaks = {i for i in range(1, len(seq)) if _is_break(seq[i - 1][1], seq[i][1])}
        if any(i >= len(seq) - 3 for i in breaks):
            adjusted += 1
        ids = candle_patterns.detect(bars, breaks=breaks)
        if not ids:
            continue
        ref = last[7]
        item = {"symbol": code, "name": last[0], "market": last[1], "etf": bool(_ETF.match(code)), "price": last[5],
                "change_pct": round((last[5] / ref - 1) * 100, 2) if ref else None,
                "volume": round(last[6] / 1000), "turnover": round(last[5] * last[6]), "date": days[-1][0]}
        for pid in ids:
            hits.setdefault(pid, []).append(item)
    return {"date": days[-1][0], "universe": len(days[-1][1]), "adjusted": adjusted, "patterns": pattern_list(hits)}


def market_scan(now: Optional[datetime] = None) -> Dict[str, Any]:
    """台股全市場（上市＋上櫃）今天符合各型態的股票。"""
    def load() -> Dict[str, Any]:
        days, warning = _recent_days(now or datetime.now(zone("Asia/Taipei")))
        return {**screen(days), "warning": warning, "stats_note": STATS["note"], "base": STATS["base"],
                "source": "證交所、櫃買中心盤後行情（每個交易日約 14:30 後更新）"}
    waiting = (_CACHE.peek("market") or {}).get("warning")
    return _CACHE.get_or_load("market", load, RETRY_TTL if waiting else RESULT_TTL, on_error="raise")


def scan_symbols(adapter: Any, symbols: List[str]) -> Dict[str, Any]:
    """自選股／持股裡的非台股（美股、港股…）：逐檔用 Yahoo 還權日 K 判斷最後一根已收盤的 K 棒。台股由全市場結果篩選，不在這裡查。"""
    todo = list(dict.fromkeys(s for s in (str(x).strip().upper() for x in symbols) if s and markets.market_of(s) != "TW"))
    skipped, todo = todo[MAX_SYMBOLS:], todo[:MAX_SYMBOLS]

    def one(sym: str) -> Dict[str, Any]:
        try:
            got = adapter.fetch_bars(sym, days=60)
        except Exception as e:
            return {"symbol": sym, "error": str(e)}
        bars = got["bars"]
        if bars and is_partial_session(got["market"], bars[-1].timestamp):
            bars = bars[:-1]
        if len(bars) < 2:
            return {"symbol": sym, "error": "日 K 筆數不足"}
        last, prev = bars[-1], bars[-2]
        return {"symbol": sym, "ids": candle_patterns.detect(bars), "price": last.close, "date": last.timestamp,
                "change_pct": round((last.close / prev.close - 1) * 100, 2) if prev.close else None,
                "volume": last.volume, "turnover": round(last.close * last.volume), "market": markets.info(got["market"])["name"]}
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(one, todo))
    hits: Dict[str, List[Dict[str, Any]]] = {}
    for r in rows:
        for pid in r.pop("ids", []):
            hits.setdefault(pid, []).append(r)
    return {"hits": hits, "scanned": sum(1 for r in rows if "error" not in r),
            "errors": [r for r in rows if "error" in r], "skipped": len(skipped)}
