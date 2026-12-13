// ==UserScript==
// @name         Kirito Pull (FULL Overlay) — Studio OS V10
// @namespace    https://prthachnu999.github.io/My-Personal-Space/
// @version      10.0.1
// @description  เปิดแกลเลอรีดูดสื่อ Kirito Pull (FULL) ได้ทุกเว็บทั้งมือถือและคอม ไม่ติด CSP อัปเดตอัตโนมัติ
// @author       Kirito Studio
// @match        *://*/*
// @exclude      https://prthachnu999.github.io/My-Personal-Space/*
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      prthachnu999.github.io
// @run-at       document-idle
// @downloadURL  https://prthachnu999.github.io/My-Personal-Space/kiritopull.user.js
// @updateURL    https://prthachnu999.github.io/My-Personal-Space/kiritopull.user.js
// ==/UserScript==

(function () {
  'use strict';

  const SCRIPT_URL = 'https://prthachnu999.github.io/My-Personal-Space/kiritopull.min.js';
  let cachedCode = '';

  function runCode(code) {
    try {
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

  // Register menu button inside Tampermonkey / Violentmonkey
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('🚀 เปิด Kirito Pull (FULL)', launchKiritoPull);
  }

  // Keyboard shortcut on desktop: Alt + K
  window.addEventListener('keydown', function (e) {
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      launchKiritoPull();
    }
  });
})();
