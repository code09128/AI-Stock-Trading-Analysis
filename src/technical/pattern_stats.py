"""型態歷史統計，由 tools/backtest_candle_patterns.py 產生，不要手改。up_pct＝上漲比例、avg_pct＝平均報酬（%）、n＝次數。"""

STATS = {
    "note": "統計範圍：目前市值前 100 大的上市股票（100 檔）、近 10 年日 K，2026-12-20 計算。型態收盤出現、隔天開盤買進，持有 N 個交易日；不含手續費與稅。樣本是現在的大型股，上漲比例會偏高；過去統計不代表未來。",
    "base": {
        "5": {
            "n": 236936,
            "up_pct": 50.2,
            "avg_pct": 0.37
        },
        "10": {
            "n": 236436,
            "up_pct": 52.9,
            "avg_pct": 0.93
        },
        "20": {
            "n": 235436,
            "up_pct": 55.3,
            "avg_pct": 2.1
        }
    },
    "patterns": {
        "long_red": {
            "5": {
                "n": 10162,
                "up_pct": 49.3,
                "avg_pct": 0.25
            },
            "10": {
                "n": 10152,
                "up_pct": 52.4,
                "avg_pct": 0.94
            },
            "20": {
                "n": 10125,
                "up_pct": 54.8,
                "avg_pct": 2.11
            }
        },
        "bull_engulf": {
            "5": {
                "n": 248,
                "up_pct": 44.0,
                "avg_pct": 0.15
            },
            "10": {
                "n": 246,
                "up_pct": 51.6,
                "avg_pct": 0.48
            },
            "20": {
                "n": 242,
                "up_pct": 50.8,
                "avg_pct": 1.67
            }
        },
        "morning_star": {
            "5": {
                "n": 4,
                "up_pct": 50.0,
                "avg_pct": 0.5
            },
            "10": {
                "n": 4,
                "up_pct": 50.0,
                "avg_pct": 0.83
            },
            "20": {
                "n": 4,
                "up_pct": 0.0,
                "avg_pct": -5.06
            }
        },
        "red_eats_three": {
            "5": {
                "n": 142,
                "up_pct": 43.7,
                "avg_pct": -0.18
            },
            "10": {
                "n": 142,
                "up_pct": 52.1,
                "avg_pct": 1.29
            },
            "20": {
                "n": 142,
                "up_pct": 53.5,
                "avg_pct": 2.65
            }
        },
        "inside_up": {
            "5": {
                "n": 175,
                "up_pct": 44.0,
                "avg_pct": -0.03
            },
            "10": {
                "n": 175,
                "up_pct": 40.6,
                "avg_pct": 0.31
            },
            "20": {
                "n": 175,
                "up_pct": 46.9,
                "avg_pct": 1.37
            }
        },
        "long_black": {
            "5": {
                "n": 11050,
                "up_pct": 51.3,
                "avg_pct": 0.3
            },
            "10": {
                "n": 11034,
                "up_pct": 53.6,
                "avg_pct": 0.93
            },
            "20": {
                "n": 10992,
                "up_pct": 55.5,
                "avg_pct": 2.1
            }
        },
        "bear_engulf": {
            "5": {
                "n": 387,
                "up_pct": 46.3,
                "avg_pct": -0.33
            },
            "10": {
                "n": 387,
                "up_pct": 51.4,
                "avg_pct": 0.66
            },
            "20": {
                "n": 378,
                "up_pct": 55.0,
                "avg_pct": 2.71
            }
        },
        "evening_star": {
            "5": {
                "n": 13,
                "up_pct": 69.2,
                "avg_pct": -0.1
            },
            "10": {
                "n": 13,
                "up_pct": 53.8,
                "avg_pct": 1.65
            },
            "20": {
                "n": 12,
                "up_pct": 58.3,
                "avg_pct": 2.49
            }
        },
        "black_eats_three": {
            "5": {
                "n": 120,
                "up_pct": 58.3,
                "avg_pct": 0.87
            },
            "10": {
                "n": 120,
                "up_pct": 56.7,
                "avg_pct": 1.27
            },
            "20": {
                "n": 120,
                "up_pct": 57.5,
                "avg_pct": 1.01
            }
        },
        "inside_down": {
            "5": {
                "n": 143,
                "up_pct": 43.4,
                "avg_pct": -0.4
            },
            "10": {
                "n": 143,
                "up_pct": 55.2,
                "avg_pct": 0.88
            },
            "20": {
                "n": 143,
                "up_pct": 58.0,
                "avg_pct": 2.29
            }
        }
    }
}
