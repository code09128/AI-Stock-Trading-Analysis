"""反轉型態：雙頂／雙底、頭肩頂／頭肩底、上升楔形／下降楔形。只用歷史 K 棒與頭底計算，離線、不連網。

頭底由 kline_rules 以「前後各 PATTERN_SPAN 根」找出（比訊號用的 3 根寬，型態才不會被小波動洗成一堆），
頭和底一定交替出現。型態只認連續的頭底：
- 雙頂：頭、底、頭，兩個頭高度相差 SIMILAR 以內，中間的底至少低 MIN_DEPTH；頸線＝中間那個底（水平）。
  型態前面要有一段上漲（雙頂前一個底低於頸線）。雙底是鏡像。
- 頭肩頂：頭、底、頭、底、頭，中間的頭比兩肩高 HEAD_ABOVE 以上、兩肩相差 SHOULDER_SIMILAR 以內；
  頸線＝兩個底的連線（可以斜）。前面要有一段上漲。頭肩底是鏡像。
- 上升楔形：連續 5 個頭底，頭一個比一個高、底一個比一個高，下緣比上緣陡，越收越窄（結尾寬度 ≤ 開頭的 WEDGE_NARROW）。
  看空，收盤跌破下緣才確認。下降楔形是鏡像（看多，收盤突破上緣才確認）。

確認只看收盤，而且要等最後一個頭底確認（後面 PATTERN_SPAN 根走完）之後才開始算，不偷看未來：
- 收盤跌破（看多型態是突破）頸線／楔形邊線＝確認（status='confirmed'），雙頂與頭肩另附「理論目標」（等幅測量）。
- 確認前收盤先越過型態的另一端（雙頂的高點、頭肩的頭、楔形的另一條邊線）＝失效，不列出。
- 最後一個頭底之後 BREAK_WITHIN 根內都沒突破＝過期，不列出；還在期限內＝形成中（status='forming'）。

限制：參數是本系統自訂的預設值，不是公開標準；型態辨識本來就主觀，同一段走勢不同人會畫出不同的線。
連續兩個同類頭底只留較極端的那個，所以最後一個頭被更高（低）的新頭取代時，形成中的型態可能改變或消失。
型態只是線索，不是預測；歷史統計見 tools/backtest_kline_rules.py。
"""

from typing import Any, Callable, Dict, List, Optional, Set

from src.market.bar import Bar

PATTERN_SPAN = 5
SIMILAR = 0.03
MIN_DEPTH = 0.03
SHOULDER_SIMILAR = 0.05
HEAD_ABOVE = 0.02
MAX_WIDTH = 120  # 型態第一個到最後一個頭底最多幾根
BREAK_WITHIN = 30  # 最後一個頭底確認後幾根內要突破，不然算過期
WEDGE_MIN_WIDTH = 15
WEDGE_NARROW = 0.75

NAMES = {
    "double_top": "雙頂（M 頭）",
    "double_bottom": "雙底（W 底）",
    "head_shoulders_top": "頭肩頂",
    "head_shoulders_bottom": "頭肩底",
    "rising_wedge": "上升楔形",
    "falling_wedge": "下降楔形",
}


def _f(x: float) -> str:
    """說明文字裡的價格：最多兩位小數（斜線上的價格是算出來的，不然會出現 26.2933 這種數字）。"""
    return f"{round(x, 2):g}"


def _pt(bars: List[Bar], i: int, price: float) -> Dict[str, Any]:
    return {"index": i, "date": bars[i].timestamp, "price": round(price, 4)}


def _line(p1: Dict[str, Any], p2: Dict[str, Any]) -> Callable[[int], float]:
    """通過兩個頭底的直線，回傳「第 i 根時的價格」。"""
    if p2["index"] == p1["index"]:
        return lambda i: p1["price"]
    slope = (p2["price"] - p1["price"]) / (p2["index"] - p1["index"])
    return lambda i: p1["price"] + slope * (i - p1["index"])


def _resolve(bars: List[Bar], start: int, bias: str, neck: Callable[[int], float],
             invalid: Callable[[int], float]) -> Dict[str, Any]:
    """從 start 根開始逐根看收盤：先突破頸線＝confirmed，先越過另一端＝failed，超過期限＝expired，都沒有＝forming。"""
    n = len(bars)
    for i in range(start, n):
        if i - start > BREAK_WITHIN:
            return {"status": "expired", "at": i}
        c = bars[i].close
        if (c < neck(i)) if bias == "bear" else (c > neck(i)):
            return {"status": "confirmed", "at": i}
        if (c > invalid(i)) if bias == "bear" else (c < invalid(i)):
            return {"status": "failed", "at": i}
    return {"status": "forming", "at": None}


def _similar(a: float, b: float, tol: float) -> bool:
    return abs(a - b) / max(abs(a), abs(b), 1e-9) <= tol


