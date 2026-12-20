"""
對外連線的同時數量控管 (net.py)
各頁面、各執行緒池（組合風控預熱、情境回放、熱力圖…）可能同時對同一個資料來源發出幾十個請求，
加起來會互相搶頻寬、拖慢彼此，證交所 MIS 還會因此回得更慢。這裡替每個主機設一個上限，
超過的請求在本機排隊，不論從哪個執行緒池發出都一樣。
- 即時（報價、匯率、分時）與大下載（多年日 K、配息、成分股）分開計算：看盤頁的報價不會被組合風控的 10 年下載擋在後面。
- 排隊有時間上限：等太久就直接當作逾時，讓呼叫端走原本的失敗處理（重試、顯示錯誤），不要無限期卡著。
"""

import gzip
import http.client
import json
import os
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

# 實測：MIS 同時 2 條最快，再多反而變慢；Yahoo 在頻寬有限時 4 條以上也不會更快
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
FETCH_LOG: deque = deque(maxlen=120)  # 每一次對外請求的紀錄（網址、狀態、耗時、位元組），供前端「資料來源透明面板」顯示
LOG_LOCK = threading.Lock()

HOST_LIMITS = {"mis.twse.com.tw": 2}
DEFAULT_HOST_LIMIT = 4
# 禮貌限速（避免被對方當成攻擊）：同一個主機兩次請求至少隔 N 秒；被對方斷線或拒絕後先暫停一段時間，
# 連續失敗就拉長（60 秒 → 3 分鐘 → 10 分鐘），期間直接回報失敗、完全不送出請求。
# 限制：只管 HOST_MIN_GAP 列出的主機；暫停是整個程式共用，升級條件是改成官方 API 並用金鑰時再放寬。
HOST_MIN_GAP = {"mis.twse.com.tw": 0.4}
BLOCK_STEPS = (60, 180, 600)
SLOT_WAIT_SEC = 12  # 排隊最久等多久；超過就丟 TimeoutError

_LOCK = threading.Lock()
_SLOTS: Dict[Tuple[str, str], threading.BoundedSemaphore] = {}
_POLITE: Dict[str, Dict[str, float]] = {}  # 主機 → next（下一次最早可送出）、until（暫停到）、fails（連續被拒次數）
_LIVE_RANGES = ("range=1d", "range=5d")  # 日 K 本機快取的補抓（range=1mo）算大下載：不跟報價搶即時連線


MAC_ROOT_KEYCHAIN = "/System/Library/Keychains/SystemRootCertificates.keychain"


def use_mac_system_certs() -> bool:
    """Mac：python.org 的 Python 與打包版 .app 不會讀系統鑰匙圈，OpenSSL 預設的憑證檔常常不存在，
    結果每個 HTTPS 請求都 CERTIFICATE_VERIFY_FAILED。這時把系統根憑證匯出成 PEM，用 SSL_CERT_FILE 指給 OpenSSL
    （之後每次建立連線都會讀到）。已經有憑證檔（Homebrew Python、跑過 Install Certificates）或不是 Mac 就不動。
    限制：只含系統內建的根憑證，不含自己加到鑰匙圈的（例如公司代理伺服器的憑證）；遇到這種環境要改成一併匯出
    登入鑰匙圈，或讓使用者自己設定 SSL_CERT_FILE。回傳是否有改設定。"""
    if sys.platform != "darwin" or os.environ.get("SSL_CERT_FILE"):
        return False
    cafile = ssl.get_default_verify_paths().cafile  # 檔案不存在時是 None
    if cafile and os.path.isfile(cafile):
        return False
    try:
        pem = subprocess.run(["/usr/bin/security", "find-certificate", "-a", "-p", MAC_ROOT_KEYCHAIN],
                             capture_output=True, timeout=10, check=True).stdout
        if b"BEGIN CERTIFICATE" not in pem:
            return False
        path = Path(tempfile.gettempdir()) / "trading_mac_roots.pem"  # Mac 的暫存資料夾每個使用者各一個
        tmp = path.with_name(f"{path.stem}.{os.getpid()}.tmp")
        tmp.write_bytes(pem)
        tmp.replace(path)
    except (OSError, subprocess.SubprocessError) as e:
        print(f"讀取 Mac 系統根憑證失敗，HTTPS 連線可能會失敗：{e}", file=sys.stderr)
        return False
    os.environ["SSL_CERT_FILE"] = str(path)
    return True


