// ==========================================
// KIRITO CLOUD MEDIA API (Cloudflare Worker)
// Pure-web media extractor & CORS-free download proxy
// Supports: Facebook (/share/p/, /posts/, /reel/, /watch),
//           Instagram (/reel/, /p/, /tv/), TikTok, & general websites
// ==========================================

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResp(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function unescapeStr(s) {
  return (s || '')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0025/gi, '%')
    .replace(/\\u003D/gi, '=')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .trim();
}

function sanitizeFilename(name, fallbackExt = 'mp4') {
  const cleaned = (name || 'kirito_media')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  if (/\.[a-z0-9]{2,5}$/i.test(cleaned)) return cleaned;
  return `${cleaned || 'kirito_media'}.${fallbackExt}`;
}

function getMetaValues(html, prop) {
  const esc = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [];
  const r1 = new RegExp(`property=["']${esc}["'][^>]*content=["']([^"']+)["']`, 'gi');
  const r2 = new RegExp(`content=["']([^"']+)["'][^>]*property=["']${esc}["']`, 'gi');
  const r3 = new RegExp(`name=["']${esc}["'][^>]*content=["']([^"']+)["']`, 'gi');
  for (const r of [r1, r2, r3]) {
    let m;
    while ((m = r.exec(html)) !== null) {
      const val = unescapeStr(m[1]);
      if (val && !out.includes(val)) out.push(val);
    }
  }
  return out;
}

function fetchWithTimeout(url, init = {}, timeoutMs = 12000) {
  return fetch(url, {
    ...init,
    signal: init.signal || AbortSignal.timeout(timeoutMs),
  });
}

async function fetchHtml(url, extraHeaders = {}) {
  const res = await fetchWithTimeout(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9,th;q=0.8',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Sec-Fetch-User': '?1',
      'Upgrade-Insecure-Requests': '1',
      ...extraHeaders,
    },
  });
  const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
  if (
    ctype.startsWith('video/') ||
    ctype.startsWith('audio/') ||
    ctype.startsWith('image/') ||
    ctype.includes('octet-stream') ||
    ctype.includes('application/pdf') ||
    ctype.includes('application/zip')
  ) {
    await res.body?.cancel?.().catch(() => {});
    return { finalUrl: res.url || url, status: res.status, html: '' };
  }
  const text = await res.text();
  return { finalUrl: res.url || url, status: res.status, html: text };
}

function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!item?.url || !item.url.startsWith('http')) continue;
    const key = item.kind + '|' + item.url.split('?')[0].split('/').pop();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

