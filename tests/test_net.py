import gzip
import io
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor

from src.market import net

MIS = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_2330.tw"
YAHOO_LIVE = "https://query1.finance.yahoo.com/v8/finance/chart/2330.TW?interval=1d&range=5d"
YAHOO_BULK = "https://query1.finance.yahoo.com/v8/finance/chart/2330.TW?interval=1d&range=10y"


class GzipTest(unittest.TestCase):
    def test_gzip_body_is_decoded(self):
        class Resp(io.BytesIO):
            headers = {"Content-Encoding": "gzip"}

        class Opener:
            def open(self, req, timeout):
                return Resp(gzip.compress('{"名稱": "台積電"}'.encode("utf-8")))
        self.assertEqual(net.http_json("https://example.com/x", opener=Opener(), headers={"Accept-Encoding": "gzip"}), {"名稱": "台積電"})


class HostSlotTest(unittest.TestCase):
    def test_same_host_never_exceeds_limit(self):
        limit = net.HOST_LIMITS["mis.twse.com.tw"]
        lock = threading.Lock()
        state = {"now": 0, "peak": 0}

        def call(_):
            with net.host_slot(MIS):
                with lock:
                    state["now"] += 1
                    state["peak"] = max(state["peak"], state["now"])
                time.sleep(0.02)
                with lock:
                    state["now"] -= 1

        with ThreadPoolExecutor(max_workers=10) as ex:
            list(ex.map(call, range(20)))
        self.assertEqual(state["peak"], limit)

    def test_live_and_bulk_use_separate_slots(self):
        self.assertEqual(net._kind(YAHOO_LIVE), "live")
        self.assertEqual(net._kind(YAHOO_BULK), "bulk")
        self.assertEqual(net._kind("https://query2.finance.yahoo.com/v10/finance/quoteSummary/0050.TW"), "bulk")
        # 日 K 本機快取的補抓走大下載連線，不跟美股報價搶
        self.assertEqual(net._kind("https://query1.finance.yahoo.com/v8/finance/chart/VTI?interval=1d&range=1mo"), "bulk")
        self.assertIsNot(net._slot(YAHOO_LIVE), net._slot(YAHOO_BULK))
        self.assertIs(net._slot(YAHOO_LIVE), net._slot(YAHOO_LIVE.replace("query1", "QUERY1")))

    def test_bulk_downloads_do_not_block_live_quotes(self):
        held = [net.host_slot(YAHOO_BULK) for _ in range(net.DEFAULT_HOST_LIMIT)]
        for h in held:
            h.__enter__()
        try:
            with net.host_slot(YAHOO_LIVE, wait=0.2):  # 大下載佔滿了，即時請求仍可立刻通過
                pass
            with self.assertRaises(TimeoutError):
                with net.host_slot(YAHOO_BULK, wait=0.1):
                    pass
        finally:
            for h in held:
                h.__exit__(None, None, None)


class MacCertTest(unittest.TestCase):
    """Mac 沒有憑證檔時改用系統根憑證；有憑證檔或不是 Mac 就不動。"""

    def _run(self, platform, cafile, tmp):
        import os
        import subprocess
        from types import SimpleNamespace
        from unittest.mock import patch
        pem = b"-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----\n"
        done = subprocess.CompletedProcess([], 0, stdout=pem)
        env = {k: v for k, v in os.environ.items() if k != "SSL_CERT_FILE"}
        with patch.object(net.sys, "platform", platform), patch.dict(net.os.environ, env, clear=True), \
             patch.object(net.ssl, "get_default_verify_paths", return_value=SimpleNamespace(cafile=cafile)), \
             patch.object(net.subprocess, "run", return_value=done) as run, \
             patch.object(net.tempfile, "gettempdir", return_value=tmp):
            changed = net.use_mac_system_certs()
            return changed, net.os.environ.get("SSL_CERT_FILE"), run.called

    def test_mac_without_cafile_exports_system_roots(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            changed, cert_file, _ = self._run("darwin", None, tmp)
            self.assertTrue(changed)
            self.assertEqual(Path(cert_file), Path(tmp) / "trading_mac_roots.pem")
            self.assertIn(b"BEGIN CERTIFICATE", Path(cert_file).read_bytes())

    def test_untouched_when_cafile_exists_or_not_mac(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(self._run("darwin", __file__, tmp), (False, None, False))
            self.assertEqual(self._run("win32", None, tmp), (False, None, False))


class TaiwanRootCertTests(unittest.TestCase):
    """新電腦的 Windows 還沒安裝 TWCA 根憑證時，證交所與櫃買中心也要能驗證。"""

    def test_default_https_context_trusts_twca_root(self):
        import hashlib
        import ssl
        from unittest.mock import patch
        from src.market import net
        der = ssl.PEM_cert_to_DER_cert(net.TWCA_GLOBAL_ROOT)
        self.assertEqual(hashlib.sha256(der).hexdigest(), "59769007f7685d0fcd50872f9f95d5755a5b2b457d81f3692b610a98672f0e1b")
        bare = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)  # 沒有任何根憑證的電腦
        with patch.object(ssl, "_create_default_https_context", lambda: bare):
            net.trust_tw_root()
            net.trust_tw_root()  # 重複呼叫不會疊加
            ctx = ssl._create_default_https_context()
        self.assertEqual(ctx.get_ca_certs(binary_form=True), [der])
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)  # 仍然完整驗證
        self.assertTrue(ctx.check_hostname)
        self.assertTrue(getattr(ssl._create_default_https_context, "_tw_root", False))  # 載入 net 就已生效


