// เปลี่ยนชื่อเวอร์ชัน Cache เป็น v33 และใช้ Network-First เพื่อไม่ให้มือถือค้างหน้าเก่า
const CACHE_NAME = 'personal-space-hub-v33-network-first';

// รายชื่อไฟล์ที่ต้องการให้โหลดเก็บไว้ในเครื่อง
const ASSETS = [
    './',
    './index.html',
    './manifest.json'
];

// 1. ติดตั้ง Service Worker และเปิดใช้งานทันที
self.addEventListener('install', (e) => {
    self.skipWaiting();
    e.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(ASSETS).catch(() => {});
        })
    );
});

// 2. ควบคุมการดึงข้อมูล: Network-First สำหรับหน้าเว็บและโค้ดแอป (ใช้ Cache เมื่อออฟไลน์)
self.addEventListener('fetch', (e) => {
    if (e.request.method !== 'GET') return;
    const url = new URL(e.request.url);
    if (url.origin !== self.location.origin) return;

    // ไฟล์ WASM ขนาดใหญ่ใช้ Cache-First เพื่อความเร็ว
    if (url.pathname.endsWith('.wasm')) {
        e.respondWith(
            caches.match(e.request).then((cached) => {
                return cached || fetch(e.request).then((res) => {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
                    return res;
                });
            })
        );
        return;
    }

    e.respondWith(
        fetch(e.request)
            .then((res) => {
                if (res && res.status === 200) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((c) => c.put(e.request, copy));
                }
                return res;
            })
            .catch(() => caches.match(e.request))
    );
});

// 3. ลบ Cache เวอร์ชันเก่าทิ้งทั้งหมดและยึดการควบคุมทันที
self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then((keyList) => {
            return Promise.all(
                keyList.map((key) => {
                    if (key !== CACHE_NAME) {
                        return caches.delete(key);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});