# TWCA Global Root CA：證交所（MIS、OpenAPI、官網）與櫃買中心憑證鏈的根憑證。這是公開憑證，Windows 本來就信任
# （SHA-256 59769007f7685d0fcd50872f9f95d5755a5b2b457d81f3692b610a98672f0e1b）。
# 限制：2030-12-31 到期；證交所換憑證機構或到期前要更新這裡。
TWCA_GLOBAL_ROOT = """\
-----BEGIN CERTIFICATE-----
MIIFQTCCAymgAwIBAgICDL4wDQYJKoZIhvcNAQELBQAwUTELMAkGA1UEBhMCVFcx
EjAQBgNVBAoTCVRBSVdBTi1DQTEQMA4GA1UECxMHUm9vdCBDQTEcMBoGA1UEAxMT
VFdDQSBHbG9iYWwgUm9vdCBDQTAeFw0xMjA2MjcwNjI4MzNaFw0zMDEyMzExNTU5
NTlaMFExCzAJBgNVBAYTAlRXMRIwEAYDVQQKEwlUQUlXQU4tQ0ExEDAOBgNVBAsT
B1Jvb3QgQ0ExHDAaBgNVBAMTE1RXQ0EgR2xvYmFsIFJvb3QgQ0EwggIiMA0GCSqG
SIb3DQEBAQUAA4ICDwAwggIKAoICAQCwBdvI64zEbooh745NnHEKH1Jw7W2CnJfF
10xORUnLQEK1EjRsGcJ0pDFfhQKX7EMzClPSnIyOt7h52yvVavKOZsTuKwEHktSz
0ALfUPZVr2YOy+BHYC8rMjk1Ujoog/h7FsYYuGLWRyWRzvAZEk2tY/XTP3VfKfCh
MBwqoJimFb3u/Rk28OKRQ4/6ytYQJ0lM793B8YVwm8rqqFpD/G2Gb3PpN0Wp8DbH
zIh1HrtsBv+baz4X7GGqcXzGHaL3SekVtTzWoWH1EfcFbx39Eb7QMAfCKbAJTibc
46KokWofwpFFiFzlmLhxpRUZyXx1EcxwdE8tmx2RRP1WKKD+u4ZqyPpcC1jcxkt2
yKsi2XMPpfRaAok/T54igu6idFMqPVMnaR1sjjIsZAAmY2E2TqNGtz99sy2sbZCi
laLOz9qC5wc0GZbpuCGqKX6mOL6OKUohZnkfs8O1CWfe1tQHRvMq2uYiN2DLgbYP
oA/pyJV/v1WRBXrPPRXAb94JlAGD1zQbzECl8LibZ9WYkTunhHiVJqRaCPgrdLQA
BDzfuBSO6N+pjWxnkjMdwLfS7JLIvgm/LCkFbwJrnu+8vyq8W8BQj0FwcYeyTbcE
qYSjMq+u7msXi7Kx/mzhkIyIqJdIzshNy/MGz19qCkKxHh53L46g5pIOBvwFItIm
4TFRfTLcDwIDAQABoyMwITAOBgNVHQ8BAf8EBAMCAQYwDwYDVR0TAQH/BAUwAwEB
/zANBgkqhkiG9w0BAQsFAAOCAgEAXzSBdu+WHdXltdkCY4QWwa6gcFGn90xHNcgL
1yg9iXHZqjNB6hQbbCEAwGxCGX6faVsgQt+i0trEfJdLjbDorMjupWkEmQqSpqsn
LhpNgb+E1HAerUf+/UqdM+DyucRFCCEK2mlpc3INvjT+lIutwx4116KD7+U4x6WF
H6vPNOw/KP4M8VeGTslV9xzU2KV9Bnpv1d8Q34FOIWWxtuEXeZVFBs5fzNxGiWNo
RI2T9GRwoD2dKAXDOXC4Ynsg/eTb6QihuJ49CcdP+yz4k3ZB3lLg4VfSnQO8d57+
nile98FRYB/e2guyLXW3Q0iT5/Z5xoRdgFlglPx4mI88k1HtQJAH32RjJMtOcQWh
15QaiDLxInQirqWm2BJpTGCjAu4r7NRjkgtevi92a6O2JryPA9gK8kxkRr05YuWW
6zRjESjMlfGt7+/cgFhI6Uu46mWs6fyAtbXIRfmswZ/ZuepiiI7E8UuDEq3mi4TW
nsLrgxifarsbJGAzcMzs9zLzXNl5fe+epP7JI8Mk7hWSsT2RTyaGvWZzJBPqpK5j
wa19hAM8EHiGG3njxPPyBJUgriOCxLM6AGK/5jYk4Ve6xx6QddVfP5VhK8E7zeWz
aGHQRiapIVJpLesux+t3zqY6tQMzT3bR51xUAV3LePTJDL/PEo4XLSNolOer/qmy
KwbQBM0=
-----END CERTIFICATE-----
"""


def trust_tw_root() -> None:
    """Windows 的根憑證要等系統自己的連線第一次用到才會自動安裝，Python 只讀已安裝的：沒裝過 TWCA 根憑證的電腦，
    證交所與櫃買中心的請求全部 CERTIFICATE_VERIFY_FAILED（self signed certificate in certificate chain）。
    這裡在預設的 HTTPS 設定多信任這一張，其他驗證照舊（不會略過憑證檢查）。"""
    base = ssl._create_default_https_context
    if getattr(base, "_tw_root", False):
        return

    def context(*args, **kwargs):
        ctx = base(*args, **kwargs)
        ctx.load_verify_locations(cadata=TWCA_GLOBAL_ROOT)
        return ctx

    context._tw_root = True
    ssl._create_default_https_context = context


trust_tw_root()  # 載入模組就生效：線上更新只換 src/，不依賴 desktop.py（在 exe 裡）來呼叫