def _double(bars, piv, k) -> Optional[Dict[str, Any]]:
    """piv[k-2..k]＝頭底頭（雙頂）或底頭底（雙底）；piv[k-3] 用來確認前面有一段趨勢。"""
    if k < 3:
        return None
    a, m, b, before = piv[k - 2], piv[k - 1], piv[k], piv[k - 3]
    top = a["kind"] == "high"
    if b["index"] - a["index"] > MAX_WIDTH or not _similar(a["price"], b["price"], SIMILAR):
        return None
    edge = max(a["price"], b["price"]) if top else min(a["price"], b["price"])
    ref = min(a["price"], b["price"]) if top else max(a["price"], b["price"])
    depth = (ref - m["price"]) / ref if top else (m["price"] - ref) / ref
    if depth < MIN_DEPTH:
        return None
    if (before["price"] >= m["price"]) if top else (before["price"] <= m["price"]):
        return None  # 前面沒有先漲（跌）上來，不算頂（底）
    neck_price = m["price"]
    return {
        "type": "double_top" if top else "double_bottom", "bias": "bear" if top else "bull",
        "pivots": [a, m, b], "neck": lambda i: neck_price, "neck_from": m, "invalid": lambda i: edge,
        "target": (2 * neck_price - edge), "edge": edge,
        "desc": (f"兩個{'頭' if top else '底'} {_f(a['price'])}／{_f(b['price'])} 高度相近，"
                 f"中間的{'底' if top else '頭'} {_f(neck_price)} 是頸線"),
    }


def _head_shoulders(bars, piv, k) -> Optional[Dict[str, Any]]:
    """piv[k-4..k]＝頭底頭底頭（頭肩頂）或底頭底頭底（頭肩底）。"""
    if k < 5:
        return None
    ls, n1, hd, n2, rs, before = piv[k - 4], piv[k - 3], piv[k - 2], piv[k - 1], piv[k], piv[k - 5]
    top = hd["kind"] == "high"
    if rs["index"] - ls["index"] > MAX_WIDTH or not _similar(ls["price"], rs["price"], SHOULDER_SIMILAR):
        return None
    sh = max(ls["price"], rs["price"]) if top else min(ls["price"], rs["price"])
    if (hd["price"] < sh * (1 + HEAD_ABOVE)) if top else (hd["price"] > sh * (1 - HEAD_ABOVE)):
        return None
    neck = _line(n1, n2)
    if (before["price"] >= min(n1["price"], n2["price"])) if top else (before["price"] <= max(n1["price"], n2["price"])):
        return None
    head_gap = hd["price"] - neck(hd["index"])
    return {
        "type": "head_shoulders_top" if top else "head_shoulders_bottom", "bias": "bear" if top else "bull",
        "pivots": [ls, n1, hd, n2, rs], "neck": neck, "neck_from": n1, "invalid": lambda i: hd["price"],
        "target_gap": head_gap, "edge": hd["price"],
        "desc": (f"左肩 {_f(ls['price'])}、頭 {_f(hd['price'])}、右肩 {_f(rs['price'])}，"
                 f"頸線連接 {_f(n1['price'])} 與 {_f(n2['price'])}"),
    }


def _wedge(bars, piv, k) -> Optional[Dict[str, Any]]:
    """piv[k-4..k] 連續 5 個頭底，上緣＝第一個到最後一個頭的連線，下緣＝第一個到最後一個底的連線。"""
    if k < 4:
        return None
    win = piv[k - 4:k + 1]
    if win[-1]["index"] - win[0]["index"] > MAX_WIDTH or win[-1]["index"] - win[0]["index"] < WEDGE_MIN_WIDTH:
        return None
    highs = [p for p in win if p["kind"] == "high"]
    lows = [p for p in win if p["kind"] == "low"]
    rising = all(y["price"] > x["price"] for x, y in zip(highs, highs[1:])) and \
        all(y["price"] > x["price"] for x, y in zip(lows, lows[1:]))
    falling = all(y["price"] < x["price"] for x, y in zip(highs, highs[1:])) and \
        all(y["price"] < x["price"] for x, y in zip(lows, lows[1:]))
    if not (rising or falling):
        return None
    upper, lower = _line(highs[0], highs[-1]), _line(lows[0], lows[-1])
    i0, i1 = win[0]["index"], win[-1]["index"]
    w0, w1 = upper(i0) - lower(i0), upper(i1) - lower(i1)
    if w0 <= 0 or w1 <= 0 or w1 > w0 * WEDGE_NARROW:
        return None  # 沒有收斂（平行通道或發散）不算楔形
    if rising:
        return {"type": "rising_wedge", "bias": "bear", "pivots": win, "neck": lower, "neck_from": lows[0],
                "invalid": upper, "other": upper, "other_from": highs[0], "edge": None,
                "desc": "頭底都越墊越高，但下緣比上緣陡、越收越窄（漲勢變弱）"}
    return {"type": "falling_wedge", "bias": "bull", "pivots": win, "neck": upper, "neck_from": highs[0],
            "invalid": lower, "other": lower, "other_from": lows[0], "edge": None,
            "desc": "頭底都越來越低，但上緣比下緣陡、越收越窄（跌勢變弱）"}


