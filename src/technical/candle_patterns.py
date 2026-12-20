"""
K 棒型態 (candle_patterns.py)：10 種「看最近 1～4 根 K 棒」的型態，型態選股頁用。

坊間同名型態沒有統一的數字定義，各家看盤軟體的門檻都不同，所以這裡把規則寫成固定數字（RULES 的文字會原樣顯示在畫面上），
數量和其他軟體不一樣是正常的。偏空型態是偏多型態的鏡像，用同一份判斷：把價格取負號、高低對調後再判一次。
- 大實體：實體占當天高低全長 BIG_BODY_OF_RANGE 以上，而且實體至少是開盤價的 MIN_BODY_PCT（排除幾乎沒有波動的標的）
- 長紅／長黑：大實體，而且是前 10 根平均實體的 LONG_BODY_RATIO 倍以上（倍數和 K 線收盤規則共用）
限制：只看形狀，不看之前是漲勢或跌勢，也不看成交量；型態出現不代表之後會照方向走（歷史統計見 pattern_stats.py）。
除權息、減資恢復交易那天的價格和前一天不能直接比：呼叫端把那幾根的位置放進 breaks，跨過那天的型態一律不判。
"""

from typing import Any, Collection, Dict, List

from src.market.bar import Bar
from src.technical.kline_rules import LONG_BODY_RATIO

BIG_BODY_OF_RANGE = 0.75
MIN_BODY_PCT = 0.01
SMALL_BODY_RATIO = 0.3  # 孤島晨星／夜星中間那根：實體不超過第一根實體的 3 成
AVG_BARS = 10
MIN_AVG_BARS = 5  # 剛上市不足 10 根時，至少要有 5 根才判斷長紅／長黑

_BIG = f"大實體＝實體占當天高低全長 {BIG_BODY_OF_RANGE:.0%} 以上、且至少是開盤價的 {MIN_BODY_PCT:.0%}"

# span＝型態用到幾根 K 棒；mirror 相同的兩種互為鏡像
PATTERNS: List[Dict[str, Any]] = [
    {"id": "long_red", "name": "長紅", "bias": "bull", "span": 1, "shape": "long",
     "rule": f"今天是紅 K 大實體，而且實體是前 {AVG_BARS} 根平均實體的 {LONG_BODY_RATIO:g} 倍以上。{_BIG}。"},
    {"id": "bull_engulf", "name": "多頭吞噬", "bias": "bull", "span": 2, "shape": "engulf",
     "rule": f"昨天黑 K、今天紅 K，兩根都是大實體；今天開盤不高於昨收、收盤高於昨開，實體整個包住昨天的實體。{_BIG}。"},
    {"id": "morning_star", "name": "孤島晨星", "bias": "bull", "span": 3, "shape": "star",
     "rule": f"第一根黑 K 大實體；第二根實體不超過第一根的 {SMALL_BODY_RATIO:.0%}，最高價低於第一根最低價；"
             f"第三根紅 K 大實體，最低價高於第二根最高價。兩邊都要留下缺口。{_BIG}。"},
    {"id": "red_eats_three", "name": "一紅吃三黑", "bias": "bull", "span": 4, "shape": "three",
     "rule": f"連三根黑 K 之後，今天紅 K 大實體，開盤不高於三根的最低收盤、收盤高於三根的最高開盤，一根包住前三根的實體。{_BIG}。"},
    {"id": "inside_up", "name": "內困三日翻紅", "bias": "bull", "span": 3, "shape": "inside",
     "rule": f"第一根黑 K 大實體；第二根紅 K，高低點都在第一根範圍內；第三根紅 K 大實體，收盤高於第一根開盤。{_BIG}。"},
    {"id": "long_black", "name": "長黑", "bias": "bear", "span": 1, "shape": "long",
     "rule": f"今天是黑 K 大實體，而且實體是前 {AVG_BARS} 根平均實體的 {LONG_BODY_RATIO:g} 倍以上。{_BIG}。"},
    {"id": "bear_engulf", "name": "空頭吞噬", "bias": "bear", "span": 2, "shape": "engulf",
     "rule": f"昨天紅 K、今天黑 K，兩根都是大實體；今天開盤不低於昨收、收盤低於昨開，實體整個包住昨天的實體。{_BIG}。"},
    {"id": "evening_star", "name": "孤島夜星", "bias": "bear", "span": 3, "shape": "star",
     "rule": f"第一根紅 K 大實體；第二根實體不超過第一根的 {SMALL_BODY_RATIO:.0%}，最低價高於第一根最高價；"
             f"第三根黑 K 大實體，最高價低於第二根最低價。兩邊都要留下缺口。{_BIG}。"},
    {"id": "black_eats_three", "name": "一黑吃三紅", "bias": "bear", "span": 4, "shape": "three",
     "rule": f"連三根紅 K 之後，今天黑 K 大實體，開盤不低於三根的最高收盤、收盤低於三根的最低開盤，一根包住前三根的實體。{_BIG}。"},
    {"id": "inside_down", "name": "內困三日翻黑", "bias": "bear", "span": 3, "shape": "inside",
     "rule": f"第一根紅 K 大實體；第二根黑 K，高低點都在第一根範圍內；第三根黑 K 大實體，收盤低於第一根開盤。{_BIG}。"},
]


