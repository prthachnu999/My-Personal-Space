import sys
import os
import re
import subprocess
import time
import shutil
import urllib.parse

# Enable VT100 colors in Windows console
os.system("")

CYAN = "\033[96m"
RED = "\033[91m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
MAGENTA = "\033[95m"
WHITE = "\033[97m"
BOLD = "\033[1m"
DIM = "\033[2m"
RESET = "\033[0m"
CLEAR_LINE = "\033[2K"

YTDLP_PATH = r"C:\Users\prtha\AppData\Local\Programs\Python\Python310\Scripts\yt-dlp.exe"
DOWNLOAD_DIR = r"D:\Downloads"

def parse_time_to_sec(t_str):
    try:
        parts = t_str.strip().split(':')
        if len(parts) == 3:
            return float(parts[0]) * 3600 + float(parts[1]) * 60 + float(parts[2])
        elif len(parts) == 2:
            return float(parts[0]) * 60 + float(parts[1])
        return float(parts[0])
    except Exception:
        return 0.0

def format_duration(seconds):
    seconds = max(0, seconds)
    mins = int(seconds // 60)
    secs = int(seconds % 60)
    if mins > 0:
        return f"{mins} นาที {secs} วินาที"
    return f"{secs} วินาที"

def sanitize_name(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]', '_', name)
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    return cleaned[:70] if cleaned else "KIRITO_VIDEO"

def parse_kirito_uri(raw_input: str):
    raw = raw_input.strip().strip('"').strip("'")
    if not raw:
        return "", "", ""
        
    url = ""
    title = ""
    referer = ""
    
    # Check if structured query format: kirito://download?... or kirito:download?... or kirito:?url=...
    if "download?" in raw or "download/?" in raw or ("kirito:" in raw and "url=" in raw):
        try:
            query_str = raw.split("?", 1)[1]
            params = urllib.parse.parse_qs(query_str)
            if "url" in params and params["url"]:
                url = params["url"][0]
            if "title" in params and params["title"]:
                title = params["title"][0]
            if "referer" in params and params["referer"]:
                referer = params["referer"][0]
        except Exception:
            pass
            
    if not url:
        url = raw
        if url.lower().startswith("kirito://"):
            url = url[9:]
        elif url.lower().startswith("kirito:"):
            url = url[7:]
        url = url.strip()
        if url.endswith("/") and ".m3u8/" in url:
            url = url[:-1]
            
    return url, title, referer

def print_banner(target_url="", video_title=""):
    os.system("cls" if os.name == "nt" else "clear")
    cols = shutil.get_terminal_size((80, 24)).columns
    w = min(max(cols, 65), 85)
    
    print(f"{RED}{'=' * w}{RESET}")
    print(f"{BOLD}{RED}       ⚡ KIRITO STREAM DOWNLOADER // ULTIMATE TERMINAL HUD ⚡{RESET}")
    print(f"{RED}{'=' * w}{RESET}")
    print(f" {CYAN}📂 ที่บันทึกไฟล์ :{RESET} {WHITE}{DOWNLOAD_DIR}{RESET}")
    if video_title:
        disp_title = video_title if len(video_title) <= w - 18 else video_title[:w - 21] + "..."
        print(f" {CYAN}🎬 ชื่อวิดีโอ    :{RESET} {WHITE}{BOLD}{disp_title}{RESET}")
    if target_url:
        display_url = target_url if len(target_url) <= w - 18 else target_url[:w - 21] + "..."
        print(f" {CYAN}🎯 ลิงก์สตรีม    :{RESET} {YELLOW}{display_url}{RESET}")
    print(f"{RED}{'=' * w}{RESET}\n")

def draw_progress_bar(percent, current="", total="", speed="", eta="", frags="", indeterminate=False):
    width = 28
    if indeterminate:
        pos = int(time.time() * 4) % width
        bar_chars = list("▱" * width)
        for i in range(max(0, pos - 2), min(width, pos + 3)):
            bar_chars[i] = "▰"
        bar = "".join(bar_chars)
        p_str = f"{CYAN}[กำลังดูดข้อมูล]{RESET}"
    else:
        p = max(0.0, min(100.0, percent))
        filled = int(width * (p / 100))
        bar = "▰" * filled + "▱" * (width - filled)
        p_str = f"{BOLD}{WHITE}{p:5.1f}%{RESET}"
    
    info = []
    if current and total:
        info.append(f"{current}/{total}")
    elif total:
        info.append(f"{total}")
    elif current:
        info.append(f"📦 {current}")
    if speed:
        info.append(f"⚡ {speed}")
    if eta:
        info.append(f"⏱ ETA {eta}")
    if frags:
        info.append(f"📦 {frags}")
        
    info_text = " | ".join(info)
    sys.stdout.write(f"\r{CLEAR_LINE}   {CYAN}{bar}{RESET} {p_str} {DIM}[{info_text}]{RESET}")
    sys.stdout.flush()

def read_cr_lf(stream):
    """
    Reads unbuffered characters from stream, yielding whenever \\r or \\n is encountered.
    This guarantees 100% real-time progress updates from ffmpeg and yt-dlp.
    """
    buf = []
    while True:
        try:
            ch = stream.read(1)
        except Exception:
            break
        if not ch:
            if buf:
                yield "".join(buf)
            break
        if ch in ('\r', '\n'):
            if buf:
                yield "".join(buf)
                buf = []
        else:
            buf.append(ch)

def generate_smart_filename(url: str, title: str = "", referer: str = "") -> str:
    if title:
        clean = sanitize_name(title)
        if clean.lower() not in ('playlist', 'video', 'stream', 'master', 'index', 'manifest', 'm3u8'):
            return clean

    if referer:
        try:
            p = urllib.parse.urlparse(referer)
            path_parts = [seg for seg in p.path.split('/') if seg]
            if path_parts:
                candidate = path_parts[-1].split('?')[0].split('#')[0]
                if len(candidate) > 4 and candidate.lower() not in ('watch', 'video', 'videos', 'index', 'default'):
                    return sanitize_name(candidate)
        except Exception:
            pass

    try:
        p = urllib.parse.urlparse(url)
        domain = p.netloc.split('.')[0] if p.netloc else "stream"
        domain = re.sub(r'^(www\d*|m)$', 'stream', domain)
        path_parts = [seg for seg in p.path.split('/') if seg]
        meaningful = []
        for seg in path_parts:
            s_clean = re.sub(r'\.(m3u8|mp4|ts|m4v)$', '', seg, flags=re.IGNORECASE)
            s_low = s_clean.lower()
            if s_low in ('playlist', 'master', 'index', 'manifest', 'm3u8', 'hls', 'stream', 'chunks', 'media', 'videos', 'video'):
                continue
            meaningful.append(s_clean)
        if meaningful:
            return sanitize_name(f"{domain}_{'_'.join(meaningful)}")
        return f"{domain}_video_{int(time.time())}"
    except Exception:
        return f"KIRITO_VIDEO_{int(time.time())}"

def download(url: str, title: str = "", referer: str = ""):
    if not url:
        print(f" {RED}[!] ไม่พบ URL สำหรับดาวน์โหลด{RESET}")
        return False

    exe = YTDLP_PATH if os.path.exists(YTDLP_PATH) else "yt-dlp"
    
    # Construct smart distinct output filename (Never generic playlist_m3u8 again!)
    smart_name = generate_smart_filename(url, title, referer)
    out_tmpl = os.path.join(DOWNLOAD_DIR, f"{smart_name}.%(ext)s")

    cmd = [
        exe,
        url,
        "--newline",
        "--no-check-certificates",
        "--downloader", "ffmpeg",
        "-f", "bv*+ba/b",
        "--merge-output-format", "mp4",
        "-o", out_tmpl
    ]

    ref = referer or url
    cmd.extend(["--referer", ref])

    start_time = time.time()
    dest_file = ""
    total_duration_sec = 0.0
    already_downloaded = False
    
    print(f" {CYAN}[ขั้นตอนที่ 1/4]{RESET} 🔍 วิเคราะห์โครงสร้างและดึงข้อมูลสตรีม (Resolving Stream)...", end="", flush=True)

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding='utf-8',
            errors='ignore',
            bufsize=1
        )

        stage_download_started = False
        stage_merge_started = False
        last_pct = 0.0
        last_update_time = 0.0

        for line in read_cr_lf(proc.stdout):
            line_s = line.strip()
            if not line_s:
                continue

            # Check if file was already downloaded!
            if "has already been downloaded" in line_s:
                already_downloaded = True
                m_exist = re.search(r'\[download\]\s+(.*?)\s+has already been downloaded', line_s)
                if m_exist:
                    dest_file = m_exist.group(1).strip()
                break

            # Capture Destination filename
            if "[download] Destination:" in line_s:
                dest_file = line_s.split("Destination:")[-1].strip()

            # Capture Duration for ffmpeg percent calculation
            if "Duration:" in line_s and total_duration_sec == 0.0:
                m_dur = re.search(r'Duration:\s*([\d:\.]+)', line_s)
                if m_dur:
                    total_duration_sec = parse_time_to_sec(m_dur.group(1))

            # Detect Step 2: Downloading
            is_downloading = ("Opening '" in line_s or "frag" in line_s or "frame=" in line_s or "[download]" in line_s)
            
            if is_downloading and not stage_download_started:
                stage_download_started = True
                print(f" {GREEN}[OK]{RESET}")
                print(f" {CYAN}[ขั้นตอนที่ 2/4]{RESET} 📥 กำลังดาวน์โหลดข้อมูลชิ้นส่วนวิดีโอ (Downloading Stream Segments)...")
                draw_progress_bar(0.0)

            # Throttle progress updates to ~15 FPS to avoid terminal flicker
            now = time.time()
            if (now - last_update_time) >= 0.06:
                # Parse ffmpeg progress
                if "time=" in line_s and ("speed=" in line_s or "frame=" in line_s):
                    m_time = re.search(r'time=([\d:\.]+)', line_s)
                    m_spd = re.search(r'speed=\s*([\d\.]+x)', line_s)
                    m_size = re.search(r'L?size=\s*([\d\.]+\w+)', line_s)

                    if m_time:
                        cur_sec = parse_time_to_sec(m_time.group(1))
                        spd_txt = m_spd.group(1) if m_spd else ""
                        size_txt = m_size.group(1) if m_size else ""
                        
                        if total_duration_sec > 0:
                            pct = min(99.0, (cur_sec / total_duration_sec) * 100.0)
                            last_pct = pct
                            
                            # Estimate remaining time
                            eta_txt = ""
                            if cur_sec > 0:
                                elapsed = now - start_time
                                rem_sec = (elapsed / cur_sec) * (total_duration_sec - cur_sec)
                                eta_txt = f"{int(rem_sec//60):02d}:{int(rem_sec%60):02d}"

                            draw_progress_bar(pct, current=size_txt, speed=spd_txt, eta=eta_txt)
                        else:
                            # Indeterminate duration (live HLS or unparsed metadata)
                            draw_progress_bar(0, current=size_txt, speed=spd_txt, indeterminate=True)
                        last_update_time = now

                # Parse yt-dlp native progress
                elif "[download]" in line_s and "%" in line_s:
                    m_ytdl = re.search(r'(\d+\.?\d*)%\s+of\s+~?\s*([\d\.]+\w+)(?:\s+at\s+([\d\.]+\w+/s))?(?:\s+ETA\s+([\d:]+))?(?:\s+\(frag\s+(\d+/\d+)\))?', line_s)
                    if m_ytdl:
                        pct = float(m_ytdl.group(1))
                        total_sz = m_ytdl.group(2) or ""
                        spd = m_ytdl.group(3) or ""
                        eta = m_ytdl.group(4) or ""
                        frags = m_ytdl.group(5) or ""
                        last_pct = pct
                        draw_progress_bar(pct, total=total_sz, speed=spd, eta=eta, frags=frags)
                        last_update_time = now

            # Detect Step 3: Merging
            if ("[Merger]" in line_s or "muxing overhead" in line_s or "Merging formats" in line_s) and not stage_merge_started:
                stage_merge_started = True
                draw_progress_bar(100.0)
                sys.stdout.write("\n")
                print(f" {CYAN}[ขั้นตอนที่ 3/4]{RESET} ⚡ รวมไฟล์และประมวลผลวิดีโอ (Remuxing into MP4 Container)...", end="", flush=True)

        proc.wait()
        elapsed_total = time.time() - start_time

        # Handle Already Downloaded Case Honestly
        if already_downloaded:
            if not stage_download_started:
                print(f" {GREEN}[OK]{RESET}")
            sys.stdout.write("\n")
            print(f" {YELLOW}╔{'═' * 66}╗{RESET}")
            print(f" {YELLOW}║{RESET}  {BOLD}{WHITE}⚡ ตรวจพบไฟล์เดิมในเครื่อง (ALREADY DOWNLOADED){RESET}{' ' * 21}{YELLOW}║{RESET}")
            print(f" {YELLOW}╠{'═' * 66}╣{RESET}")
            
            final_name = os.path.basename(dest_file) if dest_file else "video.mp4"
            final_sz = os.path.getsize(dest_file) / (1024 * 1024) if (dest_file and os.path.exists(dest_file)) else 0.0
            
            print(f" {YELLOW}║{RESET}  📁 ชื่อไฟล์ : {CYAN}{final_name[:48]:<48}{RESET} {YELLOW}║{RESET}")
            print(f" {YELLOW}║{RESET}  📦 ขนาดไฟล์: {GREEN}{final_sz:,.2f} MB (สมบูรณ์แล้ว){RESET}{' ' * (38 - len(f'{final_sz:,.2f} MB'))} {YELLOW}║{RESET}")
            print(f" {YELLOW}║{RESET}  💾 ตำแหน่ง : {WHITE}{dest_file[:48]:<48}{RESET} {YELLOW}║{RESET}")
            print(f" {YELLOW}║{RESET}  💡 สถานะ  : {WHITE}ไฟล์นี้โหลดเสร็จแล้ว ไม่ต้องโหลดซ้ำ สามารถเปิดดูได้ทันที!{RESET}  {YELLOW}║{RESET}")
            print(f" {YELLOW}╚{'═' * 66}╝{RESET}\n")
            if dest_file and os.path.exists(dest_file):
                try:
                    subprocess.Popen(['explorer', f'/select,{dest_file}'])
                except Exception:
                    pass
            return True

        if stage_merge_started:
            print(f" {GREEN}[OK]{RESET}")
        elif stage_download_started:
            draw_progress_bar(100.0)
            sys.stdout.write("\n")

        # Step 4: Verification
        new_file = None
        if dest_file and os.path.exists(dest_file) and os.path.getmtime(dest_file) >= (start_time - 5):
            new_file = dest_file
        else:
            # Check if any new file was created strictly after start_time
            created_files = [
                os.path.join(DOWNLOAD_DIR, f) for f in os.listdir(DOWNLOAD_DIR)
                if (f.endswith(".mp4") or f.endswith(".mkv")) and os.path.getmtime(os.path.join(DOWNLOAD_DIR, f)) >= (start_time - 5)
            ]
            if created_files:
                new_file = max(created_files, key=os.path.getmtime)

        if proc.returncode == 0 and new_file and os.path.exists(new_file) and os.path.getsize(new_file) > 1024:
            print(f" {CYAN}[ขั้นตอนที่ 4/4]{RESET} ✨ {GREEN}{BOLD}เสร็จสมบูรณ์ 100%! (Download Finished Successfully){RESET}\n")

            final_name = os.path.basename(new_file)
            final_size_mb = os.path.getsize(new_file) / (1024 * 1024)

            try:
                subprocess.Popen(['explorer', f'/select,{new_file}'])
            except Exception:
                pass

            print(f" {GREEN}╔{'═' * 66}╗{RESET}")
            print(f" {GREEN}║{RESET}  {BOLD}{WHITE}🎉 สรุปผลการดาวน์โหลด (DOWNLOAD COMPLETED){RESET}{' ' * 24}{GREEN}║{RESET}")
            print(f" {GREEN}╠{'═' * 66}╣{RESET}")
            print(f" {GREEN}║{RESET}  📁 ชื่อไฟล์ : {CYAN}{final_name[:48]:<48}{RESET} {GREEN}║{RESET}")
            print(f" {GREEN}║{RESET}  📦 ขนาดไฟล์: {YELLOW}{final_size_mb:,.2f} MB{RESET}{' ' * (53 - len(f'{final_size_mb:,.2f} MB'))} {GREEN}║{RESET}")
            print(f" {GREEN}║{RESET}  ⏱️ ใช้เวลา  : {WHITE}{format_duration(elapsed_total):<48}{RESET} {GREEN}║{RESET}")
            print(f" {GREEN}║{RESET}  💾 บันทึกที่: {WHITE}D:\\Downloads\\{final_name[:40]:<40}{RESET} {GREEN}║{RESET}")
            print(f" {GREEN}╚{'═' * 66}╝{RESET}\n")
            return True
        else:
            print(f"\n {RED}╔{'═' * 66}╗{RESET}")
            print(f" {RED}║{RESET}  {BOLD}{RED}❌ การดาวน์โหลดไม่สำเร็จ หรือลิงก์หมดอายุ (STREAM FAILED){RESET}{' ' * 13}{RED}║{RESET}")
            print(f" {RED}╠{'═' * 66}╣{RESET}")
            print(f" {RED}║{RESET}  💡 สาเหตุ : ลิงก์สตรีมอาจหมดอายุ (Token Expired) หรือยังไม่ได้กด Play {RED}║{RESET}")
            print(f" {RED}║{RESET}  👉 วิธีแก้ : 1. กลับไปที่หน้าเว็บคลิปนั้น                                {RED}║{RESET}")
            print(f" {RED}║{RESET}              2. กดปุ่ม [Play] เล่นวิดีโอบนจอ 1-2 วินาที                 {RED}║{RESET}")
            print(f" {RED}║{RESET}              3. รัน Kirito Pull แล้วกดปุ่มดาวน์โหลดใหม่อีกครั้ง        {RED}║{RESET}")
            print(f" {RED}╚{'═' * 66}╝{RESET}\n")
            return False

    except Exception as e:
        print(f"\n {RED}[X] เกิดข้อผิดพลาด: {e}{RESET}")
        return False

