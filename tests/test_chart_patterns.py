"""反轉型態辨識（離線，用合成 K 棒）。"""

import unittest

from src.technical import chart_patterns
from src.technical.kline_rules import compute, visible
from tests.test_kline_rules import _path, _zigzag


def _bars(points):
    """合成 K 棒；前面多走一小段反方向，第一個轉折才會被認成頭底（頭底前後都要有 K 棒）。"""
    lead = points[0] + (points[1] - points[0]) * 0.5
    return _path(_zigzag([lead] + list(points)))


def _patterns(points, **kw):
    bars = _bars(points)
    return bars, compute(bars, **kw)["patterns"]


def _types(pats):
    return [p["type"] for p in pats]


class ChartPatternTests(unittest.TestCase):
    def test_double_top_confirmed_with_target(self):
        bars, pats = _patterns([90, 110, 100, 110.5, 92])
        dt = [p for p in pats if p["type"] == "double_top"]
        self.assertEqual(len(dt), 1)
        p = dt[0]
        self.assertEqual((p["status"], p["bias"], p["name"]), ("confirmed", "bear", "雙頂（M 頭）"))
        self.assertLess(p["break"]["price"], 100)
        self.assertAlmostEqual(p["target"], 2 * 99.5 - 111.0, places=4)  # 頸線＝中間的底（低點），頂＝較高的頭
        self.assertEqual(p["lines"][0]["role"], "neckline")
        self.assertIn("跌破頸線", p["reason"])

    def test_double_top_invalidated_when_price_makes_new_high(self):
        _, pats = _patterns([90, 110, 100, 110.5, 104, 125])
        self.assertNotIn("double_top", _types(pats))

    def test_double_top_forming_before_break(self):
        _, pats = _patterns([90, 110, 100, 110.5, 104])
        dt = [p for p in pats if p["type"] == "double_top"]
        self.assertEqual([p["status"] for p in dt], ["forming"])
        self.assertIsNone(dt[0]["break"])
        self.assertIsNone(dt[0]["target"])
        self.assertIn("形成中", dt[0]["reason"])

    def test_double_top_needs_prior_rise(self):
        # 前面的底比頸線高（沒有先漲上來）就不算雙頂
        _, pats = _patterns([104, 110, 100, 110.5, 92])
        self.assertNotIn("double_top", _types(pats))

    def test_double_top_expires_without_break(self):
        bars = _bars([90, 110, 100, 110.5, 104])
        bars = _path([b.close for b in bars] + [104.0] * (chart_patterns.BREAK_WITHIN + 10) + _zigzag([104, 92])[1:])
        self.assertNotIn("double_top", _types(compute(bars)["patterns"]))

    def test_double_bottom_mirror(self):
        _, pats = _patterns([120, 100, 110, 99.5, 118])
        db = [p for p in pats if p["type"] == "double_bottom"]
        self.assertEqual([(p["status"], p["bias"]) for p in db], [("confirmed", "bull")])
        self.assertGreater(db[0]["target"], 110)

    def test_head_and_shoulders_top_takes_priority(self):
        _, pats = _patterns([90, 108, 100, 116, 101, 107.5, 92])
        hs = [p for p in pats if p["type"] == "head_shoulders_top"]
        self.assertEqual([p["status"] for p in hs], ["confirmed"])
        self.assertEqual(len(hs[0]["points"]), 5)
        self.assertNotIn("double_top", _types(pats))  # 同一組頭底不會再算成雙頂
        self.assertIsNotNone(hs[0]["target"])
        self.assertLess(hs[0]["target"], hs[0]["break"]["price"])

    def test_head_and_shoulders_needs_higher_head(self):
        _, pats = _patterns([90, 108, 100, 109, 101, 107.5, 92])
        self.assertNotIn("head_shoulders_top", _types(pats))

    def test_head_and_shoulders_bottom(self):
        _, pats = _patterns([130, 112, 120, 104, 119, 112.5, 128])
        hs = [p for p in pats if p["type"] == "head_shoulders_bottom"]
        self.assertEqual([(p["status"], p["bias"]) for p in hs], [("confirmed", "bull")])

    def test_rising_wedge_breaks_down(self):
        _, pats = _patterns([100, 120, 108, 126, 116, 131, 105])
        rw = [p for p in pats if p["type"] == "rising_wedge"]
        self.assertTrue(rw)
        self.assertEqual((rw[-1]["status"], rw[-1]["bias"]), ("confirmed", "bear"))
        self.assertEqual({ln["role"] for ln in rw[-1]["lines"]}, {"upper", "lower"})
        self.assertIsNone(rw[-1]["target"])

    def test_falling_wedge_breaks_up(self):
        _, pats = _patterns([231 - x for x in (100, 120, 108, 126, 116, 131, 105)])
        fw = [p for p in pats if p["type"] == "falling_wedge"]
        self.assertTrue(fw)
        self.assertEqual((fw[-1]["status"], fw[-1]["bias"]), ("confirmed", "bull"))

    def test_parallel_channel_is_not_a_wedge(self):
        _, pats = _patterns([100, 120, 110, 130, 120, 140, 105])
        self.assertFalse([t for t in _types(pats) if t.endswith("wedge")])

    def test_no_lookahead(self):
        """確認那根以前的資料就足以得到同樣的結果；確認要等最後一個頭底確認之後。"""
        bars = _bars([90, 108, 100, 116, 101, 107.5, 92])
        full = compute(bars)["patterns"]
        self.assertTrue(full)
        for p in full:
            if p["status"] != "confirmed":
                continue
            k = next(i for i, b in enumerate(bars) if b.timestamp == p["break"]["date"])
            last = next(i for i, b in enumerate(bars) if b.timestamp == p["points"][-1]["date"])
            self.assertGreaterEqual(k, last + chart_patterns.PATTERN_SPAN)
            prefix = [q for q in compute(bars[:k + 1])["patterns"] if q["type"] == p["type"]]
            self.assertEqual([q["break"]["date"] for q in prefix if q["status"] == "confirmed"], [p["break"]["date"]])
            before = [q for q in compute(bars[:k])["patterns"] if q["type"] == p["type"]]
            self.assertTrue(all(q["status"] == "forming" for q in before))

    def test_provisional_last_bar_marks_unconfirmed(self):
        bars = _bars([90, 110, 100, 110.5, 92])
        k = next(i for i, b in enumerate(bars) if i > 40 and b.close < 99.5)
        pats = compute(bars[:k + 1], last_provisional=True)["patterns"]
        dt = [p for p in pats if p["type"] == "double_top"]
        self.assertEqual(dt[0]["status"], "confirmed")
        self.assertFalse(dt[0]["confirmed"])

    def test_visible_clips_to_window(self):
        bars = _bars([90, 110, 100, 110.5, 92])
        res, err = visible(bars, bars[30].timestamp)
        self.assertIsNone(err)
        dt = [p for p in res["patterns"] if p["type"] == "double_top"][0]
        self.assertTrue(all(pt["date"] >= bars[30].timestamp for pt in dt["points"]))
        self.assertTrue(all(ln["from"]["date"] >= bars[30].timestamp for ln in dt["lines"]))
        self.assertNotIn("index", dt["lines"][0]["from"])
        self.assertNotIn("index", dt["points"][0])
        later, _ = visible(bars, "2099-01-01")
        self.assertEqual(later["patterns"], [])

    def test_ai_prompt_carries_patterns_and_stats(self):
        from unittest.mock import patch

        from src.ai import ai_client

        bars = _bars([90, 110, 100, 110.5, 92])
        res, _ = visible(bars, bars[0].timestamp)
        with patch.object(ai_client, "is_enabled", return_value=True):
            user = ai_client._build_explain_prompt(
                {"provider": "claude", "model": "x"}, "mod1", {"snapshot": {"symbol": "2330"}, "kline_rules": res}, "")[0]
        self.assertIn("反轉型態", user)
        self.assertIn("雙頂（M 頭）", user)
        self.assertIn("沒有優勢", user)  # 歷史統計要一起給，AI 才不會說成有效

    def test_trend_without_reversal_has_no_patterns(self):
        _, pats = _patterns([100, 112, 106, 120, 114, 130, 124, 140])
        self.assertFalse([p for p in pats if p["status"] == "confirmed" and p["bias"] == "bear"])


if __name__ == "__main__":
    unittest.main()
