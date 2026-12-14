// Kirito Pull (FULL — Chrome + Mobile Standalone, 100% CSP & Trusted-Types Safe)
(function () {
  const OV_ID = 'krt-m-ov';
  const existing = document.getElementById(OV_ID);
  if (existing) {
    existing.remove();
    return;
  }

  const API = 'https://kirito-media-api.kirito-studio.workers.dev';
  const APP = 'https://prthachnu999.github.io/My-Personal-Space/';
  const AD_RE =
    /(?:doubleclick|googlesyndication|googleads|adnxs|adsterra|exoclick|juicyads|trafficjunky|popads|propeller|tsyndicate|darkadv|betup|bet168|bet888|ufabet|ufa\d+|pgslot|sagame|sa168\d*|sexygame\d*|baccarat|sbobet|slot\d+|728x90|728x200|728x100|468x60|320x100|320x50|970x90|970x250|160x600|120x600|favicon|emoji\.php|gravatar\.com|\/ads?\/|\/banners?\/)/i;

  const ce = (tag, css, text) => {
    const el = document.createElement(tag);
    if (css) el.style.cssText = css;
    if (text != null) el.textContent = String(text);
    return el;
  };

  function scan() {
    const map = new Map();
    const ref = location.href;
    const pt = (document.title || '').trim();
    const og = (document.querySelector('meta[property="og:image"]') || {}).content || '';
    let seq = 0;

    function add(raw, fk, w, h) {
      if (!raw || typeof raw !== 'string') return;
      let u = raw.trim().replace(/&amp;/gi, '&').replace(/\\u0026/gi, '&').replace(/\\\//g, '/');
      if (!u || u.startsWith('blob:') || u.startsWith('javascript:') || u.startsWith('data:image/svg')) return;
      if (u.startsWith('data:') && !u.startsWith('data:image/')) return;
      if (!u.startsWith('data:')) {
        if (u.startsWith('//')) u = 'https:' + u;
        else if (!/^https?:\/\//i.test(u)) {
          try {
            u = new URL(u, ref).href;
          } catch {
            return;
          }
        }
      }
      const clean = u.split(/[?#]/)[0];
      const ext = (clean.split('.').pop() || '').toLowerCase();
      let kind = fk || null;
      if (!kind) {
        if (['mp4', 'webm', 'mov', 'm4v', 'm3u8'].includes(ext) || u.includes('.m3u8') || u.includes('/hls/')) {
          kind = 'video';
        } else if (['mp3', 'wav', 'm4a', 'aac', 'flac'].includes(ext)) {
          kind = 'audio';
        } else if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(ext) || u.startsWith('data:image/')) {
          kind = 'image';
        }
      }
      if (!kind) return;
      const dedupeKey = kind + '|' + (u.startsWith('data:') ? u.slice(0, 100) : clean);
      const isAd = !u.startsWith('data:') && AD_RE.test(u);
      const item = map.get(u);
      if (!item) {
        map.set(u, {
          id: ++seq,
          url: u,
          kind,
          ext: u.includes('.m3u8') ? 'm3u8' : ext || (kind === 'video' ? 'mp4' : 'jpg'),
          thumb: kind === 'image' ? u : og,
          title: pt,
          w: w || 0,
          h: h || 0,
          isAd,
          dedupeKey,
          sel: true,
        });
      } else if (w && !item.w) {
        item.w = w;
        item.h = h || 0;
      }
    }

    try {
      performance.getEntriesByType('resource').forEach((r) => {
        if (r.name && (r.name.includes('.m3u8') || r.name.includes('/hls/') || /\.(mp4|webm)(\?|$)/i.test(r.name))) {
          add(r.name, 'video');
        }
      });
    } catch {}

    document.querySelectorAll('video,source,audio').forEach((el) => {
      add(el.currentSrc || el.src || el.getAttribute('data-src'));
      if (el.poster) add(el.poster, 'image');
    });

    document.querySelectorAll('img').forEach((el) => {
      const ss = el.getAttribute('srcset') || el.getAttribute('data-srcset') || '';
      if (ss) {
        const parts = ss.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
        if (parts.length) add(parts[parts.length - 1], 'image', el.naturalWidth, el.naturalHeight);
      }
      const s =
        el.currentSrc ||
        el.src ||
        el.getAttribute('data-src') ||
        el.getAttribute('data-original') ||
        el.getAttribute('data-lazy-src');
      if (s) add(s, 'image', el.naturalWidth, el.naturalHeight);
    });

    document.querySelectorAll('*').forEach((el) => {
      const bg = getComputedStyle(el).backgroundImage;
      if (bg && bg.startsWith('url(')) {
        const m = bg.match(/url\(['"]?([^'"]+)['"]?\)/);
        if (m) add(m[1], 'image');
      }
    });

    const rx =
      /(https?:)?\/\/[^\s"'<>`\\)]+?\.(?:m3u8|mp4|webm|mov|mp3|m4a|jpg|jpeg|png|webp|gif)(?:\?[^\s"'<>`\\)]*)?/gi;
    const h = document.documentElement.innerHTML;
    let m;
    while ((m = rx.exec(h)) !== null) {
      add(m[0]);
      if (map.size > 350) break;
    }

    const list = Array.from(map.values());
    const ord = { video: 0, audio: 1, image: 2 };
    list.sort((a, b) => (ord[a.kind] ?? 9) - (ord[b.kind] ?? 9));
    return list;
  }

  let items = scan();
  let kindFlt = 'all';
  let sizeFlt = 'all';
  let hideAds = true;
  let dedupe = true;

  const isBannerDim = (it) => {
    if (!it.w || !it.h) return false;
    return (it.w >= 450 && it.h <= 220 && it.w / it.h >= 3.2) || (it.h >= 450 && it.w <= 180 && it.h / it.w >= 3.2);
  };

  function getVisible() {
    const seen = new Set();
    return items.filter((it) => {
      if (kindFlt !== 'all' && it.kind !== kindFlt) return false;
      if (hideAds && it.kind === 'image' && (it.isAd || isBannerDim(it))) return false;
      if (dedupe) {
        if (seen.has(it.dedupeKey)) return false;
        seen.add(it.dedupeKey);
      }
      if (it.kind === 'image' && sizeFlt !== 'all' && it.w && it.h) {
        const mx = Math.max(it.w, it.h);
        if (sizeFlt === 'no_tiny' && mx < 120) return false;
        if (sizeFlt === 'med' && mx < 500) return false;
        if (sizeFlt === 'lg' && mx < 1000) return false;
      }
      return true;
    });
  }

  const mkBtn = (tx, bg, fn, extra = '') => {
    const b = ce(
      'button',
      'border:0;border-radius:8px;padding:6px 10px;font:600 12px system-ui;color:#fff;cursor:pointer;white-space:nowrap;background:' +
        bg +
        ';' +
        extra,
      tx
    );
    b.onclick = fn;
    return b;
  };

  const dlViaProxy = (it, idx) => {
    const fn = 'kirito_' + (idx + 1) + '.' + it.ext;
    const qs = new URLSearchParams({ url: it.url, dl: '1', filename: fn, referer: location.href });
    const a = document.createElement('a');
    a.href = API + '/proxy?' + qs.toString();
    a.download = fn;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const openInApp = (urlListOrSingle) => {
    const pt = (document.title || '').trim();
    const og = (document.querySelector('meta[property="og:image"]') || {}).content || '';
    if (typeof urlListOrSingle === 'string') {
      const p = new URLSearchParams({ autodl: urlListOrSingle, title: pt, thumb: og });
      const u = APP + '?' + p.toString() + '#downloader';
      const w = window.open(u, '_blank');
      if (!w) location.href = u;
      return;
    }
    const urls = urlListOrSingle;
    if (!urls.length) {
      openInApp(location.href);
      return;
    }
    const fullStr = urls.join('\n');
    try {
      navigator.clipboard.writeText(fullStr);
    } catch {}
    let shortStr = '';
    for (let i = 0; i < urls.length; i++) {
      const nxt = shortStr ? shortStr + '\n' + urls[i] : urls[i];
      if (nxt.length > 1400) break;
      shortStr = nxt;
    }
    const p = new URLSearchParams({ lite: shortStr, title: pt, thumb: og });
    const u = APP + '?' + p.toString() + '#downloader';
    const w = window.open(u, '_blank');
    if (w) {
      let n = 0;
      const iv = setInterval(() => {
        try {
          w.postMessage({ type: 'kirito_data', data: fullStr, pageTitle: pt, pageThumb: og }, '*');
        } catch {}
        if (++n > 20) clearInterval(iv);
      }, 500);
      window.addEventListener('message', (ev) => {
        if (ev.data === 'kirito_received') clearInterval(iv);
      });
    } else {
      location.href = u;
    }
  };

  const openLightbox = (it, idx) => {
    const lb = ce(
      'div',
      'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;gap:12px;'
    );
    const img = ce('img', 'max-width:94vw;max-height:76vh;object-fit:contain;border-radius:8px;box-shadow:0 10px 35px rgba(0,0,0,.6);');
    img.src = it.url;
    const bar = ce('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;');
    if (it.w && it.h) bar.appendChild(ce('span', 'color:#67e8f9;font:12px monospace;', it.w + '×' + it.h));
    bar.appendChild(mkBtn('⬇ โหลดรูปนี้', '#0891b2', () => dlViaProxy(it, idx)));
    bar.appendChild(
      mkBtn('คัดลอกลิงก์', '#3f3f46', () => {
        try {
          navigator.clipboard.writeText(it.url);
        } catch {
          prompt('URL:', it.url);
        }
      })
    );
    bar.appendChild(mkBtn('✕ ปิด', '#dc2626', () => lb.remove()));
    lb.onclick = (e) => {
      if (e.target === lb) lb.remove();
    };
    lb.appendChild(img);
    lb.appendChild(bar);
    ov.appendChild(lb);
  };

  const ov = ce(
    'div',
    'position:fixed;inset:0;z-index:2147483647;background:rgba(9,9,11,.95);color:#f4f4f5;font:13px/1.4 system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;backdrop-filter:blur(8px);'
  );
  ov.id = OV_ID;

  const hd = ce(
    'div',
    'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:#18181b;border-bottom:1px solid #27272a;'
  );
  const ttl = ce('div', 'font-weight:700;font-size:15px;color:#38bdf8;', 'Kirito Pull');
  const hdBtns = ce('div', 'display:flex;gap:6px;flex-wrap:wrap;');
  const bar1 = ce(
    'div',
    'display:flex;gap:6px;padding:8px 14px;background:#111113;border-bottom:1px solid #27272a;overflow-x:auto;align-items:center;'
  );
  const bar2 = ce(
    'div',
    'display:flex;gap:8px;padding:7px 14px;background:#0d0d10;border-bottom:1px solid #27272a;flex-wrap:wrap;align-items:center;'
  );
  const grid = ce(
    'div',
    'flex:1;overflow-y:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px;align-content:start;'
  );

  hd.appendChild(ttl);
  hd.appendChild(hdBtns);
  ov.appendChild(hd);
  ov.appendChild(bar1);
  ov.appendChild(bar2);
  ov.appendChild(grid);

  const mkCheck = (label, checked, onChange) => {
    const lb = ce('label', 'display:flex;align-items:center;gap:4px;font-size:12px;color:#d4d4d8;cursor:pointer;white-space:nowrap;');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.onchange = () => onChange(cb.checked);
    lb.appendChild(cb);
    lb.appendChild(document.createTextNode(label));
    return lb;
  };

  function render() {
    const vis = getVisible();
    const sel = vis.filter((i) => i.sel);
    ttl.textContent = 'Kirito Pull (' + sel.length + '/' + vis.length + ')';

    hdBtns.textContent = '';
    hdBtns.appendChild(
      mkBtn('ส่งเข้าเว็บ (' + sel.length + ' • ZIP/HLS)', '#0284c7', () => {
        if (!sel.length) {
          openInApp(location.href);
        } else if (sel.length === 1 && sel[0].kind === 'video') {
          openInApp(sel[0].url);
        } else {
          openInApp(sel.map((i) => i.url));
        }
      })
    );
    hdBtns.appendChild(
      mkBtn('สแกนใหม่', '#3f3f46', () => {
        items = scan();
        render();
      })
    );
    hdBtns.appendChild(mkBtn('✕ ปิด', '#dc2626', () => ov.remove()));

    bar1.textContent = '';
    [
      ['all', 'ทั้งหมด'],
      ['video', 'วิดีโอ'],
      ['audio', 'เสียง'],
      ['image', 'รูปภาพ'],
    ].forEach(([k, lbl]) => {
      const cnt = k === 'all' ? items.length : items.filter((i) => i.kind === k).length;
      bar1.appendChild(
        mkBtn(lbl + ' (' + cnt + ')', kindFlt === k ? '#ef4444' : '#27272a', () => {
          kindFlt = k;
          render();
        })
      );
    });

    bar2.textContent = '';
    [
      ['all', 'ทุกขนาด'],
      ['no_tiny', 'ซ่อนเล็ก'],
      ['med', '>500px'],
      ['lg', '>1000px'],
    ].forEach(([k, lbl]) => {
      bar2.appendChild(
        mkBtn(
          lbl,
          sizeFlt === k ? '#0d9488' : '#27272a',
          () => {
            sizeFlt = k;
            render();
          },
          'padding:4px 8px;font-size:11px;'
        )
      );
    });
    bar2.appendChild(
      mkCheck('ซ่อนโฆษณา', hideAds, (v) => {
        hideAds = v;
        render();
      })
    );
    bar2.appendChild(
      mkCheck('ซ่อนซ้ำ', dedupe, (v) => {
        dedupe = v;
        render();
      })
    );
    bar2.appendChild(
      mkBtn(
        vis.length && sel.length === vis.length ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด',
        '#27272a',
        () => {
          const allSel = vis.length > 0 && sel.length === vis.length;
          vis.forEach((i) => (i.sel = !allSel));
          render();
        },
        'padding:4px 8px;font-size:11px;'
      )
    );
    bar2.appendChild(
      mkBtn(
        'คัดลอกลิงก์ (' + sel.length + ')',
        '#27272a',
        () => {
          if (!sel.length) return;
          const txt = sel.map((i) => i.url).join('\n');
          try {
            navigator.clipboard.writeText(txt);
            alert('คัดลอก ' + sel.length + ' ลิงก์แล้วครับ');
          } catch {
            prompt('คัดลอกลิงก์:', txt);
          }
        },
        'padding:4px 8px;font-size:11px;'
      )
    );

    grid.textContent = '';
    if (!vis.length) {
      grid.appendChild(
        ce(
          'div',
          'grid-column:1/-1;text-align:center;padding:40px 16px;color:#a1a1aa;',
          'ไม่พบสื่อในหมวดนี้ — กด "ส่งเข้าเว็บ" เพื่อใช้ Cloud API สแกนหน้าเว็บ/iframe แทนได้ครับ'
        )
      );
      return;
    }

    vis.slice(0, 150).forEach((it, idx) => {
      const card = ce(
        'div',
        'background:#18181b;border:1px solid ' +
          (it.sel ? '#38bdf8' : '#27272a') +
          ';border-radius:10px;overflow:hidden;display:flex;flex-direction:column;opacity:' +
          (it.sel ? '1' : '.55') +
          ';'
      );
      const box = ce(
        'div',
        'position:relative;height:118px;background:#09090b;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:' +
          (it.kind === 'image' ? 'zoom-in' : 'default') +
          ';'
      );
      const dimBadge = ce(
        'span',
        'position:absolute;bottom:4px;right:4px;background:rgba(0,0,0,.78);color:#67e8f9;font:10px monospace;padding:1px 4px;border-radius:4px;' +
          (it.w && it.h ? '' : 'display:none;'),
        it.w && it.h ? it.w + '×' + it.h : ''
      );

      if (it.kind === 'image') {
        const im = ce('img', 'max-width:100%;max-height:100%;object-fit:contain;');
        im.src = it.url;
        im.loading = 'lazy';
        im.onload = () => {
          if (im.naturalWidth && (!it.w || it.w !== im.naturalWidth)) {
            it.w = im.naturalWidth;
            it.h = im.naturalHeight;
            dimBadge.textContent = it.w + '×' + it.h;
            dimBadge.style.display = '';
          }
        };
        box.onclick = () => openLightbox(it, idx);
        box.appendChild(im);
      } else {
        box.appendChild(
          ce('div', 'color:#f87171;font-weight:700;font-size:15px;', (it.kind === 'video' ? '▶ ' : '♪ ') + it.ext.toUpperCase())
        );
      }

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = it.sel;
      cb.style.cssText = 'position:absolute;top:5px;left:5px;width:16px;height:16px;accent-color:#38bdf8;cursor:pointer;';
      cb.onclick = (e) => e.stopPropagation();
      cb.onchange = () => {
        it.sel = cb.checked;
        render();
      };
      box.appendChild(cb);
      box.appendChild(
        ce('span', 'position:absolute;top:4px;right:4px;background:rgba(0,0,0,.78);color:#fff;font:10px monospace;padding:2px 5px;border-radius:4px;', it.ext.toUpperCase())
      );
      box.appendChild(dimBadge);

      const act = ce('div', 'display:flex;gap:4px;padding:6px;');
      const isHls = it.ext === 'm3u8' || it.url.includes('.m3u8');
      act.appendChild(
        mkBtn(
          isHls ? 'โหลด HLS' : 'โหลด',
          '#0891b2',
          () => (isHls ? openInApp(it.url) : dlViaProxy(it, idx)),
          'flex:1;padding:5px 6px;font-size:11px;'
        )
      );
      act.appendChild(
        mkBtn(
          'คัดลอก',
          '#3f3f46',
          () => {
            try {
              navigator.clipboard.writeText(it.url);
            } catch {
              prompt('URL:', it.url);
            }
          },
          'padding:5px 7px;font-size:11px;'
        )
      );

      card.appendChild(box);
      card.appendChild(act);
      grid.appendChild(card);
    });
  }

  render();
  document.body.appendChild(ov);
})();