def main():
    target_url = ""
    video_title = ""
    referer = ""
    is_auto = False

    if len(sys.argv) > 1 and sys.argv[1].strip():
        target_url, video_title, referer = parse_kirito_uri(sys.argv[1])
        is_auto = True

    print_banner(target_url, video_title)

    if is_auto and target_url:
        print(f" {YELLOW}⚡ ได้รับคำสั่ง 1-Click Download จากเบราว์เซอร์ กำลังเริ่มงานอัตโนมัติ...{RESET}\n")
        success = download(target_url, video_title, referer)
        if success:
            print(f" {DIM}หน้าต่างนี้จะปิดอัตโนมัติใน 5 วินาที (หรือกด Enter เพื่อปิดทันที)...{RESET}")
            for i in range(5, 0, -1):
                sys.stdout.write(f"\r  ⏱️ ปิดหน้าต่างใน {i} วินาที... ")
                sys.stdout.flush()
                time.sleep(1)
            sys.stdout.write("\n")
        else:
            input(f"\n {YELLOW}กด Enter เพื่อปิดหน้าต่าง...{RESET}")
    else:
        while True:
            raw = input(f" {CYAN}👉 วางลิงก์วิดีโอ หรือ ลิงก์ .m3u8 ที่นี่ (พิมพ์ exit เพื่อออก): {RESET}").strip()
            if not raw or raw.lower() == "exit":
                break
            url, title, ref = parse_kirito_uri(raw)
            print_banner(url, title)
            download(url, title, ref)
            print()

if __name__ == "__main__":
    main()