async function extractInstagram(url) {
  const { html, finalUrl } = await fetchHtml(url);
  const title = (getMetaValues(html, 'og:title')[0] || 'Instagram_Media').split(' on Instagram')[0];
  const ogImg = getMetaValues(html, 'og:image')[0] || '';
  const items = [];

  // 1. Progressive MP4 from video_versions (contains both video + audio!)
  // On /reel/ or /reels/, Instagram embeds 7+ recommended Reels in the same HTML -> pick ONLY the primary Reel!
  const igShortcode = finalUrl.match(/\/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/i)?.[1] || null;
  const isSingleReel = /\/reels?\//i.test(finalUrl);
  let igScopedHtml = html;
  if (igShortcode && isSingleReel) {
    let idx = 0;
    const needle = `"${igShortcode}"`;
    while ((idx = html.indexOf(needle, idx)) !== -1) {
      const slice = html.slice(Math.max(0, idx - 2500), Math.min(html.length, idx + 18000));
      if (/"video_versions"\s*:\s*\[/.test(slice)) {
        igScopedHtml = slice;
        break;
      }
      idx += needle.length;
    }
  }

  const vvMatches = [...igScopedHtml.matchAll(/"video_versions"\s*:\s*\[([^\]]+)\]/g)];
  for (const blk of vvMatches) {
    const urls = [...blk[1].matchAll(/"url"\s*:\s*"(https:[^"]+)"/g)].map((m) => unescapeStr(m[1]));
    let added = false;
    for (const u of urls) {
      if (u.startsWith('http')) {
        items.push({ url: u, kind: 'video', ext: 'mp4', thumb: ogImg, title });
        added = true;
        break; // Best quality is first
      }
    }
    if (added && isSingleReel) break; // Stop after primary Reel video
  }

  // 2. Fallback: video_url or og:video
  if (!items.some((i) => i.kind === 'video')) {
    const vu = html.match(/"video_url"\s*:\s*"(https:[^"]+)"/);
    if (vu) {
      items.push({ url: unescapeStr(vu[1]), kind: 'video', ext: 'mp4', thumb: ogImg, title });
    } else {
      for (const v of getMetaValues(html, 'og:video')) {
        items.push({ url: v, kind: 'video', ext: 'mp4', thumb: ogImg, title });
      }
    }
  }

  // 3. High-res images (for /p/ photo posts or cover image)
  const dispMatches = [...html.matchAll(/"display_url"\s*:\s*"(https:[^"]+)"/g)];
  for (const m of dispMatches) {
    const u = unescapeStr(m[1]);
    if (u.startsWith('http')) items.push({ url: u, kind: 'image', ext: 'jpg', title });
  }
  if (ogImg) {
    items.push({ url: ogImg, kind: 'image', ext: 'jpg', title });
  }

  let warning = '';
  if (!items.some((i) => i.kind === 'video') && isSingleReel) {
    if (/Age-restricted|"gating_ruling"|"if_not_gated_logged_out"\s*:\s*null/i.test(html)) {
      warning =
        'คลิปนี้ติดจำกัดอายุ (Age-restricted) บน Instagram — ระบบ Cloud แบบไม่ล็อกอินจึงดึงได้เฉพาะภาพปก แนะนำใช้ Kirito Pull บนเว็บที่ล็อกอินแล้ว หรือส่งให้ Local Engine (yt-dlp)';
    } else if (/PolarisErrorRoot|require_login|login_required/i.test(html)) {
      warning =
        'โพสต์นี้เป็นส่วนตัวหรือ Instagram บังคับล็อกอิน — แนะนำใช้ Kirito Pull บนหน้าเว็บที่ล็อกอินแล้ว หรือ Local Engine (yt-dlp)';
    }
  }

  return { platform: 'instagram', title, finalUrl, items: dedupeItems(items), ...(warning ? { warning } : {}) };
}

