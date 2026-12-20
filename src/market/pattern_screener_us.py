"""
型態選股的美股部分 (pattern_screener_us.py)：市值前 TOP 大的美股普通股，找出最近一個收盤日符合 K 棒型態的股票。

- 美股沒有「一次給全市場」的免費盤後資料，只能逐檔查，所以只掃大型股：清單用 Nasdaq 官網的股票篩選器（一次給全部
  約 7,000 檔與市值，一週更新一次），日 K 用 Yahoo（每檔一次請求，同時 WORKERS 檔，留連線給其他頁面）。
- 原始日 K 存在 data/market_daily_us/<日期>.json，同一個收盤日只下載一次；型態每次重算，改規則不用重抓。
- 用還權日 K 判斷，除權息與拆股不會誤判成型態。特別股、公司債、權證與 ETF 不列。
限制：Nasdaq 篩選器沒有公開文件，改版就拿不到新清單（會沿用存好的舊清單）；臨時休市不在假日表裡時，會顯示提醒並用前一個收盤日。
"""

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from src.market import bar_store, market_calendar
from src.market.bar import Bar
from src.market.cache import TTLCache
from src.market.data_adapter import DualMarketDataAdapter, rows_to_bars
from src.market.net import http_json
from src.market.pattern_screener import RESULT_TTL, RETRY_TTL, pattern_list
from src.market.tz import zone
from src.technical import candle_patterns
from src.technical.pattern_stats import STATS_US

TOP = 500
WORKERS = 3
READY_HM = "16:30"  # 美東時間；收盤後留半小時讓 Yahoo 的日 K 定下來
KEEP_ROWS = 16  # 前 10 根平均實體＋最長的型態 4 根，多留 2 根給「退回前一個收盤日」用
MAX_FAILED = 0.1  # 查不到的超過這個比例就整次失敗，不拿殘缺的結果當成全部
MIN_READY = 0.8  # 當天有完整日 K 的檔數低於這個比例＝還沒出齊
LIST_URL = "https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25&download=true"
LIST_HEADERS = {"Accept": "application/json, text/plain, */*", "Accept-Encoding": "gzip"}  # 沒帶 Accept 會一直不回應
STORE_KIND = "market_daily_us"

_SYMBOL = re.compile(r"^[A-Z]{1,5}(/[A-Z])?$")
_NOT_COMMON = re.compile(r"Preferred Stock|\bNotes\b|\bWarrants?\b|\bRights?\b|\bDebentures?\b|\d%", re.I)
_NAME_TAIL = re.compile(r"\s+(Class [A-Z] |Sponsored )?(Common|Capital|Ordinary|American Depositary|Depositary)\b.*$", re.I)
_CACHE = TTLCache()
_progress = {"done": 0, "total": 0}


def parse_universe(payload: Dict[str, Any]) -> List[List[str]]:
    """Nasdaq 篩選器 → 市值由大到小的 [[Yahoo 代號, 名稱]]，只留普通股（含 ADR）前 TOP 檔。"""
    rows = []
    for r in (payload.get("data") or {}).get("rows") or []:
        sym, name = str(r.get("symbol") or "").strip(), str(r.get("name") or "").strip()
        try:
            cap = float(r.get("marketCap") or 0)
        except ValueError:
            continue
        if cap > 0 and _SYMBOL.match(sym) and not _NOT_COMMON.search(name):
            rows.append((cap, sym.replace("/", "-"), _NAME_TAIL.sub("", name)))
    if len(rows) < TOP:
        raise RuntimeError(f"美股清單只有 {len(rows)} 檔，來源可能改版")
    rows.sort(key=lambda x: -x[0])
    return [[sym, name] for _, sym, name in rows[:TOP]]


def _universe() -> List[List[str]]:
    return bar_store.daily("us_universe", f"top{TOP}", lambda: parse_universe(http_json(LIST_URL, timeout=20, headers=LIST_HEADERS)),
                           max_age=7 * 86400)


def _prev_session(d: date) -> date:
    d -= timedelta(days=1)
    while not market_calendar.trading_day("US", d)[0]:
        d -= timedelta(days=1)
    return d


def last_session(now: datetime) -> date:
    """最近一個已收盤的美股交易日。"""
    ny = now.astimezone(zone("America/New_York"))
    if ny.strftime("%H:%M") >= READY_HM and market_calendar.trading_day("US", ny.date())[0]:
        return ny.date()
    return _prev_session(ny.date())


