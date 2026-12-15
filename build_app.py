"""
自動打包腳本 (build_app.py)
一鍵將專案打包成桌面視窗程式（desktop.py：獨立視窗＋載入動畫，沒有黑色主控台）。
在哪個系統執行就打包成那個系統的程式（PyInstaller 不能跨系統打包）。

Windows：
1. 資料夾版: dist/股票交易分析系統/（exe＋_internal，直接執行最快；自己測試用這個）
2. 整合安裝程式: dist/股票交易分析系統_Setup.exe（內容就是資料夾版，加上安裝、捷徑與解除安裝；給別人用這個）
3. 加 --portable 才另外產生免安裝單一執行檔: dist/股票交易分析系統.exe（每次啟動先解壓縮，較慢；放隨身碟用）

Mac：
1. 應用程式: dist/股票交易分析系統.app（雙擊開啟；可拖到「應用程式」資料夾）
2. 安裝映像檔: dist/股票交易分析系統.dmg（給別人用：打開後把程式拖到「應用程式」）

用法：python build_app.py [--portable]（Mac 用 python3，--portable 只有 Windows 有）
需要：pip install -r requirements-desktop.txt（pywebview、pyinstaller）；有 Pillow 時 Windows 單一 exe 會有啟動圖、Mac 版會有程式圖示。
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

# 確保輸出不因 Windows cp950 編碼報錯
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = Path(__file__).resolve().parent
DIST_DIR = ROOT / "dist"
BUILD_DIR = ROOT / "build"
WEB_DIR = ROOT / "web"
ICON_PATH = ROOT / "app.ico"


_progress = {"n": 0, "total": 3}


def step(title: str) -> None:
    _progress["n"] += 1
    print(f"\n[{_progress['n']}/{_progress['total']}] {title}")


def get_pyinstaller_cmd() -> list:
    candidates = [
        shutil.which("pyinstaller"),
        r"C:\Users\code0\AppData\Local\Programs\Python\Python310\Scripts\pyinstaller.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return [str(c)]
    return [sys.executable, "-m", "PyInstaller"]


APP_NAME = "股票交易分析系統"
APP_DIR = DIST_DIR / APP_NAME  # 資料夾版（安裝程式用）
IS_MAC = sys.platform == "darwin"
MAC_BUNDLE_ID = "io.github.code09128.ai-stock-trading"


def build_web_dir() -> Path:
    """前端打包（TSX → 壓縮的 app.bundle.js）。前端一定要先打包才能執行，所以沒有 Node.js 或編譯失敗都直接中止，
    不會產出白屏的版本。"""
    import build_web
    return build_web.build()


def make_splash_image():
    """單一 exe 解壓縮期間顯示的啟動圖（PyInstaller --splash）。沒有 Pillow 就略過，不影響打包。"""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        print("  [略過] 沒有 Pillow，單一 exe 不加啟動圖（pip install pillow 可加上）")
        return None
    w, h = 520, 300
    img = Image.new("RGB", (w, h), "#0d1117")
    d = ImageDraw.Draw(img)
    # 圖示：藍色漸層圓角方塊＋兩根 K 棒（與 index.html 的載入動畫一致）
    logo = Image.new("RGB", (72, 72))
    for y in range(72):
        for x in range(72):
            t = (x + y) / 142
            logo.putpixel((x, y), (int(14 + (79 - 14) * t), int(165 + (70 - 165) * t), int(233 + (229 - 233) * t)))
    mask = Image.new("L", (72, 72), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 71, 71), radius=16, fill=255)
    lx, ly = (w - 72) // 2, 52
    img.paste(logo, (lx, ly), mask)
    s = 72 / 32
    for x1, y1, x2, y2, wick, fill in ((9.5, 10, 14.5, 22, (12, 6, 12, 25), True), (18.5, 8, 23.5, 18, (21, 5, 21, 22), False)):
        d.line([(lx + wick[0] * s, ly + wick[1] * s), (lx + wick[2] * s, ly + wick[3] * s)], fill="white", width=4)
        d.rounded_rectangle((lx + x1 * s, ly + y1 * s, lx + x2 * s, ly + y2 * s), radius=2,
                            fill="white" if fill else (36, 110, 230), outline="white", width=4)

    def font(size, bold=False):
        for name in (("msjhbd.ttc", "msjh.ttc") if bold else ("msjh.ttc",)) + ("arial.ttf",):
            try:
                return ImageFont.truetype(name, size)
            except OSError:
                continue
        return ImageFont.load_default()

    for text, y, size, color, bold in ((APP_NAME, 150, 28, "#dde2e9", True), ("AI STOCK TRADING ANALYSIS", 194, 12, "#6b7584", False),
                                       ("正在啟動…", 246, 14, "#9aa4b2", False)):
        f = font(size, bold)
        tw = d.textlength(text, font=f)
        d.text(((w - tw) / 2, y), text, font=f, fill=color)
    d.rounded_rectangle((150, 232, 370, 235), radius=2, fill="#222934")
    d.rounded_rectangle((150, 232, 238, 235), radius=2, fill="#3987e5")
    out = BUILD_DIR / "splash.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out)
    return out


def make_version_file() -> Path:
    """把 src/version.py 的版本號寫入 build/version.json，打包版靠它判斷線上更新是否比自己新。"""
    import json
    from datetime import datetime
    from src.version import APP_VERSION
    ver = {"version": APP_VERSION, "built_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S")}
    out = BUILD_DIR / "version.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(ver, ensure_ascii=False, indent=2), encoding="utf-8")
    return out


def icon_args() -> list:
    """Mac 的 .app 圖示要 .icns：PyInstaller 會用 Pillow 把 app.ico 轉過去，沒有 Pillow 就用預設圖示（不影響打包）。"""
    if IS_MAC:
        try:
            import PIL  # noqa: F401  只檢查有沒有安裝
        except ImportError:
            print("  [略過] 沒有 Pillow，Mac 版用預設圖示（pip3 install pillow 可加上）")
            return []
    return [f"--icon={ICON_PATH}"]


def pyinstaller_base(web_dir: Path, name: str, mode: str) -> list:
    """桌面版共用參數：desktop.py 為入口、無主控台（--windowed；Mac 上會產生 .app）。
    --add-data 的分隔符號 Windows 是「;」、Mac 是「:」，用 os.pathsep。"""
    sep = os.pathsep
    return get_pyinstaller_cmd() + [
        "--noconfirm",
        "--clean",
        mode,
        "--windowed",
        f"--name={name}",
        *icon_args(),
        f"--add-data={web_dir}{sep}web",
        f"--add-data={ROOT / '.env.example'}{sep}.",
        f"--add-data={ICON_PATH}{sep}.",  # 系統匣圖示
        f"--add-data={make_version_file()}{sep}.",
        "--collect-submodules=src",
        f"--workpath={BUILD_DIR / mode.strip('-')}",
        f"--specpath={BUILD_DIR}",
    ]


def check_desktop_deps() -> None:
    try:
        import webview  # noqa: F401  只檢查有沒有安裝
    except ImportError:
        raise RuntimeError("缺少 pywebview，請先執行：pip install -r requirements-desktop.txt") from None


def build_portable_exe(web_dir: Path) -> Path:
    """第一步：單一便攜式 exe（啟動時解壓縮到暫存區，期間顯示啟動圖）"""
    step(f"正在打包單一可執行檔 ({APP_NAME}.exe)...")
    cmd = pyinstaller_base(web_dir, APP_NAME, "--onefile")
    splash = make_splash_image()
    if splash:
        cmd.append(f"--splash={splash}")
    cmd.append(str(ROOT / "desktop.py"))

    res = subprocess.run(cmd, cwd=str(ROOT))
    if res.returncode != 0:
        raise RuntimeError("PyInstaller 打包可執行檔失敗！")

    exe_path = DIST_DIR / f"{APP_NAME}.exe"
    if not exe_path.exists():
        raise FileNotFoundError(f"未找到產生的 exe: {exe_path}")

    size_mb = exe_path.stat().st_size / (1024 * 1024)
    print(f"  [OK] 成功產生單一可執行檔: {exe_path} ({size_mb:.2f} MB)")
    return exe_path


def build_app_folder(web_dir: Path) -> Path:
    """第二步：資料夾版（exe＋_internal），不必解壓縮，給安裝程式用"""
    step(f"正在打包資料夾版 ({APP_DIR})...")
    cmd = pyinstaller_base(web_dir, APP_NAME, "--onedir") + [str(ROOT / "desktop.py")]
    # --noconfirm 會整個刪掉舊的輸出資料夾：直接在 dist 裡執行過的話，裡面的使用者資料與金鑰要先搬開再放回來
    keep_dir = BUILD_DIR / "keep_user_files"
    kept = []
    if keep_dir.exists():
        shutil.rmtree(keep_dir)
    for item in ("data", "logs", ".env"):
        if (APP_DIR / item).exists():
            keep_dir.mkdir(parents=True, exist_ok=True)
            shutil.move(str(APP_DIR / item), str(keep_dir / item))
            kept.append(item)
    try:
        res = subprocess.run(cmd, cwd=str(ROOT))
    finally:
        APP_DIR.mkdir(parents=True, exist_ok=True)
        for item in kept:
            if (APP_DIR / item).exists():  # 不該發生：保險起見不覆蓋
                continue
            shutil.move(str(keep_dir / item), str(APP_DIR / item))
        if kept:
            print(f"  [OK] 已保留資料夾版裡的 {'、'.join(kept)}")
    if res.returncode != 0:
        raise RuntimeError("PyInstaller 打包資料夾版失敗！")
    if not (APP_DIR / f"{APP_NAME}.exe").exists():
        raise FileNotFoundError(f"未找到產生的資料夾版: {APP_DIR}")
    size_mb = sum(f.stat().st_size for f in APP_DIR.rglob("*") if f.is_file()) / (1024 * 1024)
    print(f"  [OK] 成功產生資料夾版: {APP_DIR} ({size_mb:.2f} MB)")
    return APP_DIR


def create_installer_script() -> Path:
    """準備安裝程式的原始碼 installer_main.py"""
    installer_code = r'''"""
