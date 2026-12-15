"""備份／還原不能漏資料：
- 「下載備份／從備份還原」依前綴收集（web/backup_file.tsx），用 node 實際跑一次備份 → 還原
- 設定頁的 DATA_KEYS（逐項顯示與清除）要列出 web 原始碼用到的每一個鍵"""

import json
import re
import shutil
import subprocess
import tempfile
import unittest
import warnings
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
KEY = r"'((?:tw_us|ta)_[a-z0-9_]+_v\d+)'"


class BackupKeyTests(unittest.TestCase):
    def test_every_stored_key_is_listed_in_settings(self):
        settings = (WEB / "pages" / "settings.tsx").read_text(encoding="utf-8")
        listed = set(re.findall(r"\[" + KEY + ",", settings))
        used = set()
        for p in WEB.rglob("*.tsx"):
            used |= set(re.findall(KEY, p.read_text(encoding="utf-8")))
        missing = sorted(used - listed)
        self.assertEqual(missing, [], f"這些資料鍵沒有列在 settings.tsx 的 DATA_KEYS：{missing}")


@unittest.skipUnless(shutil.which("node") and (ROOT / "node_modules" / "esbuild").is_dir(), "需要 node 與 esbuild")
class BackupFileTests(unittest.TestCase):
    def run_js(self, body: str):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "t.cjs"
            script.write_text(
                f"const src = require('fs').readFileSync({json.dumps(str(WEB / 'backup_file.tsx'))}, 'utf8');\n"
                f"const {{ code }} = require({json.dumps(str(ROOT / 'node_modules' / 'esbuild'))})"
                ".transformSync(src, { loader: 'tsx', format: 'cjs' });\n"
                "const m = { exports: {} }; new Function('module', 'exports', code)(m, m.exports);\n"
                "const { collectBackup, parseBackup } = m.exports;\n"
                "const store = (o) => ({ length: Object.keys(o).length, key: (i) => Object.keys(o)[i], getItem: (k) => o[k] });\n"
                f"console.log(JSON.stringify((() => {{ {body} }})()));\n", encoding="utf-8")
            r = subprocess.run(["node", str(script)], capture_output=True, text=True, encoding="utf-8", timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)
            return json.loads(r.stdout)

    def test_round_trip_keeps_every_app_key(self):
        """包含沒有登記在任何清單的鍵；別的程式的鍵不帶。"""
        out = self.run_js("const b = collectBackup(store({ tw_us_holdings_v1: '[1]', tw_us_future_v9: '{}', ta_signal_set_v1: 'kline',"
                          " tw_us_cash_v1: '\"\"', other: 'x' })); return parseBackup(JSON.stringify(b)).entries;")
        self.assertEqual(dict(out), {"tw_us_holdings_v1": "[1]", "tw_us_future_v9": "{}", "ta_signal_set_v1": "kline",
                                     "tw_us_cash_v1": '""'})

    def test_accepts_userdata_json(self):
        out = self.run_js("return parseBackup(JSON.stringify({ version: 1, saved_at: '2026-12-15T18:43:47',"
                          " values: { tw_us_orders_v1: '[]', evil: 'x' } }));")
        self.assertEqual(out["entries"], [["tw_us_orders_v1", "[]"]])
        self.assertIn("2026", out["savedAt"])

    def test_rejects_unrelated_file(self):
        out = self.run_js("return ['{}', 'null', '[]', '{\"data\":{\"a\":1}}'].map((t) => {"
                          " try { parseBackup(t); return 'ok'; } catch (e) { return e.message.slice(0, 12); } });")
        self.assertEqual(out, ["檔案裡沒有可還原的資料（"] * 4)


class InstallerLocationTests(unittest.TestCase):
    def test_detects_project_dist(self):
        # installer_main.py 是打包時才由 build_app.py 的範本產生（不在 git 裡），所以直接載入範本
        template = re.search(r"installer_code = r'''(.*?)'''\n", (ROOT / "build_app.py").read_text(encoding="utf-8"), re.S)
        ns = {"__name__": "installer_template"}
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # 範本開頭說明文字裡的反斜線
            exec(template.group(1), ns)
        app_name, source_project_of = ns["APP_NAME"], ns["source_project_of"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "dist" / app_name
            self.assertIsNone(source_project_of(target))  # 一般使用者的 dist 資料夾
            (root / "src" / "server").mkdir(parents=True)
            (root / "run.py").write_text("", encoding="utf-8")
            self.assertEqual(source_project_of(target), root)
            self.assertIsNone(source_project_of(root / app_name))


if __name__ == "__main__":
    unittest.main()
