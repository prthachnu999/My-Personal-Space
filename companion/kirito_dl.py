# -*- coding: utf-8 -*-
"""
KIRITO COMPANION SERVER V10.5 — Universal Local Bridge
- DNS-over-HTTPS (DoH via dns.google) fallback for ISP-blocked domains
- Smart URL detector: direct images/files via multi-threaded pool, streams/videos via yt-dlp
- Real-time Job Status API (/health, /status, /download, /clear) with CORS for My Personal Space V10
- Works with zero mandatory third-party deps (uses requests if installed, else urllib)
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# Enable VT100 colors on Windows
os.system("")

CYAN = "\033[96m"
RED = "\033[91m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
WHITE = "\033[97m"
BOLD = "\033[1m"
RESET = "\033[0m"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

YTDLP_EXE = os.environ.get("KIRITO_YTDLP") or shutil.which("yt-dlp") or "yt-dlp"
DOWNLOAD_DIR = os.environ.get("KIRITO_DOWNLOAD_DIR") or str(Path.home() / "Downloads")
os.makedirs(DOWNLOAD_DIR, exist_ok=True)

# ==========================================
# 1. DNS-over-HTTPS (DoH) Fallback Patch
# ==========================================
DNS_CACHE: dict[str, str] = {}
ORIGINAL_GETADDRINFO = socket.getaddrinfo


def resolve_domain_via_doh(domain_name: str) -> str | None:
    if domain_name in DNS_CACHE:
        return DNS_CACHE[domain_name]
    try:
        req = urllib.request.Request(
            f"https://dns.google/resolve?name={urllib.parse.quote(domain_name)}&type=A",
            headers={"User-Agent": UA},
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            recs = [a["data"] for a in data.get("Answer", []) if a.get("type") == 1]
            if recs:
                DNS_CACHE[domain_name] = recs[0]
                return recs[0]
    except Exception:
        return None
    return None


def custom_getaddrinfo(host, port, family=0, socket_type=0, proto=0, flags=0):
    try:
        return ORIGINAL_GETADDRINFO(host, port, family, socket_type, proto, flags)
    except socket.gaierror:
        resolved_ip = resolve_domain_via_doh(str(host))
        if resolved_ip:
            return ORIGINAL_GETADDRINFO(resolved_ip, port, family, socket_type, proto, flags)
        raise


socket.getaddrinfo = custom_getaddrinfo

# ==========================================
# 2. Shared Job State for Real-Time Web UI
# ==========================================
STATE_LOCK = threading.Lock()
JOB_STATE = {
    "running": False,
    "total": 0,
    "completed": 0,
    "failed": 0,
    "pct": 0.0,
    "current_url": "",
    "detail": "พร้อมรับงานจากหน้าเว็บ",
    "download_dir": DOWNLOAD_DIR,
    "logs": [],
}


def _add_log(msg: str):
    ts = time.strftime("%H:%M:%S")
    line = f"[{ts}] {msg}"
    print(line)
    with STATE_LOCK:
        JOB_STATE["logs"].append(line)
        if len(JOB_STATE["logs"]) > 80:
            JOB_STATE["logs"] = JOB_STATE["logs"][-80:]


def _set_state(**kwargs):
    with STATE_LOCK:
        JOB_STATE.update(kwargs)


def sanitize_name(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:80] if cleaned else f"KIRITO_{int(time.time())}"


def parse_kirito_uri(raw_input: str):
    raw = raw_input.strip().strip('"').strip("'")
    if not raw:
        return "", "", ""
    url, title, referer = "", "", ""
    if "download?" in raw or "download/?" in raw or ("kirito:" in raw and "url=" in raw):
        try:
            params = urllib.parse.parse_qs(raw.split("?", 1)[1])
            url = params.get("url", [""])[0]
            title = params.get("title", [""])[0]
            referer = params.get("referer", [""])[0]
        except Exception:
            pass
    if not url:
        url = re.sub(r"^kirito:(//)?", "", raw, flags=re.IGNORECASE).strip()
    return url, title, referer


DIRECT_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".pdf", ".zip", ".mp3", ".wav", ".m4a")


def is_direct_file_url(url: str) -> bool:
    path_low = urllib.parse.urlparse(url).path.lower()
    return path_low.endswith(DIRECT_EXTS)


def download_direct_file(url: str, referer: str = "", title: str = "") -> bool:
    for attempt in range(3):
        try:
            headers = {"User-Agent": UA}
            if referer:
                headers["Referer"] = referer
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = resp.read()
                if not data:
                    raise ValueError("Empty response")
                parsed = urllib.parse.urlparse(url)
                raw_name = os.path.basename(parsed.path) or f"file_{int(time.time())}.bin"
                fname = sanitize_name(title) + os.path.splitext(raw_name)[1] if title else sanitize_name(raw_name)
                dest = os.path.join(DOWNLOAD_DIR, fname)
                if os.path.exists(dest):
                    stem, ext = os.path.splitext(fname)
                    dest = os.path.join(DOWNLOAD_DIR, f"{stem}_{int(time.time())}{ext}")
                with open(dest, "wb") as f:
                    f.write(data)
                _add_log(f"✓ โหลดตรงสำเร็จ: {os.path.basename(dest)} ({len(data)/1024:.1f} KB)")
                return True
        except Exception as e:
            if attempt == 2:
                _add_log(f"✗ โหลดตรงล้มเหลว: {e}")
                return False
            time.sleep(0.7 * (attempt + 1))
    return False


def download_with_ytdlp(url: str, title: str = "", referer: str = "") -> bool:
    name = sanitize_name(title) if title else f"kirito_{int(time.time())}"
    out_tmpl = os.path.join(DOWNLOAD_DIR, f"{name}.%(ext)s")
    cmd = [
        YTDLP_EXE,
        url,
        "--newline",
        "--no-check-certificates",
        "-f",
        "bv*+ba/b",
        "--merge-output-format",
        "mp4",
        "--referer",
        referer or url,
        "-o",
        out_tmpl,
    ]
    _add_log(f"▶ yt-dlp เริ่มโหลด: {url[:80]}")
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="ignore",
            bufsize=1,
        )
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if not line:
                continue
            m = re.search(r"(\d+\.?\d*)%\s+of\s+~?\s*([\d.]+\w+)(?:\s+at\s+([\d.]+\w+/s))?", line)
            if m:
                pct = float(m.group(1))
                spd = m.group(3) or ""
                _set_state(pct=round(pct, 1), detail=f"yt-dlp {pct:.1f}% {spd}".strip())
            elif "[Merger]" in line:
                _set_state(pct=96.0, detail="กำลังรวมภาพและเสียงเป็น MP4...")
        proc.wait()
        if proc.returncode == 0:
            _add_log("✓ yt-dlp ดาวน์โหลดเสร็จสมบูรณ์!")
            return True
        _add_log(f"✗ yt-dlp ไม่สำเร็จ (exit={proc.returncode})")
        return False
    except FileNotFoundError:
        _add_log("✗ ไม่พบ yt-dlp ในเครื่อง (ติดตั้งด้วย pip install yt-dlp)")
        return False
    except Exception as e:
        _add_log(f"✗ yt-dlp error: {e}")
        return False


def process_batch(urls: list[str], title: str = "", referer: str = ""):
    total = len(urls)
    _set_state(
        running=True,
        total=total,
        completed=0,
        failed=0,
        pct=0.0,
        current_url=urls[0] if urls else "",
        detail=f"เริ่มงาน {total} รายการ...",
    )
    direct_urls = [u for u in urls if is_direct_file_url(u)]
    stream_urls = [u for u in urls if not is_direct_file_url(u)]

    done = 0
    failed = 0

    # Parallel download for direct images/files (up to 8 workers)
    if direct_urls:
        _add_log(f"⚡ โหลดไฟล์ตรงแบบขนาน {len(direct_urls)} ไฟล์...")
        with ThreadPoolExecutor(max_workers=min(8, len(direct_urls))) as pool:
            futs = [pool.submit(download_direct_file, u, referer, title if len(direct_urls) == 1 else "") for u in direct_urls]
            for fut in futs:
                ok = fut.result()
                if ok:
                    done += 1
                else:
                    failed += 1
                _set_state(
                    completed=done,
                    failed=failed,
                    pct=round(((done + failed) / max(1, total)) * 100.0, 1),
                    detail=f"โหลดไฟล์ตรง {done + failed}/{total}",
                )

    # Sequential yt-dlp for videos/HLS streams
    for u in stream_urls:
        _set_state(current_url=u, detail=f"yt-dlp กำลังดึงสตรีม ({done + failed + 1}/{total})")
        ok = download_with_ytdlp(u, title if len(stream_urls) == 1 else "", referer)
        if ok:
            done += 1
        else:
            failed += 1
        _set_state(
            completed=done,
            failed=failed,
            pct=round(((done + failed) / max(1, total)) * 100.0, 1),
        )

    _set_state(
        running=False,
        pct=100.0 if done > 0 else 0.0,
        detail=f"เสร็จสิ้น: สำเร็จ {done} / พลาด {failed}",
    )


class CompanionHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass  # Keep terminal clean

    def _send(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(200, {"ok": True})

    def do_GET(self):
        if self.path.startswith("/health"):
            self._send(200, {"ok": True, "version": "10.5", "ytdlp": YTDLP_EXE, "download_dir": DOWNLOAD_DIR})
        elif self.path.startswith("/status"):
            with STATE_LOCK:
                snap = dict(JOB_STATE)
            self._send(200, snap)
        else:
            self._send(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length).decode("utf-8", errors="ignore")
        if self.path == "/clear":
            _set_state(logs=[], completed=0, failed=0, total=0, pct=0.0, detail="ล้างประวัติแล้ว")
            self._send(200, {"ok": True})
            return
        if self.path == "/download":
            try:
                data = json.loads(raw)
                urls = data.get("urls") or ([] if not data.get("url") else [data["url"]])
                urls = [str(u).strip() for u in urls if str(u).strip().startswith(("http://", "https://"))]
                if not urls:
                    self._send(400, {"ok": False, "error": "Missing url(s)"})
                    return
                title = str(data.get("title", "")).strip()
                referer = str(data.get("referer", "")).strip()
                threading.Thread(target=process_batch, args=(urls, title, referer), daemon=True).start()
                self._send(200, {"ok": True, "queued": len(urls), "download_dir": DOWNLOAD_DIR})
            except Exception as e:
                self._send(400, {"ok": False, "error": str(e)})
        else:
            self._send(404, {"ok": False, "error": "Not found"})


def run_server(port: int = 8765):
    srv = ThreadingHTTPServer(("127.0.0.1", port), CompanionHandler)
    print(f"{BOLD}{CYAN}⚡ KIRITO COMPANION SERVER V10.5 (DoH + Multi-Thread + yt-dlp) ⚡{RESET}")
    print(f"  Listening : http://127.0.0.1:{port}")
    print(f"  yt-dlp    : {YTDLP_EXE}")
    print(f"  Downloads : {DOWNLOAD_DIR}")
    print(f"  Press Ctrl+C to stop.\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print(f"\n{YELLOW}Companion server stopped.{RESET}")


def main():
    if "--server" in sys.argv:
        port = 8765
        for arg in sys.argv:
            if arg.startswith("--port="):
                port = int(arg.split("=", 1)[1])
        run_server(port)
        return

    if len(sys.argv) > 1 and sys.argv[1].strip():
        url, title, ref = parse_kirito_uri(sys.argv[1])
        process_batch([url], title, ref)
        return

    print(f"{BOLD}{CYAN}⚡ KIRITO DOWNLOADER CLI V10.5 ⚡{RESET} (รัน --server เพื่อเชื่อมหน้าเว็บ)")
    while True:
        raw = input(f"{CYAN}👉 วางลิงก์วิดีโอ/ไฟล์ (exit เพื่อออก): {RESET}").strip()
        if not raw or raw.lower() == "exit":
            break
        url, title, ref = parse_kirito_uri(raw)
        process_batch([url], title, ref)


if __name__ == "__main__":
    main()