股票交易分析系統 - 一鍵安裝精靈
安裝到「執行安裝程式的資料夾」底下的「股票交易分析系統」資料夾（沒有寫入權限時改裝到 %LOCALAPPDATA%\TradingSystem），
並在桌面（支援 OneDrive 桌面）與開始功能表建立捷徑。
"""
import base64
import ctypes
import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

APP_NAME = "股票交易分析系統"
LEGACY_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / "TradingSystem"
# Windows Known Folder ID（桌面被 OneDrive 接管時，路徑不是 %USERPROFILE%\Desktop）
FOLDERID_DESKTOP = "{B4BFCC3A-DB2C-424C-B029-7FE99A87C641}"
FOLDERID_PROGRAMS = "{A77F5D77-2E2B-44C3-A6A2-ABA601054A51}"


class _GUID(ctypes.Structure):
    _fields_ = [("Data1", ctypes.c_ulong), ("Data2", ctypes.c_ushort), ("Data3", ctypes.c_ushort),
                ("Data4", ctypes.c_ubyte * 8)]


def known_folder(folder_id: str, fallback: Path) -> Path:
    """用 SHGetKnownFolderPath 取得實際的系統資料夾路徑。"""
    try:
        u = uuid.UUID(folder_id)
        g = _GUID(u.fields[0], u.fields[1], u.fields[2], (ctypes.c_ubyte * 8).from_buffer_copy(u.bytes[8:]))
        out = ctypes.c_wchar_p()
        if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(g), 0, None, ctypes.byref(out)) == 0:
            path = out.value
            ctypes.windll.ole32.CoTaskMemFree(out)
            if path:
                return Path(path)
    except Exception:
        pass
    return fallback


def create_shortcut(target: Path, shortcut: Path, icon: Path, work_dir: Path) -> bool:
    """用 PowerShell 建立 .lnk。指令以 UTF-16 編碼傳遞，中文路徑不會變亂碼；回傳捷徑檔是否真的存在。"""
    q = lambda p: str(p).replace("'", "''")  # noqa: E731  PowerShell 單引號字串跳脫
    ps = (
        "$s = New-Object -ComObject WScript.Shell;"
        f"$l = $s.CreateShortcut('{q(shortcut)}');"
        f"$l.TargetPath = '{q(target)}';"
        f"$l.WorkingDirectory = '{q(work_dir)}';"
        f"$l.IconLocation = '{q(icon)},0';"
        f"$l.Description = '{APP_NAME}';"
        "$l.Save()"
    )
    encoded = base64.b64encode(ps.encode("utf-16-le")).decode("ascii")
    try:
        shortcut.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                        "-EncodedCommand", encoded], check=False, capture_output=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        pass
    return shortcut.exists()


def writable(d: Path) -> bool:
    try:
        d.mkdir(parents=True, exist_ok=True)
        probe = d / ".write_test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
        return True
    except Exception:
        return False


POINTER = LEGACY_DIR.parent / APP_NAME / "install_location.txt"  # 記錄上次安裝位置，重裝到別處時可搬資料


def previous_installs() -> list:
    found = []
    try:
        p = Path(POINTER.read_text(encoding="utf-8").strip())
        if p.is_dir():
            found.append(p)
    except OSError:
        pass
    if LEGACY_DIR.is_dir():
        found.append(LEGACY_DIR)
    return found


def remember_install(install_dir: Path) -> None:
    try:
        POINTER.parent.mkdir(parents=True, exist_ok=True)
        POINTER.write_text(str(install_dir), encoding="utf-8")
    except OSError:
        pass


def source_project_of(install_dir: Path):
    """安裝位置在原始碼專案的 dist\\ 裡時回傳專案根目錄：程式會改用專案的 data\\（同 src/server/config.py 的 _source_project_of）。"""
    dist = install_dir.parent
    if dist.name.lower() == "dist" and (dist.parent / "run.py").is_file() and (dist.parent / "src" / "server").is_dir():
        return dist.parent
    return None


def confirm_project_dir(install_dir: Path) -> bool:
    """裝在專案 dist\\ 裡時先問：否則使用者會以為持股與交易紀錄不見了。"""
    project = source_project_of(install_dir)
    if project is None:
        return True
    msg = (f"安裝位置在原始碼專案的 dist 資料夾裡：\n{install_dir}\n\n"
           f"裝在這裡，程式會使用專案的資料：\n{project / 'data'}\n不會使用你上次安裝的持股與交易紀錄。\n\n"
           "一般使用請按「否」，把安裝程式移到別的資料夾再執行。\n仍要安裝在這裡嗎？")
    print("  [注意] " + msg)
    try:
        return ctypes.windll.user32.MessageBoxW(0, msg, "安裝位置提醒", 0x04 | 0x30 | 0x100) == 6  # 預設「否」
    except Exception:
        return True


def choose_install_dir() -> Path:
    setup_dir = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else Path.cwd()
    preferred = setup_dir / APP_NAME
    if writable(preferred):
        return preferred
    print(f"  [提示] {preferred} 沒有寫入權限，改安裝到 {LEGACY_DIR}")
    LEGACY_DIR.mkdir(parents=True, exist_ok=True)
    return LEGACY_DIR


def main():
    if sys.platform == "win32":
        try:
            os.system(f"title {APP_NAME} 安裝精靈")
        except Exception:
            pass

    print("=" * 60)
    print(f"        * {APP_NAME} - 安裝精靈 *")
    print("=" * 60)

    install_dir = choose_install_dir()
    if not confirm_project_dir(install_dir):
        print("已取消安裝，沒有變更任何程式檔案。")
        return
    print(f"正在安裝至: {install_dir}")

    base_dir = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    target_exe = install_dir / f"{APP_NAME}.exe"
    target_ico = install_dir / "app.ico"
    # 資料夾版（exe＋_internal）：先清掉舊的 _internal，避免殘留上一版的檔案；data\ 與 .env 不在裡面，不受影響
    try:
        if (install_dir / "_internal").exists():
            shutil.rmtree(install_dir / "_internal")
        shutil.copytree(base_dir / "app", install_dir, dirs_exist_ok=True)
    except PermissionError:
        msg = f"{APP_NAME} 正在執行中，無法覆蓋程式檔案。\n請先關閉程式視窗，再重新執行安裝程式。"
        print("  [失敗] " + msg)
        try:
            ctypes.windll.user32.MessageBoxW(0, msg, "安裝失敗", 0x10)
        except Exception:
            pass
        sys.exit(1)
    if (base_dir / "app.ico").exists():
        shutil.copy2(base_dir / "app.ico", target_ico)
    if (base_dir / ".env.example").exists():
        shutil.copy2(base_dir / ".env.example", install_dir / ".env.example")
    # 上次安裝在別的位置（或舊版的 %LOCALAPPDATA%\TradingSystem）：把金鑰（.env）與使用者資料（data\）帶過來
    for old in previous_installs():
        if old == install_dir:
            continue
        if (old / ".env").exists() and not (install_dir / ".env").exists():
            shutil.copy2(old / ".env", install_dir / ".env")
            print(f"  [OK] 已沿用上次的金鑰設定（{old}）")
        if (old / "data").is_dir() and not (install_dir / "data").exists():
            shutil.copytree(old / "data", install_dir / "data")
            print(f"  [OK] 已沿用上次的持股與交易紀錄（{old / 'data'}）")
    remember_install(install_dir)
    print("  [OK] 程式檔案安裝完成")

    icon = target_ico if target_ico.exists() else target_exe
    desktop = known_folder(FOLDERID_DESKTOP, Path.home() / "Desktop")
    programs = known_folder(FOLDERID_PROGRAMS,
                            Path(os.environ.get("APPDATA", str(Path.home()))) / "Microsoft" / "Windows" / "Start Menu" / "Programs")
    desktop_lnk = desktop / f"{APP_NAME}.lnk"
    start_lnk = programs / f"{APP_NAME}.lnk"
    created = []
    for label, lnk in (("桌面捷徑", desktop_lnk), ("開始功能表捷徑", start_lnk)):
        if create_shortcut(target_exe, lnk, icon, install_dir):
            created.append(lnk)
            print(f"  [OK] 已建立{label}: {lnk}")
        else:
            print(f"  [失敗] 無法建立{label}（{lnk}），可以直接執行 {target_exe}")

    # 解除安裝：Windows 批次檔必須用 CRLF 換行，否則中文會被 cmd 切成亂碼指令
    uninstaller = install_dir / "解除安裝.bat"
    lines = [
        "@echo off",
        "chcp 65001 >nul",
        f"echo 正在解除安裝 {APP_NAME}...",
        *[f'del "{lnk}" 2>nul' for lnk in created],
        "echo 正在移除程式檔案（你的資料 data 資料夾與金鑰 .env 會保留）...",
        *[f'del "{install_dir / n}" 2>nul' for n in (f"{APP_NAME}.exe", "app.ico", ".env.example")],
        f'rmdir /s /q "{install_dir / "_internal"}" 2>nul',
        f'rmdir /s /q "{install_dir / "logs"}" 2>nul',
        "echo 解除安裝已完成！",
        f"echo 你的持股、交易紀錄與金鑰仍保留在：{install_dir}",
        "echo 不需要的話，可以直接刪除整個資料夾。",
        "pause",
        '(goto) 2>nul & del "%~f0"',  # 最後刪掉這個批次檔本身
    ]
    uninstaller.write_bytes(("\r\n".join(lines) + "\r\n").encode("utf-8"))
    print(f"  [OK] 已產生解除安裝工具: {uninstaller}")

    print("\n" + "=" * 60)
    where = "桌面" if desktop_lnk in created else f"安裝資料夾（{install_dir}）"
    print(f"  * 安裝完成！可以從{where}開啟「{APP_NAME}」。")
    print("=" * 60)

    try:
        res = ctypes.windll.user32.MessageBoxW(
            0, f"{APP_NAME} 已安裝完成！\n安裝位置：{install_dir}\n捷徑：{where}\n\n是否立即啟動？",
            "安裝成功", 0x00000004 | 0x00000040)
        if res == 6:
            os.startfile(str(target_exe))
    except Exception as e:
        print(f"啟動提示: {e}")


if __name__ == "__main__":
    main()
'''
    script_path = ROOT / "installer_main.py"
    script_path.write_text(installer_code, encoding="utf-8")
    return script_path


def build_installer_exe(app_dir: Path) -> Path:
    """第三步：將資料夾版與安裝腳本打包成單一 Setup 安裝程式"""
    step("正在製作安裝包 (股票交易分析系統_Setup.exe)...")
    installer_script = create_installer_script()

    cmd = get_pyinstaller_cmd() + [
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name=股票交易分析系統_Setup",
        f"--icon={ICON_PATH}",
        f"--workpath={BUILD_DIR / 'setup'}",
        f"--specpath={BUILD_DIR}",
        f"--add-data={app_dir};app",
        f"--add-data={ICON_PATH};.",
        f"--add-data={ROOT / '.env.example'};.",
        str(installer_script),
    ]
    
    res = subprocess.run(cmd, cwd=str(ROOT))
    if res.returncode != 0:
        raise RuntimeError("PyInstaller 打包安裝程式失敗！")
    
    installer_path = DIST_DIR / "股票交易分析系統_Setup.exe"
    if not installer_path.exists():
        raise FileNotFoundError(f"未找到產生的安裝包: {installer_path}")
    
    size_mb = installer_path.stat().st_size / (1024 * 1024)
    print(f"  [OK] 成功產生安裝包: {installer_path} ({size_mb:.2f} MB)")
    return installer_path


def build_mac_app(web_dir: Path) -> Path:
    """Mac：資料夾模式加 --windowed 會產生 .app。資料不放在 .app 裡（見 config.get_app_dir），所以不用像 Windows 先搬開。
    在 Apple 晶片的 Mac 上打包只能在 Apple 晶片執行，Intel Mac 要在 Intel Mac 上另外打包。"""
    step(f"正在打包 Mac 應用程式 ({APP_NAME}.app)...")
    cmd = pyinstaller_base(web_dir, APP_NAME, "--onedir") + [
        f"--osx-bundle-identifier={MAC_BUNDLE_ID}",
        str(ROOT / "desktop.py"),
    ]
    res = subprocess.run(cmd, cwd=str(ROOT))
    if res.returncode != 0:
        raise RuntimeError("PyInstaller 打包 .app 失敗！")
    app = DIST_DIR / f"{APP_NAME}.app"
    if not app.is_dir():
        raise FileNotFoundError(f"未找到產生的 .app: {app}")
    size_mb = sum(f.stat().st_size for f in app.rglob("*") if f.is_file() and not f.is_symlink()) / (1024 * 1024)
    print(f"  [OK] 成功產生應用程式: {app} ({size_mb:.2f} MB)")
    return app


def build_mac_dmg(app: Path) -> Path:
    """Mac：用系統內建的 hdiutil 做 .dmg，裡面放程式和「應用程式」資料夾的捷徑，打開後拖過去就安裝好。"""
    step(f"正在製作安裝映像檔 ({APP_NAME}.dmg)...")
    staging = BUILD_DIR / "dmg"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    shutil.copytree(app, staging / app.name, symlinks=True)  # .app 裡的框架靠符號連結，不能展開
    (staging / "Applications").symlink_to("/Applications")
    dmg = DIST_DIR / f"{APP_NAME}.dmg"
    res = subprocess.run(["hdiutil", "create", "-volname", APP_NAME, "-srcfolder", str(staging),
                          "-ov", "-format", "UDZO", str(dmg)])
    shutil.rmtree(staging, ignore_errors=True)
    if res.returncode != 0 or not dmg.exists():
        raise RuntimeError("hdiutil 製作 .dmg 失敗！")
    print(f"  [OK] 成功產生安裝映像檔: {dmg} ({dmg.stat().st_size / (1024 * 1024):.2f} MB)")
    return dmg


def main_mac():
    _progress["total"] = 3
    print("=" * 60)
    print(f"開始構建 {APP_NAME} Mac 程式（.app＋.dmg）")
    print("=" * 60)
    if "--portable" in sys.argv[1:]:
        print("  [略過] --portable 只有 Windows 版有；Mac 的 .app 本身就是免安裝，直接複製就能用")
    check_desktop_deps()
    web_dir = build_web_dir()
    app = build_mac_app(web_dir)
    dmg = build_mac_dmg(app)
    step("全部打包構建完成！")
    print("=" * 60)
    print(f"1. 應用程式（雙擊開啟，可拖到「應用程式」）: {app}")
    print(f"2. 安裝映像檔（給別人用）:                 {dmg}")
    print("   沒有簽章：別人第一次開啟要在程式上按右鍵 →「打開」（或到「系統設定 → 隱私權與安全性」按「強制打開」）")
    print("=" * 60)


def main():
    if IS_MAC:
        main_mac()
        return
    portable = "--portable" in sys.argv[1:]
    _progress["total"] = 4 if portable else 3
    print("=" * 60)
    print(f"開始構建 {APP_NAME} Windows 程式（資料夾版＋安裝包{'＋單一執行檔' if portable else ''}）")
    print("=" * 60)

    check_desktop_deps()
    web_dir = build_web_dir()
    portable_exe = build_portable_exe(web_dir) if portable else None
    app_dir = build_app_folder(web_dir)
    installer_exe = build_installer_exe(app_dir)

    step("全部打包構建完成！")
    print("=" * 60)
    print(f"1. 資料夾版（自己測試，直接執行）: {app_dir / (APP_NAME + '.exe')}")
    print(f"2. 一鍵安裝程式（給別人用）:       {installer_exe}")
    old_portable = DIST_DIR / f"{APP_NAME}.exe"
    if portable_exe:
        print(f"3. 免安裝單一執行檔:               {portable_exe}")
    elif old_portable.exists():
        print(f"※ {old_portable.name} 是之前打包的舊版，這次沒有更新（要更新請加 --portable）")
    print("=" * 60)


if __name__ == "__main__":
    main()