def _kind(url: str) -> str:
    """Yahoo 的多年日 K（range=1y 以上）與 quoteSummary 是大下載；其餘（報價、匯率、1d／5d 分時）視為即時。"""
    if "quoteSummary" in url:
        return "bulk"
    if "period1=" in url or ("range=" in url and not any(r in url for r in _LIVE_RANGES)):
        return "bulk"
    return "live"


def _slot(url: str) -> threading.BoundedSemaphore:
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    key = (host, _kind(url))
    with _LOCK:
        slot = _SLOTS.get(key)
        if slot is None:
            slot = _SLOTS[key] = threading.BoundedSemaphore(HOST_LIMITS.get(host, DEFAULT_HOST_LIMIT))
    return slot


class HostBlocked(ConnectionError):
    """這個主機剛拒絕或斷線，暫停期間不再送出請求。"""


def _polite_state(host: str) -> Dict[str, float]:
    return _POLITE.setdefault(host, {"next": 0.0, "until": 0.0, "fails": 0})


def _polite_before(host: str) -> None:
    gap = HOST_MIN_GAP.get(host)
    if not gap:
        return
    with _LOCK:
        st, now = _polite_state(host), time.monotonic()
        if now < st["until"]:
            raise HostBlocked(f"{host} 先前拒絕連線，暫停查詢 {int(st['until'] - now) + 1} 秒以免被當成攻擊")
        start = max(now, st["next"])
        if start - now > SLOT_WAIT_SEC:  # 排隊太長：跟 host_slot 一樣直接當逾時，不讓呼叫端卡住，也不再加長隊伍
            raise TimeoutError(f"{host} 排隊超過 {SLOT_WAIT_SEC} 秒")
        st["next"] = start + gap
    if start > now:
        time.sleep(start - now)


def _is_refusal(e: BaseException) -> bool:
    """對方把我們斷線或拒絕（不含單純逾時）。"""
    if isinstance(e, HostBlocked):
        return False
    if isinstance(e, urllib.error.HTTPError):
        return e.code in (403, 429, 503)
    if isinstance(e, urllib.error.URLError):
        return _is_refusal(e.reason) if isinstance(e.reason, BaseException) else False
    return isinstance(e, (ConnectionError, http.client.RemoteDisconnected))


def _polite_after(host: str, error: Optional[BaseException]) -> None:
    if host not in HOST_MIN_GAP:
        return
    with _LOCK:
        st = _polite_state(host)
        if error is None:
            st["fails"] = 0
        elif _is_refusal(error):
            st["until"] = time.monotonic() + BLOCK_STEPS[min(int(st["fails"]), len(BLOCK_STEPS) - 1)]
            st["fails"] += 1


@contextmanager
def host_slot(url: str, wait: float = SLOT_WAIT_SEC):
    """用法：with host_slot(url): 送出請求並讀完回應。只包住網路 I/O，裡面不要再拿其他鎖。"""
    slot = _slot(url)
    if not slot.acquire(timeout=wait):
        host = urllib.parse.urlsplit(url).hostname
        raise TimeoutError(f"{host} 同時連線太多，排隊超過 {wait:g} 秒")
    try:
        yield
    finally:
        slot.release()


def http_bytes(url: str, timeout: float = 8, opener: Any = None,
               headers: Optional[Dict[str, str]] = None, body: Any = None) -> bytes:
    """所有資料來源共用的對外請求：帶 UA、受連線上限控管、寫入 FETCH_LOG；失敗時記錄後再拋出。
    headers 用來放認證（例如 FinMind token），不會寫進紀錄；不要把金鑰放在網址裡。
    body 不是 None 時改用 POST 送出 JSON（期交所行情 API 用）。"""
    started = time.time()
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    rec = {"time": datetime.now().strftime("%H:%M:%S"), "url": url, "status": "ERR", "ms": 0, "bytes": 0, "error": None}
    try:
        if body is None:
            req = urllib.request.Request(url, headers={**UA, **(headers or {})})
        else:
            req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"),
                                         headers={**UA, "Content-Type": "application/json", **(headers or {})})
        opener_open = opener.open if opener else urllib.request.urlopen
        _polite_before(host)
        with host_slot(url), opener_open(req, timeout=timeout) as resp:
            raw = resp.read()
            if (getattr(resp, "headers", None) or {}).get("Content-Encoding") == "gzip":  # 呼叫端有帶 Accept-Encoding 才會發生
                raw = gzip.decompress(raw)
            rec["status"] = getattr(resp, "status", 200)
            rec["bytes"] = len(raw)
        _polite_after(host, None)
        return raw
    except Exception as e:
        _polite_after(host, e)
        rec["error"] = str(e)
        raise
    finally:
        rec["ms"] = int((time.time() - started) * 1000)
        with LOG_LOCK:
            FETCH_LOG.appendleft(rec)


def http_json(url: str, timeout: float = 8, opener: Any = None,
              headers: Optional[Dict[str, str]] = None, body: Any = None) -> Any:
    return json.loads(http_bytes(url, timeout, opener, headers, body).decode("utf-8", errors="replace"))