def progress() -> Dict[str, int]:
    return dict(_progress)


def _ready(stocks: Dict[str, list], day: str) -> bool:
    """開盤＝收盤的多半是 Yahoo 還沒給開盤價（先用成交價補），不算完整。"""
    ok = sum(1 for _, rows in stocks.values() if any(r[0] == day and r[1] != r[4] for r in rows))
    return ok >= len(stocks) * MIN_READY


def _download(day: str) -> Dict[str, Any]:
    """{"stocks": {代號: [名稱, 日 K 列]}, "failed": [代號]}；日 K 只留到 day 為止（盤中那根不要）。"""
    universe = _universe()
    adapter = DualMarketDataAdapter(timeout=10)
    _progress.update(done=0, total=len(universe))

    def one(item: List[str]) -> Optional[List[list]]:
        for _ in range(2):  # 偶發逾時重試一次
            try:
                rows = [r for r in adapter._load_yahoo_raw(item[0], "1mo")["rows"] if r[0] <= day]
                return rows[-KEEP_ROWS:]
            except Exception:
                continue
        return None
    stocks, failed = {}, []
    pool = ThreadPoolExecutor(max_workers=WORKERS)
    try:
        for (sym, name), rows in zip(universe, pool.map(one, universe)):
            _progress["done"] += 1
            if rows:
                stocks[sym] = [name, rows]
                continue
            failed.append(sym)
            if len(failed) > len(universe) * MAX_FAILED:
                raise RuntimeError(f"美股日 K 有 {len(failed)} 檔以上抓不到，請稍後再試")
    finally:
        pool.shutdown(wait=True, cancel_futures=True)
        _progress.update(done=0, total=0)
    return {"stocks": stocks, "failed": failed}


def screen(stocks: Dict[str, list], day: str) -> Dict[str, Any]:
    """只看 day 那天有成交的股票。"""
    hits: Dict[str, List[Dict[str, Any]]] = {}
    universe = 0
    for sym, (name, rows) in stocks.items():
        bars: List[Bar] = rows_to_bars([r for r in rows if r[0] <= day])
        if len(bars) < 2 or bars[-1].timestamp != day:
            continue
        universe += 1
        last, prev = bars[-1], bars[-2]
        item = {"symbol": sym, "name": name, "market": "美股", "etf": False, "price": last.close, "date": day,
                "change_pct": round((last.close / prev.close - 1) * 100, 2) if prev.close else None,
                "volume": last.volume, "turnover": round(last.close * last.volume)}
        for pid in candle_patterns.detect(bars):
            hits.setdefault(pid, []).append(item)
    return {"date": day, "universe": universe, "patterns": pattern_list(hits, STATS_US)}


def market_scan(now: Optional[datetime] = None) -> Dict[str, Any]:
    """美股市值前 TOP 大，最近一個收盤日符合各型態的股票。"""
    def load() -> Dict[str, Any]:
        session = last_session(now or datetime.now(zone("America/New_York")))
        day, fresh = session.isoformat(), {}

        def fetch() -> Dict[str, Any]:
            fresh.update(_download(day))
            if not _ready(fresh["stocks"], day):
                raise RuntimeError("日 K 還沒出齊")  # 不存檔，稍後再抓
            return dict(fresh)
        warning = None
        try:
            got = bar_store.daily(STORE_KIND, day, fetch, max_age=10 * 365 * 86400)
            bar_store.prune(STORE_KIND, day)
        except Exception:
            if not fresh:
                raise
            got, day = fresh, _prev_session(session).isoformat()
            warning = f"{session.isoformat()} 的美股日 K 還沒出齊，先用前一個交易日"
        return {**screen(got["stocks"], day), "warning": warning, "failed": got["failed"], "adjusted": 0,
                "stats_note": STATS_US["note"], "base": STATS_US["base"],
                "source": f"Nasdaq 股票清單（市值前 {TOP} 大普通股與 ADR，每週更新）、Yahoo 還權日 K（美股收盤約半小時後更新）"}
    waiting = (_CACHE.peek("us") or {}).get("warning")
    return _CACHE.get_or_load("us", load, RETRY_TTL * 10 if waiting else RESULT_TTL, on_error="raise")
