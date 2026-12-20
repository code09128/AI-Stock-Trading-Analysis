"""K 棒型態與型態選股：規則邊界、鏡像、除權息排除、資料解析、交易日連續。全部離線。"""

import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path
from unittest import mock

from src.market import bar_store, pattern_screener as ps, pattern_screener_us as us
from src.market.bar import Bar
from src.server import api_server, jobs
from src.technical import candle_patterns as cp
from src.technical.pattern_stats import STATS


def bars(*ohlc, warm=10):
    """前面補 warm 根小實體（0.5），後面接指定的 (開, 高, 低, 收)。"""
    rows = [(100, 101, 99, 100.5)] * warm + list(ohlc)
    return [Bar(f"d{i}", *map(float, r), 1000) for i, r in enumerate(rows)]


def mirror(bs):
    return [Bar(b.timestamp, 200 - b.open, 200 - b.low, 200 - b.high, 200 - b.close, b.volume) for b in bs]


CASES = {
    "long_red": ("long_black", [(100, 103, 100, 103)]),
    "bull_engulf": ("bear_engulf", [(102, 102.2, 98.9, 99), (98.5, 103.2, 98.4, 103)]),
    "morning_star": ("evening_star", [(105, 105.2, 99.8, 100), (97, 98, 96, 97.5), (99, 104.2, 98.9, 104)]),
    "red_eats_three": ("black_eats_three", [(103, 103.2, 101.5, 102), (102, 102.2, 100.5, 101), (101, 101.2, 99.5, 100), (99.8, 104.2, 99.7, 104)]),
    "inside_up": ("inside_down", [(105, 105.2, 99.8, 100), (101, 103.2, 100.9, 103), (102.5, 106.2, 102.4, 106)]),
}


class RuleTests(unittest.TestCase):
    def test_each_pattern_and_its_mirror(self):
        for bull, (bear, tail) in CASES.items():
            with self.subTest(bull):
                got = cp.detect(bars(*tail))
                self.assertIn(bull, got)
                self.assertNotIn(bear, got)
                flipped = cp.detect(mirror(bars(*tail)))
                self.assertIn(bear, flipped)
                self.assertNotIn(bull, flipped)

    def test_every_pattern_has_a_case_and_stats(self):
        ids = {p["id"] for p in cp.PATTERNS}
        self.assertEqual(ids, set(CASES) | {v[0] for v in CASES.values()})
        self.assertEqual(ids, set(STATS["patterns"]))

    def test_near_misses(self):
        self.assertEqual(cp.detect(bars((100, 100.9, 100, 100.9))), [])  # 實體不到 1%
        self.assertNotIn("long_red", cp.detect(bars((100, 106, 100, 103))))  # 上影線太長，實體只占一半
        self.assertNotIn("bull_engulf", cp.detect(bars((102, 102.2, 98.9, 99), (99.2, 103.2, 99.1, 103))))  # 開盤高於昨收
        self.assertNotIn("morning_star", cp.detect(bars((105, 105.2, 99.8, 100), (97, 99.9, 96, 97.5), (99, 104.2, 98.9, 104))))  # 影線補掉缺口
        self.assertNotIn("red_eats_three", cp.detect(bars((102, 102.2, 101.5, 102.1), (102, 102.2, 100.5, 101), (101, 101.2, 99.5, 100), (99.8, 104.2, 99.7, 104))))  # 第一根不是黑 K
        self.assertNotIn("inside_up", cp.detect(bars((105, 105.2, 99.8, 100), (101, 105.5, 100.9, 103), (102.5, 106.2, 102.4, 106))))  # 第二根超出第一根範圍

    def test_break_inside_pattern_is_skipped(self):
        bs = bars(*CASES["morning_star"][1])
        last = len(bs) - 1
        self.assertNotIn("morning_star", cp.detect(bs, breaks={last - 1}))
        self.assertIn("morning_star", cp.detect(bs, breaks={last - 2}))  # 除權息在型態開始那天：型態內三根互相可比
        self.assertIn("long_red", cp.detect(bars(*CASES["long_red"][1]), breaks={10}))  # 單根型態不受影響

    def test_short_history(self):
        self.assertEqual(cp.detect([]), [])
        self.assertNotIn("long_red", cp.detect(bars((100, 103, 100, 103), warm=4)))
        self.assertIn("long_red", cp.detect(bars((100, 103, 100, 103), warm=5)))
        self.assertIn("bull_engulf", cp.detect(bars(*CASES["bull_engulf"][1], warm=0)))


