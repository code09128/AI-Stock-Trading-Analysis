"""金額計算的幣別：台股、美股混在一起時要先換成台幣，不能直接相加。"""
import unittest
from unittest.mock import patch

from src.journal.journal_coach import JournalCoach, JournalEntry
from src.market import fx, markets
from src.server.dispatcher import DISPATCHER


def entry(tid, sym, pnl, shares=100, price=100.0, pct=None, cur="TWD", rate=1.0):
    pct = pct if pct is not None else (5.0 if pnl > 0 else -5.0)
    return JournalEntry(tid, sym, "", "", price, price, shares, pnl, pct, 1, 0, currency=cur, fx_rate=rate)


def rate(cur):
    return {"currency": cur, "rate": {"TWD": 1.0, "USD": 30.0}.get(cur), "source": "T", "warning": None}


class JournalCurrencyTests(unittest.TestCase):
    def test_mixed_currencies_converted_to_twd(self):
        s = JournalCoach([entry("#1", "2330", 3000), entry("#2", "NVDA", -50, cur="USD", rate=30.0)]).compute_statistics()
        self.assertEqual((s["avg_win_amount"], s["avg_loss_amount"]), (3000, 1500))
        self.assertEqual((s["payoff_ratio"], s["expectancy"]), (2.0, 750))
        self.assertEqual((s["amount_currency"], s["amount_converted"]), ("TWD", True))

    def test_single_foreign_currency_keeps_original(self):
        c = JournalCoach([entry("#1", "NVDA", 20, cur="USD"), entry("#2", "VTI", -10, pct=-20.0, cur="USD")])
        s = c.compute_statistics()
        self.assertEqual((s["expectancy"], s["amount_currency"], s["amount_converted"]), (5, "USD", False))
        self.assertIn("7.50 USD", c.formulate_personalized_rules([])[0]["evidence"])  # 10 × (1 − 5／20)

    def test_missing_rate_is_excluded_not_counted_as_zero(self):
        s = JournalCoach([entry("#1", "2330", 3000), entry("#2", "0700.HK", -50, cur="HKD", rate=None)]).compute_statistics()
        self.assertEqual((s["expectancy"], s["amount_excluded_trade_ids"]), (3000, ["#2"]))
        self.assertEqual(s["win_rate_pct"], 50.0)  # 勝率不需要匯率，照算

    def test_size_jump_across_currencies_uses_amount(self):
        def names(e2):
            return JournalCoach([entry("#1", "NVDA", -50, shares=10, price=200, cur="USD", rate=30.0), e2]).detect_behavioral_biases()
        # 10 股 × 200 美元＝6 萬元：下一筆 1000 股 × 50 元＝5 萬元，股數多 100 倍但部位沒放大
        self.assertEqual(names(entry("#2", "0050", 100, shares=1000, price=50)), [])
        self.assertEqual(names(entry("#2", "0050", 100, shares=3000, price=50))[0]["evidence_trade_ids"], ["#2"])

    def test_handler_attaches_currency_and_rate(self):
        base = {"entry_time": "a", "exit_time": "b", "entry_price": 100, "shares": 10}
        with patch.object(fx, "rate_to_twd", side_effect=rate):
            r = DISPATCHER.handle_mod5_coach({"mine": True, "entries": [
                {**base, "trade_id": "#1", "symbol": "2330", "exit_price": 160},
                {**base, "trade_id": "#2", "symbol": "NVDA", "exit_price": 99}]})
        s = r["statistics"]
        self.assertEqual((s["expectancy"], s["amount_fx_rates"]), (150, {"USD": 30.0}))
        self.assertNotIn("currency", r["entries_used"][0])  # 會存回使用者的交易紀錄，不多塞欄位

    def test_uk_default_currency_is_pence(self):
        self.assertEqual(markets.info("UK")["currency"], "GBp")


class PortfolioCapitalTests(unittest.TestCase):
    def run_legs(self, **extra):
        seen = {}

        def prepare(payload):
            seen[payload["target_asset"]] = payload["initial_capital"]
            raise ValueError("只看本金，不真的回測")
        with patch.object(DISPATCHER, "_prepare", side_effect=prepare), patch.object(fx, "rate_to_twd", side_effect=rate):
            for legs in (["2330", "NVDA"], ["NVDA", "2330"]):
                with self.assertRaises(ValueError):
                    DISPATCHER.handle_mod3_portfolio({"initial_capital": 10000, "legs": [{"target_asset": s} for s in legs], **extra})
        return seen

    def test_capital_converted_per_leg(self):
        self.assertEqual(self.run_legs(capital_currency="USD"), {"2330": 300000, "NVDA": 10000})

    def test_old_frontend_without_currency_unchanged(self):
        self.assertEqual(self.run_legs(), {"2330": 10000, "NVDA": 10000})


if __name__ == "__main__":
    unittest.main()
