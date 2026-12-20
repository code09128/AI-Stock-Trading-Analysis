"""型態選股（src/technical/candle_patterns.py）歷史統計；結果寫進 src/technical/pattern_stats.py 給畫面顯示（需要連網；不寫入 data/）。

用法：python tools/backtest_candle_patterns.py
做法：台股、美股各取現在市值前 100 大、近 10 年還權日 K，分開統計。型態在收盤出現，隔天開盤買進，持有 5／10／20 根後收盤計算；
      和「任何一天都這樣做」（base）比較。
限制：不含手續費、稅、滑價；樣本是「現在」的大型股（當年已下市或變小的不在內，上漲比例會偏高）；
      同一天常有很多檔一起出現，彼此不獨立，實際有效樣本比次數少；過去統計不保證未來。
"""

import json
import statistics
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.market.data_adapter import DualMarketDataAdapter  # noqa: E402
from src.market.market_board import top_market_cap  # noqa: E402
from src.market.pattern_screener_us import _universe  # noqa: E402
from src.technical.candle_patterns import PATTERNS, detect  # noqa: E402

TOP = 100
HORIZONS = (5, 10, 20)


def forward(bars, i, h):
    if i + h >= len(bars) or not bars[i + 1].open:
        return None
    return bars[i + h].close / bars[i + 1].open - 1


def run(symbol):
    bars = DualMarketDataAdapter(timeout=20)._fetch_from_yahoo(symbol, days=2600)
    out = {"base": {h: [] for h in HORIZONS}, **{p["id"]: {h: [] for h in HORIZONS} for p in PATTERNS}}
    for i in range(10, len(bars)):
        keys = ["base", *detect(bars[i - 13 if i >= 13 else 0:i + 1])]
        for h in HORIZONS:
            r = forward(bars, i, h)
            if r is not None:
                for k in keys:
                    out[k][h].append(r)
    return out


def summary(xs):
    return {"n": len(xs), "up_pct": round(sum(x > 0 for x in xs) / len(xs) * 100, 1), "avg_pct": round(statistics.mean(xs) * 100, 2)} if xs else {"n": 0}


def market_stats(codes, label):
    rows, failed = [], []

    def one(code):
        try:
            return run(code)
        except Exception as e:  # 單檔失敗不中斷，但要列出來
            failed.append(f"{code}（{e}）")
            return None
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = [r for r in pool.map(one, codes) if r]
    print(f"{len(rows)} 檔完成；失敗 {failed or '無'}")
    merged = {k: {str(h): summary([x for r in rows for x in r[k][h]]) for h in HORIZONS} for k in ["base", *[p["id"] for p in PATTERNS]]}
    for k, v in merged.items():
        print(f"{k:>17}", "  ".join(f"{h}根 n={x['n']:>6} 漲{x.get('up_pct')}% 均{x.get('avg_pct')}%" for h, x in v.items()))
    note = (f"統計範圍：目前市值前 {TOP} 大的{label}（{len(rows)} 檔）、近 10 年日 K，{datetime.now():%Y-%m-%d} 計算。"
            "型態收盤出現、隔天開盤買進，持有 N 個交易日；不含手續費與稅。樣本是現在的大型股，上漲比例會偏高；過去統計不代表未來。")
    base = merged.pop("base")
    return {"note": note, "base": base, "patterns": merged}


def main():
    tw = market_stats([f"{r['code']}.TW" for r in top_market_cap(TOP)["rows"]], "上市股票")
    us = market_stats([s for s, _ in _universe()[:TOP]], "美股")
    (ROOT / "src" / "technical" / "pattern_stats.py").write_text(
        '"""型態歷史統計，由 tools/backtest_candle_patterns.py 產生，不要手改。up_pct＝上漲比例、avg_pct＝平均報酬（%）、n＝次數。"""\n\n'
        f"STATS = {json.dumps(tw, ensure_ascii=False, indent=4)}\n\nSTATS_US = {json.dumps(us, ensure_ascii=False, indent=4)}\n", encoding="utf-8")


if __name__ == "__main__":
    main()
