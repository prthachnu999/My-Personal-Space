export type BridgeAppId = 'pinora' | 'mps';

export type MpsTargetModule =
  | 'ask'
  | 'media'
  | 'upscaler'
  | 'watermark'
  | 'renamer'
  | 'downloader'
  | 'pipeline'
  | 'vault';

export interface BridgeFilePayload {
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

export type BridgeDeliveryMode = 'broadcast' | 'popup' | 'parent';

export interface CrossAppTransfer {
  id: string;
  from: BridgeAppId;
  to: BridgeAppId;
  createdAt: number;
  title?: string;
  url?: string;
  text?: string;
  targetModule?: MpsTargetModule;
  targeted?: boolean;
  files: BridgeFilePayload[];
}

const DB_NAME = 'pinora_mps_bridge_v1';
const STORE_NAME = 'transfers';
const DB_VERSION = 1;
const CHANNEL_NAME = 'pinora-mps-bridge-v1';
const TRANSFER_TTL_MS = 15 * 60 * 1000;

function openBridgeDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open cross-app bridge DB'));
  });
}

export function getMpsAppUrl(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/My-Personal-Space/`;
}

export function getPinoraAppUrl(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/pinora/`;
}

export function bridgePayloadsToFiles(payloads: BridgeFilePayload[]): File[] {
  return payloads.map(
    (p) =>
      new File([p.blob], p.name, {
        type: p.type || p.blob.type || 'application/octet-stream',
        lastModified: p.lastModified || Date.now(),
      })
  );
}

async function pruneExpiredTransfers(db: IDBDatabase): Promise<void> {
  const cutoff = Date.now() - TRANSFER_TTL_MS;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result || []) as CrossAppTransfer[];
        for (const item of list) {
          if (!item.createdAt || item.createdAt < cutoff) {
            store.delete(item.id);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function sendCrossAppTransfer(input: {
  from: BridgeAppId;
  to: BridgeAppId;
  title?: string;
  url?: string;
  text?: string;
  targetModule?: MpsTargetModule;
  delivery?: BridgeDeliveryMode;
  files?: File[];
}): Promise<{ id: string; targetUrl: string }> {
  const id = `bridge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const delivery: BridgeDeliveryMode = input.delivery || 'broadcast';
  const files: BridgeFilePayload[] = (input.files || []).map((f) => ({
    name: f.name,
    type: f.type || 'application/octet-stream',
    lastModified: f.lastModified || Date.now(),
    blob: f,
  }));

  const record: CrossAppTransfer = {
    id,
    from: input.from,
    to: input.to,
    createdAt: Date.now(),
    title: input.title,
    url: input.url,
    text: input.text,
    targetModule: input.targetModule,
    targeted: delivery !== 'broadcast',
    files,
  };

  const db = await openBridgeDb();
  try {
    await pruneExpiredTransfers(db);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write cross-app transfer'));
    });
  } finally {
    db.close();
  }

  if (delivery === 'parent') {
    try {
      if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
        window.parent.postMessage(
          { type: 'pinora-mps-bridge-parent', id, to: input.to, from: input.from },
          window.location.origin
        );
      }
    } catch {
      // ignore postMessage restrictions
    }
  } else if (delivery === 'broadcast') {
    try {
      if ('BroadcastChannel' in window) {
        const ch = new BroadcastChannel(CHANNEL_NAME);
        ch.postMessage({ type: 'transfer', id, to: input.to, from: input.from });
        ch.close();
      }
    } catch {
      // ignore BroadcastChannel restrictions
    }
  }

  const base = input.to === 'mps' ? getMpsAppUrl() : getPinoraAppUrl();
  const params = new URLSearchParams();
  params.set('bridge_id', id);
  if (input.to === 'mps' && input.url && files.length === 0) {
    params.set('share_url', input.url);
  }
  const hash =
    input.to === 'mps' && input.targetModule && input.targetModule !== 'ask' && input.targetModule !== 'vault'
      ? `#${input.targetModule}`
      : '';
  const targetUrl = `${base}?${params.toString()}${hash}`;

  return { id, targetUrl };
}

export async function consumeCrossAppTransferById(
  id: string,
  expectedTo: BridgeAppId
): Promise<CrossAppTransfer | null> {
  const db = await openBridgeDb();
  try {
    return await new Promise<CrossAppTransfer | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      let found: CrossAppTransfer | null = null;
      req.onsuccess = () => {
        const val = req.result as CrossAppTransfer | undefined;
        if (val && val.to === expectedTo) {
          found = val;
          store.delete(id);
        }
      };
      tx.oncomplete = () => resolve(found);
      tx.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

export async function consumePendingTransfersFor(app: BridgeAppId): Promise<CrossAppTransfer[]> {
  const db = await openBridgeDb();
  try {
    const cutoff = Date.now() - TRANSFER_TTL_MS;
    return await new Promise<CrossAppTransfer[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      const matched: CrossAppTransfer[] = [];
      req.onsuccess = () => {
        const list = (req.result || []) as CrossAppTransfer[];
        for (const item of list) {
          if (item.to === app && !item.targeted && item.createdAt >= cutoff) {
            matched.push(item);
            store.delete(item.id);
          } else if (!item.createdAt || item.createdAt < cutoff) {
            store.delete(item.id);
          }
        }
      };
      tx.oncomplete = () => {
        matched.sort((a, b) => a.createdAt - b.createdAt);
        resolve(matched);
      };
      tx.onerror = () => resolve([]);
    });
  } finally {
    db.close();
  }
}

export function subscribeCrossAppBridge(
  app: BridgeAppId,
  onTransfer: (transfer: CrossAppTransfer) => void
): () => void {
  const handled = new Set<string>();
  const dispatch = (t: CrossAppTransfer | null) => {
    if (!t || handled.has(t.id)) return;
    handled.add(t.id);
    onTransfer(t);
  };

  const checkPending = async () => {
    try {
      const params = new URLSearchParams(window.location.search);
      const bridgeId = params.get('bridge_id');
      if (bridgeId) {
        params.delete('bridge_id');
        const nextSearch = params.toString();
        const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        try {
          window.history.replaceState({}, document.title, cleanUrl);
        } catch {
          // ignore
        }
        const byId = await consumeCrossAppTransferById(bridgeId, app);
        dispatch(byId);
      }
      const pending = await consumePendingTransfersFor(app);
      for (const t of pending) dispatch(t);
    } catch {
      // ignore IndexedDB errors
    }
  };

  void checkPending();

  let ch: BroadcastChannel | null = null;
  try {
    if ('BroadcastChannel' in window) {
      ch = new BroadcastChannel(CHANNEL_NAME);
      ch.onmessage = (ev) => {
        const data = ev.data as { type?: string; id?: string; to?: BridgeAppId } | null;
        if (data?.type === 'transfer' && data.to === app && data.id) {
          void consumeCrossAppTransferById(data.id, app).then(dispatch);
        }
      };
    }
  } catch {
    // ignore
  }

  const onParentMessage = (ev: MessageEvent) => {
    if (ev.origin !== window.location.origin) return;
    const data = ev.data as { type?: string; id?: string; to?: BridgeAppId } | null;
    if (data?.type === 'pinora-mps-bridge-parent' && data.to === app && data.id) {
      void consumeCrossAppTransferById(data.id, app).then(dispatch);
    }
  };

  const onFocus = () => {
    void checkPending();
  };
  const onVis = () => {
    if (document.visibilityState === 'visible') void checkPending();
  };

  window.addEventListener('message', onParentMessage);
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVis);

  return () => {
    ch?.close();
    window.removeEventListener('message', onParentMessage);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVis);
  };
}
