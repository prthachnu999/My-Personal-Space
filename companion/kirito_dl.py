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
import tempfile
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

def resolve_ytdlp_cmd() -> list[str]:
    env_bin = os.environ.get("KIRITO_YTDLP", "").strip()
    if env_bin and os.path.exists(env_bin):
        return [env_bin]
    found = shutil.which("yt-dlp")
    if found:
        return [found]
    # Check next to current python executable (venv / Scripts)
    py_dir = Path(sys.executable).resolve().parent
    for name in ("yt-dlp.exe", "yt-dlp"):
        cand = py_dir / name
        if cand.exists():
            return [str(cand)]
    # Check local project venv and sibling project venvs
    here = Path(__file__).resolve().parent
    for cand in (
        here.parent / ".venv" / "Scripts" / "yt-dlp.exe",
        here / ".venv" / "Scripts" / "yt-dlp.exe",
        Path(r"d:\MyProject\อ่านและเล่าเรื่อง\.venv\Scripts\yt-dlp.exe"),
    ):
        if cand.exists():
            return [str(cand)]
    # Fallback to python -m yt_dlp if installed as a module
    try:
        import importlib.util
        if importlib.util.find_spec("yt_dlp") is not None:
            return [sys.executable, "-m", "yt_dlp"]
    except Exception:
        pass
    return ["yt-dlp"]


YTDLP_CMD = resolve_ytdlp_cmd()
YTDLP_EXE = " ".join(YTDLP_CMD)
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
    host_s = str(host or "").lower()
    if host_s in ("dns.google", "8.8.8.8", "8.8.4.4", "127.0.0.1", "localhost", "::1"):
        return ORIGINAL_GETADDRINFO(host, port, family, socket_type, proto, flags)
    try:
        return ORIGINAL_GETADDRINFO(host, port, family, socket_type, proto, flags)
    except socket.gaierror:
        resolved_ip = resolve_domain_via_doh(host_s)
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
    if url and not url.lower().startswith(("http://", "https://")):
        return "", title, referer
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
                ext = os.path.splitext(raw_name)[1].lower()
                if not ext or len(ext) > 6:
                    ctype = (resp.headers.get("Content-Type") or "").lower()
                    if "png" in ctype:
                        ext = ".png"
                    elif "webp" in ctype:
                        ext = ".webp"
                    elif "gif" in ctype:
                        ext = ".gif"
                    elif "mp4" in ctype:
                        ext = ".mp4"
                    else:
                        ext = ".jpg"
                fname = sanitize_name(title) + ext if title else sanitize_name(raw_name)
                if not os.path.splitext(fname)[1]:
                    fname += ext
                dest = os.path.join(DOWNLOAD_DIR, fname)
                if os.path.exists(dest):
                    stem, fext = os.path.splitext(fname)
                    dest = os.path.join(DOWNLOAD_DIR, f"{stem}_{int(time.time())}{fext}")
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


def is_social_photo_post_url(url: str) -> bool:
    low = url.lower()
    if "facebook.com/share/p/" in low or "fb.com/share/p/" in low:
        return True
    if ("facebook.com/" in low or "m.facebook.com/" in low) and any(
        p in low for p in ("/posts/", "/photo", "/photos/", "permalink.php", "story.php")
    ):
        return True
    if "instagram.com/p/" in low:
        return True
    return False


