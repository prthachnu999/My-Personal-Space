import React, { useEffect, useMemo, useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  CloudDownload,
  Radar,
  Code2,
  Bookmark,
  Copy,
  FileText,
  Download,
  Trash2,
  ExternalLink,
  Terminal,
  Play,
  CheckSquare,
  Square,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { exportAsZip } from '../../utils/export';
import { todayStamp, uid } from '../../utils/format';
import { SlidingTabs } from '../../components/SlidingTabs';

interface MediaItem {
  id: string;
  url: string;
  kind: 'image' | 'video' | 'audio';
  ext: string;
  selected: boolean;
}

const IMG_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif'];
const VID_EXT = ['mp4', 'webm', 'mov', 'm4v', 'm3u8', 'ogg'];
const AUD_EXT = ['mp3', 'wav', 'm4a', 'flac', 'aac'];

function guessMediaKind(url: string): { kind: 'image' | 'video' | 'audio'; ext: string } | null {
  const clean = url.split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase() || '';
  if (IMG_EXT.includes(ext) || url.startsWith('data:image/')) return { kind: 'image', ext: ext || 'png' };
  if (VID_EXT.includes(ext) || url.includes('.m3u8')) return { kind: 'video', ext: ext || 'mp4' };
  if (AUD_EXT.includes(ext)) return { kind: 'audio', ext };
  return null;
}

function extractMediaFromText(raw: string, baseUrl: string): MediaItem[] {
  const regex =
    /(?:https?:\/\/|\/\/|data:image\/[a-z]+;base64,)[^\s"'<>`\\)]+/gi;
  const srcRegex = /(?:src|href|data-src|poster)=["']([^"']+)["']/gi;
  const found = new Set<string>();

  for (const m of raw.matchAll(regex)) {
    let u = m[0].replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    if (u.startsWith('//')) u = 'https:' + u;
    found.add(u);
  }

  for (const m of raw.matchAll(srcRegex)) {
    const val = m[1];
    if (!val || val.startsWith('#') || val.startsWith('javascript:')) continue;
    try {
      const resolved = baseUrl ? new URL(val, baseUrl).href : val;
      if (resolved.startsWith('http') || resolved.startsWith('data:image/')) {
        found.add(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }

  const list: MediaItem[] = [];
  for (const url of found) {
    const g = guessMediaKind(url);
    if (!g) continue;
    list.push({ id: uid('dl'), url, kind: g.kind, ext: g.ext, selected: true });
  }
  return list;
}

export const DownloaderModule: React.FC = () => {
  const { notify, setLightbox, companionUrl, startTask, updateTask, finishTask } = useApp();
  const [tab, setTab] = useState<'auto' | 'manual' | 'bookmarklet'>('auto');
  const [scanUrl, setScanUrl] = useState('');
  const [manualBase, setManualBase] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [filterKind, setFilterKind] = useState<'all' | 'image' | 'video' | 'audio'>('all');
  const [dedupe, setDedupe] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [standaloneReady, setStandaloneReady] = useState(false);
  const [standaloneFullCode, setStandaloneFullCode] = useState<string | null>(null);

  // Listen for Kirito Pull LITE postMessage handoff from external tabs
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === 'kirito_data' && typeof e.data.data === 'string') {
        const extracted = extractMediaFromText(e.data.data, '');
        setManualCode(e.data.data);
        setItems(extracted);
        setTab('manual');
        notify(`รับข้อมูลจาก Kirito Pull LITE สำเร็จ (${extracted.length} รายการ)`, 'success');
        try {
          (e.source as Window | null)?.postMessage('kirito_received', '*');
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [notify]);

  const visibleItems = useMemo(() => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (dedupe) {
        const key = item.url.split('?')[0];
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    });
  }, [items, filterKind, dedupe]);

  const selectedItems = visibleItems.filter((i) => i.selected);

  const handleAutoScan = async () => {
    const target = scanUrl.trim();
    if (!target) {
      notify('กรุณาวาง URL เว็บไซต์ที่ต้องการสแกน', 'warning');
      return;
    }
    setScanning(true);
    try {
      const proxies = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`,
        `https://corsproxy.io/?${encodeURIComponent(target)}`,
      ];
      let html = '';
      for (const p of proxies) {
        try {
          const r = await fetch(p, { signal: AbortSignal.timeout(9000) });
          if (r.ok) {
            html = await r.text();
            break;
          }
        } catch {
          // try next proxy
        }
      }
      if (!html) throw new Error('ไม่สามารถดึงหน้าเว็บผ่าน Proxy ได้ แนะนำใช้โหมด Manual หรือ Bookmarklet');
      const extracted = extractMediaFromText(html, target);
      setItems(extracted);
      notify(`สแกนพบสื่อทั้งหมด ${extracted.length} รายการ`, extracted.length ? 'success' : 'warning');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleManualScan = () => {
    if (!manualCode.trim()) {
      notify('กรุณาวางโค้ด HTML หรือรายการลิงก์ก่อน', 'warning');
      return;
    }
    const extracted = extractMediaFromText(manualCode, manualBase.trim());
    setItems(extracted);
    notify(`แกะลิงก์สื่อได้ ${extracted.length} รายการ`, extracted.length ? 'success' : 'warning');
  };

  const toggleSelectAll = () => {
    const allChecked = visibleItems.every((i) => i.selected);
    const visibleSet = new Set(visibleItems.map((i) => i.id));
    setItems((prev) =>
      prev.map((i) => (visibleSet.has(i.id) ? { ...i, selected: !allChecked } : i))
    );
  };

  const sendToCompanion = async (url: string) => {
    try {
      const res = await fetch(`${companionUrl.replace(/\/$/, '')}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, referer: scanUrl || manualBase || url }),
      });
      if (!res.ok) throw new Error('Companion error');
      notify('ส่งงานให้ Local Companion (yt-dlp) ดาวน์โหลดแล้ว!', 'success');
    } catch {
      window.location.href = `kirito://download?url=${encodeURIComponent(url)}`;
      notify('เรียกโปรโตคอล kirito:// (หรือเปิด python companion/kirito_dl.py --server)', 'info');
    }
  };

  const downloadSelectedZip = async () => {
    if (!selectedItems.length) return;
    const taskId = startTask('กำลังดึงไฟล์สื่อเพื่อแพ็ค ZIP', 'downloader');
    const entries: { name: string; blob: Blob }[] = [];

    for (let i = 0; i < selectedItems.length; i++) {
      const item = selectedItems[i];
      updateTask(taskId, {
        progress: Math.round((i / selectedItems.length) * 90),
        detail: `${i + 1}/${selectedItems.length}`,
      });
      try {
        let res = await fetch(item.url).catch(() => null);
        if (!res || !res.ok) {
          res = await fetch(`https://corsproxy.io/?${encodeURIComponent(item.url)}`).catch(() => null);
        }
        if (res && res.ok) {
          const blob = await res.blob();
          entries.push({ name: `media_${String(i + 1).padStart(3, '0')}.${item.ext}`, blob });
        }
      } catch {
        // skip blocked file
      }
    }

    if (entries.length) {
      await exportAsZip(entries, `KiritoPull_${todayStamp()}.zip`, 2);
      finishTask(taskId, 'done', `โหลดสำเร็จ ${entries.length}/${selectedItems.length}`);
      notify(`ดาวน์โหลดสำเร็จ ${entries.length} ไฟล์`, 'success');
    } else {
      finishTask(taskId, 'error', 'โดเมนต้นทางบล็อก CORS (แนะนำใช้ Kirito Pull / Companion)');
      notify('เว็บต้นทางบล็อกการโหลดตรง แนะนำใช้ Bookmarklet หรือ Local Companion', 'warning');
    }
  };

  const baseFolder = `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}`;
  const targetDlUrl = `${window.location.origin}${window.location.pathname}#downloader`;

  const bookmarkletLiteCode = useMemo(
    () =>
      `javascript:${encodeURIComponent(
        `(function(){var f=new Set();function a(u){if(!u||typeof u!=='string')return;if(u.startsWith('data:')&&!u.startsWith('data:image/'))return;if(u.startsWith('//'))u='https:'+u;else if(u.startsWith('/'))u=location.origin+u;else if(!u.startsWith('http')&&!u.startsWith('blob:'))try{u=new URL(u,location.href).href;}catch(e){return;}var e=u.split(/[?#]/)[0].split('.').pop().toLowerCase();if(['jpg','jpeg','png','webp','gif','svg','mp4','webm','mov','mp3','wav','m4a','m3u8'].includes(e)||u.startsWith('data:image/'))f.add(u);}document.querySelectorAll('img,video,audio,source').forEach(function(el){a(el.currentSrc||el.src||el.getAttribute('data-src')||el.getAttribute('data-original')||el.poster);});document.querySelectorAll('*').forEach(function(el){var bg=getComputedStyle(el).backgroundImage;if(bg&&bg.startsWith('url(')){var m=bg.match(/url\\(['"]?([^'"]+)['"]?\\)/);if(m)a(m[1]);}});var r=/(https?:)?\\/\\/[^\\s"'<>;&\\\\]+\\.(jpg|jpeg|png|gif|webp|svg|mp4|webm|mp3|wav|m4a|m3u8)/gi,m,h=document.documentElement.innerHTML;while((m=r.exec(h))!==null)a(m[0]);if(f.size===0){alert('ไม่พบมีเดียบนหน้านี้ครับ');return;}var l=Array.from(f).join('\\n');try{navigator.clipboard.writeText(l);}catch(e){}var w=window.open('${targetDlUrl}','_blank');if(w){var n=0,iv=setInterval(function(){w.postMessage({type:'kirito_data',data:l},'*');if(++n>30)clearInterval(iv);},500);window.addEventListener('message',function(ev){if(ev.data==='kirito_received')clearInterval(iv);});}else{alert('คัดลอก '+f.size+' ลิงก์เข้า Clipboard แล้ว! นำไปวางในแท็บ Manual Code ได้เลย');}})();`
      )}`,
    [targetDlUrl]
  );

  const fallbackFullCode = useMemo(
    () =>
      `javascript:${encodeURIComponent(
        `(function(){var s=document.createElement('script');s.src='${baseFolder}kiritopull.js?v='+Date.now();s.onerror=function(){alert('เว็บนี้ติด CSP บล็อกสคริปต์ภายนอก แนะนำลากปุ่ม FULL ใหม่หลังโหลด Standalone เสร็จ หรือใช้ LITE แทนครับ');};document.body.appendChild(s);})();`
      )}`,
    [baseFolder]
  );

  // Fetch kiritopull.js and compile 100% Standalone FULL bookmarklet (bypasses Facebook/IG CSP!)
  useEffect(() => {
    let cancelled = false;
    fetch(`${baseFolder}kiritopull.js?v=${Date.now()}`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((jsContent) => {
        if (!cancelled && jsContent && jsContent.length > 500) {
          const standalone =
            'javascript:' + encodeURIComponent('(function(){' + jsContent + '})();');
          setStandaloneFullCode(standalone);
          setStandaloneReady(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [baseFolder]);

  const activeFullCode = standaloneFullCode || fallbackFullCode;

  const liteBookmarkRef = useRef<HTMLAnchorElement>(null);
  const fullBookmarkRef = useRef<HTMLAnchorElement>(null);

  // Set javascript: href via DOM ref so React 19 does not block bookmarklet URLs
  useEffect(() => {
    if (tab !== 'bookmarklet') return;
    liteBookmarkRef.current?.setAttribute('href', bookmarkletLiteCode);
    fullBookmarkRef.current?.setAttribute('href', activeFullCode);
  }, [tab, bookmarkletLiteCode, activeFullCode]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <CloudDownload size={20} className="text-red-400" />
            Kirito Downloader
            <span className="text-xs font-normal text-[var(--text-muted)]">
              Media Puller & Companion Bridge
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            สแกนดึงสื่อจาก URL / โค้ด HTML / Bookmarklet และส่งวิดีโอ .m3u8 ลง Local Companion (yt-dlp)
          </p>
        </div>
      </div>

      {/* Source Bar */}
      <div className="studio-panel p-4 space-y-4">
        <div className="border-b border-[var(--border-subtle)] pb-3">
          <SlidingTabs
            value={tab}
            onChange={setTab}
            options={[
              { id: 'auto', label: 'สแกนอัตโนมัติ (URL)', icon: <Radar size={14} />, accent: '#ef4444' },
              { id: 'manual', label: 'วางโค้ด / ลิงก์ (Manual)', icon: <Code2 size={14} />, accent: '#ef4444' },
              { id: 'bookmarklet', label: 'Bookmarklet (Kirito Pull)', icon: <Bookmark size={14} />, accent: '#ef4444' },
            ]}
          />
        </div>

        {tab === 'auto' && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={scanUrl}
              onChange={(e) => setScanUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAutoScan()}
              placeholder="วางลิงก์เว็บไซต์ เช่น https://example.com"
              className="studio-input flex-1"
            />
            <button
              onClick={handleAutoScan}
              disabled={scanning}
              className="studio-btn studio-btn-primary text-xs shrink-0"
            >
              <Radar size={14} /> {scanning ? 'กำลังสแกน...' : 'สแกนหาไฟล์สื่อ'}
            </button>
            {scanUrl.trim() && (
              <button
                onClick={() => sendToCompanion(scanUrl.trim())}
                className="studio-btn text-xs shrink-0"
                title="ส่งลิงก์นี้ตรงไปให้ kirito_dl.py (yt-dlp)"
              >
                <Terminal size={14} className="text-red-400" /> ส่งให้ yt-dlp
              </button>
            )}
          </div>
        )}

        {tab === 'manual' && (
          <div className="space-y-2.5">
            <input
              type="text"
              value={manualBase}
              onChange={(e) => setManualBase(e.target.value)}
              placeholder="ลิงก์โดเมนต้นทาง (ไม่บังคับ — ใช้แปลง relative path เช่น https://example.com)"
              className="studio-input text-xs"
            />
            <textarea
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="วางโค้ด HTML หรือรายการ URL ที่คัดลอกมาจาก Kirito Pull LITE..."
              className="studio-input h-28 font-mono-code text-xs"
            />
            <button onClick={handleManualScan} className="studio-btn studio-btn-primary text-xs">
              <Code2 size={14} /> แกะและดึงรายการสื่อ
            </button>
          </div>
        )}

        {tab === 'bookmarklet' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="studio-elevated p-4 space-y-2.5">
              <div className="text-sm font-semibold text-cyan-400">Kirito Pull (LITE)</div>
              <p className="text-xs text-[var(--text-secondary)]">
                เหมาะกับเว็บที่เข้มงวด (Facebook/Pinterest) คัดลอกทุกลิงก์สื่อบนหน้าเข้า Clipboard เพื่อนำมาวางในแท็บ Manual
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  ref={liteBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify('ลากปุ่มนี้ไปปล่อยบนแถบบุ๊กมาร์กด้านบนของเบราว์เซอร์ได้เลยครับ', 'info');
                  }}
                  title="ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์ก"
                  className="studio-btn studio-btn-primary text-xs"
                >
                  <Bookmark size={13} /> Kirito Pull (LITE)
                </a>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(bookmarkletLiteCode);
                    notify('คัดลอกโค้ด LITE แล้ว', 'success');
                  }}
                  className="studio-btn text-xs"
                >
                  <Copy size={13} /> คัดลอกโค้ดมือถือ
                </button>
              </div>
            </div>

            <div className="studio-elevated p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-red-400">Kirito Pull (FULL Overlay)</div>
                {standaloneReady && (
                  <span className="text-[10px] font-mono-code px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    Standalone • รองรับ FB/IG
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                ฝังโค้ด <code className="font-mono-code">kiritopull.js</code> แบบ Standalone ไม่ติด CSP (รันครอบบน Facebook / IG / Pinterest ได้เลย) เลือกดูและโหลด ZIP ได้ทันที
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  ref={fullBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify('ลากปุ่มนี้ไปปล่อยบนแถบบุ๊กมาร์กด้านบนของเบราว์เซอร์ได้เลยครับ', 'info');
                  }}
                  title="ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์ก (Standalone ไม่ติด CSP)"
                  className="studio-btn text-xs !border-red-500/40 !text-red-300"
                >
                  <Bookmark size={13} /> Kirito Pull (FULL)
                </a>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(fallbackFullCode);
                    notify('คัดลอกโค้ด FULL สำหรับมือถือแล้ว', 'success');
                  }}
                  className="studio-btn text-xs"
                >
                  <Copy size={13} /> คัดลอกโค้ดมือถือ
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Filter Chip Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'ทั้งหมด'],
                ['image', 'รูปภาพ'],
                ['video', 'วิดีโอ'],
                ['audio', 'เสียง'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFilterKind(k)}
                className={`px-2.5 py-1 rounded-lg text-xs border transition ${
                  filterKind === k
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {lbl}
              </button>
            ))}

            <label className="ml-2 flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={dedupe}
                onChange={(e) => setDedupe(e.target.checked)}
              />
              ซ่อนลิงก์ซ้ำ
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={toggleSelectAll} disabled={!visibleItems.length} className="studio-btn !py-1.5 text-xs">
              {visibleItems.length > 0 && visibleItems.every((i) => i.selected) ? (
                <CheckSquare size={13} />
              ) : (
                <Square size={13} />
              )}
              เลือก ({selectedItems.length}/{visibleItems.length})
            </button>
            <button
              onClick={() => {
                navigator.clipboard.writeText(selectedItems.map((i) => i.url).join('\n'));
                notify(`คัดลอก ${selectedItems.length} ลิงก์แล้ว`, 'success');
              }}
              disabled={!selectedItems.length}
              className="studio-btn !py-1.5 text-xs"
            >
              <Copy size={13} /> คัดลอกลิงก์
            </button>
            <button
              onClick={() => {
                const blob = new Blob([selectedItems.map((i) => i.url).join('\n')], {
                  type: 'text/plain;charset=utf-8',
                });
                saveAs(blob, `links_${todayStamp()}.txt`);
              }}
              disabled={!selectedItems.length}
              className="studio-btn !py-1.5 text-xs"
            >
              <FileText size={13} /> TXT
            </button>
            <button
              onClick={downloadSelectedZip}
              disabled={!selectedItems.length}
              className="studio-btn studio-btn-primary !py-1.5 text-xs"
            >
              <Download size={13} /> โหลด ZIP
            </button>
            {items.length > 0 && (
              <button
                onClick={() => setItems([])}
                className="studio-btn !py-1.5 text-xs hover:!text-red-400"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Media Gallery */}
      <div className="studio-panel p-4 min-h-[340px]">
        {visibleItems.length === 0 ? (
          <div className="h-[280px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center">
            <CloudDownload size={38} className="mb-3 opacity-30" />
            <p className="text-sm font-medium text-[var(--text-secondary)]">ยังไม่มีรายการสื่อ</p>
            <p className="text-xs mt-1">วาง URL หรือโค้ด HTML ด้านบนเพื่อเริ่มสแกน</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {visibleItems.map((item) => (
              <div
                key={item.id}
                className={`studio-elevated overflow-hidden flex flex-col border transition ${
                  item.selected ? 'border-[var(--accent)]' : 'border-[var(--border-subtle)] opacity-60'
                }`}
              >
                <div
                  className="relative h-36 bg-black/40 flex items-center justify-center cursor-pointer overflow-hidden"
                  onClick={() =>
                    setLightbox({ url: item.url, title: item.url, kind: item.kind })
                  }
                >
                  {item.kind === 'image' ? (
                    <img
                      src={item.url}
                      alt=""
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-red-400">
                      <Play size={26} />
                      <span className="text-[11px] font-mono-code uppercase">{item.ext}</span>
                    </div>
                  )}

                  <input
                    type="checkbox"
                    checked={item.selected}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() =>
                      setItems((prev) =>
                        prev.map((x) => (x.id === item.id ? { ...x, selected: !x.selected } : x))
                      )
                    }
                    className="absolute top-2 left-2 w-4 h-4 accent-cyan-400 cursor-pointer"
                  />
                  <span className="absolute bottom-1.5 right-1.5 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-black/75 text-white">
                    {item.ext}
                  </span>
                </div>

                <div className="p-2 flex items-center justify-between gap-1 text-[11px]">
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(item.url);
                      notify('คัดลอกลิงก์แล้ว', 'info');
                    }}
                    className="studio-btn !py-1 !px-2 text-[10px] flex-1"
                  >
                    <Copy size={11} /> ลิงก์
                  </button>
                  {item.kind === 'video' ? (
                    <button
                      onClick={() => sendToCompanion(item.url)}
                      className="studio-btn !py-1 !px-2 text-[10px] !text-red-300"
                      title="ส่งให้ kirito_dl.py (yt-dlp)"
                    >
                      <Terminal size={11} /> yt-dlp
                    </button>
                  ) : (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="studio-btn !py-1 !px-2 text-[10px]"
                    >
                      <ExternalLink size={11} />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
