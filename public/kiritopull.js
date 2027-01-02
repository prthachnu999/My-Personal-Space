// ==========================================
// KIRITO PULL SYSTEM - ULTIMATE MEDIA EDITION v8.1 (Fix Render Loop & Filter Bugs)
// ==========================================
(function() {
    if(window.location.pathname.toLowerCase().includes('system_master')) {
        alert('👉 วิธีใช้งาน Kirito Pull (FULL):\\n\\nอย่าคลิกปุ่มนี้โดยตรงในหน้านี้!\\n\\n1. ให้ใช้เมาส์ "ลาก" (Drag) ปุ่มนี้ไปวางไว้ที่แถบบุ๊กมาร์ก (Bookmark Bar) ของเบราว์เซอร์\\n2. เปิดหน้าเว็บไซต์ที่ต้องการสแกน (เช่น Facebook, Pinterest)\\n3. คลิกบุ๊กมาร์กตัวนั้นเพื่อรันระบบดูดสื่อครับ');
        return;
    }
    if(document.getElementById('krt-sys-wrapper')) {
        document.getElementById('krt-sys-wrapper').remove();
    }

    // Trusted Types support (required by YouTube, Gmail, Google Docs, etc.)
    const krtPolicy = (() => {
        try {
            if (window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function') {
                return window.trustedTypes.createPolicy('kiritoPullUI_' + Date.now(), { createHTML: s => s });
            }
        } catch(e) {}
        return null;
    })();
    const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const setHtml = (el, s) => {
        if (!el) return;
        el.innerHTML = krtPolicy ? krtPolicy.createHTML(String(s)) : s;
    };

    const cleanK = function(u) {
        try {
            if (u.includes('.m3u8')) {
                let m = u.match(/(mv\d+|video[_\-\d]+|[a-f0-9]{16,})/i);
                if (m) return 'm3u8_' + m[1].toLowerCase();
            }
            let p = u.split('?')[0].split('#')[0];
            p = p.replace(/[-_]\d+x\d+(?=\.[a-zA-Z0-9]+$)/i, '');
            return p;
        } catch(e) { return u; }
    };
    
    const getSc = function(u) {
        try {
            if (u.includes('.m3u8')) {
                let m = u.match(/_(\d+)(?:\.m3u8|$)/);
                if (m) return parseInt(m[1]);
                if (u.match(/mv\d+\.m3u8/)) return 99999;
                return 1000;
            }
            let p = u.split('?')[0];
            let m1 = p.match(/[-_](\d+)x(\d+)(?=\.[a-zA-Z0-9]+$)/i);
            if(m1) return parseInt(m1[1])*parseInt(m1[2]);
            return 0;
        } catch(e) { return 0; }
    };

    const allMedia = [];
    const allMediaSet = new Set();
    const bestUrls = new Map();
    
    const guessType = (u) => {
        const ext = u.split('.').pop().split('?')[0].toLowerCase();
        if (['mp4', 'webm', 'ogg', 'mov', 'm4v', 'm3u8', 'ts'].includes(ext)) return 'video';
        if (['mp3', 'wav', 'm4a', 'aac', 'flac'].includes(ext)) return 'audio';
        if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'tiff', 'heic', 'ico', 'bmp'].includes(ext)) return 'image';
        
        if (u.match(/(youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)/i)) return 'youtube';
        if (u.match(/(facebook\.com\/(?:.*\/videos\/|reels?\/|watch|share\/[rvp]\/)|fb\.watch\/|tiktok\.com\/|instagram\.com\/(?:reels?|p|tv)\/)/i)) return 'social_video';
        if (u.includes('.m3u8') || u.includes('/hls/')) return 'video';
        if (u.startsWith('data:image/')) return 'image';
        return null; 
    };

    const isFbPage = /(?:^|\.)facebook\.com$/i.test(location.hostname);
    const isIgPage = /(?:^|\.)instagram\.com$/i.test(location.hostname);
    const fbTargetId = isFbPage ? (
        location.href.match(/\/(?:reel|videos)\/(\d+)/i)?.[1] ||
        location.href.match(/[?&]v=(\d+)/i)?.[1] ||
        null
    ) : null;
    const currentPageType = guessType(window.location.href);
    const isDedicatedSocialVideoPage = (isFbPage && !!fbTargetId) || (isIgPage && currentPageType === 'social_video');

    const addMedia = function(s, forceType = null, altThumb = null, altTitle = null, isMain = false) {
        if(!s || typeof s !== 'string') return;
        s = s.trim()
             .replace(/&amp;/gi, '&')
             .replace(/\\u0026/gi, '&')
             .replace(/\\u002f/gi, '/')
             .replace(/\\\//g, '/');
        
        // Filter out video ad networks, popups, and tracker domains
        const lowerS = s.toLowerCase();
        const adDomains = ['darkadv', 'tsyndicate', 'trafficjunky', 'exoclick', 'juicyads', 'adsterra', 'popads', 'propeller', 'betup', 'bet168', 'adtrue', 'adnxs', 'doubleclick', 'googleads', 'adservice', 'creativecdn', 'adform', 'xvacdn', 'preroll', 'outstream', 'realsrv', 'magsrv', 'stripchat', 'bongacams', 'chaturbate', 'loma', 'funhub'];
        if (adDomains.some(ad => lowerS.includes(ad))) return;

        if(/(?:%20|\s)(?:https?:|data:|\\\/\\\/|\/\/)/i.test(s)) {
            let parts = s.split(/(?:%20|\s)+(?=(?:https?:|data:|\\\/\\\/|\/\/))/i);
            parts.forEach(p => addMedia(p, forceType, altThumb, altTitle, isMain));
            return;
        }

        const isDataUrl = s.startsWith('data:image/');
        if(s.startsWith('data:') && !isDataUrl) return; 
        
        if(!isDataUrl) {
            if(s.startsWith('//')) s = 'https:' + s;
            else if(s.startsWith('/')) s = location.origin + s;
            else if(!s.startsWith('http') && !s.startsWith('blob:')) s = new URL(s, location.href).href;
            
            try {
                let d = new URL(s, location.href);
                let inr = d.searchParams.get('url');
                if(inr && /^https?:\/\//i.test(inr)) s = inr;
            } catch(e) {}
        }
        
        // Never add internal MSE blob: URLs (they cannot be downloaded externally)
        if(s.startsWith('blob:')) return;

        let uL = s.toLowerCase().split('?')[0].split('#')[0];
        
        if(uL.endsWith('.js') || uL.endsWith('.css') || uL.endsWith('.html') || uL.endsWith('.php') || uL.endsWith('.json') || uL.endsWith('.xml') || uL.endsWith('.txt')) return;
        
        let type = forceType || guessType(uL);
        if(!type && !uL.match(/\.(jpg|jpeg|png|webp|gif|svg|tiff|heic|ico)$/i)) return;
        if(!type) type = 'image'; 

        // On a dedicated FB/IG video/reel page, block background/feed/meta social_video links so only the current video appears
        if (type === 'social_video' && !isMain && isDedicatedSocialVideoPage) return;
        // On FB/IG feed pages, skip empty-thumbnail social_video links (e.g. hidden menu/meta "media_file" links)
        if (type === 'social_video' && !isMain && (isFbPage || isIgPage) && !altThumb) return;

        // If this is the main video of the page, ensure only ONE main video card exists!
        if (isMain && type === 'video') {
            let existingMain = allMedia.find(m => m.isMain);
            if (existingMain) {
                if (s.includes('.m3u8') && (!existingMain.url.includes('.m3u8') || s.includes('2500') || !s.includes('_'))) {
                    existingMain.url = s;
                }
                if (altThumb && !existingMain.thumb) existingMain.thumb = altThumb;
                if (altTitle && !existingMain.title) existingMain.title = altTitle;
                return;
            }
        } 
        
        if(!allMediaSet.has(s)) {
            allMediaSet.add(s);
            let k = isDataUrl ? (s.substring(0, 60) + s.length) : cleanK(s);
            let sc = getSc(s);
            if (isMain) sc += 50000;
            
            let exUrl = bestUrls.get(k);
            if (!exUrl) {
                bestUrls.set(k, s);
            } else {
                let exSc = getSc(exUrl);
                if (!isDataUrl && sc > exSc) {
                    bestUrls.set(k, s);
                } else if (!isDataUrl && sc === exSc && !s.includes('?') && exUrl.includes('?')) {
                    bestUrls.set(k, s);
                }
            }
            allMedia.push({ url: s, type: type, thumb: altThumb, title: altTitle, isMain: isMain, cleanK: k });
        } else {
            let ex = allMedia.find(m => m.url === s);
            if (ex) {
                if (altThumb && !ex.thumb) ex.thumb = altThumb;
                if (altTitle && (!ex.title || isMain)) ex.title = altTitle;
                if (isMain) ex.isMain = true;
            }
        }
    };

    const pageOgImage = document.querySelector('meta[property="og:image"]')?.content || 
                         document.querySelector('meta[name="twitter:image"]')?.content ||
                         document.querySelector('link[rel="image_src"]')?.href;

    // Helper: Extract real HD MP4 + real thumbnail directly from Facebook / Instagram page HTML (same-origin, CSP-safe!)
    const unescFb = (u) => (u || '')
        .replace(/\\u0026/gi, '&').replace(/\\u002F/gi, '/').replace(/\\u0025/gi, '%')
        .replace(/\\u003D/gi, '=').replace(/\\\//g, '/').replace(/&amp;/gi, '&').trim();
    const extractFbDirectVideo = (rawHtml, targetId, allowFallback = true) => {
        if (!rawHtml) return null;
        const vidPats = [
            /"browser_native_hd_url"\s*:\s*"(https:[^"]+)"/,
            /"playable_url_quality_hd"\s*:\s*"(https:[^"]+)"/,
            /"progressive_url"\s*:\s*"(https:[^"]+)"/,
            /"browser_native_sd_url"\s*:\s*"(https:[^"]+)"/,
            /"playable_url"\s*:\s*"(https:[^"]+)"/,
            /"hd_src"\s*:\s*"(https:[^"]+)"/,
            /"sd_src"\s*:\s*"(https:[^"]+)"/
        ];
        const thumbPat = /"preferred_thumbnail"\s*:\s*\{\s*"image"\s*:\s*\{\s*"uri"\s*:\s*"(https:[^"]+)"/;
        const findInSlice = (sl) => {
            for (const p of vidPats) {
                const m = sl.match(p);
                if (m && m[1]) {
                    const vUrl = unescFb(m[1]);
                    const tm = sl.match(thumbPat);
                    const tUrl = tm && tm[1] ? unescFb(tm[1]) : null;
                    if (vUrl.startsWith('http')) return { videoUrl: vUrl, thumb: tUrl };
                }
            }
            return null;
        };
        if (targetId) {
            let idx = 0;
            const needle = `"${targetId}"`;
            while ((idx = rawHtml.indexOf(needle, idx)) !== -1) {
                const sl = rawHtml.slice(Math.max(0, idx - 2500), Math.min(rawHtml.length, idx + 18000));
                const hit = findInSlice(sl);
                if (hit) return hit;
                idx += needle.length;
            }
        }
        return allowFallback ? findInSlice(rawHtml) : null;
    };
    const extractIgDirectVideo = (rawHtml) => {
        if (!rawHtml) return null;
        const vv = rawHtml.match(/"video_versions"\s*:\s*\[([^\]]+)\]/);
        if (vv) {
            const m = vv[1].match(/"url"\s*:\s*"(https:[^"]+)"/);
            if (m && m[1]) return { videoUrl: unescFb(m[1]), thumb: pageOgImage || null };
        }
        const vu = rawHtml.match(/"video_url"\s*:\s*"(https:[^"]+)"/);
        if (vu && vu[1]) return { videoUrl: unescFb(vu[1]), thumb: pageOgImage || null };
        return null;
    };
    const capturePlayingVideoFrame = () => {
        try {
            const vids = Array.from(document.querySelectorAll('video')).filter(v => v.videoWidth > 0 && v.videoHeight > 0);
            const v = vids.find(x => !x.paused) || vids[0];
            if (!v) return null;
            const c = document.createElement('canvas');
            c.width = Math.min(v.videoWidth, 480);
            c.height = Math.round(c.width * (v.videoHeight / v.videoWidth));
            c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
            return c.toDataURL('image/jpeg', 0.82);
        } catch(e) { return null; }
    };

    const rawDocHtml = document.documentElement.innerHTML;
    let fbDirectFound = false;
    if (isFbPage && (currentPageType === 'social_video' || fbTargetId)) {
        // Strict match on current DOM so SPA navigation never grabs an old feed video!
        const fbHit = extractFbDirectVideo(rawDocHtml, fbTargetId, !fbTargetId);
        if (fbHit && fbHit.videoUrl) {
            const fbThumb = fbHit.thumb || pageOgImage || capturePlayingVideoFrame();
            addMedia(fbHit.videoUrl, 'video', fbThumb, document.title || 'Facebook_Video', true);
            fbDirectFound = true;
        }
    } else if (isIgPage && currentPageType === 'social_video') {
        const igHit = extractIgDirectVideo(rawDocHtml);
        if (igHit && igHit.videoUrl) {
            const igThumb = igHit.thumb || pageOgImage || capturePlayingVideoFrame();
            addMedia(igHit.videoUrl, 'video', igThumb, document.title || 'Instagram_Video', true);
            fbDirectFound = true;
        }
    }

    // Include current page itself if it's a Social Video/Post (and we haven't already extracted its direct MP4)
    if (!fbDirectFound && (currentPageType === 'youtube' || currentPageType === 'social_video')) {
        const fallbackThumb = pageOgImage || ((isFbPage || isIgPage) ? capturePlayingVideoFrame() : null);
        addMedia(window.location.href, currentPageType, fallbackThumb, document.title || 'Current Page', true);
    }

    // Detect stacked/layered image pairs on the page (DOM img-on-img, img-on-bgImage, and URL pair matching)
    const overlayByBaseUrl = new Map();
    const overlayUrlSet = new Set();
    const registerLayerPair = (baseU, overU) => {
        if (!baseU || !overU || baseU === overU) return;
        if (!overlayByBaseUrl.has(baseU)) {
            overlayByBaseUrl.set(baseU, overU);
            overlayUrlSet.add(overU);
        }
    };
    try {
        // 1) DOM: stacked <img> over <img> (lower threshold to 80px to cover board thumbnails too)
        const visibleImgs = Array.from(document.images).filter(el => {
            const u = el.currentSrc || el.src;
            if (!u || u.startsWith('data:')) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 80 && r.height >= 80;
        });
        for (let i = 0; i < visibleImgs.length; i++) {
            const a = visibleImgs[i];
            const ra = a.getBoundingClientRect();
            const ua = a.currentSrc || a.src;
            for (let j = i + 1; j < visibleImgs.length; j++) {
                const b = visibleImgs[j];
                const rb = b.getBoundingClientRect();
                const ub = b.currentSrc || b.src;
                if (ua === ub) continue;
                const sameBox =
                    Math.abs(ra.left - rb.left) <= 18 &&
                    Math.abs(ra.top - rb.top) <= 18 &&
                    Math.abs(ra.width - rb.width) <= 24 &&
                    Math.abs(ra.height - rb.height) <= 24;
                if (sameBox) {
                    const sa = window.getComputedStyle(a);
                    const sb = window.getComputedStyle(b);
                    const aLooksOverlay = /\/(?:thai|overlay|text|trans|tl)\//i.test(ua) || (sa.position === 'absolute' && sb.position !== 'absolute');
                    const bLooksOverlay = /\/(?:thai|overlay|text|trans|tl)\//i.test(ub) || (sb.position === 'absolute' && sa.position !== 'absolute');
                    let baseU = ua, overU = ub;
                    if (aLooksOverlay && !bLooksOverlay) { baseU = ub; overU = ua; }
                    registerLayerPair(baseU, overU);
                }
            }
            // 2) DOM: <img> inside a parent/ancestor with CSS background-image
            let p = a.parentElement;
            for (let depth = 0; depth < 3 && p; depth++, p = p.parentElement) {
                const bg = window.getComputedStyle(p).backgroundImage;
                const m = bg && bg.match(/url\(['"]?(https?:[^'")]+)['"]?\)/i);
                if (m && m[1] && m[1] !== ua) {
                    registerLayerPair(m[1], ua);
                    break;
                }
            }
        }
    } catch(e) {}

    Array.from(document.images).forEach(e => {
        const lazySrc = e.getAttribute('data-src') || e.getAttribute('data-lazy-src') || e.getAttribute('data-original');
        if (e.currentSrc) addMedia(e.currentSrc, 'image', null, e.alt);
        if (e.src && e.src !== e.currentSrc) addMedia(e.src, 'image', null, e.alt);
        if (lazySrc && lazySrc !== e.src && lazySrc !== e.currentSrc) addMedia(lazySrc, 'image', null, e.alt);
    });
    Array.from(document.querySelectorAll('picture source[srcset], picture source[data-srcset]')).forEach(srcEl => {
        const ss = srcEl.getAttribute('srcset') || srcEl.getAttribute('data-srcset') || '';
        const parts = ss.split(',').map(p => p.trim().split(/\s+/)[0]).filter(Boolean);
        if (parts.length) addMedia(parts[parts.length - 1], 'image');
    });
    
    const decodeJsonStr = (raw) => {
        if (!raw) return '';
        try { return JSON.parse('"' + raw.replace(/\r?\n/g, ' ') + '"').trim(); } catch(_) {
            return raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\"/g, '"').replace(/\\\//g, '/').trim();
        }
    };
    const isGoodTitle = (t) => {
        if (!t) return false;
        const s = t.replace(/\s+/g, ' ').trim();
        return s.length >= 3 && s.length <= 180 && !/^https?:\/\//i.test(s) && !/^\d+x\d+$/i.test(s) && !/^[\d\s:.-]+$/.test(s);
    };
    const getCardTitle = (el) => {
        if (!el) return null;
        const direct = el.getAttribute?.('title') || el.getAttribute?.('alt') || el.getAttribute?.('aria-label');
        if (isGoodTitle(direct)) return direct.trim();
        const cardSel = 'article, li, [class*="thumb"], [class*="video-item"], [class*="video_item"], [class*="card"], [class*="item"]';
        const tryNode = (node) => {
            if (!node) return null;
            const cands = [
                node.getAttribute?.('title'),
                node.querySelector?.('a[title]')?.getAttribute('title'),
                node.querySelector?.('img[alt]')?.getAttribute('alt'),
                node.querySelector?.('[class*="title"], [class*="name"], h2, h3, h4')?.textContent
            ];
            for (const c of cands) {
                if (isGoodTitle(c)) return c.replace(/\s+/g, ' ').trim();
            }
            return null;
        };
        let cur = el.closest?.(cardSel);
        for (let hop = 0; hop < 2 && cur; hop++) {
            const hit = tryNode(cur);
            if (hit) return hit;
            cur = cur.parentElement?.closest?.(cardSel);
        }
        return tryNode(el.closest?.('a'));
    };

    Array.from(document.querySelectorAll('video')).forEach((e, idx) => {
        const isMainPlayer = (idx === 0) || !!e.closest('#video, .video-player, [id*="player"], [class*="player"]');
        const poster = e.poster || e.getAttribute('data-poster') || (isMainPlayer ? pageOgImage : null);
        const vTitle = isMainPlayer ? document.title : (getCardTitle(e) || e.title || null);
        if(e.src) addMedia(e.src, 'video', poster, vTitle, isMainPlayer); 
        if(e.poster) addMedia(e.poster, 'image'); 
        Array.from(e.querySelectorAll('source')).forEach(src => addMedia(src.src, 'video', poster, vTitle, isMainPlayer));
    });
    
    Array.from(document.querySelectorAll('audio')).forEach(e => {
        addMedia(e.src, 'audio');
        Array.from(e.querySelectorAll('source')).forEach(src => addMedia(src.src, 'audio'));
    });
    
    Array.from(document.querySelectorAll('img, a, link, source, div, span, bg')).forEach(e => {
        var tag = e.tagName.toLowerCase();
        var ds = e.getAttribute('data-src') || e.getAttribute('data-original') || e.getAttribute('data-lazy-src') || e.getAttribute('data-srcset') || e.getAttribute('srcset') || e.getAttribute('content');
        var pv = e.getAttribute('data-previewvideo') || e.getAttribute('data-preview') || e.getAttribute('data-trailer') || e.getAttribute('data-mp4') || e.getAttribute('data-webm');
        
        if(ds) {
            const cTitle = getCardTitle(e);
            if(ds.includes(',') && !ds.startsWith('data:')) {
                ds.split(',').forEach(p => addMedia(p.trim().split(' ')[0], null, null, cTitle));
            } else {
                addMedia(ds, null, null, cTitle);
            }
        }
        if(pv) {
            addMedia(pv, 'video', null, getCardTitle(e));
        }
        
        if(tag === 'a' || tag === 'link') {
            var h = e.getAttribute('href');
            if(h) {
                let type = guessType(h.toLowerCase());
                if (type === 'youtube' || type === 'social_video') {
                    // On a dedicated FB/IG video/reel page, don't pollute with background feed/nav/notification links
                    if ((isFbPage && fbTargetId) || (isIgPage && currentPageType === 'social_video')) {
                        return;
                    }
                    if (isFbPage && (e.closest('[role="banner"], [role="navigation"], [role="dialog"], [role="menu"]') || !e.querySelector('img'))) {
                        return;
                    }
                    let img = e.querySelector('img');
                    let thumb = img ? img.src : null;
                    let title = e.innerText.trim().split('\n')[0] || null;
                    addMedia(h, type, thumb, title);
                } else {
                    addMedia(h, null, null, getCardTitle(e));
                }
            }
        }
        
        var b = window.getComputedStyle(e).backgroundImage;
        var m = b.match(/url\(['"]?(.*?)['"]?\)/);
        if(m) addMedia(m[1], 'image'); 
    });
    
    const htmlCode = rawDocHtml.replace(/\\\//g, '/');
    const urlRegex = /(?:https?:|\\\/\\\/|\/\/)[^\s"'<>;&\\]+\.(?:jpg|jpeg|png|gif|webp|svg|ico|mp4|webm|ogg|mov|m4v|mp3|wav|m4a|m3u8)(?:\?[^\s"'<>\\]*)?/gi;
    const vidUrlCheck = /\.(?:mp4|webm|ogg|mov|m4v|m3u8)(?:\?|$)/i;
    const pickJsonTitle = (str, preferLast) => {
        const rx = /"(?:title|videoTitle)"\s*:\s*"((?:[^"\\]|\\.){3,180})"/gi;
        let hit = null, m;
        while ((m = rx.exec(str)) !== null) {
            const dec = decodeJsonStr(m[1]);
            if (isGoodTitle(dec)) {
                hit = dec;
                if (!preferLast) return hit;
            }
        }
        return hit;
    };
    const getJsonObjSlice = (str, startIdx, endIdx) => {
        let i = startIdx - 1, minI = Math.max(0, startIdx - 1800), depth = 0, steppedOut = 0;
        for (; i >= minI; i--) {
            const ch = str[i];
            if (ch === '}') depth++;
            else if (ch === '{') {
                if (depth > 0) depth--;
                else {
                    let p = i - 1;
                    while (p >= 0 && /\s/.test(str[p])) p--;
                    if (p >= 0 && str[p] === ':' && steppedOut < 2) { steppedOut++; continue; }
                    break;
                }
            }
        }
        const before = str.slice(Math.max(minI, i), startIdx);
        let j = endIdx, maxJ = Math.min(str.length, endIdx + 800), fDepth = 0, canClose = steppedOut;
        for (; j < maxJ; j++) {
            const ch = str[j];
            if (ch === '{') fDepth++;
            else if (ch === '}') {
                if (fDepth > 0) fDepth--;
                else if (canClose > 0) canClose--;
                else { j++; break; }
            }
        }
        const after = str.slice(endIdx, j);
        return { before, after };
    };
    let match;
    while ((match = urlRegex.exec(htmlCode)) !== null) {
        let nearTitle = null;
        if (vidUrlCheck.test(match[0])) {
            const idx = match.index;
            const { before, after } = getJsonObjSlice(htmlCode, idx, idx + match[0].length);
            nearTitle = pickJsonTitle(before, true) || pickJsonTitle(after, false);
            if (!nearTitle) {
                const nearHtml = htmlCode.slice(Math.max(0, idx - 500), Math.min(htmlCode.length, idx + 500));
                const hm = nearHtml.match(/(?:title|alt)="([^"<>]{3,180})"/i);
                if (hm) {
                    const dec = decodeJsonStr(hm[1]);
                    if (isGoodTitle(dec)) nearTitle = dec;
                }
            }
        }
        addMedia(match[0], null, null, nearTitle);
    }
    
    // Auto-detect HLS & Video Streams from Browser Network Log
    try {
        if (window.performance && typeof window.performance.getEntriesByType === 'function') {
            const entries = window.performance.getEntriesByType('resource');
            entries.forEach(ent => {
                if (ent && ent.name) {
                    if (ent.name.includes('.m3u8') || (ent.name.includes('/hls/') && !ent.name.endsWith('.js'))) {
                        let isMainStream = false;
                        if (window.darkVPConfig?.postVideo) {
                            isMainStream = ent.name.includes('hlsbroadcast') || ent.name.includes('mv1788');
                        } else {
                            isMainStream = true;
                        }
                        let streamPoster = isMainStream ? pageOgImage : null;
                        document.querySelectorAll('video[poster]').forEach(v => {
                            if (v.poster && isMainStream) streamPoster = v.poster;
                        });
                        addMedia(ent.name, 'video', streamPoster, isMainStream ? document.title : null, isMainStream);
                    }
                }
            });
        }
    } catch(e) {}

    // Auto-detect DarkVP / Embedded Video Player configs
    try {
        if (window.darkVPConfig && window.darkVPConfig.postVideo && window.darkVPConfig.postVideo.jsonUrl) {
            const jUrl = window.darkVPConfig.postVideo.jsonUrl;
            fetch(jUrl).then(r => r.json()).then(data => {
                const sUrl = data.r2_url || data.video_url || data.hls_url || data.stream;
                let thumb = data.tv_pic || data.poster || data.thumb || pageOgImage;
                if (thumb && !thumb.startsWith('http')) {
                    thumb = 'https://img.hlsbroadcast.com/' + thumb;
                }
                if (sUrl) addMedia(sUrl, 'video', thumb, document.title, true);
            }).catch(() => {});
        }
    } catch(e) {}

    // Scan cards and data attributes for HLS stream configurations and thumbnails
    document.querySelectorAll('article, .item, .video-item, .post, [class*="video"], [data-json-url], [data-hls], [data-stream]').forEach(el => {
        let nearestImg = el.querySelector('img') || el.closest('div, a, li, article, .item, .post')?.querySelector('img');
        let thumb = el.getAttribute('data-poster') || el.getAttribute('poster') || (nearestImg ? (nearestImg.src || nearestImg.getAttribute('data-src') || nearestImg.getAttribute('data-lazy-src')) : null);
        let title = el.querySelector('h1, h2, h3, h4, .title, a[title]')?.innerText?.trim() || (nearestImg ? nearestImg.alt : null);
        
        const jUrl = el.getAttribute('data-json-url');
        if (jUrl) {
            fetch(jUrl).then(r => r.json()).then(data => {
                const sUrl = data.r2_url || data.video_url || data.hls_url || data.stream;
                let dThumb = data.tv_pic || data.poster || data.thumb || thumb;
                if (dThumb && !dThumb.startsWith('http')) dThumb = 'https://img.hlsbroadcast.com/' + dThumb;
                if (sUrl) addMedia(sUrl, 'video', dThumb, title, false);
            }).catch(() => {});
        }
        const hUrl = el.getAttribute('data-hls') || el.getAttribute('data-stream');
        if (hUrl) addMedia(hUrl, 'video', thumb, title, false);
    });

    const b64Regex = /data:image\/(jpeg|png|gif|webp);base64,[a-zA-Z0-9+/=]+/gi;
    let b64Match;
    while ((b64Match = b64Regex.exec(htmlCode)) !== null) { addMedia(b64Match[0], 'image'); }

    if(allMedia.length === 0) {
        alert('ไม่พบไฟล์มีเดียใดๆ (KIRITO SYSTEM)');
        return;
    }

    // Deduplicate media items so the exact same video stream, YouTube videoId, or ID is not duplicated
    const finalMedia = [];
    const seenVideoKeys = new Set();
    
    for (let m of allMedia) {
        if (m.type === 'youtube') {
            const ym = m.url.match(/[?&]v=([^&#]+)/) || m.url.match(/youtu\.be\/([^?#]+)/) || m.url.match(/shorts\/([^?#]+)/);
            if (!ym || !ym[1]) continue;
            const ytKey = 'yt_' + ym[1];
            if (seenVideoKeys.has(ytKey)) continue;
            seenVideoKeys.add(ytKey);
        } else if (m.type === 'video') {
            let baseId = m.url.match(/(mv\d+|video[_\-\d]+|[a-f0-9]{16,})/i)?.[1] || m.url;
            if (m.isMain) baseId = '__MAIN_VIDEO__';
            if (seenVideoKeys.has(baseId)) continue;
            seenVideoKeys.add(baseId);
        }
        finalMedia.push(m);
    }

    finalMedia.sort((a, b) => {
        const aIsAv1 = /[._-]av1[._-]/i.test(a.url) ? 1 : 0;
        const bIsAv1 = /[._-]av1[._-]/i.test(b.url) ? 1 : 0;
        const aIsMp4 = a.type === 'video' && !a.url.includes('.m3u8') && !aIsAv1 ? 1 : 0;
        const bIsMp4 = b.type === 'video' && !b.url.includes('.m3u8') && !bIsAv1 ? 1 : 0;
        return (b.isMain ? 1 : 0) - (a.isMain ? 1 : 0) || (aIsAv1 - bIsAv1) || (bIsMp4 - aIsMp4);
    });
    const mediaArray = finalMedia;

    // 3) CSS multiple background-image: url(overlay), url(base) in HTML/<style> & URL-structure pair matching
    try {
        const multiBgRe = /background-image\s*:\s*url\(\s*['"]?(https?:\/\/[^'")\s]+)['"]?\s*\)\s*,\s*url\(\s*['"]?(https?:\/\/[^'")\s]+)['"]?\s*\)/gi;
        let mbm;
        while ((mbm = multiBgRe.exec(htmlCode)) !== null) {
            // In CSS background-image: url(top), url(bottom) -> first is overlay, second is base
            registerLayerPair(mbm[2].replace(/&amp;/gi, '&'), mbm[1].replace(/&amp;/gi, '&'));
        }
        const baseBySuffix = new Map();
        const overBySuffix = new Map();
        for (const m of mediaArray) {
            if (m.type !== 'image' || !m.url || m.url.startsWith('data:')) continue;
            const clean = m.url.split('?')[0].split('#')[0];
            const mOver = clean.match(/\/(?:thai|overlay|text|trans|tl)\/(.+)$/i);
            const mBase = clean.match(/\/(?:clean|image|images|img|pages?|raw|orig|original)\/(.+)$/i);
            if (mOver) overBySuffix.set(mOver[1].toLowerCase(), m.url);
            else if (mBase) baseBySuffix.set(mBase[1].toLowerCase(), m.url);
        }
        for (const [suf, overU] of overBySuffix.entries()) {
            const baseU = baseBySuffix.get(suf);
            if (baseU) registerLayerPair(baseU, overU);
        }
    } catch(e) {}
    const hasLayeredImages = overlayByBaseUrl.size > 0;

    // Detect likely ad / banner images (non-destructive: toggleable via "ซ่อนโฆษณา" checkbox)
    const suspectedAdUrls = new Set();
    const isAdBannerUrl = (u) => {
        if (!u || u.startsWith('data:')) return false;
        const clean = u.toLowerCase().split('?')[0].split('#')[0];
        if (/(?:^|[-_/])(?:728x90|728x200|728x100|468x60|320x100|320x50|970x90|970x250|160x600|120x600)(?:[-_./]|$)/i.test(clean)) return true;
        if (/(?:^|[-_/])(?:ufabet|ufa\d+|ufaza|ufagaol|ufafat|ufanance|ufac\d+|pgslot|pigpgslot|sagame|sa168\d*|sexygame\d*|sexy365|sexy355|baccarat|sbobet|bet168|bet888|lotto\d+|slot\d+|mahagame\d*|ssgame\d*|kingdom66|pgk44|pgw44)(?:[-_./]|$)/i.test(clean)) return true;
        return false;
    };
    const isUiJunkImage = (u) => {
        if (!u) return false;
        if (u.startsWith('data:image/svg+xml')) return true;
        const clean = u.toLowerCase().split('?')[0].split('#')[0];
        if (/(?:^|\/)(?:favicon(?:[-_.][^/]*)?\.(?:ico|png|svg|webp)|apple-touch-icon[^/]*\.(?:png|jpg|webp)|close-sticky[^/]*\.(?:png|svg|webp|jpg|gif)|0\.gif)$/i.test(clean)) return true;
        return false;
    };
    try {
        const curHost = (location.hostname || '').replace(/^www\./i, '').toLowerCase();
        const isAggregatorHost = /(?:^|\.)(?:google\.|bing\.|yahoo\.|duckduckgo\.|pinterest\.|reddit\.|facebook\.|instagram\.|x\.com|twitter\.com|youtube\.com)/i.test(curHost);
        const adHrefRe = /(?:^|\/\/|\.)(?:cutt\.ly|bit\.ly|ibit\.ly|t\.ly|tinyurl\.com|rebrand\.ly|cutly\.cloud|cutly\.ink|shorturl\.asia|shorturl\.at|urll\.to|sclink\.cc|s\.id|rb\.gy|lin\.ee|is\.gd|v\.gd|short\.link|go\.skimresources)|utm_medium=(?:banner|ad|cpc|affiliate)|\/register\?(?:[^"'\s]*&)?(?:refer|invite|affiliate)=|[?&](?:affiliate|refer)=/i;
        const adDomRe = /(?:^|[-_\s])(?:ad|ads|adsense|advert|advertisement|ad-banner|banner-ad|sponsor|sponsored|promo-banner|floating-ad|sticky-ad|popup-ad|banner_ads?)(?:$|[-_\s])/i;

        Array.from(document.images).forEach(imgEl => {
            const rawCandidates = [
                imgEl.currentSrc,
                imgEl.src,
                imgEl.getAttribute('data-lazy-src'),
                imgEl.getAttribute('data-src'),
                imgEl.getAttribute('data-original')
            ].filter(v => v && typeof v === 'string' && !v.startsWith('data:'));
            if (rawCandidates.length === 0) return;

            let flagged = false;
            const aEl = imgEl.closest('a[href]');
            if (aEl) {
                const href = aEl.getAttribute('href') || '';
                if (adHrefRe.test(href)) {
                    flagged = true;
                } else if (!isAggregatorHost && /^https?:\/\//i.test(href)) {
                    try {
                        const targetHost = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
                        if (targetHost && targetHost !== curHost) {
                            const w = imgEl.naturalWidth || parseInt(imgEl.getAttribute('width') || 0) || Math.round(imgEl.getBoundingClientRect().width);
                            const h = imgEl.naturalHeight || parseInt(imgEl.getAttribute('height') || 0) || Math.round(imgEl.getBoundingClientRect().height);
                            if ((w >= 400 && h > 0 && h <= 260 && (w / h) >= 2.6) || (h >= 400 && w > 0 && w <= 220 && (h / w) >= 2.6)) {
                                flagged = true;
                            }
                        }
                    } catch(e) {}
                }
            }
            if (!flagged) {
                let p = imgEl.parentElement;
                for (let d = 0; d < 4 && p; d++, p = p.parentElement) {
                    const cls = (typeof p.className === 'string' ? p.className : '') + ' ' + (p.id || '');
                    if (adDomRe.test(cls)) { flagged = true; break; }
                }
            }
            if (flagged) {
                rawCandidates.forEach(c => {
                    try {
                        const abs = c.startsWith('//') ? ('https:' + c) : (c.startsWith('/') ? (location.origin + c) : c);
                        suspectedAdUrls.add(abs);
                        try { suspectedAdUrls.add(decodeURIComponent(abs)); } catch(e) {}
                    } catch(e) {}
                });
            }
        });
    } catch(e) {}
    let currentLbIndex = 0;

    const wrapper = document.createElement('div');
    wrapper.id = 'krt-sys-wrapper';
    wrapper.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:none;';
    document.body.appendChild(wrapper);

    const shadow = wrapper.attachShadow({mode: 'open'});
    
    const SVGs = {
        dl: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>',
        link: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>',
        copy: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
        checkSq: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>',
        box: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>',
        times: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
        check: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>',
        spin: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" class="icon-spin"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle><path d="M12 2a10 10 0 0 1 10 10"></path></svg>',
        rocket: '<svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2l.5-.5a10.4 10.4 0 0 0 7.7-7.7A10.4 10.4 0 0 0 16.5 4.5l-.5.5A10.4 10.4 0 0 0 4.5 16.5z"></path></svg>',
        zap: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>',
        refresh: '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>'
    };

    setHtml(shadow, `
        <style>
            * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; }
            @keyframes krtFadeIn { from { opacity: 0; transform: scale(0.98); } to { opacity: 1; transform: scale(1); } }
            @keyframes krtSpin { 100% { transform: rotate(360deg); } }
            @keyframes fadeInDown { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }
            
            svg { display: block; }
            .icon-spin { animation: krtSpin 1s linear infinite; }
            
            .container { position: absolute; top:0; left:0; width: 100%; height: 100%; background: rgba(9, 9, 11, 0.92); overflow-y: auto; padding: 18px 22px; color: #f4f4f5; pointer-events: auto; backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); animation: krtFadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1); font-family: 'IBM Plex Sans Thai', system-ui, -apple-system, sans-serif; }
            .container::-webkit-scrollbar { width: 7px; }
            .container::-webkit-scrollbar-track { background: transparent; }
            .container::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.16); border-radius: 999px; }
            .container::-webkit-scrollbar-thumb:hover { background: rgba(6, 182, 212, 0.65); }

            .header { position: sticky; top: -18px; z-index: 30; display: flex; justify-content: space-between; align-items: center; background: rgba(17, 17, 20, 0.88); backdrop-filter: blur(16px); border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 16px; padding: 12px 16px; margin-bottom: 14px; flex-wrap: wrap; gap: 12px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45); }
            .brand { display: flex; align-items: center; gap: 10px; }
            h1 { color: #f4f4f5; margin: 0; font-size: 17px; font-weight: 800; letter-spacing: 0.6px; display: flex; align-items: center; gap: 8px; }
            .v10-pill { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 6px; background: rgba(6, 182, 212, 0.16); color: #22d3ee; border: 1px solid rgba(6, 182, 212, 0.35); letter-spacing: 0.5px; }
            .btn-group { display: flex; gap: 8px; flex-wrap: wrap; }
            
            button { border: 1px solid rgba(255, 255, 255, 0.1); padding: 8px 14px; cursor: pointer; border-radius: 10px; font-weight: 600; color: #f4f4f5; background: #18181c; transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1); font-size: 12px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
            button:hover:not(:disabled) { background: #222228; border-color: rgba(255, 255, 255, 0.2); transform: translateY(-1px); }
            button:active { transform: scale(0.96); }
            button:disabled { opacity: 0.45; cursor: not-allowed; transform: none; }
            
            .btn-zip { background: #06b6d4; color: #041318; border-color: transparent; font-weight: 700; box-shadow: 0 4px 18px rgba(6, 182, 212, 0.32); }
            .btn-zip:hover:not(:disabled) { background: #22d3ee; border-color: transparent; box-shadow: 0 6px 24px rgba(6, 182, 212, 0.48); }
            .btn-select { background: rgba(255, 255, 255, 0.06); }
            .btn-close { background: rgba(239, 68, 68, 0.12); color: #fca5a5; border-color: rgba(239, 68, 68, 0.3); }
            .btn-close:hover { background: #ef4444; color: #fff; border-color: #ef4444; }
            
            /* --- Compact Studio Filter Bar --- */
            .filter-section { margin-bottom: 14px; padding: 12px 14px; background: #111114; border-radius: 14px; border: 1px solid rgba(255,255,255,0.08); display: flex; flex-direction: column; gap: 10px; }
            .filter-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
            .filter-label { font-size: 11px; color: #a1a1aa; font-weight: 600; min-width: 68px; }
            .filter-group { position: relative; display: inline-flex; gap: 4px; flex-wrap: wrap; margin: 0; padding: 3px; border-radius: 12px; background: #18181c; border: 1px solid rgba(255,255,255,0.06); }
            .filter-pill-bg { position: absolute; top: 0; left: 0; border-radius: 9px; background: rgba(6, 182, 212, 0.18); border: 1px solid rgba(6, 182, 212, 0.5); box-shadow: 0 0 14px rgba(6, 182, 212, 0.22); pointer-events: none; z-index: 0; transition: transform 320ms cubic-bezier(0.34, 1.32, 0.64, 1), width 320ms cubic-bezier(0.34, 1.32, 0.64, 1), height 220ms ease; }
            .filter-btn { position: relative; z-index: 1; padding: 5px 11px; font-size: 11.5px; background: transparent; border: 1px solid transparent; border-radius: 9px; color: #a1a1aa; cursor: pointer; transition: color 0.16s ease; font-weight: 500; outline: none; }
            .filter-btn:hover { color: #f4f4f5; }
            .filter-btn.active { color: #22d3ee; font-weight: 600; }

            .sub-filter-container { display: none; padding: 8px 12px; background: rgba(6, 182, 212, 0.05); border-left: 2px solid #06b6d4; border-radius: 0 10px 10px 0; animation: fadeInDown 0.18s ease-out; }
            .sub-group { display: none; gap: 6px; flex-wrap: wrap; margin: 0; }

            .info-text { color: #d4d4d8; font-size: 12.5px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; padding: 0 2px; }
            .status-badge { background: rgba(6, 182, 212, 0.14); color: #22d3ee; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid rgba(6, 182, 212, 0.3); }
            
            /* --- Obsidian Grid & Cards --- */
            .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 14px; padding-bottom: 64px; }
            .media-card { position: relative; background: #141418; border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; display: flex; flex-direction: column; box-shadow: 0 6px 20px rgba(0,0,0,0.3); transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); overflow: hidden; }
            .media-card.hidden-by-filter { display: none !important; }
            .media-card:hover { transform: translateY(-3px); box-shadow: 0 12px 28px rgba(0,0,0,0.45); border-color: rgba(6, 182, 212, 0.48); background: #18181d; }
            
            .card-checkbox { position: absolute; top: 10px; left: 10px; z-index: 5; width: 18px; height: 18px; cursor: pointer; accent-color: #06b6d4; }
            .type-badge { position: absolute; top: 10px; right: 10px; z-index: 5; background: rgba(9, 9, 11, 0.78); backdrop-filter: blur(6px); color: #e4e4e7; padding: 2px 7px; border-radius: 6px; font-size: 10px; border: 1px solid rgba(255,255,255,0.12); pointer-events: none; font-weight: 700; letter-spacing: 0.4px; }

            .media-container { width: 100%; height: 156px; background: #0c0c0f; display: flex; align-items: center; justify-content: center; cursor: zoom-in; overflow: hidden; position: relative; padding: 6px; }
            .media-card img, .media-card video { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
            .media-card:hover .media-container img, .media-card:hover .media-container video { transform: scale(1.04); }
            
            .play-overlay { position: absolute; font-size: 2.2rem; color: rgba(255,255,255,0.8); pointer-events: none; text-shadow: 0 2px 14px rgba(0,0,0,0.85); transition: 0.2s; opacity: 1; }
            .media-card:hover .play-overlay { color: #22d3ee; transform: scale(1.1); }
            
            .media-info { width: 100%; padding: 8px 10px; background: #141418; color: #a1a1aa; font-size: 11px; border-top: 1px solid rgba(255,255,255,0.06); display: flex; justify-content: space-between; align-items: center; gap: 6px; }
            .filename { color: #e4e4e7; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; flex: 1; }
            .dimensions { color: #22d3ee; font-size: 10px; font-weight: 600; background: rgba(6, 182, 212, 0.12); padding: 2px 6px; border-radius: 5px; white-space: nowrap; font-family: ui-monospace, monospace; }
            
            .media-actions { padding: 8px; background: #111114; display: flex; justify-content: center; gap: 6px; border-top: 1px solid rgba(255,255,255,0.06); }
            .btn-icon { flex: 1; height: 32px; padding: 0 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.09); cursor: pointer; color: #e4e4e7; font-size: 13px; transition: all 0.16s ease; display: flex; align-items: center; justify-content: center; background: #1c1c21; }
            .btn-icon:hover { transform: translateY(-1px); background: #27272e; border-color: rgba(255,255,255,0.2); }
            .btn-dl { flex: 1.5; background: #06b6d4; color: #041318; border-color: transparent; font-weight: 700; } .btn-dl:hover { background: #22d3ee; box-shadow: 0 0 14px rgba(6, 182, 212, 0.45); border-color: transparent; }
            .btn-copy-link { color: #93c5fd; } .btn-copy-link:hover { border-color: rgba(59, 130, 246, 0.45); color: #bfdbfe; }
            .btn-copy-img { color: #6ee7b7; } .btn-copy-img:hover { border-color: rgba(16, 185, 129, 0.45); color: #a7f3d0; }
            
            /* --- Lightbox --- */
            .lightbox { display: none; position: fixed; inset: 0; background: rgba(5, 5, 8, 0.94); z-index: 2000; flex-direction: column; justify-content: center; align-items: center; overflow: hidden; touch-action: none; pointer-events: auto; backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); opacity: 0; transition: opacity 0.25s; }
            .lightbox.active { opacity: 1; display: flex; }
            .lb-content-wrapper { position: relative; width: 100%; height: 100%; display: flex; justify-content: center; align-items: center; }
            
            .lb-media { max-width: 90%; max-height: 85%; transition: transform 0.15s ease-out; filter: drop-shadow(0 12px 36px rgba(0,0,0,0.85)); outline: none; border-radius: 10px; }
            .lb-media.grabbing { cursor: grabbing; transition: none; }
            img.lb-media { cursor: grab; user-select: none; -webkit-user-drag: none; }
            
            .lb-close { position: absolute; top: 18px; right: 18px; color: #fff; font-size: 26px; cursor: pointer; z-index: 2005; width: 42px; height: 42px; display:flex; align-items:center; justify-content:center; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.15); border-radius: 12px; transition: all 0.2s; }
            .lb-close:hover { background: #ef4444; border-color: #ef4444; }
            .lb-nav { position: absolute; top: 50%; transform: translateY(-50%); color: rgba(255,255,255,0.7); font-size: 32px; cursor: pointer; z-index: 2002; width: 46px; height: 72px; display: flex; align-items: center; justify-content: center; background: rgba(20,20,24,0.7); border: 1px solid rgba(255,255,255,0.12); transition: 0.2s; }
            .lb-nav:hover { background: #06b6d4; color: #041318; border-color: #06b6d4; }
            .lb-prev { left: 12px; border-radius: 12px; }
            .lb-next { right: 12px; border-radius: 12px; }
            .lb-hint { position: absolute; bottom: 20px; background: rgba(17, 17, 20, 0.85); padding: 8px 18px; border-radius: 999px; display: flex; gap: 16px; color: #d4d4d8; font-size: 12px; z-index: 2003; pointer-events: none; border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(8px); }

            /* --- Studio Toast --- */
            #krt-toast-box { position: fixed; top: 18px; right: 18px; z-index: 3000; display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
            .krt-toast { pointer-events: auto; background: rgba(17, 17, 20, 0.94); border: 1px solid rgba(255,255,255,0.12); border-left: 3px solid #06b6d4; color: #f4f4f5; padding: 10px 14px; border-radius: 12px; font-size: 12px; font-weight: 500; box-shadow: 0 12px 30px rgba(0,0,0,0.5); backdrop-filter: blur(12px); max-width: 320px; animation: krtFadeIn 0.2s ease-out; }
            .krt-toast.warn { border-left-color: #f59e0b; }
            .krt-toast.err { border-left-color: #ef4444; }
            .krt-toast.ok { border-left-color: #10b981; }

            /* --- Scroll To Top --- */
            #scrollTopBtn { display: none; position: fixed; bottom: 24px; right: 24px; z-index: 99; pointer-events: auto; border: 1px solid rgba(6,182,212,0.4); background: #06b6d4; color: #041318; cursor: pointer; padding: 0; border-radius: 14px; box-shadow: 0 8px 24px rgba(6, 182, 212, 0.4); transition: 0.2s; width: 44px; height: 44px; align-items: center; justify-content: center; }
            #scrollTopBtn:hover { background: #22d3ee; transform: translateY(-3px); }
        </style>
        
        <div class="container" id="scroll-container">
            <div class="header">
                <div class="brand">
                    <h1>KIRITO PULL <span class="v10-pill">STUDIO V10</span></h1>
                </div>
                <div class="btn-group">
                    <button id="btn-select-all" class="btn-select">${SVGs.checkSq} เลือกทั้งหมด</button>
                    <button id="btn-copy-all" class="btn-select">${SVGs.link} คัดลอกลิงก์</button>
                    <button id="btn-send-lite" class="btn-select" style="border-color:rgba(245,158,11,0.45); color:#fbbf24;" title="ส่งลิงก์ที่เลือกเข้าหน้าเว็บ My Personal Space (LITE)">${SVGs.zap} ส่งเข้าเว็บ</button>
                    <button id="btn-rescan-latest" class="btn-select" style="border-color:rgba(168,85,247,0.45); color:#d8b4fe;" title="ดึงโค้ดเวอร์ชันล่าสุดจาก GitHub และสแกนหน้านี้อีกครั้ง">${SVGs.refresh} อัปเดต/สแกนใหม่</button>
                    <button id="btn-dl-all" class="btn-select" style="border-color:rgba(16,185,129,0.4); color:#6ee7b7;" title="โหลดทุกไฟล์ที่เลือกลง Downloads โดยตรง ไม่ต้องขอสิทธิ์โฟลเดอร์">${SVGs.dl} โหลดทั้งหมด</button>
                    <button id="btn-folder" class="btn-select" style="display:none; border-color:rgba(6,182,212,0.45); color:#22d3ee;" title="บันทึกตรงลงโฟลเดอร์ที่เลือก (Chrome จะถามสิทธิ์ Allow 1 ครั้ง)">${SVGs.dl} ลงโฟลเดอร์</button>
                    <button id="btn-zip" class="btn-zip">${SVGs.box} โหลด ZIP</button>
                    <button id="btn-close" class="btn-close">${SVGs.times} ปิด [ESC]</button>
                </div>
            </div>

            <!-- Compact Studio Filters -->
            <div class="filter-section">
                <div class="filter-row">
                    <span class="filter-label">หมวดหมู่</span>
                    <div class="filter-group" id="mainTypeFilters">
                        <button class="filter-btn active" data-type="all">ทั้งหมด</button>
                        <button class="filter-btn" data-type="image">รูปภาพ</button>
                        <button class="filter-btn" data-type="video">วิดีโอ</button>
                        <button class="filter-btn" data-type="audio">เสียง</button>
                    </div>
                </div>

                <div id="subFiltersContainer" class="sub-filter-container">
                    <div class="sub-group" id="subType_image">
                        <button class="filter-btn active" data-subtype="all">รูปทั้งหมด</button>
                        <button class="filter-btn" data-subtype="jpg">JPG</button>
                        <button class="filter-btn" data-subtype="png">PNG</button>
                        <button class="filter-btn" data-subtype="gif">GIF</button>
                        <button class="filter-btn" data-subtype="webp">WebP</button>
                        <button class="filter-btn" data-subtype="svg">SVG</button>
                        <button class="filter-btn" data-subtype="other_img">อื่นๆ</button>
                    </div>
                    <div class="sub-group" id="subType_video">
                        <button class="filter-btn active" data-subtype="all">วิดีโอทั้งหมด</button>
                        <button class="filter-btn" data-subtype="youtube">YouTube</button>
                        <button class="filter-btn" data-subtype="social_video">Social อื่นๆ</button>
                        <button class="filter-btn" data-subtype="mp4">MP4</button>
                        <button class="filter-btn" data-subtype="webm">WebM</button>
                        <button class="filter-btn" data-subtype="other_vid">อื่นๆ</button>
                    </div>
                    <div class="sub-group" id="subType_audio">
                        <button class="filter-btn active" data-subtype="all">เสียงทั้งหมด</button>
                        <button class="filter-btn" data-subtype="mp3">MP3</button>
                        <button class="filter-btn" data-subtype="wav">WAV</button>
                        <button class="filter-btn" data-subtype="other_aud">อื่นๆ</button>
                    </div>
                </div>

                <div class="filter-row" id="row-size-filter">
                    <span class="filter-label">ขนาดภาพ</span>
                    <div class="filter-group" id="sizeFilters">
                        <button class="filter-btn active" data-size="all">ทุกขนาด</button>
                        <button class="filter-btn" data-size="small">เล็ก (&lt;500px)</button>
                        <button class="filter-btn" data-size="medium">กลาง (500–1200)</button>
                        <button class="filter-btn" data-size="large">ใหญ่ (&gt;1200px)</button>
                    </div>
                </div>

                <div class="filter-row" id="row-duration-filter">
                    <span class="filter-label">ความยาว</span>
                    <div class="filter-group" id="durationFilters">
                        <button class="filter-btn active" data-duration="all">ทุกความยาว</button>
                        <button class="filter-btn" data-duration="short">สั้น (&lt;30 วิ)</button>
                        <button class="filter-btn" data-duration="medium">กลาง (30วิ–3น.)</button>
                        <button class="filter-btn" data-duration="long">ยาว (&gt;3 นาที)</button>
                    </div>
                </div>
                <div class="filter-row" id="row-search-filter">
                    <span class="filter-label">กรองลิงก์</span>
                    <input id="krt-search-input" type="text" placeholder="พิมพ์คำค้นหา หรือ -คำที่ต้องการซ่อน (เช่น -thai)" style="flex:1; min-width:200px; max-width:360px; padding:6px 10px; border-radius:9px; border:1px solid rgba(255,255,255,0.12); background:#18181c; color:#f4f4f5; font-size:12px; outline:none;" />
                </div>
            </div>

            <div class="info-text">
                <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span id="status-text">กำลังรวบรวมข้อมูล...</span>
                    <button id="krt-cancel-dl" style="display:none; padding:3px 10px; font-size:11px; border-radius:8px; background:rgba(239,68,68,0.18); color:#fca5a5; border:1px solid rgba(239,68,68,0.45);">✕ ยกเลิกโหลด</button>
                </div>
                <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
                    <label id="krt-merge-layers-wrap" style="font-size:12px; color:#22d3ee; font-weight:600; cursor:pointer; display:${hasLayeredImages ? 'flex' : 'none'}; align-items:center; gap:6px;" title="รวมภาพหลัก + เลเยอร์คำแปลซ้อนกันเป็นภาพเดียว (เอาติ๊กออกเพื่อแยกไฟล์)">
                        <input type="checkbox" id="krt-merge-layers" checked style="accent-color:#06b6d4;"> รวมภาพซ้อน (${overlayByBaseUrl.size} คู่)
                    </label>
                    <label style="font-size:12px; color:#a1a1aa; cursor:pointer; display:flex; align-items:center; gap:6px;" title="ซ่อนแบนเนอร์โฆษณา / ป้ายเว็บพนัน (เอาติ๊กออกเพื่อดูทั้งหมด)">
                        <input type="checkbox" id="krt-hide-ads" checked style="accent-color:#06b6d4;"> ซ่อนโฆษณา
                    </label>
                    <label style="font-size:12px; color:#a1a1aa; cursor:pointer; display:flex; align-items:center; gap:6px;" title="ซ่อนรูปที่โหลดไม่ขึ้น (!)">
                        <input type="checkbox" id="krt-hide-broken" checked style="accent-color:#06b6d4;"> ซ่อนรูปเสีย
                    </label>
                    <label style="font-size:12px; color:#a1a1aa; cursor:pointer; display:flex; align-items:center; gap:6px;" title="ซ่อนไอคอนเล็กกว่า 100px (เช่น ไอคอนปุ่มบน Facebook)">
                        <input type="checkbox" id="krt-hide-tiny" checked style="accent-color:#06b6d4;"> ซ่อนไอคอนเล็ก (&lt;100px)
                    </label>
                    <label style="font-size:12px; color:#a1a1aa; cursor:pointer; display:flex; align-items:center; gap:6px;" title="เปิดเพื่อกรองไฟล์ซ้ำออก">
                        <input type="checkbox" id="krt-filter-duplicates" checked style="accent-color:#06b6d4;"> กรองไฟล์ซ้ำ
                    </label>
                    <span class="status-badge" id="count-badge">ดึงมาได้ ${mediaArray.length} ไฟล์</span>
                </div>
            </div>
            <div id="gallery" class="grid"></div>
        </div>
        
        <!-- Scroll to Top Button -->
        <button id="scrollTopBtn" title="เลื่อนขึ้นบนสุด"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg></button>
        <div id="krt-toast-box"></div>

        <div id="lightbox" class="lightbox">
            <div id="lb-close" class="lb-close">${SVGs.times}</div>
            <div id="lb-prev" class="lb-nav lb-prev">&#10094;</div>
            <div id="lb-content-wrapper" class="lb-content-wrapper">
                <div id="lb-img-stack" style="display:none; position:relative; max-width:90%; max-height:85%; align-items:center; justify-content:center;">
                    <img id="lb-img" class="lb-media" style="display:block; max-width:100%; max-height:85vh;" src="">
                    <img id="lb-img-overlay" style="display:none; position:absolute; inset:0; width:100%; height:100%; object-fit:contain; pointer-events:none; border-radius:10px;" src="">
                </div>
                <video id="lb-vid" class="lb-media" style="display:none; max-width:90%; max-height:85%;" controls></video>
                <audio id="lb-aud" class="lb-media" style="display:none; width:80%;" controls></audio>
                <iframe id="lb-iframe" class="lb-media" style="display:none; width:90%; height:85%; border:none; border-radius:12px; background:#000;" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen allow="autoplay; encrypted-media; picture-in-picture"></iframe>
            </div>
            <div id="lb-next" class="lb-nav lb-next">&#10095;</div>
            <div class="lb-hint">
                <span>🖱️ ซูม/ลากรูป</span>
                <span>↔️ ปัดเพื่อเปลี่ยน</span>
            </div>
        </div>
    `);

    const gallery = shadow.getElementById('gallery');
    const lightbox = shadow.getElementById('lightbox');
    const statusText = shadow.getElementById('status-text');
    const countBadge = shadow.getElementById('count-badge');
    const scrollContainer = shadow.getElementById('scroll-container');
    const topBtn = shadow.getElementById('scrollTopBtn');
    const toastBox = shadow.getElementById('krt-toast-box');

    const showToast = (msg, type = 'info') => {
        if (!toastBox) return;
        // Prevent stacking identical toast messages
        const existing = Array.from(toastBox.children).find(c => c.innerText === msg);
        if (existing) existing.remove();
        const el = document.createElement('div');
        el.className = 'krt-toast ' + (type === 'warn' || type === 'err' || type === 'ok' ? type : '');
        el.innerText = msg;
        toastBox.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transition = 'opacity 0.25s';
            setTimeout(() => el.remove(), 260);
        }, 3200);
    };

    const showTempIcon = (btn, tempSvg, origSvg) => {
        setHtml(btn, tempSvg); btn.style.background = '#28a745';
        setTimeout(() => { setHtml(btn, origSvg); btn.style.background = ''; }, 2000);
    };

    const CLOUD_PROXY_BASE = 'https://kirito-media-api.kirito-studio.workers.dev/proxy?url=';

    // Persistent download state across overlay close/re-open + floating mini pill with Cancel button
    const cancelActiveDownload = () => {
        if (window.__KIRITO_ACTIVE_DL__ && window.__KIRITO_ACTIVE_DL__.abortCtrl) {
            try { window.__KIRITO_ACTIVE_DL__.abortCtrl.abort(); } catch(e) {}
        }
    };

    const ensureMiniPill = () => {
        let pill = document.getElementById('krt-mini-dl-pill');
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'krt-mini-dl-pill';
            pill.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483646;background:rgba(15,15,20,0.95);color:#22d3ee;border:1px solid rgba(6,182,212,0.55);border-radius:12px;padding:10px 14px;font:600 12px/1.35 "Segoe UI",sans-serif;box-shadow:0 10px 30px rgba(0,0,0,0.6);backdrop-filter:blur(10px);max-width:420px;display:none;pointer-events:auto;align-items:center;gap:10px;';
            const txt = document.createElement('span');
            txt.id = 'krt-mini-dl-text';
            const btn = document.createElement('button');
            btn.id = 'krt-mini-dl-cancel';
            btn.textContent = '✕ ยกเลิก';
            btn.style.cssText = 'background:rgba(239,68,68,0.2);color:#fca5a5;border:1px solid rgba(239,68,68,0.5);border-radius:8px;padding:4px 9px;font:700 11px "Segoe UI",sans-serif;cursor:pointer;white-space:nowrap;';
            btn.onclick = () => cancelActiveDownload();
            pill.append(txt, btn);
            document.body.appendChild(pill);
        }
        return pill;
    };

    const syncDownloadStatusUI = (text, color = '#22d3ee', isDone = false) => {
        if (!window.__KIRITO_ACTIVE_DL__) window.__KIRITO_ACTIVE_DL__ = { active: false, text: '', color: '#22d3ee', abortCtrl: null };
        window.__KIRITO_ACTIVE_DL__.text = text;
        window.__KIRITO_ACTIVE_DL__.color = color;
        window.__KIRITO_ACTIVE_DL__.active = !isDone;

        // Update whichever Kirito Pull overlay is currently open (even if re-opened!)
        const activeWrap = document.getElementById('krt-sys-wrapper');
        const activeStatus = activeWrap && activeWrap.shadowRoot ? activeWrap.shadowRoot.getElementById('status-text') : null;
        const activeCancel = activeWrap && activeWrap.shadowRoot ? activeWrap.shadowRoot.getElementById('krt-cancel-dl') : null;
        if (activeStatus) {
            activeStatus.style.color = color;
            activeStatus.innerText = text;
        }
        if (activeCancel) {
            activeCancel.style.display = !isDone ? 'inline-flex' : 'none';
        }

        const pill = ensureMiniPill();
        const pillTxt = pill.querySelector('#krt-mini-dl-text');
        const pillBtn = pill.querySelector('#krt-mini-dl-cancel');
        if (pillTxt) {
            pillTxt.style.color = color;
            pillTxt.textContent = text;
        }
        if (pillBtn) {
            pillBtn.style.display = !isDone ? 'inline-block' : 'none';
        }
        if (!isDone) {
            pill.style.display = activeWrap ? 'none' : 'flex';
        } else {
            pill.style.display = activeWrap ? 'none' : 'flex';
            setTimeout(() => { if (pill && !window.__KIRITO_ACTIVE_DL__?.active) pill.remove(); }, 4500);
        }
    };

    const overlayCancelBtn = shadow.getElementById('krt-cancel-dl');
    if (overlayCancelBtn) {
        overlayCancelBtn.onclick = () => cancelActiveDownload();
    }

    // If a download is already running in the background when re-opening overlay, restore its live status immediately!
    if (window.__KIRITO_ACTIVE_DL__ && window.__KIRITO_ACTIVE_DL__.active) {
        statusText.style.color = window.__KIRITO_ACTIVE_DL__.color || '#22d3ee';
        statusText.innerText = window.__KIRITO_ACTIVE_DL__.text || 'กำลังดาวน์โหลดอยู่ในพื้นหลัง...';
        if (overlayCancelBtn) overlayCancelBtn.style.display = 'inline-flex';
        const existingPill = document.getElementById('krt-mini-dl-pill');
        if (existingPill) existingPill.style.display = 'none';
    }

    if (!window.__KIRITO_BEFOREUNLOAD_BOUND__) {
        window.__KIRITO_BEFOREUNLOAD_BOUND__ = true;
        window.addEventListener('beforeunload', (ev) => {
            if (window.__KIRITO_ACTIVE_DL__ && window.__KIRITO_ACTIVE_DL__.active) {
                ev.preventDefault();
                ev.returnValue = 'กำลังดาวน์โหลดวิดีโออยู่ หากปิดหน้านี้ไฟล์จะไม่สมบูรณ์';
            }
        });
    }

    const downloadHlsInOverlay = async (m3u8Url, rawTitle, btnEl) => {
        if (window.__KIRITO_ACTIVE_DL__ && window.__KIRITO_ACTIVE_DL__.active) {
            showToast('กำลังดาวน์โหลดอีกไฟล์อยู่ กรุณารอให้เสร็จก่อนครับ', 'warn');
            return true;
        }
        const pageRefParam = '&referer=' + encodeURIComponent(window.location.href);
        const fetchSmart = async (u, preferProxy = false) => {
            const order = preferProxy ? [true, false] : [false, true];
            for (const useProxy of order) {
                try {
                    const target = useProxy ? CLOUD_PROXY_BASE + encodeURIComponent(u) + pageRefParam : u;
                    const r = await fetch(target);
                    if (r.ok) return { res: r, usedProxy: useProxy };
                } catch(e) {}
            }
            return null;
        };

        const origHtml = btnEl.innerHTML;
        const abortCtrl = new AbortController();
        if (!window.__KIRITO_ACTIVE_DL__) window.__KIRITO_ACTIVE_DL__ = { active: false, text: '', color: '#22d3ee', abortCtrl: null };
        window.__KIRITO_ACTIVE_DL__.abortCtrl = abortCtrl;
        btnEl.disabled = true;
        setHtml(btnEl, SVGs.spin);
        syncDownloadStatusUI('กำลังอ่านรายการสตรีม (.m3u8)...', '#22d3ee', false);

        try {
            const first = await fetchSmart(m3u8Url, false);
            if (!first) throw new Error('CSP_BLOCKED');
            let text = await first.res.text();
            if (!text.includes('#EXTM3U')) throw new Error('CSP_BLOCKED');
            let curUrl = m3u8Url;
            let useProxy = first.usedProxy;

            if (text.includes('#EXT-X-STREAM-INF')) {
                const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                const variants = [];
                for (let i = 0; i < lines.length; i++) {
                    if (lines[i].startsWith('#EXT-X-STREAM-INF') && i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
                        const bw = parseInt((lines[i].match(/BANDWIDTH=(\d+)/i) || [])[1] || '0', 10);
                        const cStr = ((lines[i].match(/CODECS="([^"]+)"/i) || [])[1] || '').toLowerCase();
                        const vUrl = new URL(lines[i + 1], curUrl).href;
                        const isAv1Var = /\bav01\b/i.test(cStr) || /[._-]av1[._-]/i.test(vUrl);
                        const isAvcVar = /\bavc1\b/i.test(cStr) || /[._-]h264[._-]/i.test(vUrl);
                        const codecRank = isAvcVar ? 3 : isAv1Var ? 1 : 2;
                        variants.push({ bw, codecRank, url: vUrl });
                    }
                }
                if (variants.length) {
                    variants.sort((a, b) => (b.codecRank - a.codecRank) || (b.bw - a.bw));
                    curUrl = variants[0].url;
                    const second = await fetchSmart(curUrl, useProxy);
                    if (!second) throw new Error('CSP_BLOCKED');
                    text = await second.res.text();
                    useProxy = second.usedProxy;
                }
            }

            if (/#EXT-X-KEY:(?!.*METHOD=NONE)/i.test(text)) {
                throw new Error('สตรีมนี้ติดเข้ารหัส DRM — แนะนำโหลดผ่าน Local Engine ครับ');
            }

            const rawLines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            let initSegUrl = null, initSegRange = null, pendingRange = null, lastRangeEnd = 0;
            const parseBr = (expr, prevEnd) => {
                const m = expr.match(/^(\d+)(?:@(\d+))?$/);
                if (!m) return null;
                const len = parseInt(m[1], 10);
                const start = m[2] !== undefined ? parseInt(m[2], 10) : prevEnd;
                if (!len || isNaN(start)) return null;
                const end = start + len - 1;
                return { header: `bytes=${start}-${end}`, nextEnd: end + 1 };
            };
            const segs = [];
            for (const ln of rawLines) {
                if (ln.startsWith('#EXT-X-MAP:')) {
                    const mm = ln.match(/URI="([^"]+)"/i);
                    const mbr = ln.match(/BYTERANGE="([^"]+)"/i);
                    if (mm) {
                        try {
                            initSegUrl = new URL(mm[1], curUrl).href;
                            if (mbr) { const p = parseBr(mbr[1], 0); if (p) initSegRange = p.header; }
                        } catch(e) {}
                    }
                } else if (ln.startsWith('#EXT-X-BYTERANGE:')) {
                    const p = parseBr(ln.slice(17).trim(), lastRangeEnd);
                    if (p) { pendingRange = p.header; lastRangeEnd = p.nextEnd; }
                } else if (!ln.startsWith('#')) {
                    try {
                        segs.push({ url: new URL(ln, curUrl).href, range: pendingRange });
                        pendingRange = null;
                    } catch(e) {}
                }
            }
            if (!segs.length) throw new Error('ไม่พบชิ้นส่วนวิดีโอใน .m3u8');

            const isFmp4 = Boolean(initSegUrl) || segs.some(s => /\.(m4s|mp4|cmfv|cmfa)(\?|$)/i.test(s.url));
            const outExt = isFmp4 ? '.mp4' : '.ts';
            const outMime = isFmp4 ? 'video/mp4' : 'video/mp2t';
            const safeName = (rawTitle || 'KIRITO_HLS_' + Date.now()).replace(/[\\/:*?"<>|#\r\n\t]/g, '_').replace(/\.(m3u8|ts|mp4)$/i, '').trim().slice(0, 70) || 'KIRITO_HLS';
            const outName = safeName + outExt;

            let writable = null;
            if (typeof window.showSaveFilePicker === 'function') {
                try {
                    const fh = await window.showSaveFilePicker({
                        suggestedName: outName,
                        types: [isFmp4
                            ? { description: 'MP4 Video Stream (fMP4)', accept: { 'video/mp4': ['.mp4'] } }
                            : { description: 'MPEG-TS Video Stream', accept: { 'video/mp2t': ['.ts'] } }]
                    });
                    writable = await fh.createWritable();
                } catch(e) {
                    if (e && e.name === 'AbortError') {
                        syncDownloadStatusUI('ยกเลิกการดาวน์โหลด', '#a1a1aa', true);
                        btnEl.disabled = false; setHtml(btnEl, origHtml);
                        return true;
                    }
                    writable = null;
                }
            }

            const fetchSeg = async (u, rangeHeader) => {
                const target = useProxy ? CLOUD_PROXY_BASE + encodeURIComponent(u) + pageRefParam : u;
                const headers = rangeHeader ? { Range: rangeHeader } : undefined;
                for (let attempt = 0; attempt < 3; attempt++) {
                    if (abortCtrl.signal.aborted) throw new Error('CANCELLED_BY_USER');
                    try {
                        const r = await fetch(target, { signal: abortCtrl.signal, headers });
                        if (r.ok || r.status === 206) {
                            const buf = await r.arrayBuffer();
                            if (buf.byteLength > 0) return new Uint8Array(buf);
                        }
                    } catch(e) {
                        if (abortCtrl.signal.aborted) throw new Error('CANCELLED_BY_USER');
                    }
                    await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
                }
                throw new Error('โหลดชิ้นส่วนล้มเหลว');
            };

            const total = segs.length;
            const concurrency = 8;
            let done = 0, totalBytes = 0;
            const t0 = performance.now();
            const updateUi = () => {
                const sec = Math.max(0.2, (performance.now() - t0) / 1000);
                const mb = (totalBytes / 1048576).toFixed(1);
                const spd = (totalBytes / 1048576 / sec).toFixed(2);
                const pct = Math.round((done / total) * 100);
                syncDownloadStatusUI(`⚡ โหลด HLS (8 เธรด) ${pct}% — ${done}/${total} ส่วน • ${mb} MB (${spd} MB/s)`, '#22d3ee', false);
            };

            const initChunk = initSegUrl ? await fetchSeg(initSegUrl, initSegRange) : null;
            if (initChunk) totalBytes += initChunk.byteLength;

            if (writable) {
                const batchSize = concurrency * 2;
                try {
                    if (initChunk) await writable.write(initChunk);
                    for (let start = 0; start < total; start += batchSize) {
                        const slice = segs.slice(start, start + batchSize);
                        const batch = new Array(slice.length);
                        let cursor = 0;
                        await Promise.all(Array.from({ length: Math.min(concurrency, slice.length) }, async () => {
                            while (cursor < slice.length) {
                                const idx = cursor++;
                                const chunk = await fetchSeg(slice[idx].url, slice[idx].range);
                                batch[idx] = chunk;
                                done++; totalBytes += chunk.byteLength;
                                updateUi();
                            }
                        }));
                        for (const c of batch) await writable.write(c);
                    }
                    await writable.close();
                } catch(e) {
                    await writable.abort().catch(() => {});
                    throw e;
                }
            } else {
                const chunks = new Array(total);
                let cursor = 0;
                await Promise.all(Array.from({ length: concurrency }, async () => {
                    while (cursor < total) {
                        const idx = cursor++;
                        const chunk = await fetchSeg(segs[idx].url, segs[idx].range);
                        chunks[idx] = chunk;
                        done++; totalBytes += chunk.byteLength;
                        updateUi();
                    }
                }));
                const blobParts = initChunk ? [initChunk, ...chunks] : chunks;
                const blob = new Blob(blobParts, { type: outMime });
                const u2 = URL.createObjectURL(blob);
                const a2 = document.createElement('a'); a2.href = u2; a2.download = outName; a2.click();
                setTimeout(() => URL.revokeObjectURL(u2), 4000);
            }

            const finalMb = (totalBytes / 1048576).toFixed(1);
            syncDownloadStatusUI(`✓ โหลดสตรีม HLS เสร็จสมบูรณ์ (${finalMb} MB) → ${outName}`, '#10b981', true);
            showToast(`โหลดเสร็จแล้ว (${finalMb} MB) → ${outName}`, 'ok');
            showTempIcon(btnEl, SVGs.check, origHtml);
            btnEl.disabled = false;
            return true;
        } catch(err) {
            btnEl.disabled = false;
            setHtml(btnEl, origHtml);
            if (window.__KIRITO_ACTIVE_DL__) window.__KIRITO_ACTIVE_DL__.abortCtrl = null;
            if (String(err && err.message) === 'CSP_BLOCKED') {
                if (window.__KIRITO_ACTIVE_DL__) window.__KIRITO_ACTIVE_DL__.active = false;
                return false;
            }
            if (String(err && err.message) === 'CANCELLED_BY_USER' || abortCtrl.signal.aborted) {
                syncDownloadStatusUI('ยกเลิกการดาวน์โหลดแล้ว (ลบไฟล์ชั่วคราวเรียบร้อย)', '#f59e0b', true);
                showToast('ยกเลิกการดาวน์โหลดแล้ว', 'warn');
                return true;
            }
            syncDownloadStatusUI('✗ ' + (err && err.message ? err.message : 'โหลดสตรีมไม่สำเร็จ'), '#ef4444', true);
            showToast(err && err.message ? err.message : 'โหลดสตรีมไม่สำเร็จ', 'err');
            return true;
        }
    };

    const sendToLocalCompanion = async (url, title = '', referer = window.location.href) => {
        try {
            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 2500);
            const r = await fetch('http://127.0.0.1:8765/download', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url, title, referer }),
                signal: ctrl.signal
            });
            clearTimeout(tid);
            return r.ok;
        } catch(e) {
            return false;
        }
    };

    const fetchMedia = async (url) => {
        // Try direct fetch first
        try {
            let ctrl = new AbortController();
            let tid = setTimeout(() => ctrl.abort(), 10000);
            let r = await fetch(url, {signal: ctrl.signal});
            clearTimeout(tid);
            if(r.ok) {
                let b = await r.blob();
                if(b.size > 150 && !b.type.includes('text/html')) return b;
            }
        } catch(e) {}

        // Fallback to proxies (prioritize our own Cloudflare Proxy with page Referer first!)
        const proxies = [
            CLOUD_PROXY_BASE + encodeURIComponent(url) + '&referer=' + encodeURIComponent(window.location.href),
            'https://corsproxy.io/?' + encodeURIComponent(url),
            'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url)
        ];
        const isImg = url.match(/\.(jpg|jpeg|png|webp|gif|svg|ico|bmp|tiff)/i) || url.includes('image');
        if (isImg) {
            proxies.push('https://images.weserv.nl/?url=' + encodeURIComponent(url));
        }
        proxies.push('https://api.allorigins.win/raw?url=' + encodeURIComponent(url));
        for(let target of proxies) {
            try {
                let ctrl = new AbortController();
                let tid = setTimeout(() => ctrl.abort(), 10000);
                let r = await fetch(target, {signal: ctrl.signal});
                clearTimeout(tid);
                if(r.ok) {
                    let b = await r.blob();
                    if(b.size > 150 && !b.type.includes('text/html')) return b;
                }
            } catch(e) {}
        }
        return null;
    };

    const mergeLayeredImageBlobs = async (baseUrl, overlayUrl) => {
        const [baseBlob, overBlob] = await Promise.all([fetchMedia(baseUrl), fetchMedia(overlayUrl)]);
        if (!baseBlob) return null;
        if (!overBlob) return baseBlob;
        const loadBmp = (blob) => new Promise((resolve, reject) => {
            const u = URL.createObjectURL(blob);
            const im = new Image();
            im.onload = () => { URL.revokeObjectURL(u); resolve(im); };
            im.onerror = (e) => { URL.revokeObjectURL(u); reject(e); };
            im.src = u;
        });
        try {
            const [imBase, imOver] = await Promise.all([loadBmp(baseBlob), loadBmp(overBlob)]);
            const w = imBase.naturalWidth || imOver.naturalWidth;
            const h = imBase.naturalHeight || imOver.naturalHeight;
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(imBase, 0, 0, w, h);
            ctx.drawImage(imOver, 0, 0, w, h);
            return await new Promise(resolve => canvas.toBlob(b => resolve(b || baseBlob), 'image/webp', 0.92));
        } catch(e) {
            return baseBlob;
        }
    };

    const isMergeLayersOn = () => {
        const el = shadow.getElementById('krt-merge-layers');
        return !!(hasLayeredImages && el && el.checked);
    };

    const fetchMediaOrMerged = async (url) => {
        if (isMergeLayersOn() && overlayByBaseUrl.has(url)) {
            return await mergeLayeredImageBlobs(url, overlayByBaseUrl.get(url));
        }
        return await fetchMedia(url);
    };

    const b64toBlob = (b64Data) => {
        try {
            let parts = b64Data.split(',');
            let contentType = parts[0].match(/:(.*?);/)[1];
            let raw = atob(parts[1]);
            let rawL = raw.length;
            let uInt8Array = new Uint8Array(rawL);
            for (let i = 0; i < rawL; ++i) uInt8Array[i] = raw.charCodeAt(i);
            return new Blob([uInt8Array], { type: contentType });
        } catch(e) { return null; }
    };

    const formatTime = (seconds) => {
        if(!seconds || isNaN(seconds)) return '0:00';
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return `${m}:${s.toString().padStart(2, '0')}`;
    };

    const cleanFilename = (url, title = null) => {
        if (title) {
            if (title.length > 25) return title.substring(0, 25) + '...';
            return title;
        }
        let raw = url.split('/').pop().split(/[#?]/)[0];
        try{ raw = decodeURIComponent(raw); }catch(e){}
        if(raw.length > 20) raw = raw.substring(0, 10) + '...' + raw.substring(raw.length - 7);
        if(raw.startsWith('data:')) return 'Base64 Image';
        return raw || 'media_file';
    };

    // --- State ตัวกรอง ---
    let currentMainType = 'all';
    let currentSubType = 'all';
    let currentSizeFilter = 'all';
    let currentDurationFilter = 'all';

    const syncFilterPills = () => {
        shadow.querySelectorAll('.filter-group').forEach(grp => {
            const active = grp.querySelector('.filter-btn.active');
            if (!active || grp.offsetParent === null) return;
            let pill = grp.querySelector('.filter-pill-bg');
            if (!pill) {
                pill = document.createElement('div');
                pill.className = 'filter-pill-bg';
                grp.insertBefore(pill, grp.firstChild);
            }
            pill.style.transform = `translate3d(${active.offsetLeft}px, ${active.offsetTop}px, 0)`;
            pill.style.width = `${active.offsetWidth}px`;
            pill.style.height = `${active.offsetHeight}px`;
        });
    };
    setTimeout(syncFilterPills, 60);
    window.addEventListener('resize', syncFilterPills);

    const applyVisualFilters = () => {
        syncFilterPills();
        const filterDupes = shadow.getElementById('krt-filter-duplicates').checked;
        const hideTinyEl = shadow.getElementById('krt-hide-tiny');
        const hideTiny = hideTinyEl ? hideTinyEl.checked : false;
        const hideBrokenEl = shadow.getElementById('krt-hide-broken');
        const hideBroken = hideBrokenEl ? hideBrokenEl.checked : true;
        const hideAdsEl = shadow.getElementById('krt-hide-ads');
        const hideAds = hideAdsEl ? hideAdsEl.checked : true;
        const mergeOn = isMergeLayersOn();
        const searchEl = shadow.getElementById('krt-search-input');
        const rawQuery = (searchEl ? searchEl.value : '').trim().toLowerCase();
        const cards = shadow.querySelectorAll('.media-card');
        cards.forEach(card => {
            const width = parseInt(card.getAttribute('data-width') || 0);
            const height = parseInt(card.getAttribute('data-height') || 0);
            const duration = parseFloat(card.getAttribute('data-duration') || 0);
            const mediaType = card.getAttribute('data-type'); 
            const origUrl = card.querySelector('.chk-select').getAttribute('data-url') || '';
            const url = origUrl.toLowerCase();
            const ext = url.split('.').pop().split('?')[0];
            
            const overlayImgEl = card.querySelector('.krt-layer-overlay');
            if (overlayImgEl) overlayImgEl.style.display = mergeOn ? 'block' : 'none';

            let show = true;
            if (mergeOn && overlayUrlSet.has(origUrl)) show = false;
            if (show && rawQuery) {
                const tokens = rawQuery.split(/\s+/).filter(Boolean);
                for (const tk of tokens) {
                    if (tk.startsWith('-') && tk.length > 1) {
                        if (url.includes(tk.slice(1))) { show = false; break; }
                    } else if (!url.includes(tk)) {
                        show = false; break;
                    }
                }
            }
            
            const isVideoLike = (mediaType === 'video' || mediaType === 'youtube' || mediaType === 'social_video');
            if (currentMainType !== 'all') {
                if (currentMainType === 'video') {
                    if (!isVideoLike) show = false;
                } else if (mediaType !== currentMainType) {
                    show = false;
                }
            }
            
            if (show && currentSubType !== 'all') {
                if (mediaType === 'image') {
                    if (currentSubType === 'other_img' && ['jpg','jpeg','png','gif','webp','svg'].includes(ext)) show = false;
                    else if (currentSubType !== 'other_img' && ext !== currentSubType && currentSubType !== 'jpeg') show = false;
                    else if (currentSubType === 'jpg' && !['jpg','jpeg'].includes(ext)) show = false;
                } else if (mediaType === 'video' || mediaType === 'youtube' || mediaType === 'social_video') {
                    if (currentSubType === 'youtube' && mediaType !== 'youtube') show = false;
                    else if (currentSubType === 'social_video' && mediaType !== 'social_video') show = false;
                    else if (currentSubType === 'mp4' && ext !== 'mp4') show = false;
                    else if (currentSubType === 'webm' && ext !== 'webm') show = false;
                    else if (currentSubType === 'other_vid' && ['mp4','webm'].includes(ext) && !['youtube','social_video'].includes(mediaType)) show = false;
                } else if (mediaType === 'audio') {
                    if (currentSubType === 'mp3' && ext !== 'mp3') show = false;
                    else if (currentSubType === 'wav' && ext !== 'wav') show = false;
                    else if (currentSubType === 'other_aud' && ['mp3','wav'].includes(ext)) show = false;
                }
            }
            
            if (show && currentSizeFilter !== 'all') {
                if (mediaType !== 'image' && mediaType !== 'video') show = false;
                else {
                    if (currentSizeFilter === 'small' && width >= 500) show = false;
                    if (currentSizeFilter === 'medium' && (width < 500 || width > 1200)) show = false;
                    if (currentSizeFilter === 'large' && width <= 1200) show = false;
                }
            }

            if (show && currentDurationFilter !== 'all') {
                if (mediaType === 'image') show = false;
                else {
                    if (currentDurationFilter === 'short' && duration >= 30) show = false;
                    if (currentDurationFilter === 'medium' && (duration < 30 || duration > 180)) show = false;
                    if (currentDurationFilter === 'long' && duration <= 180) show = false;
                }
            }
            if (show && hideAds && card.classList.contains('ad-card')) {
                show = false;
            }
            if (show && hideBroken && card.classList.contains('broken-card')) {
                show = false;
            }
            if (show && hideTiny && mediaType === 'image' && (card.classList.contains('ui-junk-card') || (width > 0 && width < 100) || (height > 0 && height < 100))) {
                show = false;
            }
            if (show && filterDupes && card.classList.contains('duplicate-card')) {
                show = false;
            }
            
            if (show) card.classList.remove('hidden-by-filter');
            else card.classList.add('hidden-by-filter');
        });
        
        const visibleCount = shadow.querySelectorAll('.media-card:not(.hidden-by-filter)').length;
        statusText.innerText = `พร้อมแสดงผล ${visibleCount} ไฟล์บนหน้าจอ`;
        updateSelectionCount();
    };

    const updateSelectionCount = () => {
        const checked = shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select:checked').length;
        const visible = shadow.querySelectorAll('.media-card:not(.hidden-by-filter)').length;
        countBadge.innerText = `เลือกไว้ ${checked}/${visible} ไฟล์`;
    };

    // Binding Filter Events
    shadow.getElementById('krt-filter-duplicates').addEventListener('change', () => {
        applyVisualFilters();
    });
    const hideTinyChk = shadow.getElementById('krt-hide-tiny');
    if (hideTinyChk) hideTinyChk.addEventListener('change', () => applyVisualFilters());
    const hideBrokenChk = shadow.getElementById('krt-hide-broken');
    if (hideBrokenChk) hideBrokenChk.addEventListener('change', () => applyVisualFilters());
    const hideAdsChk = shadow.getElementById('krt-hide-ads');
    if (hideAdsChk) hideAdsChk.addEventListener('change', () => applyVisualFilters());
    const mergeLayersChk = shadow.getElementById('krt-merge-layers');
    if (mergeLayersChk) mergeLayersChk.addEventListener('change', () => applyVisualFilters());
    const searchInputEl = shadow.getElementById('krt-search-input');
    if (searchInputEl) searchInputEl.addEventListener('input', () => applyVisualFilters());

    shadow.querySelectorAll('#mainTypeFilters .filter-btn').forEach(btn => {
        btn.onclick = () => {
            currentMainType = btn.getAttribute('data-type'); currentSubType = 'all';
            shadow.querySelectorAll('#mainTypeFilters .filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const subContainer = shadow.getElementById('subFiltersContainer');
            shadow.querySelectorAll('.sub-group').forEach(el => el.style.display = 'none');

            if(currentMainType === 'all') {
                subContainer.style.display = 'none';
            } else {
                subContainer.style.display = 'block';
                const subGrp = shadow.getElementById('subType_' + currentMainType);
                if(subGrp) {
                    subGrp.style.display = 'flex';
                    subGrp.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
                    subGrp.querySelector('.filter-btn').classList.add('active');
                }
            }
            const rowSize = shadow.getElementById('row-size-filter');
            const rowDur = shadow.getElementById('row-duration-filter');
            if (rowSize) rowSize.style.display = currentMainType === 'audio' ? 'none' : 'flex';
            if (rowDur) rowDur.style.display = currentMainType === 'image' ? 'none' : 'flex';
            if (currentMainType === 'image') currentDurationFilter = 'all';
            if (currentMainType === 'audio') currentSizeFilter = 'all';

            applyVisualFilters();
        };
    });

    shadow.querySelectorAll('.sub-group .filter-btn').forEach(btn => {
        btn.onclick = () => {
            currentSubType = btn.getAttribute('data-subtype');
            btn.parentElement.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const rowSize = shadow.getElementById('row-size-filter');
            const rowDur = shadow.getElementById('row-duration-filter');
            if (rowSize) rowSize.style.display = currentMainType === 'audio' ? 'none' : 'flex';
            if (rowDur) rowDur.style.display = currentMainType === 'image' ? 'none' : 'flex';
            if (currentMainType === 'image') currentDurationFilter = 'all';
            if (currentMainType === 'audio') currentSizeFilter = 'all';

            applyVisualFilters();
        };
    });

    shadow.querySelectorAll('#sizeFilters .filter-btn').forEach(btn => {
        btn.onclick = () => {
            currentSizeFilter = btn.getAttribute('data-size');
            shadow.querySelectorAll('#sizeFilters .filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const rowSize = shadow.getElementById('row-size-filter');
            const rowDur = shadow.getElementById('row-duration-filter');
            if (rowSize) rowSize.style.display = currentMainType === 'audio' ? 'none' : 'flex';
            if (rowDur) rowDur.style.display = currentMainType === 'image' ? 'none' : 'flex';
            if (currentMainType === 'image') currentDurationFilter = 'all';
            if (currentMainType === 'audio') currentSizeFilter = 'all';

            applyVisualFilters();
        };
    });

    shadow.querySelectorAll('#durationFilters .filter-btn').forEach(btn => {
        btn.onclick = () => {
            currentDurationFilter = btn.getAttribute('data-duration');
            shadow.querySelectorAll('#durationFilters .filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const rowSize = shadow.getElementById('row-size-filter');
            const rowDur = shadow.getElementById('row-duration-filter');
            if (rowSize) rowSize.style.display = currentMainType === 'audio' ? 'none' : 'flex';
            if (rowDur) rowDur.style.display = currentMainType === 'image' ? 'none' : 'flex';
            if (currentMainType === 'image') currentDurationFilter = 'all';
            if (currentMainType === 'audio') currentSizeFilter = 'all';

            applyVisualFilters();
        };
    });

    // --- Render Gallery (Chunk Mode แก้บัคค้าง) ---
    let cIdx = 0;
    const chnk = 30;

    function renderLoop() {
        var end = Math.min(cIdx + chnk, mediaArray.length);
        var frag = document.createDocumentFragment();

        for (; cIdx < end; cIdx++) {
            const item = mediaArray[cIdx];
            const s = item.url;
            const mediaType = item.type;
            const isDataUrl = s.startsWith('data:image/');
            
            let card = document.createElement('div');
            card.className = 'media-card';
            card.setAttribute('data-type', mediaType);
            if (s !== bestUrls.get(item.cleanK)) {
                card.classList.add('duplicate-card');
            }
            
            let checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'card-checkbox chk-select';
            checkbox.checked = true;
            checkbox.onchange = updateSelectionCount;
            checkbox.setAttribute('data-url', s);
            checkbox.setAttribute('data-type', mediaType);

            let typeBadge = document.createElement('div');
            typeBadge.className = 'type-badge';

            let imgContainer = document.createElement('div');
            imgContainer.className = 'media-container';
            
            imgContainer.onclick = () => openLightbox(card);
            
            let infoContainer = document.createElement('div');
            infoContainer.className = 'media-info';
            const getDisplayExt = (u, mType, isB64) => {
                if (isB64) {
                    const m = u.match(/^data:image\/([a-z0-9+.-]+);/i);
                    const raw = (m && m[1] ? m[1] : 'img').toLowerCase();
                    return 'B64 ' + (raw === 'jpeg' ? 'JPG' : raw === 'svg+xml' ? 'SVG' : raw.toUpperCase());
                }
                const clean = u.split('?')[0].split('#')[0];
                const rawExt = (clean.split('.').pop() || '').toUpperCase();
                if (/^[A-Z0-9]{2,5}$/.test(rawExt) && !['COM','NET','ORG','PHP','HTML','HTM'].includes(rawExt)) {
                    return rawExt === 'JPEG' ? 'JPG' : rawExt;
                }
                return mType === 'video' ? 'MP4' : (mType === 'audio' ? 'AUDIO' : 'IMG');
            };
            const extLabel = getDisplayExt(s, mediaType, isDataUrl);

            let fname = cleanFilename(s, item.title);

            if (mediaType === 'youtube' || mediaType === 'social_video') {
                typeBadge.innerText = mediaType === 'youtube' ? 'YOUTUBE' : 'SOCIAL';
                typeBadge.style.background = '#ff0000';
                
                let thumbUrl = item.thumb;
                if(mediaType === 'youtube') {
                    let vidId = s.match(/[?&]v=([^&]+)/) || s.match(/youtu\.be\/([^?]+)/) || s.match(/shorts\/([^?]+)/);
                    if(vidId && vidId[1]) thumbUrl = `https://img.youtube.com/vi/${vidId[1]}/hqdefault.jpg`;
                }
                
                if (thumbUrl) {
                    let img = document.createElement('img');
                    img.src = thumbUrl;
                    img.style.opacity = '0.85';
                    img.onerror = function() { this.remove(); };
                    imgContainer.appendChild(img);
                }
                
                let playIcon = document.createElement('div');
                playIcon.className = "play-overlay";
                setHtml(playIcon, "▶️");

                setHtml(infoContainer, `<span class="filename" title="${fname}">${fname}</span><span class="dimensions">Link</span>`);
                imgContainer.appendChild(playIcon);

            } else if (mediaType === 'video') {
                const isM3U8 = s.includes('.m3u8') || s.includes('/hls/');
                const isAv1 = /[._-]av1[._-]/i.test(s);
                const tagBase = (isAv1 ? 'AV1 • ' : '') + (isM3U8 ? 'M3U8' : extLabel);
                typeBadge.innerText = item.isMain ? ('⭐ MAIN • ' + tagBase) : tagBase;
                if (item.isMain) typeBadge.style.background = '#e11d48';
                else if (isAv1) typeBadge.style.background = '#d97706';
                else if (isM3U8) typeBadge.style.background = '#8b5cf6';
                
                let playIcon = document.createElement('div');
                playIcon.className = "play-overlay";
                setHtml(playIcon, isM3U8 ? "📡" : "▶️");

                let thumbUrl = item.thumb;
                if (!thumbUrl && item.isMain) {
                    const og = document.querySelector('meta[property="og:image"]')?.content ||
                               document.querySelector('meta[name="twitter:image"]')?.content;
                    const vPoster = document.querySelector('video[poster]')?.poster;
                    thumbUrl = vPoster || og;
                }

                const pageTitleClean = (document.title || '').trim();
                const rawFname = cleanFilename(s, null);
                const titleText = item.title || (item.isMain ? pageTitleClean : '');
                let displayTitle = titleText
                    ? (rawFname && !titleText.toLowerCase().includes(rawFname.toLowerCase()) ? `${titleText} • ${rawFname}` : titleText)
                    : rawFname;

                if (thumbUrl) {
                    let img = document.createElement('img');
                    img.src = thumbUrl;
                    img.loading = "lazy";
                    img.style.width = "100%";
                    img.style.height = "100%";
                    img.style.objectFit = "cover";
                    img.style.opacity = "0.85";
                    img.onerror = function() {
                        this.remove();
                        if (isM3U8) {
                            let streamIcon = document.createElement('div');
                            setHtml(streamIcon, "📡");
                            streamIcon.style.fontSize = "3.5rem";
                            streamIcon.style.opacity = "0.9";
                            imgContainer.appendChild(streamIcon);
                        }
                    };
                    imgContainer.appendChild(img);
                    imgContainer.appendChild(playIcon);
                    const safeTitle = escHtml(displayTitle);
                    setHtml(infoContainer, `<span class="filename" title="${safeTitle}">${safeTitle}</span><span class="dimensions" style="background:${item.isMain ? '#e11d48' : '#8b5cf6'}">${item.isMain ? 'MAIN' : (isM3U8 ? 'M3U8' : 'VIDEO')}</span>`);
                } else if (isM3U8) {
                    const safeTitle = escHtml(displayTitle);
                    let streamIcon = document.createElement('div');
                    setHtml(streamIcon, "📡");
                    streamIcon.style.fontSize = "3.5rem";
                    streamIcon.style.opacity = "0.9";
                    imgContainer.appendChild(streamIcon);
                    setHtml(infoContainer, `<span class="filename" title="${safeTitle}">${safeTitle}</span><span class="dimensions" style="background:#8b5cf6">M3U8</span>`);
                } else {
                    const safeTitle = escHtml(displayTitle);
                    let vid = document.createElement('video');
                    vid.src = s; vid.preload = 'metadata'; vid.muted = true;
                    if (thumbUrl) vid.poster = thumbUrl;
                    vid.onloadedmetadata = function() {
                        card.setAttribute('data-width', this.videoWidth);
                        card.setAttribute('data-duration', this.duration);
                        const shownTitle = (!item.title && this.duration >= 30 && pageTitleClean)
                            ? `${pageTitleClean} • ${rawFname}`
                            : displayTitle;
                        const safeShown = escHtml(shownTitle);
                        setHtml(infoContainer, `<span class="filename" title="${safeShown}">${safeShown}</span><span class="dimensions">${this.videoWidth}x${this.videoHeight} | ${formatTime(this.duration)}</span>`);
                    };
                    vid.onerror = function() { setHtml(infoContainer, `<span class="filename" title="${safeTitle}">${safeTitle}</span><span class="dimensions" style="color:#ff3333">Protected</span>`); };
                    
                    card.onmouseenter = () => { let p = vid.play(); if(p!==undefined) p.then(()=>playIcon.style.opacity='0').catch(e=>{}); };
                    card.onmouseleave = () => { vid.pause(); playIcon.style.opacity='1'; };

                    setHtml(infoContainer, `<span class="filename" title="${safeTitle}">${safeTitle}</span><span class="dimensions">Video...</span>`);
                    imgContainer.append(vid, playIcon);
                }

            } else if (mediaType === 'audio') {
                const safeFname = escHtml(fname);
                typeBadge.innerText = extLabel; typeBadge.style.background = 'rgba(0, 123, 255, 0.7)';
                let aud = document.createElement('audio');
                aud.src = s; aud.preload = 'metadata';
                
                let musicIcon = document.createElement('div');
                setHtml(musicIcon, "🎵"); musicIcon.style.fontSize = "4rem"; musicIcon.style.transition = "0.3s";
                
                aud.onloadedmetadata = function() {
                    card.setAttribute('data-width', 0);
                    card.setAttribute('data-duration', this.duration);
                    setHtml(infoContainer, `<span class="filename" title="${safeFname}">${safeFname}</span><span class="dimensions">${formatTime(this.duration)}</span>`);
                };
                aud.onerror = function() { card.style.display = 'none'; };

                setHtml(infoContainer, `<span class="filename" title="${safeFname}">${safeFname}</span><span class="dimensions">Audio...</span>`);
                card.appendChild(aud);
                imgContainer.appendChild(musicIcon);
                card.onmouseenter = () => musicIcon.style.transform = 'scale(1.2)';
                card.onmouseleave = () => musicIcon.style.transform = 'scale(1)';

            } else {
                const pairedOverlayUrl = overlayByBaseUrl.get(s);
                if (suspectedAdUrls.has(s) || isAdBannerUrl(s)) {
                    card.classList.add('ad-card');
                }
                if (isUiJunkImage(s)) {
                    card.classList.add('ui-junk-card');
                }
                typeBadge.innerText = pairedOverlayUrl ? ('รวมเลเยอร์ • ' + extLabel) : extLabel; 
                typeBadge.style.background = pairedOverlayUrl ? 'rgba(6, 182, 212, 0.85)' : 'rgba(40, 167, 69, 0.7)';
                let img = document.createElement('img');
                img.src = s; img.loading = "lazy";
                
                img.setAttribute('data-rts', '0');
                img.onerror = function() {
                    if(isDataUrl) return;
                    let rts = parseInt(this.getAttribute('data-rts'));
                    let pxs = [
                        CLOUD_PROXY_BASE,
                        'https://images.weserv.nl/?url=',
                        'https://corsproxy.io/?',
                        'https://api.codetabs.com/v1/proxy?quest='
                    ];
                    if (rts < pxs.length) {
                        this.setAttribute('data-rts', rts + 1);
                        this.src = pxs[rts] + encodeURIComponent(s) + (rts === 0 ? '&referer=' + encodeURIComponent(window.location.href) : '');
                    } else {
                        // รูปโหลดไม่สำเร็จ: ซ่อนอัตโนมัติและเอาติ๊กถูกออกไม่ให้รกจอหรือติดลง ZIP
                        this.src = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="%23ef4444"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>';
                        this.style.opacity = '0.45'; this.style.padding = '30px';
                        this.title = 'โหลดภาพล้มเหลว';
                        card.classList.add('broken-card');
                        checkbox.checked = false;
                        setHtml(infoContainer, `<span class="filename" title="${fname}">${fname}</span><span class="dimensions" style="color:#f87171">โหลดไม่ได้</span>`);
                        applyVisualFilters();
                    }
                };
                
                img.onload = function() {
                    if(this.src.startsWith('data:image/svg')) return; // ถ้ารูปพังแล้วเปลี่ยนเป็น svg ไม่ต้องเช็กขนาด
                    if(this.naturalWidth < 10 && !isDataUrl) { this.onerror(); return; }
                    card.setAttribute('data-width', this.naturalWidth);
                    card.setAttribute('data-height', this.naturalHeight);
                    setHtml(infoContainer, `<span class="filename" title="${fname}">${fname}</span><span class="dimensions">${this.naturalWidth}x${this.naturalHeight}</span>`);
                    if (this.naturalWidth < 100 || this.naturalHeight < 100) {
                        clearTimeout(window.__krtFilterTimer);
                        window.__krtFilterTimer = setTimeout(applyVisualFilters, 150);
                    } else if (
                        (this.naturalWidth >= 450 && this.naturalHeight <= 220 && (this.naturalWidth / this.naturalHeight) >= 3.2) ||
                        (this.naturalHeight >= 450 && this.naturalWidth <= 180 && (this.naturalHeight / this.naturalWidth) >= 3.2)
                    ) {
                        card.classList.add('ad-card');
                        clearTimeout(window.__krtFilterTimer);
                        window.__krtFilterTimer = setTimeout(applyVisualFilters, 150);
                    }
                };
                
                setHtml(infoContainer, `<span class="filename" title="${fname}">${fname}</span><span class="dimensions">Image...</span>`);
                imgContainer.appendChild(img);
                if (pairedOverlayUrl) {
                    let ovImg = document.createElement('img');
                    ovImg.className = 'krt-layer-overlay';
                    ovImg.src = pairedOverlayUrl;
                    ovImg.loading = 'lazy';
                    ovImg.style.cssText = 'position:absolute;inset:6px;width:calc(100% - 12px);height:calc(100% - 12px);object-fit:contain;pointer-events:none;border-radius:6px;';
                    ovImg.style.display = isMergeLayersOn() ? 'block' : 'none';
                    imgContainer.appendChild(ovImg);
                }
            }

            let actions = document.createElement('div');
            actions.className = 'media-actions';
            
            let btnDl = document.createElement('button');
            const isM3U8Stream = s.includes('.m3u8') || s.includes('/hls/');
            btnDl.className = 'btn-icon btn-dl'; 
            btnDl.title = isM3U8Stream ? 'ดาวน์โหลดสตรีม HLS ทันที (8 เธรด)' : 'ดาวน์โหลด'; 
            setHtml(btnDl, SVGs.dl);
            btnDl.onclick = async () => {
                const liveUrl = checkbox.getAttribute('data-url') || s;
                const liveType = card.getAttribute('data-type') || mediaType;
                const liveIsM3U8 = liveUrl.includes('.m3u8') || liveUrl.includes('/hls/');
                if (liveIsM3U8 || liveType === 'youtube' || liveType === 'social_video') {
                    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
                    const pageTitle = (item.title || document.title || 'Kirito_Video')
                        .replace(/[\\/:*?"<>|#\r\n\t]/g, '_')
                        .replace(/\s+/g, ' ')
                        .trim()
                        .substring(0, 70);

                    // Try Local Companion Server (http://127.0.0.1:8765) first on desktop
                    if (!isMobile) {
                        const sent = await sendToLocalCompanion(liveUrl, pageTitle, window.location.href);
                        if (sent) {
                            showTempIcon(btnDl, SVGs.check, SVGs.dl);
                            showToast('ส่งเข้า Local Engine (yt-dlp) แล้ว! กำลังโหลดลง Downloads', 'ok');
                            return;
                        }
                    }

                    if (liveIsM3U8) {
                        // Download HLS (.m3u8) directly from this overlay (8 threads + Disk Streaming) without leaving the page!
                        const handled = await downloadHlsInOverlay(liveUrl, pageTitle, btnDl);
                        if (handled) return;
                        // Only if site CSP blocks both direct & Cloud Proxy, fall back to opening My Personal Space
                        try { await navigator.clipboard.writeText(liveUrl); } catch(e){}
                        const webParams = new URLSearchParams({ autodl: liveUrl, title: pageTitle || '', thumb: item.thumb || pageOgImage || '' });
                        window.open(`https://prthachnu999.github.io/My-Personal-Space/?${webParams.toString()}#downloader`, '_blank');
                        showToast('เว็บนี้ติด CSP — เปิดโหลดต่อใน My Personal Space ให้แล้วครับ', 'warn');
                        return;
                    }

                    if (liveType === 'youtube' || liveType === 'social_video') {
                        try { await navigator.clipboard.writeText(liveUrl); } catch(e){}
                        const webParams = new URLSearchParams({
                            autodl: liveUrl,
                            title: pageTitle || '',
                            thumb: item.thumb || pageOgImage || ''
                        });
                        const webUrl = `https://prthachnu999.github.io/My-Personal-Space/?${webParams.toString()}#downloader`;
                        window.open(webUrl, '_blank');
                        showTempIcon(btnDl, SVGs.check, SVGs.dl);
                        showToast('ส่งเข้าหน้าเว็บ My Personal Space พร้อมชื่อคลิปและภาพปกแล้ว!', 'ok');
                        return;
                    }
                }
                if (liveUrl.startsWith('blob:')) return window.open(liveUrl, '_blank'); 
                
                let b = null;
                if (isDataUrl) b = b64toBlob(liveUrl);
                else b = await fetchMediaOrMerged(liveUrl);

                if(b) {
                    let u2 = URL.createObjectURL(b);
                    let a2 = document.createElement('a'); a2.href = u2; 
                    let e = 'jpg';
                    if (!isDataUrl) {
                        e = liveUrl.split('.').pop().split('?')[0].toLowerCase();
                        if(e.length > 4) e = liveType === 'video' ? 'mp4' : (liveType === 'audio' ? 'mp3' : 'jpg');
                    } else {
                        e = liveUrl.substring(11, liveUrl.indexOf(';')).replace('jpeg', 'jpg');
                    }
                    const cleanPart = (str, maxLen) => String(str || '').replace(/[\\/:*?"<>|#\r\n\t]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, maxLen).replace(/[\s.]+$/, '');
                    const durSec = parseFloat(card.getAttribute('data-duration') || '0');
                    const clipPart = cleanPart(item.title || ((liveType === 'video' && (item.isMain || durSec >= 30)) ? document.title : ''), 60);
                    let urlStem = '';
                    if (!isDataUrl) {
                        try { urlStem = decodeURIComponent(liveUrl.split(/[?#]/)[0].split('/').pop() || ''); } catch(_) {}
                        urlStem = cleanPart(urlStem.replace(/\.[^.]+$/, ''), 35);
                    }
                    let dlBase = '';
                    if (clipPart && urlStem && !clipPart.toLowerCase().includes(urlStem.toLowerCase())) dlBase = `${clipPart}_${urlStem}`;
                    else if (clipPart) dlBase = clipPart;
                    else if (urlStem && urlStem.length >= 3) dlBase = `${urlStem}_${String(Date.now()).slice(-4)}`;
                    else dlBase = `KIRITO_MEDIA_${Date.now()}`;
                    a2.download = `${dlBase}.${e}`;
                    a2.click(); 
                    setTimeout(()=>URL.revokeObjectURL(u2), 1000);
                    showTempIcon(btnDl, SVGs.check, SVGs.dl);
                } else window.open(liveUrl, '_blank');
            };

            let btnCopyLink = document.createElement('button');
            btnCopyLink.className = 'btn-icon btn-copy-link'; btnCopyLink.title = 'คัดลอกลิงก์'; setHtml(btnCopyLink, SVGs.link);
            btnCopyLink.onclick = () => {
                const liveCopyUrl = checkbox.getAttribute('data-url') || s;
                let copyTextData = isDataUrl ? "ภาพแบบ Base64 (ไม่สามารถก๊อปเป็นลิงก์ได้)" : liveCopyUrl;
                navigator.clipboard.writeText(copyTextData).then(() => showTempIcon(btnCopyLink, SVGs.check, SVGs.link))
                .catch(()=>{
                    let t = document.createElement('textarea'); t.value = copyTextData; document.body.appendChild(t); t.select(); document.execCommand('copy'); document.body.removeChild(t);
                    showTempIcon(btnCopyLink, SVGs.check, SVGs.link);
                });
            };

            let btnCopyImg = document.createElement('button');
            btnCopyImg.className = 'btn-icon btn-copy-img'; btnCopyImg.title = 'คัดลอกรูปลงคลิปบอร์ด'; setHtml(btnCopyImg, SVGs.copy);
            btnCopyImg.onclick = async () => {
                if(mediaType !== 'image') return showToast('คลิปวิดีโอและเสียงไม่สามารถคัดลอกลงคลิปบอร์ดได้ กรุณากดโหลดแทนครับ', 'warn');
                try {
                    if (!navigator.clipboard || !navigator.clipboard.write) throw new Error("Blocked");
                    let b = isDataUrl ? b64toBlob(s) : await fetchMedia(s);
                    if(b) {
                        await navigator.clipboard.write([new ClipboardItem({[b.type]: b})]);
                        showTempIcon(btnCopyImg, SVGs.check, SVGs.copy);
                    } else showToast('โดนบล็อกการดึงข้อมูลรูปภาพ', 'err');
                } catch(e) { showToast('เบราว์เซอร์ไม่รองรับการคัดลอกรูปนี้', 'warn'); }
            };

            actions.append(btnDl, btnCopyLink, btnCopyImg);
            card.append(checkbox, typeBadge, imgContainer, infoContainer, actions);
            frag.appendChild(card);
        }

        gallery.appendChild(frag);

        if (cIdx < mediaArray.length) {
            statusText.innerText = `กำลังสร้างการ์ดแสดงผล... ${Math.round((cIdx/mediaArray.length)*100)}%`;
            requestAnimationFrame(renderLoop);
        } else {
            // เมื่อสร้างเสร็จหมดแล้ว ให้รันฟังก์ชันกรองข้อมูล และหลุดลูปทันที
            setTimeout(() => {
                const rowSize = shadow.getElementById('row-size-filter');
            const rowDur = shadow.getElementById('row-duration-filter');
            if (rowSize) rowSize.style.display = currentMainType === 'audio' ? 'none' : 'flex';
            if (rowDur) rowDur.style.display = currentMainType === 'image' ? 'none' : 'flex';
            if (currentMainType === 'image') currentDurationFilter = 'all';
            if (currentMainType === 'audio') currentSizeFilter = 'all';

            applyVisualFilters(); 
            }, 300);

            // Same-origin Facebook/Instagram upgrade:
            // Try credentials:'omit' FIRST (returns public SSR HTML containing browser_native_hd_url even while logged in!),
            // then fall back to credentials:'include' (for private/friends-only videos).
            if ((isFbPage || isIgPage) && !fbDirectFound && (currentPageType === 'social_video' || fbTargetId)) {
                (async () => {
                    try {
                        let hit = null;
                        for (const cred of ['omit', 'include']) {
                            try {
                                const resp = await fetch(location.href, { credentials: cred });
                                const txt = await resp.text();
                                hit = isFbPage ? extractFbDirectVideo(txt, fbTargetId) : extractIgDirectVideo(txt);
                                if (hit && hit.videoUrl) break;
                            } catch(e) {}
                        }
                        if (!hit || !hit.videoUrl) return;
                        const mainCard = shadow.querySelector('.media-card[data-type="social_video"]');
                        if (!mainCard) return;
                        const chk = mainCard.querySelector('.chk-select');
                        const badge = mainCard.querySelector('.type-badge');
                        const container = mainCard.querySelector('.media-container');
                        const dimEl = mainCard.querySelector('.dimensions');
                        const oldUrl = chk ? chk.getAttribute('data-url') : '';
                        mainCard.setAttribute('data-type', 'video');
                        if (chk) {
                            chk.setAttribute('data-url', hit.videoUrl);
                            chk.setAttribute('data-type', 'video');
                        }
                        if (badge) {
                            badge.innerText = '⭐ MAIN • MP4';
                            badge.style.background = '#e11d48';
                        }
                        if (dimEl) dimEl.innerText = 'HD MP4';
                        const mObj = mediaArray.find(m => m.url === oldUrl);
                        if (mObj) {
                            mObj.url = hit.videoUrl;
                            mObj.type = 'video';
                            if (hit.thumb) mObj.thumb = hit.thumb;
                        }
                        if (container && hit.thumb) {
                            let existingImg = container.querySelector('img');
                            if (!existingImg) {
                                existingImg = document.createElement('img');
                                existingImg.style.cssText = 'width:100%;height:100%;object-fit:cover;opacity:0.88;';
                                container.insertBefore(existingImg, container.firstChild);
                            }
                            existingImg.src = hit.thumb;
                        }
                        applyVisualFilters();
                        showToast('ดึงไฟล์ MP4 ความชัดสูงสำเร็จ — กดดูและโหลดในหน้านี้ได้เลย!', 'ok');
                    } catch(e) {}
                })();
            }
        }
    }
    
    // เริ่มการวาด
    requestAnimationFrame(renderLoop);

    // === Back-button & ESC Guard (Capture Phase + User-Gesture pushState รองรับ Chrome/Facebook 100%) ===
    let kiritoClosed = false;
    let sentinelPushed = false;
    const ensureHistorySentinel = () => {
        if (sentinelPushed || kiritoClosed) return;
        try {
            if (!history.state || !history.state.kiritoPullOpen) {
                history.pushState({ kiritoPullOpen: true }, '', location.href);
            }
            sentinelPushed = true;
        } catch(e) {}
    };
    ensureHistorySentinel();
    // Re-arm on first real user pointer interaction inside overlay so Chrome never ignores it
    wrapper.addEventListener('pointerdown', () => {
        if (!history.state || !history.state.kiritoPullOpen) {
            sentinelPushed = false;
            ensureHistorySentinel();
        }
    }, { passive: true });

    const closeKiritoLightbox = () => {
        if (!lightbox || !lightbox.classList.contains('active')) return false;
        lightbox.classList.remove('active');
        const v = shadow.getElementById('lb-vid');
        const a = shadow.getElementById('lb-aud');
        const fr = shadow.getElementById('lb-iframe');
        if (v) v.pause();
        if (a) a.pause();
        if (fr) fr.src = '';
        return true;
    };

    const closeKiritoOverlay = (fromPopstate = false) => {
        if (kiritoClosed) return;
        kiritoClosed = true;
        window.removeEventListener('popstate', onKiritoPopstate, true);
        window.removeEventListener('keydown', onKiritoKeydown, true);
        wrapper.style.opacity = '0';
        wrapper.style.transition = 'opacity 0.25s';
        setTimeout(() => {
            wrapper.remove();
            if (window.__KIRITO_ACTIVE_DL__ && window.__KIRITO_ACTIVE_DL__.active) {
                const pill = ensureMiniPill();
                const pillTxt = pill.querySelector('#krt-mini-dl-text');
                if (pillTxt) pillTxt.textContent = window.__KIRITO_ACTIVE_DL__.text;
                pill.style.display = 'flex';
            }
        }, 250);
        if (!fromPopstate && history.state && history.state.kiritoPullOpen) {
            try { history.back(); } catch(e) {}
        }
    };

    const onKiritoPopstate = (e) => {
        if (kiritoClosed) return;
        if (e && typeof e.stopImmediatePropagation === 'function') {
            e.stopImmediatePropagation();
        }
        // ถ้ากำลังเปิด Lightbox อยู่ ให้ปิดแค่ Lightbox ก่อนแล้วดัน sentinel กลับไว้
        if (closeKiritoLightbox()) {
            sentinelPushed = false;
            ensureHistorySentinel();
            return;
        }
        closeKiritoOverlay(true);
    };

    const onKiritoKeydown = (e) => {
        if (e.key !== 'Escape' || kiritoClosed) return;
        e.stopPropagation();
        if (!closeKiritoLightbox()) {
            closeKiritoOverlay(false);
        }
    };

    window.addEventListener('popstate', onKiritoPopstate, true);
    window.addEventListener('keydown', onKiritoKeydown, true);

    shadow.getElementById('btn-close').onclick = () => closeKiritoOverlay(false);

    let allSelected = true;
    shadow.getElementById('btn-select-all').onclick = () => {
        allSelected = !allSelected;
        shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select').forEach(chk => chk.checked = allSelected);
        updateSelectionCount();
    };

    scrollContainer.onscroll = () => {
        if(scrollContainer.scrollTop > 300) topBtn.style.display = 'flex';
        else topBtn.style.display = 'none';
    };
    topBtn.onclick = () => scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });

    // === Lightbox ===
    let sc = 1, tx = 0, ty = 0, isDragging = false, startX, startY, initDist = 0, initScale = 1, startTouchX = 0, isSwiping = false;
    const lbContentWrapper = shadow.getElementById('lb-content-wrapper');
    const lbImgStack = shadow.getElementById('lb-img-stack');
    const lbImg = shadow.getElementById('lb-img');
    const lbImgOverlay = shadow.getElementById('lb-img-overlay');
    const lbVid = shadow.getElementById('lb-vid');
    const lbAud = shadow.getElementById('lb-aud');
    const lbIframe = shadow.getElementById('lb-iframe');
    let activeLbElement = null;

    shadow.getElementById('lb-close').onclick = () => {
        lightbox.classList.remove('active');
        lbVid.pause(); lbAud.pause();
        lbIframe.src = ''; 
    };
    
    const updateTransform = () => {
        if(sc <= 1) { sc = 1; tx = 0; ty = 0; }
        if(activeLbElement) {
            if(activeLbElement === lbAud || activeLbElement === lbIframe) activeLbElement.style.transform = `translate(0px, 0px) scale(1)`;
            else activeLbElement.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`;
        }
    }

    const openLightbox = (targetOrIndex) => {
        let visibleCards = Array.from(shadow.querySelectorAll('.media-card:not(.hidden-by-filter)'));
        if(visibleCards.length === 0) return;

        let targetCard = null;
        if (targetOrIndex && typeof targetOrIndex === 'object' && targetOrIndex.nodeType === 1) {
            targetCard = targetOrIndex;
            currentLbIndex = visibleCards.indexOf(targetCard);
            if (currentLbIndex < 0) currentLbIndex = 0;
        } else if (typeof targetOrIndex === 'number' && targetOrIndex >= 0 && targetOrIndex < visibleCards.length) {
            targetCard = visibleCards[targetOrIndex];
            currentLbIndex = targetOrIndex;
        } else {
            return;
        }

        const src = targetCard.querySelector('.chk-select').getAttribute('data-url');
        const type = targetCard.getAttribute('data-type');
        
        let item = mediaArray.find(m => m.url === src) || {url: src, type: type, thumb: null};

        if (lbImgStack) lbImgStack.style.display = 'none';
        if (lbImgOverlay) { lbImgOverlay.style.display = 'none'; lbImgOverlay.src = ''; }
        lbImg.style.display = 'none'; lbVid.style.display = 'none'; lbAud.style.display = 'none'; lbIframe.style.display = 'none';
        lbVid.pause(); lbVid.src = ''; lbAud.pause(); lbAud.src = ''; lbIframe.src = '';
        sc = 1; tx = 0; ty = 0; 

        if (type === 'youtube') {
            let vidId = src.match(/[?&]v=([^&#]+)/) || src.match(/youtu\.be\/([^?#]+)/) || src.match(/shorts\/([^?#]+)/);
            if(vidId && vidId[1]) {
                lbIframe.src = `https://www.youtube.com/embed/${vidId[1]}?autoplay=1&rel=0&origin=${encodeURIComponent(location.origin)}`;
                lbIframe.style.display = 'block'; 
                activeLbElement = lbIframe;
            } else {
                window.open(src, '_blank'); return; 
            }
        } else if (type === 'social_video') {
            if (item.thumb) {
                if (lbImgStack) lbImgStack.style.display = 'flex';
                lbImg.src = item.thumb;
                lbImg.style.display = 'block';
                activeLbElement = lbImgStack || lbImg;
                lbImg.onclick = null;
            } else {
                showToast('กดปุ่มดาวน์โหลดสีฟ้าเพื่อดึงและโหลดคลิปนี้ครับ', 'warn');
                return;
            }
        } else if (type === 'video') {
            lbVid.src = src; lbVid.style.display = 'block'; lbVid.play().catch(e=>{}); activeLbElement = lbVid;
        } else if (type === 'audio') {
            lbAud.src = src; lbAud.style.display = 'block'; lbAud.play().catch(e=>{}); activeLbElement = lbAud;
        } else {
            if (lbImgStack) lbImgStack.style.display = 'flex';
            lbImg.src = src; lbImg.style.display = 'block'; activeLbElement = lbImgStack || lbImg;
            lbImg.onclick = null;
            if (lbImgOverlay && isMergeLayersOn() && overlayByBaseUrl.has(src)) {
                lbImgOverlay.src = overlayByBaseUrl.get(src);
                lbImgOverlay.style.display = 'block';
            }
        }

        updateTransform();
        lightbox.classList.add('active');
        try { history.pushState({ kiritoPullOpen: true, kiritoLightbox: true }, '', location.href); } catch(e) {}
    };

    const navLb = (dir) => {
        let visibleCards = Array.from(shadow.querySelectorAll('.media-card:not(.hidden-by-filter)'));
        if(visibleCards.length === 0) return;
        
        let newIndex = currentLbIndex + dir;
        if(newIndex < 0) newIndex = visibleCards.length - 1;
        if(newIndex >= visibleCards.length) newIndex = 0;
        
        openLightbox(newIndex);
    };
    
    shadow.getElementById('lb-prev').onclick = () => navLb(-1);
    shadow.getElementById('lb-next').onclick = () => navLb(1);

    const getDist = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    
    lbContentWrapper.addEventListener('wheel', (e) => {
        if(activeLbElement === lbAud || activeLbElement === lbIframe) return;
        e.preventDefault(); sc += e.deltaY * -0.002; updateTransform();
    }, {passive: false});
    
    lbContentWrapper.addEventListener('mousedown', (e) => {
        if(e.target === lbVid || e.target === lbAud || e.target === lbIframe) return;
        e.preventDefault();
        if(sc > 1) {
            isDragging = true; startX = e.clientX - tx; startY = e.clientY - ty;
            if(activeLbElement) activeLbElement.classList.add('grabbing');
        } else {
            startTouchX = e.clientX; isSwiping = true;
        }
    });
    
    lightbox.addEventListener('mouseup', (e) => {
        isDragging = false;
        if(activeLbElement) activeLbElement.classList.remove('grabbing');
        if(sc === 1 && isSwiping) {
            let endX = e.clientX - startTouchX;
            if(endX < -60) navLb(1); else if(endX > 60) navLb(-1);
            isSwiping = false;
        }
    });
    
    lightbox.addEventListener('mousemove', (e) => {
        if(!isDragging || sc <= 1) return;
        e.preventDefault(); tx = e.clientX - startX; ty = e.clientY - startY; updateTransform();
    });

    lbContentWrapper.addEventListener('touchstart', (e) => {
        if(e.target === lbVid || e.target === lbAud || e.target === lbIframe) return;
        if(e.touches.length === 1) {
            if(sc > 1) {
                isDragging = true; isSwiping = false;
                startX = e.touches[0].clientX - tx; startY = e.touches[0].clientY - ty;
            } else {
                startTouchX = e.touches[0].clientX; isSwiping = true; isDragging = false;
            }
        } else if (e.touches.length === 2 && activeLbElement !== lbAud && activeLbElement !== lbIframe) {
            isDragging = false; isSwiping = false;
            initDist = getDist(e.touches); initScale = sc;
        }
    }, {passive: false});
    
    lightbox.addEventListener('touchend', (e) => {
        if(e.touches.length < 2) initDist = null;
        if(e.touches.length === 0) {
            if (sc === 1 && isSwiping) {
                let diffX = e.changedTouches[0].clientX - startTouchX;
                if(diffX < -50) navLb(1); else if(diffX > 50) navLb(-1);
            }
            isDragging = false; isSwiping = false;
        }
    });
    
    lightbox.addEventListener('touchmove', (e) => {
        if(e.touches.length === 2 && initDist) {
            e.preventDefault(); 
            sc = initScale * (getDist(e.touches) / initDist); updateTransform();
        } else if (e.touches.length === 1) {
            if (sc > 1 && isDragging) {
                e.preventDefault(); tx = e.touches[0].clientX - startX; ty = e.touches[0].clientY - startY; updateTransform();
            }
        }
    }, {passive: false});

    // === ZIP ===
    shadow.getElementById('btn-zip').onclick = function() {
        let btn = this;
        let selectedCheckboxes = shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select:checked');
        if(selectedCheckboxes.length === 0) return showToast('กรุณาเลือกไฟล์บนหน้าจออย่างน้อย 1 ไฟล์', 'warn');

        btn.disabled = true;
        let origBtnText = btn.innerHTML;
        setHtml(btn, `${SVGs.spin} เตรียมแพ็ก ZIP...`);
        statusText.style.color = '#fff';

        const doZip = async () => {
            let zip = new JSZip();
            let total = selectedCheckboxes.length;
            let processedCount = 0;
            let successCount = 0;

            const processItem = async (index) => {
                try {
                    let s = selectedCheckboxes[index].getAttribute('data-url');
                    let type = selectedCheckboxes[index].getAttribute('data-type');
                    let isDataUrl = s.startsWith('data:image/');
                    let isSocial = type === 'youtube' || type === 'social_video';
                    
                    if(s.startsWith('blob:')) return;

                    let b = null;
                    let ext = 'jpg';

                    if (isDataUrl) {
                        b = b64toBlob(s);
                        let extMatch = s.match(/data:image\/([a-zA-Z0-9\+\-]+);/);
                        ext = extMatch ? extMatch[1].replace('jpeg', 'jpg') : 'jpg';
                    } else if (isSocial) {
                        let thumbUrl = null;
                        let targetItem = mediaArray.find(m => m.url === s);
                        if(targetItem && targetItem.thumb) thumbUrl = targetItem.thumb;
                        if(type === 'youtube') {
                            let vidId = s.match(/[?&]v=([^&]+)/) || s.match(/youtu\.be\/([^?]+)/) || s.match(/shorts\/([^?]+)/);
                            if(vidId && vidId[1]) thumbUrl = `https://img.youtube.com/vi/${vidId[1]}/hqdefault.jpg`;
                        }
                        if(thumbUrl && !thumbUrl.startsWith('data:')) b = await fetchMedia(thumbUrl);
                        else if(thumbUrl && thumbUrl.startsWith('data:')) b = b64toBlob(thumbUrl);
                        ext = 'jpg';
                    } else {
                        b = await fetchMediaOrMerged(s);
                        if(b) {
                            ext = (isMergeLayersOn() && overlayByBaseUrl.has(s)) ? 'webp' : s.split('.').pop().split('?')[0].toLowerCase();
                            if(!['jpg','jpeg','png','gif','webp','svg','mp4','webm','ogg','mov','m4v','mp3','wav','m4a'].includes(ext)) {
                                ext = type === 'video' ? 'mp4' : (type === 'audio' ? 'mp3' : 'jpg');
                            }
                        }
                    }

                    if(b) {
                        let base = 'KIRITO_MEDIA';
                        let padIdx = String(index+1).padStart(3, '0');
                        zip.file(`${base}_${type.toUpperCase()}_${padIdx}.${ext}`, b);
                        successCount++;
                    }
                } catch(e) {
                    console.error("Zip processing error: ", e);
                } finally {
                    processedCount++;
                    statusText.innerText = `กำลังแพ็กไฟล์ ${processedCount}/${total} ... (สำเร็จ ${successCount})`;
                }
            };

            const concurrency = 10;
            let currentIndex = 0;
            const workers = Array(concurrency).fill(null).map(async () => {
                while (currentIndex < total) {
                    let idx = currentIndex++;
                    await processItem(idx);
                }
            });
            await Promise.all(workers);

            if(successCount === 0) {
                statusText.innerText = 'ล้มเหลว: โดนบล็อก หรือเป็นไฟล์ติดลิขสิทธิ์เข้ารหัส (Blob)';
                statusText.style.color = '#ff3333';
                btn.disabled = false; setHtml(btn, origBtnText);
                return;
            }

            statusText.innerText = 'กำลังสร้างไฟล์ ZIP ขั้นสุดท้าย...';
            try {
                let content = await zip.generateAsync({type: 'blob'});
                let u2 = URL.createObjectURL(content);
                let a2 = document.createElement('a'); a2.href = u2; a2.download = 'KIRITO_PACK_' + Date.now() + '.zip';
                a2.click(); 
                setTimeout(()=>URL.revokeObjectURL(u2), 2000); 
                statusText.innerText = `โหลด ZIP สำเร็จ (${successCount} ไฟล์)`;
                statusText.style.color = '#28a745';
                setHtml(btn, `${SVGs.check} สำเร็จ!`);
            } catch(e) {
                statusText.innerText = 'ZIP Error: แรมอาจเต็ม แนะนำให้โหลดแยกทีละคลิป';
                statusText.style.color = '#ff3333';
                btn.disabled = false;
            }
            setTimeout(() => { btn.disabled = false; setHtml(btn, origBtnText); }, 3000);
        };

        if(typeof JSZip === 'undefined') {
            statusText.innerText = 'กำลังโหลด JSZip...';
            let script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
            script.onload = doZip;
            script.onerror = () => {
                statusText.innerText = 'เว็บนี้บล็อก JSZip (CSP) — ใช้ปุ่ม "ลงโฟลเดอร์" แทนได้เลยครับ!';
                statusText.style.color = '#f59e0b';
                btn.disabled = false; setHtml(btn, origBtnText);
            };
            document.head.appendChild(script);
        } else doZip();
    };

    // === Copy All Selected Links ===
    const btnCopyAll = shadow.getElementById('btn-copy-all');
    if (btnCopyAll) {
        btnCopyAll.onclick = () => {
            const urls = Array.from(shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select:checked'))
                .map(c => c.getAttribute('data-url'))
                .filter(Boolean);
            if (!urls.length) return showToast('กรุณาเลือกไฟล์อย่างน้อย 1 รายการครับ', 'warn');
            navigator.clipboard.writeText(urls.join('\n')).then(() => {
                const orig = btnCopyAll.innerHTML;
                setHtml(btnCopyAll, `${SVGs.check} คัดลอกแล้ว (${urls.length})`);
                showToast(`คัดลอก ${urls.length} ลิงก์เรียบร้อย`, 'ok');
                setTimeout(() => { setHtml(btnCopyAll, orig); }, 2000);
            }).catch(() => showToast('คัดลอกไม่สำเร็จ', 'err'));
        };
    }

    // === Direct Download All (Standard browser download — NO "edit files" folder popup!) ===
    const btnDlAll = shadow.getElementById('btn-dl-all');
    if (btnDlAll) {
        btnDlAll.onclick = async () => {
            const selected = Array.from(shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select:checked'));
            if (!selected.length) return showToast('กรุณาเลือกไฟล์อย่างน้อย 1 รายการครับ', 'warn');
            const orig = btnDlAll.innerHTML;
            btnDlAll.disabled = true;
            setHtml(btnDlAll, `${SVGs.spin} กำลังโหลด...`);
            let ok = 0;
            for (let i = 0; i < selected.length; i++) {
                const s = selected[i].getAttribute('data-url');
                const type = selected[i].getAttribute('data-type') || 'img';
                if (!s || s.startsWith('blob:')) continue;
                try {
                    const b = s.startsWith('data:image/') ? b64toBlob(s) : await fetchMediaOrMerged(s);
                    if (b) {
                        let ext = s.startsWith('data:image/')
                            ? ((s.match(/data:image\/([a-z0-9+.-]+);/i) || [])[1] || 'jpg').replace('jpeg', 'jpg')
                            : (s.split('.').pop().split('?')[0].toLowerCase());
                        if (!['jpg','jpeg','png','gif','webp','svg','mp4','webm','mov','mp3','wav','m4a'].includes(ext)) {
                            ext = type === 'video' ? 'mp4' : (type === 'audio' ? 'mp3' : 'jpg');
                        }
                        const objUrl = URL.createObjectURL(b);
                        const a = document.createElement('a');
                        a.href = objUrl;
                        a.download = `KIRITO_${type.toUpperCase()}_${String(i + 1).padStart(3, '0')}.${ext}`;
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
                        ok++;
                        await new Promise(r => setTimeout(r, 180));
                    }
                } catch (e) {}
                statusText.innerText = `กำลังโหลดไฟล์ ${i + 1}/${selected.length} (สำเร็จ ${ok})`;
            }
            showToast(`ดาวน์โหลดเสร็จสิ้น ${ok}/${selected.length} ไฟล์ลง Downloads`, 'ok');
            setHtml(btnDlAll, `${SVGs.check} สำเร็จ (${ok})`);
            setTimeout(() => { btnDlAll.disabled = false; setHtml(btnDlAll, orig); }, 2500);
        };
    }

    // === Save Directly to Folder (No ZIP needed, 100% CSP-safe on Chrome/Edge PC!) ===
    const btnFolder = shadow.getElementById('btn-folder');
    if (btnFolder && typeof window.showDirectoryPicker === 'function') {
        btnFolder.style.display = 'inline-flex';
        btnFolder.onclick = async () => {
            const selected = Array.from(shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select:checked'));
            if (!selected.length) return showToast('กรุณาเลือกไฟล์อย่างน้อย 1 รายการครับ', 'warn');
            let dirHandle;
            try {
                dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
            } catch (e) {
                return; // user cancelled
            }
            const origText = btnFolder.innerHTML;
            btnFolder.disabled = true;
            setHtml(btnFolder, `${SVGs.spin} กำลังบันทึก...`);
            let saved = 0;
            let processed = 0;
            let cursor = 0;
            const concurrency = Math.min(6, selected.length);
            await Promise.all(Array.from({ length: concurrency }, async () => {
                while (cursor < selected.length) {
                    const i = cursor++;
                    const s = selected[i].getAttribute('data-url');
                    const type = selected[i].getAttribute('data-type') || 'img';
                    if (s && !s.startsWith('blob:')) {
                        try {
                            let b = s.startsWith('data:image/') ? b64toBlob(s) : await fetchMediaOrMerged(s);
                            if (b) {
                                let ext = s.startsWith('data:image/')
                                    ? ((s.match(/data:image\/([a-z0-9+.-]+);/i) || [])[1] || 'jpg').replace('jpeg', 'jpg')
                                    : (s.split('.').pop().split('?')[0].toLowerCase());
                                if (!['jpg','jpeg','png','gif','webp','svg','mp4','webm','mov','mp3','wav','m4a'].includes(ext)) {
                                    ext = type === 'video' ? 'mp4' : (type === 'audio' ? 'mp3' : 'jpg');
                                }
                                const fname = `KIRITO_${type.toUpperCase()}_${String(i + 1).padStart(3, '0')}.${ext}`;
                                const fh = await dirHandle.getFileHandle(fname, { create: true });
                                const wr = await fh.createWritable();
                                await wr.write(b);
                                await wr.close();
                                saved++;
                            }
                        } catch (err) {}
                    }
                    processed++;
                    statusText.innerText = `⚡ บันทึกลงโฟลเดอร์ (6 เธรด) ${processed}/${selected.length} (สำเร็จ ${saved})`;
                }
            }));
            statusText.innerText = `บันทึกลงโฟลเดอร์สำเร็จ ${saved}/${selected.length} ไฟล์!`;
            statusText.style.color = '#22d3ee';
            setHtml(btnFolder, `${SVGs.check} สำเร็จ (${saved})`);
            setTimeout(() => { btnFolder.disabled = false; setHtml(btnFolder, origText); }, 2500);
        };
    }

    // === Send Selected Media to My Personal Space (LITE) ===
    const btnSendLite = shadow.getElementById('btn-send-lite');
    if (btnSendLite) {
        btnSendLite.onclick = () => {
            const urls = Array.from(shadow.querySelectorAll('.media-card:not(.hidden-by-filter) .chk-select:checked'))
                .map(c => c.getAttribute('data-url'))
                .filter(Boolean);
            if (typeof window.__KIRITO_OPEN_LITE__ === 'function') {
                showToast(`⚡ กำลังส่ง ${urls.length || 'หน้านี้'} เข้าเว็บ My Personal Space...`, 'ok');
                window.__KIRITO_OPEN_LITE__(urls);
                return;
            }
            const base = 'https://prthachnu999.github.io/My-Personal-Space/';
            const href = location.href;
            const pt = (document.title || '').trim();
            const og = document.querySelector('meta[property="og:image"]');
            const thumb = og ? og.content : '';
            if (urls.length === 0 && /(?:facebook\.com\/(?:.*\/videos\/|reels?\/|watch|share\/|posts\/)|fb\.watch\/|instagram\.com\/(?:reels?|p|tv)\/|tiktok\.com\/|(?:x\.com|twitter\.com)\/[^/]+\/status\/\d+|youtube\.com\/(?:watch|shorts|live)|youtu\.be\/)/i.test(href)) {
                const p = new URLSearchParams({ autodl: href, title: pt, thumb: thumb });
                window.open(base + '?' + p.toString() + '#downloader', '_blank');
                return;
            }
            if (!urls.length) return showToast('กรุณาเลือกไฟล์อย่างน้อย 1 รายการครับ', 'warn');
            const list = urls.join('\n');
            try { navigator.clipboard.writeText(list); } catch (e) {}
            const w = window.open(base + '#downloader', '_blank');
            if (w) {
                let n = 0;
                const iv = setInterval(() => {
                    w.postMessage({ type: 'kirito_data', data: list, pageTitle: pt, pageThumb: thumb }, '*');
                    if (++n > 30) clearInterval(iv);
                }, 500);
                window.addEventListener('message', ev => { if (ev.data === 'kirito_received') clearInterval(iv); });
                showToast(`⚡ ส่ง ${urls.length} ลิงก์เข้าเว็บเรียบร้อย`, 'ok');
            } else {
                showToast(`คัดลอก ${urls.length} ลิงก์แล้ว — นำไปวางในเว็บได้เลย`, 'warn');
            }
        };
    }

    // === Force-Fetch Latest Version & Re-scan Current Page ===
    const btnRescanLatest = shadow.getElementById('btn-rescan-latest');
    if (btnRescanLatest) {
        btnRescanLatest.onclick = async () => {
            btnRescanLatest.disabled = true;
            setHtml(btnRescanLatest, `${SVGs.spin} กำลังอัปเดต...`);
            if (typeof window.__KIRITO_RELOAD_LATEST__ === 'function') {
                if (typeof cleanup === 'function') cleanup();
                wrapper.remove();
                window.__KIRITO_RELOAD_LATEST__();
                return;
            }
            try {
                const res = await fetch('https://prthachnu999.github.io/My-Personal-Space/kiritopull.min.js?v=' + Date.now(), { cache: 'no-store' });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const code = await res.text();
                if (code && code.length > 500) {
                    if (typeof cleanup === 'function') cleanup();
                    wrapper.remove();
                    (new Function(code))();
                    return;
                }
            } catch (e) {
                showToast('เว็บนี้ติด CSP ดึงอัปเดตตรงไม่ได้ — แนะนำใช้ผ่าน Tampermonkey ครับ', 'warn');
                btnRescanLatest.disabled = false;
                setHtml(btnRescanLatest, `${SVGs.refresh} อัปเดต/สแกนใหม่`);
            }
        };
    }
})();