def detect(bars: List[Bar], pivots: List[Dict[str, Any]], last_provisional: bool = False) -> List[Dict[str, Any]]:
    """回傳型態清單（依完成時間排序）。每筆：type, name, bias('bull'|'bear'), status('confirmed'|'forming'),
    points（構成型態的頭底）, lines（role＝neckline／upper／lower，from／to 兩端）, break（確認那根）, target, reason, confirmed。
    pivots 要是 kline_rules 用 PATTERN_SPAN 找出、頭底交替的清單。"""
    found: List[Dict[str, Any]] = []
    used: Set[int] = set()
    # 優先順序：頭肩 > 雙頂底 > 楔形；同一個頭底只歸給一個型態
    for finder in (_head_shoulders, _double, _wedge):
        for k in range(len(pivots)):
            cand = finder(bars, pivots, k)
            if not cand or any(p["index"] in used for p in cand["pivots"]):
                continue
            last = cand["pivots"][-1]["index"]
            res = _resolve(bars, last + PATTERN_SPAN, cand["bias"], cand["neck"], cand["invalid"])
            if res["status"] not in ("confirmed", "forming"):
                continue
            used.update(p["index"] for p in cand["pivots"])
            found.append(_finish(bars, cand, res, last_provisional))
    found.sort(key=lambda p: p["end_index"])
    for p in found:
        del p["end_index"]
    return found


def _finish(bars, cand, res, last_provisional) -> Dict[str, Any]:
    n = len(bars)
    bear = cand["bias"] == "bear"
    at = res["at"]
    end = at if at is not None else n - 1
    neck = cand["neck"]
    lines = [{"role": "neckline" if cand["type"] not in ("rising_wedge", "falling_wedge") else ("lower" if bear else "upper"),
              "from": _pt(bars, cand["neck_from"]["index"], neck(cand["neck_from"]["index"])),
              "to": _pt(bars, end, neck(end))}]
    if "other" in cand:  # 楔形的另一條邊線（確認前收盤越過它＝失效）
        other = cand["other"]
        lines.append({"role": "upper" if bear else "lower",
                      "from": _pt(bars, cand["other_from"]["index"], other(cand["other_from"]["index"])),
                      "to": _pt(bars, end, other(end))})
    target = None
    if at is not None:
        if "target" in cand:
            target = cand["target"]
        elif "target_gap" in cand:
            target = neck(at) - cand["target_gap"]
    name = NAMES[cand["type"]]
    line_word = "頸線" if lines[0]["role"] == "neckline" else ("下緣" if bear else "上緣")
    if at is not None:
        c = bars[at].close
        reason = (f"{name}：{cand['desc']}；收盤 {_f(c)} {'跌破' if bear else '突破'}{line_word} {_f(neck(at))}＝確認"
                  + (f"，等幅測量的理論目標約 {_f(target)}（參考用，常常不會到）" if target is not None else ""))
    else:
        reason = (f"{name}（形成中）：{cand['desc']}；目前{line_word}約 {_f(neck(n - 1))}，"
                  f"收盤{'跌破' if bear else '突破'}才算確認")
        if cand.get("edge") is not None:
            reason += f"；收盤{'站上' if bear else '跌破'} {_f(cand['edge'])} 型態就失效"
    provisional = last_provisional and (at == n - 1 or any(not p.get("confirmed", True) for p in cand["pivots"]))
    return {
        "type": cand["type"], "name": name, "bias": cand["bias"], "status": res["status"],
        "points": [_pt(bars, p["index"], p["price"]) for p in cand["pivots"]],
        "lines": lines,
        "break": _pt(bars, at, bars[at].close) if at is not None else None,
        "target": round(target, 4) if target is not None else None,
        "reason": reason,
        "confirmed": not provisional,
        "end_index": end,
    }


def clip(patterns: List[Dict[str, Any]], bars: List[Bar], first_date: str) -> List[Dict[str, Any]]:
    """給 API 用：只留結束在畫面範圍內的型態；畫面開始前的點拿掉，線的起點移到畫面第一根（沿著同一條線），並去掉 index。"""
    if not first_date:
        return []
    fi = next((i for i, b in enumerate(bars) if b.timestamp >= first_date), None)
    if fi is None:
        return []
    out = []
    for p in patterns:
        end = p["break"]["date"] if p["break"] else bars[-1].timestamp
        if end < first_date:
            continue
        lines = []
        for ln in p["lines"]:
            a, b = ln["from"], ln["to"]
            if a["index"] < fi:
                if b["index"] < fi:
                    continue
                price = a["price"] + (b["price"] - a["price"]) * (fi - a["index"]) / max(b["index"] - a["index"], 1)
                a = _pt(bars, fi, price)
            lines.append({"role": ln["role"], "from": _strip(a), "to": _strip(b)})
        out.append({**p, "points": [_strip(x) for x in p["points"] if x["index"] >= fi], "lines": lines,
                    "break": _strip(p["break"]) if p["break"] else None})
    return out


def _strip(pt: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in pt.items() if k != "index"}