TWSE_FIELDS = ["證券代號", "證券名稱", "成交股數", "成交筆數", "成交金額", "開盤價", "最高價", "最低價", "收盤價", "漲跌(+/-)", "漲跌價差"]
TPEX_FIELDS = ["代號", "名稱", "收盤 ", "漲跌", "開盤 ", "最高 ", "最低", "均價 ", "成交股數  "]


class ParseTests(unittest.TestCase):
    def test_twse(self):
        out = ps.parse_twse({"tables": [{"fields": ["別的表"], "data": []}, {"fields": TWSE_FIELDS, "data": [
            ["2330", "台積電", "1,000,000", "9", "9", "1,000.00", "1,010.00", "990.00", "995.00", "<p style= color:green>-</p>", "5.00"],
            ["00918", "大華優利高填息30", "2,000", "9", "9", "27.80", "27.85", "27.36", "27.36", "<p>X</p>", "0.00"],
            ["1111", "沒成交", "0", "0", "0", "--", "--", "--", "--", "<p> </p>", "0.00"],
            ["2881A", "特別股", "1", "1", "1", "60", "60", "60", "60", "<p> </p>", "0.00"],
        ]}]})
        self.assertEqual(set(out), {"2330", "00918"})
        self.assertEqual(out["2330"], ["台積電", "上市", 1000.0, 1010.0, 990.0, 995.0, 1000000.0, 1000.0])
        self.assertIsNone(out["00918"][7])

    def test_tpex_drops_warrants_and_marks_ex_dividend(self):
        out = ps.parse_tpex({"tables": [{"fields": TPEX_FIELDS, "data": [
            ["5483", "中美晶", "144.50", "+2.50", "147.00", "149.00", "143.00", "145.74", "6,532,904"],
            ["00981B", "第一金優選非投債", "8.90", "除息 ", "8.91", "8.91", "8.88", "8.89", "1,000"],
            ["712345", "某權證", "1.00", "+0.10", "1.00", "1.00", "1.00", "1.00", "1,000"],
            ["2724", "沒成交", " ---", "--- ", "---", "---", "---", "---", "0"],
        ]}]})
        self.assertEqual(set(out), {"5483", "00981B"})
        self.assertEqual(out["5483"][2:], [147.0, 149.0, 143.0, 144.5, 6532904.0, 142.0])
        self.assertIsNone(out["00981B"][7])


def day_rows(seq):
    """把 [(開, 高, 低, 收, 參考價)…] 轉成連續交易日資料（單一股票 2330）。"""
    return [(f"2026-12-{i + 1:02d}", {"2330": ["台積電", "上市", *map(float, r[:4]), 5000.0, r[4]]}) for i, r in enumerate(seq)]