def extract_social_post_media(url: str) -> tuple[str, list[str], list[str]]:
    """Fetch a social post page (e.g. Facebook /share/p/ or /posts/) and extract (title, image_urls, video_urls)."""
    import html as html_lib

    headers = {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,th;q=0.8",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
    }
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=18) as resp:
        final_url = resp.geturl()
        body = resp.read().decode("utf-8", errors="ignore")

    def get_meta(prop: str) -> list[str]:
        found = re.findall(r'property=["\']' + re.escape(prop) + r'["\'][^>]*content=["\']([^"\']+)["\']', body)
        if not found:
            found = re.findall(r'content=["\']([^"\']+)["\'][^>]*property=["\']' + re.escape(prop) + r'["\']', body)
        return [html_lib.unescape(x).strip() for x in found if x.strip()]

    titles = get_meta("og:title") or get_meta("twitter:title")
    title = titles[0] if titles else ""

    video_urls = [u for u in get_meta("og:video") + get_meta("og:video:secure_url") if u.startswith("http")]

    img_urls: list[str] = []
    seen_keys: set[str] = set()

    def add_img(u: str):
        if not u or not u.startswith("http"):
            return
        low = u.lower()
        # Skip stickers, tiny icons, static fb UI sprites
        if "/t39.1997-6/" in low or "static.xx.fbcdn.net" in low or "emoji.php" in low:
            return
        if re.search(r"[?&]stp=[^&]*(?:s50x50|p50x50|p100x100|p160x160|s160x160|p200x200)", low):
            return
        key = urllib.parse.urlparse(u).path.split("/")[-1]
        if key not in seen_keys:
            seen_keys.add(key)
            img_urls.append(u)

    # 1. Primary post image(s) from OpenGraph metadata (usually full-resolution 1440px+)
    for u in get_meta("og:image") + get_meta("twitter:image"):
        add_img(u)

    # 2. Multi-photo album attachments (all_subattachments) in Facebook JSON payload
    for sub in re.findall(r'"all_subattachments"\s*:\s*\{.{0,12000}?"nodes"\s*:\s*\[(.{0,25000}?)\]', body):
        for m in re.finditer(r'"(?:photo_image|viewer_image|image)"\s*:\s*\{([^{}]*?"uri"\s*:\s*"https:\\/\\/scontent[^"]+"[^{}]*?)\}', sub):
            blk = m.group(1)
            um = re.search(r'"uri"\s*:\s*"(https:\\/\\/scontent[^"]+)"', blk)
            if not um:
                continue
            u = um.group(1).replace("\\/", "/").replace("\\u0026", "&")
            add_img(u)

    return title or sanitize_name(urllib.parse.urlparse(final_url).netloc), img_urls, video_urls


def download_social_post_media(url: str, title: str = "") -> bool:
    _add_log(f"🔎 กำลังแกะสื่อจากโพสต์ Social: {url[:80]}")
    try:
        page_title, img_urls, video_urls = extract_social_post_media(url)
        use_title = title or page_title or f"social_{int(time.time())}"
        if video_urls and not img_urls:
            return download_with_ytdlp(video_urls[0], use_title, url, allow_social_fallback=False)
        if not img_urls:
            _add_log("✗ ไม่พบรูปภาพสาธารณะในโพสต์นี้ (อาจเป็นโพสต์ส่วนตัวที่ต้องล็อกอิน)")
            return False
        _add_log(f"🖼 พบสื่อในโพสต์ {len(img_urls)} ภาพ — กำลังดาวน์โหลด...")
        ok_count = 0
        for idx, img_u in enumerate(img_urls, 1):
            t = f"{use_title}_{idx:02d}" if len(img_urls) > 1 else use_title
            if download_direct_file(img_u, referer=url, title=t):
                ok_count += 1
        return ok_count > 0
    except Exception as e:
        _add_log(f"✗ แกะโพสต์ Social ล้มเหลว: {e}")
        return False


