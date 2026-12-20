// ==UserScript==
// @name         Kirito Pull (FULL + LITE) — Studio OS V10
// @namespace    https://prthachnu999.github.io/My-Personal-Space/
// @version      10.0.5
// @description  เปิดแกลเลอรีดูดสื่อ Kirito Pull (FULL & LITE) ได้ทุกเว็บทั้งมือถือและคอม ไม่ติด CSP อัปเดตอัตโนมัติ
// @author       Kirito Studio
// @match        *://*/*
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @connect      prthachnu999.github.io
// @run-at       document-idle
// @noframes
// @downloadURL  https://prthachnu999.github.io/My-Personal-Space/kiritopull.user.js
// @updateURL    https://prthachnu999.github.io/My-Personal-Space/kiritopull.user.js
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self) return;

  const BASE_URL = 'https://prthachnu999.github.io/My-Personal-Space/';
  const SCRIPT_URL = BASE_URL + 'kiritopull.min.js';
  const isStudioPage = location.href.indexOf(BASE_URL) === 0;

  // Receiver side: when My Personal Space opens, deliver any pending LITE payload automatically (bypasses mobile popup blocker!)
  if (isStudioPage) {
    try {
      if (typeof GM_getValue === 'function') {
        const raw = GM_getValue('kirito_pending_lite', '');
        if (raw) {
          const payload = JSON.parse(raw);
          if (payload && payload.data && (!payload.ts || Date.now() - payload.ts < 120000)) {
            if (typeof GM_deleteValue === 'function') GM_deleteValue('kirito_pending_lite');
            let tries = 0;
            const iv = setInterval(function () {
              window.postMessage(
                {
                  type: 'kirito_data',
                  data: payload.data,
                  pageTitle: payload.pageTitle || '',
                  pageThumb: payload.pageThumb || '',
                },
                '*'
              );
              if (++tries > 20) clearInterval(iv);
            }, 350);
            window.addEventListener('message', function (ev) {
              if (ev.data === 'kirito_received') clearInterval(iv);
            });
          }
        }
      }
    } catch (e) {}
    return;
  }

  let cachedCode = '';

  function runCode(code) {
    try {
      window.__KIRITO_RELOAD_LATEST__ = function () {
        cachedCode = '';
        launchKiritoPull();
      };
      window.__KIRITO_OPEN_LITE__ = function (customUrls) {
        const href = location.href;
        const pt = (document.title || '').trim();
        const og = document.querySelector('meta[property="og:image"]');
        const thumb = og ? og.content : '';
        if (Array.isArray(customUrls) && customUrls.length > 0) {
          const targetDlUrl = BASE_URL + '#downloader';
          const list = customUrls.join('\n');
          try { navigator.clipboard.writeText(list); } catch (e) {}
          if (typeof GM_setValue === 'function') {
            GM_setValue('kirito_pending_lite', JSON.stringify({ data: list, pageTitle: pt, pageThumb: thumb, ts: Date.now() }));
            openStudioTab(targetDlUrl);
          } else {
            const w = window.open(targetDlUrl, '_blank');
            if (w) {
              const targetOrigin = new URL(BASE_URL).origin;
              let n = 0;
              const iv = setInterval(function () {
                w.postMessage({ type: 'kirito_data', data: list, pageTitle: pt, pageThumb: thumb }, targetOrigin);
                if (++n > 30) clearInterval(iv);
              }, 500);
              window.addEventListener('message', function (ev) {
                if (ev.data === 'kirito_received') clearInterval(iv);
              });
            }
          }
          return;
        }
        if (/(?:facebook\.com\/(?:.*\/videos\/|reels?\/|watch|share\/|posts\/)|fb\.watch\/|instagram\.com\/(?:reels?|p|tv)\/|tiktok\.com\/|(?:x\.com|twitter\.com)\/[^/]+\/status\/\d+|youtube\.com\/(?:watch|shorts|live)|youtu\.be\/)/i.test(href)) {
          const p = new URLSearchParams({ autodl: href, title: pt, thumb: thumb });
          openStudioTab(BASE_URL + '?' + p.toString() + '#downloader');
          return;
        }
        launchKiritoLite();
      };
      const fn = new Function(code);
      fn();
    } catch (e) {
      alert('Kirito Pull เกิดข้อผิดพลาด: ' + (e && e.message ? e.message : e));
    }
  }

  function launchKiritoPull() {
    if (cachedCode) {
      runCode(cachedCode);
      return;
    }
    if (typeof GM_xmlhttpRequest === 'function') {
      GM_xmlhttpRequest({
        method: 'GET',
        url: SCRIPT_URL + '?v=' + Date.now(),
        onload: function (res) {
          if (res.status >= 200 && res.status < 300 && res.responseText && res.responseText.length > 500) {
            cachedCode = res.responseText;
            runCode(cachedCode);
          } else {
            alert('โหลด Kirito Pull ไม่สำเร็จ (HTTP ' + res.status + ')');
          }
        },
        onerror: function () {
          alert('ไม่สามารถเชื่อมต่อ GitHub Pages เพื่อโหลด Kirito Pull ได้');
        },
      });
    } else {
      fetch(SCRIPT_URL + '?v=' + Date.now())
        .then(function (r) { return r.text(); })
        .then(function (code) {
          cachedCode = code;
          runCode(code);
        })
        .catch(function () {
          alert('โหลด Kirito Pull ไม่สำเร็จ');
        });
    }
  }

  function openStudioTab(url) {
    if (typeof GM_openInTab === 'function') {
      GM_openInTab(url, { active: true, insert: true });
      return true;
    }
    return !!window.open(url, '_blank');
  }

  function launchKiritoLite() {
    const targetDlUrl = BASE_URL + '#downloader';
    const href = location.href;
    const pt = (document.title || '').trim();
    const og = document.querySelector('meta[property="og:image"]');
    const thumb = og ? og.content : '';

    if (/(?:facebook\.com\/(?:.*\/videos\/|reels?\/|watch|share\/|posts\/)|fb\.watch\/|instagram\.com\/(?:reels?|p|tv)\/|tiktok\.com\/|(?:x\.com|twitter\.com)\/[^/]+\/status\/\d+|youtube\.com\/(?:watch|shorts|live)|youtu\.be\/)/i.test(href)) {
      const p = new URLSearchParams({ autodl: href, title: pt, thumb: thumb });
      openStudioTab(BASE_URL + '?' + p.toString() + '#downloader');
      return;
    }

    const f = new Set();
    function addU(u) {
      if (!u || typeof u !== 'string') return;
      if (u.startsWith('data:image/svg+xml')) return;
      if (u.startsWith('data:') && !u.startsWith('data:image/')) return;
      if (u.startsWith('//')) u = 'https:' + u;
      else if (u.startsWith('/')) u = location.origin + u;
      else if (!u.startsWith('http') && !u.startsWith('blob:')) {
        try { u = new URL(u, location.href).href; } catch (e) { return; }
      }
      const ext = u.split(/[?#]/)[0].split('.').pop().toLowerCase();
      if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'm4a', 'm3u8'].includes(ext) || u.includes('.m3u8') || u.startsWith('data:image/')) {
        f.add(u);
      }
    }
    try {
      performance.getEntriesByType('resource').forEach(function (r) {
        if (r.name && (r.name.includes('.m3u8') || r.name.includes('/hls/'))) addU(r.name);
      });
    } catch (e) {}
    document.querySelectorAll('img,video,audio,source').forEach(function (el) {
      addU(el.currentSrc || el.src || el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.getAttribute('data-original') || el.poster);
    });
    document.querySelectorAll('*').forEach(function (el) {
      const bg = getComputedStyle(el).backgroundImage;
      if (bg && bg.startsWith('url(')) {
        const m = bg.match(/url\(['"]?([^'"]+)['"]?\)/);
        if (m) addU(m[1]);
      }
    });
    const r = /(https?:)?\/\/[^\s"'<>;&\\]+\.(jpg|jpeg|png|gif|webp|svg|mp4|webm|mp3|wav|m4a|m3u8)/gi;
    const h = document.documentElement.innerHTML;
    let m;
    while ((m = r.exec(h)) !== null) addU(m[0]);

    if (f.size === 0) {
      alert('ไม่พบมีเดียบนหน้านี้ครับ');
      return;
    }

    const list = Array.from(f).join('\n');
    try { navigator.clipboard.writeText(list); } catch (e) {}

    if (typeof GM_setValue === 'function') {
      GM_setValue('kirito_pending_lite', JSON.stringify({ data: list, pageTitle: pt, pageThumb: thumb, ts: Date.now() }));
      openStudioTab(targetDlUrl);
    } else {
      const w = window.open(targetDlUrl, '_blank');
      if (w) {
        let n = 0;
        const iv = setInterval(function () {
          w.postMessage({ type: 'kirito_data', data: list, pageTitle: pt, pageThumb: thumb }, '*');
          if (++n > 30) clearInterval(iv);
        }, 500);
        window.addEventListener('message', function (ev) {
          if (ev.data === 'kirito_received') clearInterval(iv);
        });
      } else {
        alert('คัดลอก ' + f.size + ' ลิงก์เข้า Clipboard แล้ว! นำไปวางในแท็บ Manual Code ได้เลย');
      }
    }
  }

  // Register menu buttons inside Tampermonkey / Violentmonkey
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('🚀 เปิด Kirito Pull (FULL)', launchKiritoPull);
    GM_registerMenuCommand('⚡ ส่งลิงก์เข้าเว็บ (LITE)', launchKiritoLite);
  }

  // Keyboard shortcuts on desktop: Alt + K (FULL), Alt + L (LITE)
  window.addEventListener('keydown', function (e) {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        launchKiritoPull();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        launchKiritoLite();
      }
    }
  });
})();
