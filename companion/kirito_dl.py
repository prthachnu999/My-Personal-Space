import sys
import os
import re
import json
import subprocess
import time
import shutil
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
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

# Auto-detect yt-dlp and user's Downloads folder (no hardcoded username!)
YTDLP_EXE = os.environ.get("KIRITO_YTDLP") or shutil.which("yt-dlp") or "yt-dlp"
DOWNLOAD_DIR = os.environ.get("KIRITO_DOWNLOAD_DIR") or str(Path.home() / "Downloads")
os.makedirs(DOWNLOAD_DIR, exist_ok=True)


def sanitize_name(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:70] if cleaned else f"KIRITO_VIDEO_{int(time.time())}"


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


def download(url: str, title: str = "", referer: str = "") -> bool:
    if not url:
        print(f"{RED}[!] ไม่พบ URL สำหรับดาวน์โหลด{RESET}")
        return False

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
    print(f"{CYAN}[KIRITO DL]{RESET} กำลังดาวน์โหลด: {WHITE}{url}{RESET}")
    print(f"{CYAN}[OUTPUT]{RESET}    {DOWNLOAD_DIR}")
    proc = subprocess.run(cmd)
    if proc.returncode == 0:
        print(f"{GREEN}[OK] ดาวน์โหลดเสร็จสมบูรณ์!{RESET}")
        return True
    print(f"{RED}[FAIL] ดาวน์โหลดไม่สำเร็จ (exit={proc.returncode}){RESET}")
    return False


class CompanionHandler(BaseHTTPRequestHandler):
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
        if self.path == "/health":
            self._send(200, {"ok": True, "ytdlp": YTDLP_EXE, "download_dir": DOWNLOAD_DIR})
        else:
            self._send(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        if self.path == "/download":
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length).decode("utf-8", errors="ignore")
            try:
                data = json.loads(raw)
                url = data.get("url", "").strip()
                title = data.get("title", "").strip()
                referer = data.get("referer", "").strip()
                if not url:
                    self._send(400, {"ok": False, "error": "Missing url"})
                    return
                threading.Thread(target=download, args=(url, title, referer), daemon=True).start()
                self._send(200, {"ok": True, "queued": url, "download_dir": DOWNLOAD_DIR})
            except Exception as e:
                self._send(400, {"ok": False, "error": str(e)})
        else:
            self._send(404, {"ok": False, "error": "Not found"})


def run_server(port: int = 8765):
    srv = HTTPServer(("127.0.0.1", port), CompanionHandler)
    print(f"{BOLD}{CYAN}⚡ KIRITO COMPANION SERVER V10 ⚡{RESET}")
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
        download(url, title, ref)
        return

    print(f"{BOLD}{CYAN}⚡ KIRITO DOWNLOADER CLI V10 ⚡{RESET} (พิมพ์ --server เพื่อเปิดโหมดเชื่อมเว็บ)")
    while True:
        raw = input(f"{CYAN}👉 วางลิงก์วิดีโอ/.m3u8 (exit เพื่อออก): {RESET}").strip()
        if not raw or raw.lower() == "exit":
            break
        url, title, ref = parse_kirito_uri(raw)
        download(url, title, ref)


if __name__ == "__main__":
    main()