async function extractFacebook(url) {
  let targetUrl = url;
  // Resolve /share/r/, /share/v/, /share/p/ via manual 302 redirect first so FB doesn't bounce to /login/
  if (/facebook\.com\/share\//i.test(targetUrl)) {
    try {
      const r = await fetchWithTimeout(targetUrl, {
        redirect: 'manual',
        headers: { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
      }, 10000);
      const loc = r.headers.get('location');
      if (loc && loc.startsWith('http') && !loc.includes('/login')) {
        targetUrl = loc;
      }
    } catch {}
  }
  const { html, finalUrl } = await fetchHtml(targetUrl);
  const title = getMetaValues(html, 'og:title')[0] || getMetaValues(html, 'twitter:title')[0] || 'Facebook_Media';
  const ogImg = getMetaValues(html, 'og:image')[0] || '';
  const items = [];

  // 1. Direct HD / SD MP4 video URLs embedded in Facebook HTML payload
  // Note: Facebook Reel pages embed 5+ recommended next Reels in the same HTML payload.
  // Pick ONLY the primary video for this URL (match target reel/video ID first, else first match).
  const targetVidId =
    finalUrl.match(/\/(?:reel|videos)\/(\d+)/i)?.[1] ||
    finalUrl.match(/[?&]v=(\d+)/i)?.[1] ||
    null;

  const vidPatterns = [
    /"browser_native_hd_url"\s*:\s*"(https:[^"]+)"/g,
    /"playable_url_quality_hd"\s*:\s*"(https:[^"]+)"/g,
    /"hd_src_no_ratelimit"\s*:\s*"(https:[^"]+)"/g,
    /"hd_src"\s*:\s*"(https:[^"]+)"/g,
    /"browser_native_sd_url"\s*:\s*"(https:[^"]+)"/g,
    /"playable_url"\s*:\s*"(https:[^"]+)"/g,
    /"progressive_url"\s*:\s*"(https:[^"]+)"/g,
    /"sd_src_no_ratelimit"\s*:\s*"(https:[^"]+)"/g,
    /"sd_src"\s*:\s*"(https:[^"]+)"/g,
  ];

  // Try scoping around the target video/reel ID first so we never grab a recommended feed Reel
  let scopedHtml = html;
  if (targetVidId) {
    const idPos = html.indexOf(`"${targetVidId}"`);
    if (idPos !== -1) {
      const slice = html.slice(Math.max(0, idPos - 2500), Math.min(html.length, idPos + 15000));
      if (vidPatterns.some((p) => { p.lastIndex = 0; return p.test(slice); })) {
        scopedHtml = slice;
      }
    }
  }

  let pickedPrimaryVideo = false;
  for (const sourceHtml of scopedHtml !== html ? [scopedHtml, html] : [html]) {
    for (const pat of vidPatterns) {
      pat.lastIndex = 0;
      const m = pat.exec(sourceHtml);
      if (m && m[1]) {
        const u = unescapeStr(m[1]);
        if (u.startsWith('http')) {
          items.push({ url: u, kind: 'video', ext: 'mp4', thumb: ogImg, title });
          pickedPrimaryVideo = true;
          break;
        }
      }
    }
    if (pickedPrimaryVideo) break;
  }
  if (!pickedPrimaryVideo) {
    for (const v of getMetaValues(html, 'og:video')) {
      items.push({ url: v, kind: 'video', ext: 'mp4', thumb: ogImg, title });
      pickedPrimaryVideo = true;
      break;
    }
  }
  // Fallback: Official Facebook video embed plugin (bypasses datacenter /login redirects!)
  if (!pickedPrimaryVideo && /(?:watch|videos|reel|fb\.watch)/i.test(targetUrl)) {
    try {
      const emb = await fetchHtml(
        `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(targetUrl)}&show_text=0`
      );
      for (const pat of vidPatterns) {
        pat.lastIndex = 0;
        const m = pat.exec(emb.html);
        if (m && m[1]) {
          const u = unescapeStr(m[1]);
          if (u.startsWith('http')) {
            items.push({ url: u, kind: 'video', ext: 'mp4', thumb: ogImg, title });
            pickedPrimaryVideo = true;
            break;
          }
        }
      }
    } catch {}
  }

  // 2. High-res Post Images (og:image + multi-photo all_subattachments)
  const addFbImg = (u) => {
    if (!u || !u.startsWith('http')) return;
    const low = u.toLowerCase();
    if (low.includes('/t39.1997-6/') || low.includes('static.xx.fbcdn.net') || low.includes('emoji.php')) return;
    if (/[?&]stp=[^&]*(?:s50x50|p50x50|p100x100|p160x160|s160x160|p200x200)/i.test(low)) return;
    items.push({ url: u, kind: 'image', ext: 'jpg', title });
  };

  for (const u of [...getMetaValues(html, 'og:image'), ...getMetaValues(html, 'twitter:image')]) {
    addFbImg(u);
  }
  for (const sub of html.matchAll(/"all_subattachments"\s*:\s*\{.{0,12000}?"nodes"\s*:\s*\[(.{0,25000}?)\]/g)) {
    for (const m of sub[1].matchAll(/"(?:photo_image|viewer_image|image)"\s*:\s*\{[^{}]*?"uri"\s*:\s*"(https:\\\/\\\/scontent[^"]+)"/g)) {
      addFbImg(unescapeStr(m[1]));
    }
  }

  let warning = '';
  if (items.length === 0 && (/\/login/i.test(finalUrl) || /login_form|You must log in/i.test(html))) {
    warning =
      'Facebook บังคับล็อกอินสำหรับลิงก์นี้ (อาจเป็นโพสต์ส่วนตัวหรือบล็อกไอพีเซิร์ฟเวอร์) — แนะนำใช้ Kirito Pull บนหน้าเว็บที่ล็อกอินแล้ว หรือ Local Engine (yt-dlp)';
  }

  return { platform: 'facebook', title, finalUrl, items: dedupeItems(items), ...(warning ? { warning } : {}) };
}