def _body(b: Bar) -> float:
    return abs(b.close - b.open)


def _big(b: Bar) -> bool:
    body, span = _body(b), b.high - b.low
    return body > 0 and body >= span * BIG_BODY_OF_RANGE and body >= abs(b.open) * MIN_BODY_PCT


def _flip(b: Bar) -> Bar:
    """上下顛倒：紅變黑、高變低，偏空型態就變成對應的偏多型態。"""
    return Bar(b.timestamp, -b.open, -b.low, -b.high, -b.close, b.volume)


def _bull(shape: str, w: List[Bar], avg_body: float) -> bool:
    """w＝型態用到的那幾根（最後一根是今天）。"""
    t = w[-1]
    if not (t.close > t.open and _big(t)):  # 五種偏多型態的最後一根都是紅 K 大實體
        return False
    if shape == "long":
        return avg_body > 0 and _body(t) >= avg_body * LONG_BODY_RATIO
    if shape == "three":
        prev = w[:3]
        return all(b.close < b.open for b in prev) and t.open <= min(b.close for b in prev) and t.close > max(b.open for b in prev)
    first = w[0]
    if not (first.close < first.open and _big(first)):  # 其他三種的第一根都是黑 K 大實體
        return False
    if shape == "engulf":
        return t.open <= first.close and t.close > first.open
    mid = w[1]
    if shape == "star":
        return _body(mid) <= _body(first) * SMALL_BODY_RATIO and mid.high < first.low and mid.high < t.low
    return mid.close > mid.open and mid.high <= first.high and mid.low >= first.low and t.close > first.open  # inside


def detect(bars: List[Bar], i: int = -1, breaks: Collection[int] = ()) -> List[str]:
    """第 i 根收盤時符合的型態 id。breaks＝和前一根不能直接比價的位置（除權息、減資恢復交易）。"""
    if i < 0:
        i += len(bars)
    if i < 0 or i >= len(bars):
        return []
    prev = [_body(b) for b in bars[max(0, i - AVG_BARS):i]]
    avg = sum(prev) / len(prev) if len(prev) >= MIN_AVG_BARS else 0
    out = []
    for p in PATTERNS:
        start = i - p["span"] + 1
        if start < 0 or any(start < k <= i for k in breaks):
            continue
        window = bars[start:i + 1]
        if _bull(p["shape"], window if p["bias"] == "bull" else [_flip(b) for b in window], avg):
            out.append(p["id"])
    return out