class ScreenTests(unittest.TestCase):
    def found(self, days):
        return {p["id"] for p in ps.screen(days)["patterns"] if p["count"]}

    def test_ex_dividend_gap_is_not_a_star(self):
        warm = [(100, 101, 99, 100, 100.0)] * 11
        tail = [(105, 105.2, 99.8, 100, 100.0), (97, 98, 96, 97.5, 100.0), (99, 104.2, 98.9, 104, 97.5)]
        self.assertIn("morning_star", self.found(day_rows(warm + tail)))
        tail[1] = (97, 98, 96, 97.5, 97.0)  # 參考價 97 ≠ 前一天收盤 100：缺口是除息造成的
        res = ps.screen(day_rows(warm + tail))
        self.assertNotIn("morning_star", {p["id"] for p in res["patterns"] if p["count"]})
        self.assertEqual(res["adjusted"], 1)

    def test_day_without_trade_does_not_join_bars(self):
        warm = [(100, 101, 99, 100, 100.0)] * 11
        days = day_rows(warm + [(102, 102.2, 98.9, 99, 100.0), (99, 99, 99, 99, 99.0), (98.5, 103.2, 98.4, 103, 99.0)])
        del days[-2][1]["2330"]
        self.assertNotIn("bull_engulf", self.found(days))

    def test_change_pct_uses_reference_price(self):
        warm = [(99.5, 101, 99, 100, 100.0)] * 13
        res = ps.screen(day_rows(warm + [(100, 103, 100, 103, 100.0)]))
        row = next(p for p in res["patterns"] if p["id"] == "long_red")["rows"][0]
        self.assertEqual((row["change_pct"], row["volume"], row["turnover"]), (3.0, 5, 515000))


TWSE_OK = {"stat": "OK", "date": "20261218"}
TWSE_CLOSED = {"stat": "很抱歉，沒有符合條件的資料!"}
TPEX_EMPTY = {"stat": "ok", "date": "20261218", "tables": [{"data": []}]}


