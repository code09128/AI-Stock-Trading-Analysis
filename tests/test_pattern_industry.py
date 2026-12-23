"""型態選股的產業別：台股用官方名冊、美股用 Yahoo 類股；來源失敗時不能影響型態結果。"""
import unittest
from unittest.mock import patch

from src.market import etf_data, pattern_industry as pi


def row(symbol, etf=False):
    return {"symbol": symbol, "etf": etf}


class IndustryTests(unittest.TestCase):
    def run_attach(self, rows, listed=None, otc=None, yahoo=None):
        listed = {"2330": {"產業別": "24"}, "9105": {"產業別": "91"}} if listed is None else listed
        otc = {"6488": "24", "1240": "33"} if otc is None else otc
        yahoo = yahoo or (lambda syms: {"NVDA": {"sector": "Technology"}, "NEWCO": {}, "SPY": {"quoteType": "ETF"}})
        with patch.object(pi.stock_info, "_company_registry", return_value=listed), \
                patch.object(pi.valuation, "_otc_industry", return_value=otc), \
                patch.object(pi.heatmap, "_yahoo_batch", side_effect=yahoo), \
                patch.object(etf_data, "_cached", side_effect=lambda key, load, ttl=0: load()):
            warning = pi.attach(rows)
        return [r["industry"] for r in rows], warning

    def test_listed_otc_etf_and_us(self):
        rows = [row("2330"), row("6488"), row("1240"), row("9105"), row("0050", True), row("00679B", True), row("NVDA"), row("NEWCO"), row("SPY"), row("7777")]
        self.assertEqual(self.run_attach(rows), (["半導體", "半導體", "農業科技", "存託憑證", "ETF", "債券 ETF", "科技", "未分類", "ETF", "未分類"], None))

    def test_one_registry_missing_is_reported_not_called_unknown(self):
        names, warning = self.run_attach([row("2330"), row("6488")], otc={})
        self.assertEqual(names, ["半導體", None])
        self.assertIn("1 檔", warning)

    def test_source_error_keeps_pattern_rows(self):
        def boom(_):
            raise OSError("斷線")
        res = {"date": "d", "patterns": [{"id": "a", "count": 1, "rows": [row("NVDA")]}, {"id": "b", "count": 1, "rows": [row("NVDA")]}]}
        with patch.object(pi, "_sectors", side_effect=boom):
            out = pi.with_industry(res)
        self.assertEqual([p["rows"][0]["industry"] for p in out["patterns"]], [None, None])
        self.assertIn("產業別暫時拿不到", out["industry_warning"])
        self.assertNotIn("industry", res["patterns"][0]["rows"][0])  # 不改到快取裡的掃描結果

    def test_empty_result(self):
        self.assertIsNone(pi.with_industry({"patterns": [{"id": "a", "rows": []}]})["industry_warning"])


if __name__ == "__main__":
    unittest.main()