def _run_ytdlp_once(url: str, out_tmpl: str, referer: str = "", browser_cookies: str = "") -> tuple[int, list[str]]:
    if not url.lower().startswith(("http://", "https://")):
        return 1, ["Invalid URL scheme (only http/https allowed)"]
    cmd = list(YTDLP_CMD) + [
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
    if browser_cookies:
        cmd.extend(["--cookies-from-browser", browser_cookies])
    cmd.extend(["--", url])

    errors: list[str] = []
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
        if line.startswith("ERROR:"):
            errors.append(line)
        m = re.search(r"(\d+\.?\d*)%\s+of\s+~?\s*([\d.]+\w+)(?:\s+at\s+([\d.]+\w+/s))?", line)
        if m:
            pct = float(m.group(1))
            spd = m.group(3) or ""
            _set_state(pct=round(pct, 1), detail=f"yt-dlp {pct:.1f}% {spd}".strip())
        elif "[Merger]" in line:
            _set_state(pct=96.0, detail="กำลังรวมภาพและเสียงเป็น MP4...")
    proc.wait()
    return proc.returncode, errors


def download_hls_fast(m3u8_url: str, title: str = "", referer: str = "") -> bool:
    """Download non-encrypted HLS (.m3u8) with 8-thread parallel segments + ffmpeg remux (zero quality loss)."""
    if not shutil.which("ffmpeg"):
        return False
    try:
        headers = {"User-Agent": UA, "Referer": referer or m3u8_url}
        with urllib.request.urlopen(urllib.request.Request(m3u8_url, headers=headers), timeout=20) as r:
            text = r.read().decode("utf-8", errors="ignore")
        cur_url = m3u8_url
        if "#EXT-X-STREAM-INF" in text:
            variants = []
            lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
            for i, ln in enumerate(lines):
                if ln.startswith("#EXT-X-STREAM-INF") and i + 1 < len(lines) and not lines[i + 1].startswith("#"):
                    m_bw = re.search(r"BANDWIDTH=(\d+)", ln)
                    bw = int(m_bw.group(1)) if m_bw else 0
                    variants.append((bw, urllib.parse.urljoin(cur_url, lines[i + 1])))
            if not variants:
                return False
            variants.sort(reverse=True)
            cur_url = variants[0][1]
            with urllib.request.urlopen(urllib.request.Request(cur_url, headers=headers), timeout=20) as r2:
                text = r2.read().decode("utf-8", errors="ignore")

        if "#EXT-X-KEY" in text and "METHOD=NONE" not in text:
            return False

        segs = [
            urllib.parse.urljoin(cur_url, ln.strip())
            for ln in text.splitlines()
            if ln.strip() and not ln.strip().startswith("#")
        ]
        if not segs:
            return False

        _add_log(f"⚡ HLS Fast Mode (8 เธรด): พบ {len(segs)} ชิ้นส่วน — กำลังดาวน์โหลด...")
        chunks: list[bytes] = [b""] * len(segs)

        def _fetch_seg(item: tuple[int, str]) -> tuple[int, bytes]:
            idx, su = item
            for _ in range(3):
                try:
                    with urllib.request.urlopen(urllib.request.Request(su, headers=headers), timeout=20) as sr:
                        data = sr.read()
                        if data:
                            return idx, data
                except Exception:
                    time.sleep(0.3)
            return idx, b""

        done = 0
        tot_bytes = 0
        with ThreadPoolExecutor(max_workers=8) as pool:
            for idx, data in pool.map(_fetch_seg, list(enumerate(segs))):
                chunks[idx] = data
                done += 1
                tot_bytes += len(data)
                if done % 15 == 0 or done == len(segs):
                    pct = round((done / len(segs)) * 92.0, 1)
                    _set_state(pct=pct, detail=f"HLS {done}/{len(segs)} ส่วน ({tot_bytes / (1024 * 1024):.1f} MB)")

        if any(len(c) == 0 for c in chunks):
            return False

        name = sanitize_name(title) if title else f"kirito_hls_{int(time.time())}"
        out_mp4 = os.path.join(DOWNLOAD_DIR, f"{name}.mp4")
        if os.path.exists(out_mp4):
            out_mp4 = os.path.join(DOWNLOAD_DIR, f"{name}_{int(time.time())}.mp4")
        tmp_ts = out_mp4 + ".tmp.ts"
        with open(tmp_ts, "wb") as f:
            for c in chunks:
                f.write(c)

        _set_state(pct=96.0, detail="กำลังรวมชิ้นส่วนเป็น MP4 (ffmpeg -c copy)...")
        ffmpeg_exe = FFMPEG_BIN or shutil.which("ffmpeg") or "ffmpeg"
        try:
            res = subprocess.run(
                [ffmpeg_exe, "-y", "-i", tmp_ts, "-c", "copy", "-bsf:a", "aac_adtstoasc", out_mp4],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
        finally:
            try:
                if os.path.exists(tmp_ts):
                    os.remove(tmp_ts)
            except Exception:
                pass
        if res.returncode == 0 and os.path.exists(out_mp4):
            _add_log(f"✓ HLS Fast Mode สำเร็จ: {os.path.basename(out_mp4)} ({os.path.getsize(out_mp4)/1024/1024:.1f} MB)")
            return True
        return False
    except Exception as e:
        _add_log(f"↪ HLS Fast Mode ข้ามไปใช้ yt-dlp แทน ({e})")
        return False


def download_with_ytdlp(url: str, title: str = "", referer: str = "", allow_social_fallback: bool = True) -> bool:
    # Fast 8-thread HLS downloader for .m3u8 streams
    if ".m3u8" in url.lower():
        if download_hls_fast(url, title, referer):
            return True

    # For Facebook/Instagram photo posts, try social photo extractor directly first if it's clearly a photo post
    if allow_social_fallback and is_social_photo_post_url(url):
        if download_social_post_media(url, title):
            return True
        _add_log("↪ ไม่พบรูปหลัก ลองส่งต่อให้ yt-dlp เผื่อเป็นโพสต์วิดีโอ...")

    name = sanitize_name(title) if title else "%(title).70s_%(id)s"
    out_tmpl = os.path.join(DOWNLOAD_DIR, f"{name}.%(ext)s")
    _add_log(f"▶ yt-dlp เริ่มโหลด: {url[:80]}")
    try:
        rc, errors = _run_ytdlp_once(url, out_tmpl, referer=referer)
        if rc == 0:
            _add_log("✓ yt-dlp ดาวน์โหลดเสร็จสมบูรณ์!")
            return True

        err_text = " | ".join(errors[-2:]) if errors else f"exit={rc}"
        low_err = err_text.lower()

        # Retry with browser cookies if auth/login/rate-limit is detected
        if any(k in low_err for k in ("login", "cookies", "sign in", "rate-limit", "private", "403", "401")):
            for browser in ("edge", "chrome"):
                _add_log(f"🔐 ลองโหลดใหม่ด้วยคุกกี้จาก {browser.upper()}...")
                rc2, errors2 = _run_ytdlp_once(url, out_tmpl, referer=referer, browser_cookies=browser)
                if rc2 == 0:
                    _add_log(f"✓ yt-dlp สำเร็จ (ใช้คุกกี้ {browser.upper()})!")
                    return True
                if errors2:
                    err_text = errors2[-1]

        _add_log(f"✗ yt-dlp ไม่สำเร็จ: {err_text[:180]}")

        # Last-resort fallback for social URLs that turned out to be photo posts
        if allow_social_fallback and any(d in url.lower() for d in ("facebook.com", "fb.com", "instagram.com")):
            _add_log("↪ ลองแกะเป็นโพสต์รูปภาพ Social แทน...")
            return download_social_post_media(url, title)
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


# ==========================================
# 3. Office -> PDF via locally installed Microsoft Office (COM)
# ==========================================
OFFICE_LOCK = threading.Lock()
OFFICE_MAX_BYTES = 300 * 1024 * 1024
OFFICE_EXTS = {
    ".pptx": "powerpoint", ".ppt": "powerpoint",
    ".docx": "word", ".doc": "word",
    ".xlsx": "excel", ".xls": "excel",
}

# Paths are passed through environment variables so no quoting/escaping issues.
# The app is only quit when this script started it (no other documents open),
# so a PowerPoint/Word/Excel window the user already has open is never closed.
OFFICE_PS = {
    "powerpoint": r"""
$ErrorActionPreference = 'Stop'
$wasRunning = [bool](Get-Process POWERPNT -ErrorAction SilentlyContinue)
$app = New-Object -ComObject PowerPoint.Application
try {
  $p = $app.Presentations.Open($env:KIRITO_IN, -1, 0, 0)
  try { $p.SaveAs($env:KIRITO_OUT, 32) } finally { $p.Close() }
} finally {
  if (-not $wasRunning -and $app.Presentations.Count -eq 0) { $app.Quit() }
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
""",
    "word": r"""
$ErrorActionPreference = 'Stop'
$wasRunning = [bool](Get-Process WINWORD -ErrorAction SilentlyContinue)
$app = New-Object -ComObject Word.Application
$app.DisplayAlerts = 0
try {
  $d = $app.Documents.Open($env:KIRITO_IN, $false, $true, $false)
  try { $d.ExportAsFixedFormat($env:KIRITO_OUT, 17) } finally { $d.Close(0) }
} finally {
  if (-not $wasRunning -and $app.Documents.Count -eq 0) { $app.Quit(0) }
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
""",
    "excel": r"""
$ErrorActionPreference = 'Stop'
$wasRunning = [bool](Get-Process EXCEL -ErrorAction SilentlyContinue)
$app = New-Object -ComObject Excel.Application
$app.DisplayAlerts = $false
try {
  $wb = $app.Workbooks.Open($env:KIRITO_IN, 0, $true)
  try { $wb.ExportAsFixedFormat(0, $env:KIRITO_OUT) } finally { $wb.Close($false) }
} finally {
  if (-not $wasRunning -and $app.Workbooks.Count -eq 0) { $app.Quit() }
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
""",
}


def office_available() -> bool:
    if os.name != "nt":
        return False
    roots = [os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")]
    for root in roots:
        for sub in (r"Microsoft Office\root\Office16", r"Microsoft Office\Office16", r"Microsoft Office\root\Office15"):
            if os.path.exists(os.path.join(root, sub, "POWERPNT.EXE")) or os.path.exists(os.path.join(root, sub, "WINWORD.EXE")):
                return True
    return False


OFFICE_OK = office_available()


# ==========================================
# 6. Native Media HD Enhancer (FFmpeg / Real-ESRGAN)
# ==========================================
ENHANCE_MAX_BYTES = 800 * 1024 * 1024  # 800 MB


def _find_binary(env_key: str, names: tuple[str, ...]) -> str | None:
    env_bin = os.environ.get(env_key, "").strip()
    if env_bin and os.path.exists(env_bin):
        return env_bin
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    here = Path(__file__).resolve().parent
    py_dir = Path(sys.executable).resolve().parent
    for base_dir in (here, here / "bin", here.parent / "bin", py_dir):
        for name in names:
            cand = base_dir / name
            if cand.exists():
                return str(cand)
    return None


FFMPEG_BIN = _find_binary("KIRITO_FFMPEG", ("ffmpeg.exe", "ffmpeg"))
REALESRGAN_BIN = _find_binary(
    "KIRITO_REALESRGAN",
    ("realesrgan-ncnn-vulkan.exe", "realesrgan-ncnn-vulkan"),
)


def enhance_image_native(data: bytes, filename: str, params: dict[str, str]) -> tuple[bytes, str, str]:
    ext = os.path.splitext(filename)[1].lower() or ".png"
    scale = max(1, min(4, int(params.get("scale", "2") or 2)))
    mode = params.get("mode", "photo")
    sharpen = max(0, min(100, int(params.get("sharpen", "55") or 55)))
    denoise = max(0, min(100, int(params.get("denoise", "20") or 20)))
    out_fmt = params.get("format", "png").lower()
    if out_fmt not in ("png", "jpg", "webp"):
        out_fmt = "png"
    mime_map = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}

    with tempfile.TemporaryDirectory(prefix="kirito_enh_img_") as tmp:
        src = os.path.join(tmp, f"in{ext}")
        out = os.path.join(tmp, f"out.{out_fmt}")
        with open(src, "wb") as f:
            f.write(data)

        # Prefer Real-ESRGAN GPU AI when installed and scaling >= 2x
        if REALESRGAN_BIN and scale >= 2:
            model = "realesrgan-x4plus-anime" if mode == "anime" else "realesrgan-x4plus"
            ai_out = os.path.join(tmp, f"ai_out.{out_fmt if out_fmt != 'jpg' else 'jpg'}")
            cmd = [
                REALESRGAN_BIN,
                "-i", src,
                "-o", ai_out,
                "-s", str(min(4, scale)),
                "-n", model,
                "-f", out_fmt,
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, errors="ignore", timeout=240)
            if proc.returncode == 0 and os.path.exists(ai_out) and os.path.getsize(ai_out) > 0:
                with open(ai_out, "rb") as f:
                    return f.read(), mime_map[out_fmt], f"Real-ESRGAN GPU ({model})"

        if not FFMPEG_BIN:
            raise RuntimeError("ไม่พบ FFmpeg หรือ Real-ESRGAN ในเครื่อง")

        vf = [f"scale=iw*{scale}:ih*{scale}:flags=lanczos"]
        if denoise > 0:
            strength = round(0.8 + (denoise / 100.0) * 3.5, 2)
            vf.append(f"hqdn3d={strength}:{strength}:3:3")
        if sharpen > 0:
            luma = round(0.4 + (sharpen / 100.0) * 1.4, 2)
            vf.append(f"unsharp=5:5:{luma}:5:5:0.0")

        cmd = [FFMPEG_BIN, "-y", "-i", src, "-vf", ",".join(vf)]
        if out_fmt == "jpg":
            cmd += ["-q:v", "2"]
        elif out_fmt == "webp":
            cmd += ["-quality", "95"]
        cmd.append(out)

        proc = subprocess.run(cmd, capture_output=True, text=True, errors="ignore", timeout=180)
        if proc.returncode != 0 or not os.path.exists(out) or os.path.getsize(out) == 0:
            err = (proc.stderr or "").strip().splitlines()
            raise RuntimeError(err[-1][:220] if err else f"FFmpeg image enhance failed ({proc.returncode})")
        with open(out, "rb") as f:
            return f.read(), mime_map[out_fmt], "Companion Native FFmpeg"


def enhance_video_native(data: bytes, filename: str, params: dict[str, str]) -> tuple[bytes, str, str]:
    if not FFMPEG_BIN:
        raise RuntimeError("ไม่พบ FFmpeg ในเครื่อง")
    ext = os.path.splitext(filename)[1].lower() or ".mp4"
    target_h = int(params.get("height", "1080") or 0)
    sharpen = max(0, min(100, int(params.get("sharpen", "45") or 45)))
    denoise = params.get("denoise", "1") == "1"
    vibrance = params.get("vibrance", "0") == "1"
    fps_mode = params.get("fps", "keep")
    clean_audio = params.get("clean_audio", "0") == "1"
    bitrate_mbps = max(3, min(40, int(params.get("bitrate", "12") or 12)))

    vf: list[str] = []
    if target_h > 0:
        vf.append(f"scale=-2:{target_h}:flags=lanczos")
    else:
        vf.append("scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos")
    if denoise:
        vf.append("hqdn3d=1.5:1.5:5:5")
    if sharpen > 0:
        luma = round(0.35 + (sharpen / 100.0) * 1.15, 2)
        vf.append(f"unsharp=5:5:{luma}:5:5:0.0")
    if vibrance:
        vf.append("eq=contrast=1.06:saturation=1.12:brightness=0.01")
    if fps_mode == "60":
        vf.append("fps=60")
    elif fps_mode == "smooth60":
        vf.append("minterpolate=fps=60:mi_mode=blend")

    with tempfile.TemporaryDirectory(prefix="kirito_enh_vid_") as tmp:
        src = os.path.join(tmp, f"in{ext}")
        out = os.path.join(tmp, "out.mp4")
        with open(src, "wb") as f:
            f.write(data)

        kbps = bitrate_mbps * 1000
        cmd = [
            FFMPEG_BIN, "-y", "-i", src,
            "-vf", ",".join(vf),
            "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p",
            "-b:v", f"{kbps}k", "-maxrate", f"{int(kbps * 1.4)}k", "-bufsize", f"{kbps * 2}k",
        ]
        if clean_audio:
            cmd += ["-af", "highpass=f=80,afftdn=nf=-22,loudnorm=I=-14:TP=-1.5:LRA=11"]
        cmd += ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out]

        proc = subprocess.run(cmd, capture_output=True, text=True, errors="ignore", timeout=900)
        if proc.returncode != 0 or not os.path.exists(out) or os.path.getsize(out) == 0:
            err = (proc.stderr or "").strip().splitlines()
            raise RuntimeError(err[-1][:220] if err else f"FFmpeg video enhance failed ({proc.returncode})")
        with open(out, "rb") as f:
            return f.read(), "video/mp4", "Companion Native FFmpeg"


def enhance_audio_native(data: bytes, filename: str, params: dict[str, str]) -> tuple[bytes, str, str]:
    if not FFMPEG_BIN:
        raise RuntimeError("ไม่พบ FFmpeg ในเครื่อง")
    ext = os.path.splitext(filename)[1].lower() or ".mp3"
    preset = params.get("preset", "podcast")
    denoise = max(0, min(100, int(params.get("denoise", "55") or 55)))
    out_fmt = params.get("format", "mp3").lower()
    if out_fmt not in ("mp3", "wav", "m4a", "flac"):
        out_fmt = "mp3"

    nf = int(-15 - (denoise / 100.0) * 20)
    af_map = {
        "podcast": f"highpass=f=80,afftdn=nf={nf},acompressor=threshold=-20dB:ratio=3:attack=5:release=60,treble=g=2.5:f=3500,loudnorm=I=-14:TP=-1.5:LRA=11",
        "denoise": f"highpass=f=70,lowpass=f=15000,afftdn=nf={nf},loudnorm=I=-16:TP=-1.5:LRA=11",
        "music": "equalizer=f=60:width_type=o:width=1.5:g=2,equalizer=f=12000:width_type=o:width=1.5:g=2,loudnorm=I=-14:TP=-1:LRA=9",
        "normalize": "loudnorm=I=-14:TP=-1.5:LRA=11",
    }
    mime_map = {"mp3": "audio/mpeg", "wav": "audio/wav", "m4a": "audio/mp4", "flac": "audio/flac"}

    with tempfile.TemporaryDirectory(prefix="kirito_enh_aud_") as tmp:
        src = os.path.join(tmp, f"in{ext}")
        out = os.path.join(tmp, f"out.{out_fmt}")
        with open(src, "wb") as f:
            f.write(data)

        cmd = [FFMPEG_BIN, "-y", "-i", src, "-vn", "-af", af_map.get(preset, af_map["podcast"])]
        if out_fmt == "mp3":
            cmd += ["-c:a", "libmp3lame", "-b:a", "320k", "-ar", "48000"]
        elif out_fmt == "wav":
            cmd += ["-c:a", "pcm_s16le", "-ar", "48000"]
        elif out_fmt == "m4a":
            cmd += ["-c:a", "aac", "-b:a", "256k", "-ar", "48000"]
        elif out_fmt == "flac":
            cmd += ["-c:a", "flac", "-ar", "48000"]
        cmd.append(out)

        proc = subprocess.run(cmd, capture_output=True, text=True, errors="ignore", timeout=300)
        if proc.returncode != 0 or not os.path.exists(out) or os.path.getsize(out) == 0:
            err = (proc.stderr or "").strip().splitlines()
            raise RuntimeError(err[-1][:220] if err else f"FFmpeg audio enhance failed ({proc.returncode})")
        with open(out, "rb") as f:
            return f.read(), mime_map[out_fmt], "Companion Native FFmpeg"


def convert_office_to_pdf(data: bytes, filename: str) -> bytes:
    ext = os.path.splitext(filename)[1].lower()
    app = OFFICE_EXTS.get(ext)
    if not app:
        raise ValueError(f"ไม่รองรับสกุล {ext or '(ไม่มีนามสกุล)'}")
    if not OFFICE_OK:
        raise RuntimeError("ไม่พบ Microsoft Office ในเครื่อง")
    with tempfile.TemporaryDirectory(prefix="kirito_office_") as tmp:
        src = os.path.join(tmp, f"input{ext}")
        out = os.path.join(tmp, "output.pdf")
        with open(src, "wb") as f:
            f.write(data)
        env = dict(os.environ, KIRITO_IN=src, KIRITO_OUT=out)
        with OFFICE_LOCK:  # Office COM is not safe to drive concurrently
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", OFFICE_PS[app]],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="ignore",
                timeout=300,
            )
        if proc.returncode != 0 or not os.path.exists(out) or os.path.getsize(out) == 0:
            err = (proc.stderr or proc.stdout or "").strip().splitlines()
            raise RuntimeError(err[0][:200] if err else f"Office export ล้มเหลว (exit={proc.returncode})")
        with open(out, "rb") as f:
            return f.read()


class CompanionHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass  # Keep terminal clean

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Expose-Headers", "X-Kirito-Engine")
        # Chrome Private Network Access: allow the hosted (HTTPS) site to reach localhost
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._cors()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_bytes(self, code: int, body: bytes, content_type: str, extra_headers: dict[str, str] | None = None):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self._cors()
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(200, {"ok": True})

    def do_GET(self):
        if self.path.startswith("/health"):
            self._send(
                200,
                {
                    "ok": True,
                    "version": "10.7",
                    "ytdlp": YTDLP_EXE,
                    "download_dir": DOWNLOAD_DIR,
                    "office": OFFICE_OK,
                    "ffmpeg": bool(FFMPEG_BIN),
                    "realesrgan": bool(REALESRGAN_BIN),
                },
            )
        elif self.path.startswith("/status"):
            with STATE_LOCK:
                snap = dict(JOB_STATE)
            self._send(200, snap)
        else:
            self._send(404, {"ok": False, "error": "Not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        if self.path.startswith("/office/to-pdf"):
            if length <= 0 or length > OFFICE_MAX_BYTES:
                self.rfile.read(max(0, min(length, OFFICE_MAX_BYTES)))
                self._send(413 if length > 0 else 400, {"ok": False, "error": "ขนาดไฟล์ไม่ถูกต้อง"})
                return
            data = self.rfile.read(length)
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            name = os.path.basename(query.get("name", ["document.pptx"])[0])
            try:
                _add_log(f"▶ Office → PDF: {name} ({len(data)/1024/1024:.2f} MB)")
                pdf = convert_office_to_pdf(data, name)
                _add_log(f"✓ Office → PDF สำเร็จ: {name} ({len(pdf)/1024/1024:.2f} MB)")
                self._send_bytes(200, pdf, "application/pdf")
            except subprocess.TimeoutExpired:
                _add_log(f"✗ Office → PDF หมดเวลา: {name}")
                self._send(504, {"ok": False, "error": "Office ใช้เวลานานเกินไป (เกิน 5 นาที)"})
            except Exception as e:
                _add_log(f"✗ Office → PDF ล้มเหลว: {e}")
                self._send(500, {"ok": False, "error": str(e)})
            return
        if self.path.startswith("/enhance/"):
            if length <= 0 or length > ENHANCE_MAX_BYTES:
                self.rfile.read(max(0, min(length, 1024 * 1024)))
                self._send(413 if length > 0 else 400, {"ok": False, "error": "ขนาดไฟล์ไม่ถูกต้อง"})
                return
            data = self.rfile.read(length)
            parsed = urllib.parse.urlparse(self.path)
            query = {k: v[0] for k, v in urllib.parse.parse_qs(parsed.query).items() if v}
            name = os.path.basename(query.get("name", "media.bin"))
            kind = parsed.path.split("/enhance/", 1)[1].strip("/")
            try:
                _add_log(f"▶ HD Enhance ({kind}): {name} ({len(data)/1024/1024:.2f} MB)")
                if kind == "image":
                    out_bytes, mime, engine = enhance_image_native(data, name, query)
                elif kind == "video":
                    out_bytes, mime, engine = enhance_video_native(data, name, query)
                elif kind == "audio":
                    out_bytes, mime, engine = enhance_audio_native(data, name, query)
                else:
                    self._send(404, {"ok": False, "error": f"ไม่รองรับชนิด {kind}"})
                    return
                _add_log(f"✓ HD Enhance ({kind}) สำเร็จ [{engine}]: {name} ({len(out_bytes)/1024/1024:.2f} MB)")
                self._send_bytes(200, out_bytes, mime, {"X-Kirito-Engine": engine})
            except subprocess.TimeoutExpired:
                _add_log(f"✗ HD Enhance ({kind}) หมดเวลา: {name}")
                self._send(504, {"ok": False, "error": "การประมวลผลใช้เวลานานเกินกำหนด"})
            except Exception as e:
                _add_log(f"✗ HD Enhance ({kind}) ล้มเหลว: {e}")
                self._send(500, {"ok": False, "error": str(e)})
            return
        raw = self.rfile.read(length).decode("utf-8", errors="ignore")
        if self.path == "/clear":
            _set_state(logs=[], completed=0, failed=0, total=0, pct=0.0, detail="ล้างประวัติแล้ว")
            self._send(200, {"ok": True})
            return
        if self.path == "/scan":
            try:
                data = json.loads(raw)
                target = str(data.get("url", "")).strip()
                if not target.startswith(("http://", "https://")):
                    self._send(400, {"ok": False, "error": "Missing valid url"})
                    return
                title, imgs, vids = extract_social_post_media(target)
                self._send(200, {"ok": True, "title": title, "images": imgs, "videos": vids})
            except Exception as e:
                self._send(500, {"ok": False, "error": str(e)})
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
    print(f"  Office    : {'พร้อม (แปลง Office → PDF ได้)' if OFFICE_OK else 'ไม่พบ Microsoft Office'}")
    print(f"  FFmpeg    : {FFMPEG_BIN or 'ไม่พบ (หน้าเว็บจะใช้ FFmpeg WASM แทน)'}")
    print(f"  AI GPU    : {REALESRGAN_BIN or 'ไม่พบ realesrgan-ncnn-vulkan (ใช้ FFmpeg/Web HD แทน)'}")
    print(f"  Press Ctrl+C to stop.\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print(f"\n{YELLOW}Companion server stopped.{RESET}")


def main():
    try:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if hasattr(sys.stderr, "reconfigure"):
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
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