class DayListTests(unittest.TestCase):
    NOW = datetime(2026, 12, 18, 15, 0)  # 週五

    def setUp(self):
        ps._DAYS.clear()
        self.addCleanup(ps._DAYS.clear)
        for p in (mock.patch.object(ps, "START_GAP_SEC", 0), mock.patch.object(ps.market_calendar, "tw_holidays", return_value={date(2026, 12, 10)})):
            p.start()
            self.addCleanup(p.stop)

    def test_skips_weekend_holiday_and_closed_days(self):
        asked = []

        def fake(d):
            asked.append(d)
            return {} if d == date(2026, 12, 8) else {"2330": ["x"]}  # 12/8 臨時停市（颱風）
        with mock.patch.object(ps, "_download", side_effect=fake):
            days, warning = ps._recent_days(self.NOW)
        self.assertIsNone(warning)
        self.assertEqual((len(days), days[-1][0]), (ps.KEEP_DAYS, "2026-12-18"))
        self.assertNotIn("2026-12-08", [d for d, _ in days])
        self.assertNotIn(date(2026, 12, 10), asked)
        self.assertTrue(all(d.weekday() < 5 for d in asked))

    def test_today_missing_falls_back_with_warning(self):
        for bad in ({}, RuntimeError("還沒出齊")):
            ps._DAYS.clear()
            with mock.patch.object(ps, "_download", side_effect=lambda d, bad=bad: (_ for _ in ()).throw(bad) if d.day == 18 and bad else bad if d.day == 18 else {"2330": ["x"]}):
                days, warning = ps._recent_days(self.NOW)
            self.assertEqual(days[-1][0], "2026-12-17")
            self.assertIn("前一個交易日", warning)
            self.assertNotIn("2026-12-18", ps._DAYS)  # 稍後還要再問一次

    def test_today_not_asked_before_publish_time(self):
        with mock.patch.object(ps, "_download", return_value={"2330": ["x"]}) as dl:
            ps._recent_days(datetime(2026, 12, 18, 10, 0))
        self.assertNotIn(date(2026, 12, 18), [c.args[0] for c in dl.call_args_list])

    def test_gap_in_history_fails_loudly(self):
        def fake(d):
            if d == date(2026, 12, 15):
                raise OSError("斷線")
            return {"2330": ["x"]}
        with mock.patch.object(ps, "_download", side_effect=fake), self.assertRaisesRegex(RuntimeError, "2026-12-15"):
            ps._recent_days(self.NOW)

    def test_partial_market_is_rejected(self):
        with mock.patch.object(ps, "parse_twse", return_value={str(i): [] for i in range(1000)}), \
                mock.patch.object(ps, "parse_tpex", return_value={}), self.assertRaisesRegex(RuntimeError, "還沒出齊"):
            self.download(TWSE_OK, TPEX_EMPTY)

    def download(self, twse, tpex):
        with mock.patch.object(ps, "http_json", side_effect=lambda url, **kw: twse if "twse" in url else tpex):
            return ps._download(date(2026, 12, 18))

    def test_only_explicit_no_data_counts_as_closed(self):
        """休市會永久存檔：系統忙碌、限流、日期不符的空回應不能當成休市，否則不相鄰的兩天會被接在一起。"""
        self.assertEqual(self.download(TWSE_CLOSED, TPEX_EMPTY), {})
        for twse, tpex in (({"stat": "系統忙碌中"}, TPEX_EMPTY), ({}, TPEX_EMPTY), ({**TWSE_OK, "date": "20261217"}, TPEX_EMPTY),
                           (TWSE_CLOSED, {}), (TWSE_CLOSED, {**TPEX_EMPTY, "date": "20261217"}), (TWSE_CLOSED, {**TPEX_EMPTY, "stat": "error"})):
            with self.subTest(twse=twse, tpex=tpex), self.assertRaisesRegex(RuntimeError, "回應異常"):
                self.download(twse, tpex)

    def test_failure_stops_new_requests_and_resets_progress(self):
        asked = []

        def fake(d):
            asked.append(d)
            raise OSError("斷線")
        with mock.patch.object(ps, "_download", side_effect=fake), self.assertRaises(RuntimeError):
            ps._recent_days(datetime(2026, 12, 18, 10, 0))
        self.assertLess(len(asked), ps.KEEP_DAYS)
        self.assertEqual(ps.progress(), {"done": 0, "total": 0})

    def test_out_of_order_downloads_stay_sorted(self):
        def fake(d):
            time.sleep(0.02 if d.day % 2 else 0)
            return {"2330": [d.isoformat()]}
        with mock.patch.object(ps, "_download", side_effect=fake):
            days, _ = ps._recent_days(self.NOW)
        self.assertEqual([d for d, _ in days], sorted(d for d, _ in days))
        self.assertTrue(all(rows["2330"] == [d] for d, rows in days))

    def test_parallel_starts_keep_their_distance(self):
        starts = []

        def job(_):
            ps._pace()
            starts.append(time.monotonic())
        with mock.patch.object(ps, "START_GAP_SEC", 0.05), mock.patch.object(ps, "_next_start", 0.0), ThreadPoolExecutor(4) as pool:
            list(pool.map(job, range(5)))
        starts.sort()
        self.assertGreaterEqual(starts[-1] - starts[0], 0.05 * 4 * 0.85)  # 留一點計時誤差

    def test_concurrent_callers_share_one_download(self):
        ps._CACHE.clear()
        self.addCleanup(ps._CACHE.clear)
        asked = []

        def fake(d):
            asked.append(d)
            time.sleep(0.01)
            return {"2330": ["台積電", "上市", 100.0, 101.0, 99.0, 100.0, 1000.0, 100.0]}
        with mock.patch.object(ps, "_download", side_effect=fake), ThreadPoolExecutor(4) as pool:
            res = list(pool.map(lambda _: ps.market_scan(self.NOW), range(4)))
        self.assertEqual(len(asked), ps.KEEP_DAYS)
        self.assertTrue(all(r is res[0] for r in res))

    def test_waiting_for_today_is_retried_soon(self):
        ps._CACHE.clear()
        self.addCleanup(ps._CACHE.clear)
        ps._CACHE.put("market", {"warning": "今天的盤後資料還拿不到"})
        ps._CACHE._data["market"]["t"] -= ps.RETRY_TTL + 1
        with mock.patch.object(ps, "_recent_days", side_effect=RuntimeError("有重問")), self.assertRaisesRegex(RuntimeError, "有重問"):
            ps.market_scan(self.NOW)
        ps._CACHE.put("market", {"warning": None})
        ps._CACHE._data["market"]["t"] -= ps.RETRY_TTL + 1
        self.assertEqual(ps.market_scan(self.NOW), {"warning": None})