async function extractTikTok(url) {
  let d = null;
  // 1. Primary: TikWM POST API (with 1 retry on 1 req/s shared IP rate-limit)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout('https://www.tikwm.com/api/', {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://www.tikwm.com/',
        },
        body: new URLSearchParams({ url, hd: '1' }).toString(),
      });
      const data = await res.json().catch(() => null);
      if (data?.data) {
        d = data.data;
        break;
      }
      if (data?.code === -1 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1150));
        continue;
      }
    } catch {}
    break;
  }

  // 2. Fallback: TikWM GET API
  if (!d) {
    try {
      const res = await fetchWithTimeout(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
      });
      const data = await res.json().catch(() => null);
      if (data?.data) d = data.data;
    } catch {}
  }

  if (!d) {
    // 3. Fallback: tnktok.com (vxTikTok/fxTikTok style Discord embed resolver — works reliably on Cloudflare Workers!)
    try {
      const parsed = new URL(url);
      const tnkUrl = `https://www.tnktok.com${parsed.pathname}${parsed.search}`;
      const r = await fetchWithTimeout(tnkUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' },
      });
      if (r.ok) {
        const h = await r.text();
        const ogV = getMetaValues(h, 'og:video')[0] || '';
        const ogI = getMetaValues(h, 'og:image')[0] || '';
        const ogT = getMetaValues(h, 'og:title')[0] || 'TikTok_Video';
        if (ogV && ogV.startsWith('http')) {
          const tItems = [{ url: ogV, kind: 'video', ext: 'mp4', thumb: ogI, title: ogT }];
          if (ogI) tItems.push({ url: ogI, kind: 'image', ext: 'jpg', title: ogT });
          return { platform: 'tiktok', title: ogT, finalUrl: url, items: dedupeItems(tItems) };
        }
      }
    } catch {}
    // 4. Fallback oEmbed so user at least gets metadata + clear reason
    try {
      const oe = await fetchWithTimeout(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`, {
        headers: { 'User-Agent': UA },
      }).then((r) => (r.ok ? r.json() : null));
      if (oe?.thumbnail_url) {
        return {
          platform: 'tiktok',
          title: oe.title || 'TikTok',
          finalUrl: url,
          items: [{ url: oe.thumbnail_url, kind: 'image', ext: 'jpg', title: oe.title || 'TikTok' }],
          warning: 'TikTok API ปลายทางติดจำกัดอัตราชั่วคราว — ลองกดสแกนใหม่อีกครั้งใน 2 วินาที หรือส่งให้ Local Engine (yt-dlp)',
        };
      }
    } catch {}
    return {
      platform: 'tiktok',
      title: 'TikTok',
      finalUrl: url,
      items: [],
      warning: 'ไม่สามารถดึงวิดีโอ TikTok ได้ในขณะนี้ (ปลายทางติดจำกัดอัตราชั่วคราว) ลองกดสแกนใหม่ใน 2 วินาทีครับ',
    };
  }

  const title = d.title || d.author?.nickname || 'TikTok_Video';
  const items = [];
  const bestVid = d.hdplay || d.play;
  if (bestVid) items.push({ url: bestVid, kind: 'video', ext: 'mp4', thumb: d.cover || '', title });
  if (Array.isArray(d.images)) {
    for (const img of d.images) {
      items.push({ url: img, kind: 'image', ext: 'jpg', title });
    }
  }
  if (d.music) items.push({ url: d.music, kind: 'audio', ext: 'mp3', title: `${title}_audio` });
  return { platform: 'tiktok', title, finalUrl: url, items: dedupeItems(items) };
}

async function extractTwitter(url) {
  const m = url.match(/(?:x\.com|twitter\.com)\/([^/?#]+)\/status\/(\d+)/i);
  if (!m) return extractGeneral(url);
  const [, user, id] = m;
  const items = [];
  let title = `X_${user}_${id}`;

  // Try api.fxtwitter.com first, then api.vxtwitter.com
  try {
    const res = await fetchWithTimeout(`https://api.fxtwitter.com/${user}/status/${id}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      const tw = data?.tweet;
      if (tw) {
        title = (tw.text || title).replace(/\s+/g, ' ').trim().slice(0, 72) || title;
        const media = tw.media || {};
        for (const v of media.videos || []) {
          const best = v.url || v.variants?.find((x) => x.content_type === 'video/mp4')?.url;
          if (best) items.push({ url: best, kind: 'video', ext: 'mp4', thumb: v.thumbnail_url || '', title });
        }
        for (const p of media.photos || []) {
          if (p.url) items.push({ url: p.url, kind: 'image', ext: 'jpg', title });
        }
      }
    }
  } catch {}

  if (items.length === 0) {
    try {
      const res = await fetchWithTimeout(`https://api.vxtwitter.com/${user}/status/${id}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        title = (data?.text || title).replace(/\s+/g, ' ').trim().slice(0, 72) || title;
        for (const med of data?.media_extended || []) {
          if (med.type === 'video' || med.type === 'gif') {
            if (med.url) items.push({ url: med.url, kind: 'video', ext: 'mp4', thumb: med.thumbnail_url || '', title });
          } else if (med.url) {
            items.push({ url: med.url, kind: 'image', ext: 'jpg', title });
          }
        }
      }
    } catch {}
  }

  return { platform: 'twitter', title, finalUrl: url, items: dedupeItems(items) };
}

async function extractYouTube(url) {
  const m =
    url.match(/[?&]v=([A-Za-z0-9_-]{11})/) ||
    url.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) ||
    url.match(/youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/i);
  if (!m) return extractGeneral(url);
  const videoId = m[1];
  const thumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const items = [];
  let title = `YouTube_${videoId}`;

  const ytClients = [
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    },
    {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    },
  ];

  let ytWarning = '';
  for (const cli of ytClients) {
    try {
      const res = await fetchWithTimeout('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': cli.ua },
        body: JSON.stringify({
          videoId,
          context: { client: { clientName: cli.clientName, clientVersion: cli.clientVersion, hl: 'en', gl: 'US' } },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.videoDetails?.title) title = data.videoDetails.title;
      const fmts = data?.streamingData?.formats || [];
      const afmts = data?.streamingData?.adaptiveFormats || [];
      // 1. Progressive MP4 (video + audio)
      const mp4s = fmts.filter((f) => f.url && /mp4/i.test(f.mimeType || '')).sort((a, b) => (b.height || 0) - (a.height || 0));
      if (mp4s[0]?.url) {
        items.push({ url: mp4s[0].url, kind: 'video', ext: 'mp4', thumb, title });
      } else if (data?.streamingData?.hlsManifestUrl) {
        // 2. HLS manifest (video + audio)
        items.push({ url: data.streamingData.hlsManifestUrl, kind: 'video', ext: 'm3u8', thumb, title });
      } else {
        // 3. Adaptive video MP4 (IOS fallback when progressive is unavailable)
        const vAdaptive = afmts
          .filter((f) => f.url && /video\/mp4/i.test(f.mimeType || '') && (f.height || 0) <= 1080)
          .sort((a, b) => (b.height || 0) - (a.height || 0));
        if (vAdaptive[0]?.url) {
          items.push({ url: vAdaptive[0].url, kind: 'video', ext: 'mp4', thumb, title: `${title} (${vAdaptive[0].height || 'HD'}p)` });
        }
      }
      // Best M4A audio track
      const audios = afmts.filter((f) => f.url && /audio\/mp4/i.test(f.mimeType || '')).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      if (audios[0]?.url) {
        items.push({ url: audios[0].url, kind: 'audio', ext: 'm4a', thumb, title: `${title}_audio` });
      }
      if (items.some((i) => i.kind === 'video')) break;
      if (data?.playabilityStatus?.status === 'LOGIN_REQUIRED') {
        ytWarning = 'YouTube ขอการยืนยันตัวตนสำหรับคลิปนี้ — แนะนำส่งให้ Local Engine (yt-dlp) แทนครับ';
      }
    } catch {}
  }

  items.push({ url: thumb, kind: 'image', ext: 'jpg', title });
  return {
    platform: 'youtube',
    title,
    finalUrl: url,
    items: dedupeItems(items),
    ...(!items.some((i) => i.kind === 'video') && ytWarning ? { warning: ytWarning } : {}),
  };
}

const AD_BLACKLIST_RE =
  /(?:doubleclick|googlesyndication|googleads|adnxs|adsterra|exoclick|juicyads|trafficjunky|popads|propeller|tsyndicate|darkadv|betup|bet168|creativecdn|adform|statcounter|histats|gravatar\.com|facebook\.com\/tr|\/ads?\/|\/banners?\/|\/logo[._-]|favicon)/i;

const FILE_EXTS = ['pdf', 'zip', 'rar', '7z', 'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'apk', 'txt', 'csv'];

async function extractGeneral(url) {
  const { html, finalUrl } = await fetchHtml(url);
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = titleMatch ? unescapeStr(titleMatch[1]) : new URL(finalUrl).hostname;
  const items = [];

  const pushCandidate = (rawUrl, forcedKind = null) => {
    if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('javascript:') || rawUrl.startsWith('#')) return;
    let u = unescapeStr(rawUrl);
    try {
      if (u.startsWith('//')) u = 'https:' + u;
      else if (!u.startsWith('http://') && !u.startsWith('https://')) u = new URL(u, finalUrl).href;
    } catch {
      return;
    }
    if (!u.startsWith('http') || AD_BLACKLIST_RE.test(u)) return;
    const ext = u.split('?')[0].split('#')[0].split('.').pop().toLowerCase();
    if (forcedKind) {
      items.push({ url: u, kind: forcedKind, ext: ext || (forcedKind === 'video' ? 'mp4' : 'jpg'), title });
      return;
    }
    if (['mp4', 'webm', 'mov', 'm4v', 'm3u8'].includes(ext)) {
      items.push({ url: u, kind: 'video', ext, title });
    } else if (['mp3', 'wav', 'm4a', 'flac', 'aac'].includes(ext)) {
      items.push({ url: u, kind: 'audio', ext, title });
    } else if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(ext)) {
      items.push({ url: u, kind: 'image', ext, title });
    } else if (FILE_EXTS.includes(ext)) {
      items.push({ url: u, kind: 'file', ext, title });
    }
  };

  for (const v of getMetaValues(html, 'og:video')) pushCandidate(v, 'video');
  for (const img of getMetaValues(html, 'og:image')) pushCandidate(img, 'image');

  // 1. Parse lazy-load & relative attributes (data-src, data-lazy-src, data-original, src, href, poster)
  const attrRe = /(?:data-src|data-lazy-src|data-original|data-full-url|src|href|poster)=["']([^"']+)["']/gi;
  for (const m of html.matchAll(attrRe)) {
    pushCandidate(m[1]);
    if (items.length >= 500) break;
  }

  // 2. Parse srcset (pick highest-res entry)
  const srcsetRe = /(?:data-srcset|srcset)=["']([^"']+)["']/gi;
  for (const m of html.matchAll(srcsetRe)) {
    const parts = m[1].split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
    if (parts.length) pushCandidate(parts[parts.length - 1]);
    if (items.length >= 500) break;
  }

  // 3. Fallback raw URL scan inside scripts/JSON
  const mediaRe = /(?:https?:\/\/|\/\/)[^\s"'<>`\\)]+?\.(?:jpg|jpeg|png|webp|gif|mp4|webm|mov|m3u8|mp3|wav|m4a|pdf|zip|rar|7z|docx|xlsx|pptx)(?:\?[^\s"'<>`\\)]*)?/gi;
  for (const m of html.matchAll(mediaRe)) {
    pushCandidate(m[0]);
    if (items.length >= 500) break;
  }

  // 4. Embedded video player <iframe> fallback (if 0 videos found on main page)
  if (!items.some((i) => i.kind === 'video')) {
    const iframeUrls = [];
    for (const m of html.matchAll(/<iframe[^>]+src=["']([^"']+)["']/gi)) {
      let src = unescapeStr(m[1]);
      if (!src || src.startsWith('about:') || src.startsWith('javascript:')) continue;
      try {
        if (src.startsWith('//')) src = 'https:' + src;
        else if (!src.startsWith('http')) src = new URL(src, finalUrl).href;
      } catch {
        continue;
      }
      if (!AD_BLACKLIST_RE.test(src) && !iframeUrls.includes(src)) {
        iframeUrls.push(src);
        if (iframeUrls.length >= 2) break;
      }
    }
    for (const ifUrl of iframeUrls) {
      try {
        const sub = await fetchHtml(ifUrl, { Referer: finalUrl });
        for (const m of sub.html.matchAll(mediaRe)) {
          const u = unescapeStr(m[0]);
          if (/\.(?:m3u8|mp4|webm|mov)(?:\?|$)/i.test(u)) pushCandidate(u, 'video');
        }
      } catch {}
    }
  }

  return { platform: 'web', title, finalUrl, items: dedupeItems(items) };
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);

    if (reqUrl.pathname === '/' || reqUrl.pathname === '/health') {
      return jsonResp({ ok: true, service: 'kirito-media-api', version: '1.8' });
    }

    if (reqUrl.pathname === '/extract') {
      try {
        let target = reqUrl.searchParams.get('url') || '';
        if (!target && request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          target = String(body.url || '').trim();
        }
        if (!target.startsWith('http://') && !target.startsWith('https://')) {
          return jsonResp({ ok: false, error: 'กรุณาระบุ URL ที่ขึ้นต้นด้วย http:// หรือ https://' }, 400);
        }

        // Direct media URL shortcut (.m3u8, .mp4, .mp3, .jpg, etc.)
        const cleanPath = new URL(target).pathname.toLowerCase();
        const directExt = cleanPath.split('.').pop() || '';
        const stem = cleanPath.split('/').pop() || 'kirito_media';
        if (['m3u8', 'mp4', 'webm', 'mov', 'm4v'].includes(directExt)) {
          return jsonResp({
            ok: true,
            platform: directExt === 'm3u8' ? 'hls' : 'direct',
            title: stem,
            finalUrl: target,
            items: [{ url: target, kind: 'video', ext: directExt, title: stem }],
          });
        }
        if (['mp3', 'wav', 'm4a', 'flac', 'aac'].includes(directExt)) {
          return jsonResp({
            ok: true,
            platform: 'direct',
            title: stem,
            finalUrl: target,
            items: [{ url: target, kind: 'audio', ext: directExt, title: stem }],
          });
        }
        if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'avif'].includes(directExt)) {
          return jsonResp({
            ok: true,
            platform: 'direct',
            title: stem,
            finalUrl: target,
            items: [{ url: target, kind: 'image', ext: directExt, title: stem }],
          });
        }
        if (FILE_EXTS.includes(directExt)) {
          return jsonResp({
            ok: true,
            platform: 'direct',
            title: stem,
            finalUrl: target,
            items: [{ url: target, kind: 'file', ext: directExt, title: stem }],
          });
        }

        let result;
        if (/instagram\.com/i.test(target)) {
          result = await extractInstagram(target);
        } else if (/(?:facebook\.com|fb\.com|fb\.watch)/i.test(target)) {
          result = await extractFacebook(target);
        } else if (/tiktok\.com/i.test(target)) {
          result = await extractTikTok(target);
        } else if (/(?:x\.com|twitter\.com)\/[^/]+\/status\/\d+/i.test(target)) {
          result = await extractTwitter(target);
        } else if (/(?:youtube\.com|youtu\.be)/i.test(target)) {
          result = await extractYouTube(target);
        } else {
          result = await extractGeneral(target);
        }

        return jsonResp({ ok: true, ...result });
      } catch (err) {
        return jsonResp({ ok: false, error: String(err?.message || err) }, 500);
      }
    }

    if (reqUrl.pathname === '/proxy') {
      const target = reqUrl.searchParams.get('url') || '';
      const dl = reqUrl.searchParams.get('dl') === '1';
      const filename = reqUrl.searchParams.get('filename') || '';
      const customReferer = reqUrl.searchParams.get('referer') || '';
      if (!target.startsWith('http://') && !target.startsWith('https://')) {
        return jsonResp({ ok: false, error: 'Invalid proxy url' }, 400);
      }
      try {
        const parsed = new URL(target);
        const host = parsed.hostname.toLowerCase();
        if (
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host === '0.0.0.0' ||
          host === '::1' ||
          host.endsWith('.local') ||
          host.endsWith('.internal') ||
          /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host) ||
          host === reqUrl.hostname.toLowerCase()
        ) {
          return jsonResp({ ok: false, error: 'Blocked proxy target host' }, 403);
        }
        const reqHeaders = {
          'User-Agent': UA,
          Referer: customReferer || `${parsed.origin}/`,
          Accept: '*/*',
        };
        const range = request.headers.get('Range');
        if (range) reqHeaders.Range = range;

        // Only time out waiting for response headers; clear before streaming body so large files complete
        const hdrCtrl = new AbortController();
        const hdrTimer = setTimeout(() => hdrCtrl.abort(), 25000);
        let upstream;
        try {
          upstream = await fetch(target, {
            redirect: 'follow',
            headers: reqHeaders,
            signal: hdrCtrl.signal,
          });
        } finally {
          clearTimeout(hdrTimer);
        }
        if (!upstream.ok && upstream.status !== 206) {
          return jsonResp({ ok: false, error: `Upstream HTTP ${upstream.status}` }, upstream.status);
        }
        const headers = new Headers(CORS_HEADERS);
        const ctype = upstream.headers.get('Content-Type') || 'application/octet-stream';
        const ctypeLower = ctype.toLowerCase();
        if (!dl && (ctypeLower.includes('text/html') || ctypeLower.includes('application/xhtml') || ctypeLower.includes('javascript'))) {
          await upstream.body?.cancel?.().catch(() => {});
          return jsonResp({ ok: false, error: 'Active HTML/JS content is blocked on /proxy' }, 415);
        }
        headers.set('Content-Type', ctype);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
        const clen = upstream.headers.get('Content-Length');
        if (clen) headers.set('Content-Length', clen);
        const crange = upstream.headers.get('Content-Range');
        if (crange) headers.set('Content-Range', crange);
        const aranges = upstream.headers.get('Accept-Ranges');
        if (aranges) headers.set('Accept-Ranges', aranges);
        if (dl || ctypeLower.includes('svg')) {
          const ext = ctypeLower.includes('mp4')
            ? ctypeLower.startsWith('audio/')
              ? 'm4a'
              : 'mp4'
            : ctypeLower.includes('webm')
            ? 'webm'
            : ctypeLower.includes('quicktime')
            ? 'mov'
            : ctypeLower.includes('png')
            ? 'png'
            : ctypeLower.includes('webp')
            ? 'webp'
            : ctypeLower.includes('gif')
            ? 'gif'
            : ctypeLower.includes('svg')
            ? 'svg'
            : ctypeLower.includes('audio/mpeg')
            ? 'mp3'
            : ctypeLower.includes('audio/wav')
            ? 'wav'
            : ctypeLower.includes('pdf')
            ? 'pdf'
            : ctypeLower.includes('zip')
            ? 'zip'
            : ctypeLower.includes('jpeg') || ctypeLower.includes('jpg')
            ? 'jpg'
            : 'bin';
          const safeName = sanitizeFilename(filename || 'kirito_media', ext);
          headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`);
        }
        headers.set('Cache-Control', dl ? 'private, max-age=120' : 'public, max-age=600');
        return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers });
      } catch (err) {
        return jsonResp({ ok: false, error: String(err?.message || err) }, 502);
      }
    }

    return jsonResp({ ok: false, error: 'Not found' }, 404);
  },
};