class PoliteLimitTests(unittest.TestCase):
    HOST = "mis.twse.com.tw"

    def setUp(self):
        from src.market import net
        self.net = net
        net._POLITE.clear()

    def tearDown(self):
        self.net._POLITE.clear()

    def test_requests_are_spaced(self):
        from unittest.mock import patch
        waits = []
        with patch.object(self.net.time, "sleep", side_effect=waits.append):
            for _ in range(4):
                self.net._polite_before(self.HOST)
        self.assertEqual(len(waits), 3)  # 第一次不用等，之後每次都要等
        gap = self.net.HOST_MIN_GAP[self.HOST]
        # sleep 被取代所以時間不前進：第 n 次要等的時間 ≈ n × 間隔（實際執行時每次只等一個間隔）
        for n, w in enumerate(waits, 1):
            self.assertAlmostEqual(w, n * gap, delta=0.05)

    def test_queue_longer_than_limit_times_out_without_growing(self):
        from unittest.mock import patch
        net = self.net
        with patch.object(net.time, "sleep"):
            while True:
                try:
                    net._polite_before(self.HOST)
                except TimeoutError:
                    break
        nxt = net._POLITE[self.HOST]["next"]
        with self.assertRaises(TimeoutError):
            net._polite_before(self.HOST)
        self.assertEqual(net._POLITE[self.HOST]["next"], nxt)  # 被拒的請求不會再把隊伍加長

    def test_unlisted_host_is_not_limited(self):
        self.net._polite_before("query1.finance.yahoo.com")
        self.assertNotIn("query1.finance.yahoo.com", self.net._POLITE)

    def test_refusal_blocks_then_escalates_and_success_resets(self):
        import http.client
        net = self.net
        net._polite_after(self.HOST, http.client.RemoteDisconnected("closed"))
        with self.assertRaises(net.HostBlocked):
            net._polite_before(self.HOST)
        first = net._POLITE[self.HOST]["until"]
        net._POLITE[self.HOST]["until"] = 0  # 假裝暫停結束
        net._polite_after(self.HOST, ConnectionResetError())
        self.assertGreater(net._POLITE[self.HOST]["until"] - net.time.monotonic(), net.BLOCK_STEPS[0] + 1)
        self.assertGreater(net._POLITE[self.HOST]["until"], first)
        net._polite_after(self.HOST, None)
        self.assertEqual(net._POLITE[self.HOST]["fails"], 0)

    def test_timeout_and_block_error_do_not_extend_block(self):
        net = self.net
        net._polite_after(self.HOST, TimeoutError("slow"))
        net._polite_after(self.HOST, net.HostBlocked("x"))
        self.assertEqual(net._POLITE[self.HOST]["until"], 0.0)

    def test_http_403_counts_as_refusal(self):
        import urllib.error
        net = self.net
        net._polite_after(self.HOST, urllib.error.HTTPError("u", 403, "no", {}, None))
        self.assertGreater(net._POLITE[self.HOST]["until"], 0)

if __name__ == "__main__":
    unittest.main()