class SymbolScanTests(unittest.TestCase):
    def test_only_foreign_symbols_and_errors_listed(self):
        class Adapter:
            def fetch_bars(self, sym, days):
                if sym == "BAD":
                    raise RuntimeError("查無資料")
                return {"market": "US", "bars": bars((100, 103, 100, 103))}
        res = ps.scan_symbols(Adapter(), ["2330", "0050.TW", "nvda", "NVDA", "BAD", ""])
        self.assertEqual([r["symbol"] for r in res["hits"]["long_red"]], ["NVDA"])
        self.assertEqual((res["scanned"], [e["symbol"] for e in res["errors"]]), (1, ["BAD"]))

    def test_over_limit_is_reported(self):
        class Adapter:
            def fetch_bars(self, sym, days):
                return {"market": "US", "bars": bars()}
        res = ps.scan_symbols(Adapter(), [f"A{chr(65 + i // 26)}{chr(65 + i % 26)}" for i in range(ps.MAX_SYMBOLS + 3)])
        self.assertEqual((res["scanned"], res["skipped"]), (ps.MAX_SYMBOLS, 3))

    def test_routes_support_background_jobs(self):
        for path in ("/api/patterns/market", "/api/patterns/us_market", "/api/patterns/symbols"):
            self.assertIn(path, api_server.ROUTES)
            self.assertIn(path, jobs.JOB_PATHS)


def us_rows(last_day="2026-12-18", tail=(100, 103, 100, 103)):
    """15 根日 K，最後一根是 last_day；格式同 _load_yahoo_raw。"""
    days = [f"2026-12-{d:02d}" for d in range(1, 31) if date(2026, 12, d).weekday() < 5]
    days = [f"2026-11-{d:02d}" for d in (23, 24, 25, 27, 30)] + [d for d in days if d <= last_day]
    return [[d, 100.0, 101.0, 99.0, 100.5, 1000.0, 100.5] for d in days[:-1]] + [[days[-1], *map(float, tail), 5000.0, float(tail[3])]]


class UsScanTests(unittest.TestCase):
    NOW = datetime(2026, 12, 20, 6, 0, tzinfo=timezone.utc)  # 週日：最近收盤日是 12/18

    def setUp(self):
        us._CACHE.clear()
        self.addCleanup(us._CACHE.clear)
        self.addCleanup(bar_store.disable)

    def scan(self, rows_of, symbols=("AAA", "BBB", "CCC", "DDD", "EEE"), now=None):
        self.asked = []

        def raw(_self, sym, rng):
            self.asked.append(sym)
            got = rows_of(sym)
            if isinstance(got, Exception):
                raise got
            return {"rows": got}
        with mock.patch.object(us, "_universe", return_value=[[s, f"{s} Inc."] for s in symbols]), \
                mock.patch.object(us.DualMarketDataAdapter, "_load_yahoo_raw", raw):
            return us.market_scan(now or self.NOW)

    def test_universe_keeps_only_common_stock_by_market_cap(self):
        names = [("OXY.WS", "Occidental Warrants", 9e12), ("METAM", "Meta 1/20th Interest in Series A Mandatory Convertible Preferred Stock", 8e12),
                 ("TBB", "AT&T Inc. 5.350% Global Notes due 2066", 7e12), ("BRK/B", "Berkshire Hathaway Inc.", 2e12), ("AAPL", "Apple Inc. Common Stock", 5e12),
                 ("ITUB", "Itau Unibanco American Depositary Shares (Each repstg 500 Preferred shares)", 1e12), ("ZZZ", "No cap", 0)]
        payload = {"data": {"rows": [{"symbol": s, "name": n, "marketCap": str(c) if c else ""} for s, n, c in names]}}
        with mock.patch.object(us, "TOP", 3):
            self.assertEqual(us.parse_universe(payload), [["AAPL", "Apple Inc."], ["BRK-B", "Berkshire Hathaway Inc."], ["ITUB", "Itau Unibanco"]])
        with self.assertRaisesRegex(RuntimeError, "來源可能改版"):
            us.parse_universe({"data": None})

    def test_last_session_waits_for_close_and_skips_holidays(self):
        for utc, want in (((2026, 12, 18, 20, 0), "2026-12-17"), ((2026, 12, 18, 21, 45), "2026-12-18"), ((2026, 12, 20, 6, 0), "2026-12-18"),
                          ((2026, 12, 26, 3, 0), "2026-12-24")):
            self.assertEqual(us.last_session(datetime(*utc, tzinfo=timezone.utc)).isoformat(), want)

    def test_unfinished_bar_is_ignored(self):
        res = self.scan(lambda s: us_rows("2026-12-18"), now=datetime(2026, 12, 18, 18, 0, tzinfo=timezone.utc))  # 盤中
        self.assertEqual((res["date"], sum(p["count"] for p in res["patterns"])), ("2026-12-17", 0))

    def test_hits_failures_and_halted_stock(self):
        symbols = [f"S{chr(65 + i)}" for i in range(20)]
        res = self.scan(lambda s: OSError("逾時") if s == "SB" else us_rows("2026-12-17") if s == "SC" else us_rows(), symbols)
        red = next(p for p in res["patterns"] if p["id"] == "long_red")
        self.assertEqual((red["count"], res["universe"], res["failed"], res["warning"]), (18, 18, ["SB"], None))
        self.assertEqual(self.asked.count("SB"), 2)  # 重試一次
        self.assertEqual((red["rows"][0]["market"], red["rows"][0]["price"], red["rows"][0]["change_pct"]), ("美股", 103.0, 2.49))

    def test_too_many_failures_is_an_error_and_resets_progress(self):
        with self.assertRaisesRegex(RuntimeError, "抓不到"):
            self.scan(lambda s: OSError("斷線"))
        self.assertEqual(us.progress(), {"done": 0, "total": 0})

    def test_incomplete_day_falls_back_and_is_not_saved(self):
        with tempfile.TemporaryDirectory() as tmp:
            bar_store.enable(Path(tmp) / "data" / "bar_cache")
            for tail in (None, (103, 103, 100, 103)):  # 整天沒有；或只有成交價、沒有開盤價
                us._CACHE.clear()
                res = self.scan(lambda s, tail=tail: us_rows("2026-12-18", tail) if tail else us_rows("2026-12-17", (100, 101, 99, 100.5)))
                self.assertEqual(res["date"], "2026-12-17")
                self.assertIn("還沒出齊", res["warning"])
                self.assertEqual(list(Path(tmp).rglob("2026-12-18.json")), [])
            us._CACHE.clear()
            self.assertIsNone(self.scan(lambda s: us_rows())["warning"])
            us._CACHE.clear()
            self.assertEqual(self.scan(lambda s: us_rows())["universe"], 5)
            self.assertEqual(self.asked, [])  # 第二次讀本機


class RestartHintTests(unittest.TestCase):
    def test_status_tells_when_running_code_is_older_than_the_update(self):
        status = api_server.GET_ROUTES["/api/update/status"]
        with mock.patch.object(api_server.updater, "current_version", return_value={"version": "1.2.0", "source": "線上更新版"}), \
                mock.patch.object(api_server, "_running_version", "1.1.9"):
            self.assertEqual((status()["version"], status()["running"]), ("1.2.0", "1.1.9"))


if __name__ == "__main__":
    unittest.main()
