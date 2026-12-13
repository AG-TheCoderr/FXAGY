import { MediaPoolAsset, MixerProjectState } from '../dsp/mixerMath';

const VAULT_DB_NAME = 'fxagy_studio_vault_v1';
const VAULT_DB_VERSION = 1;
const STORE_ASSETS = 'media_assets';
const STORE_DRAFTS = 'studio_drafts';
const ACTIVE_DRAFT_KEY = 'active_unsaved_draft';

export interface PersistedHistorySnapshot {
  id: string;
  label: string;
  timestamp: string;
  durationSec: number;
  samples: Float32Array;
}

export interface ActiveTapeDraft {
  clipName: string;
  sampleRate: number;
  regionInRatio: number;
  regionOutRatio: number;
  samples: Float32Array;
  originalSamples: Float32Array | null;
  historyEntries: PersistedHistorySnapshot[];
  historyIndex: number;
}

export interface StudioDraftRecord {
  key: string;
  version: 1;
  savedAt: number;
  hasUnsavedChanges: boolean;
  activeTape: ActiveTapeDraft | null;
  mixerProject: MixerProjectState;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveMediaAssetToVault(asset: MediaPoolAsset): Promise<boolean> {
  if (!hasIndexedDb()) return false;
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      tx.objectStore(STORE_ASSETS).put(asset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function deleteMediaAssetFromVault(assetId: string): Promise<boolean> {
  if (!hasIndexedDb()) return false;
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      tx.objectStore(STORE_ASSETS).delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadAllMediaAssetsFromVault(): Promise<MediaPoolAsset[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openVaultDb();
    const list = await new Promise<MediaPoolAsset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_ASSETS).getAll();
      req.onsuccess = () => resolve((req.result as MediaPoolAsset[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list.filter(
      (a) => a && typeof a.id === 'string' && a.left instanceof Float32Array && a.left.length > 0
    );
  } catch {
    return [];
  }
}

export async function saveStudioDraftToVault(
  draft: Omit<StudioDraftRecord, 'key' | 'version' | 'savedAt'>
): Promise<boolean> {
  if (!hasIndexedDb()) return false;
  try {
    const db = await openVaultDb();
    // Bound persisted history snapshots to last 10 to keep IndexedDB nimble
    const boundedTape: ActiveTapeDraft | null = draft.activeTape
      ? {
          ...draft.activeTape,
          historyEntries: draft.activeTape.historyEntries.slice(-10),
          historyIndex: Math.min(
            draft.activeTape.historyIndex,
            Math.max(0, draft.activeTape.historyEntries.slice(-10).length - 1)
          ),
        }
      : null;

    const record: StudioDraftRecord = {
      key: ACTIVE_DRAFT_KEY,
      version: 1,
      savedAt: Date.now(),
      hasUnsavedChanges: draft.hasUnsavedChanges,
      activeTape: boundedTape,
      mixerProject: draft.mixerProject,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadStudioDraftFromVault(): Promise<StudioDraftRecord | null> {
  if (!hasIndexedDb()) return null;
  try {
    const db = await openVaultDb();
    const rec = await new Promise<StudioDraftRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_DRAFTS).get(ACTIVE_DRAFT_KEY);
      req.onsuccess = () => resolve((req.result as StudioDraftRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rec;
  } catch {
    return null;
  }
}

export async function clearStudioVault(): Promise<boolean> {
  if (!hasIndexedDb()) return false;
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_ASSETS, STORE_DRAFTS], 'readwrite');
      tx.objectStore(STORE_ASSETS).clear();
      tx.objectStore(STORE_DRAFTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes approximate PCM footprint in MB across media pool and active draft.
 */
export function computeVaultFootprintMB(
  assets: MediaPoolAsset[],
  tapeSamples: Float32Array | null,
  historyCount: number
): string {
  let bytes = 0;
  for (const a of assets) {
    bytes += (a.left.byteLength + a.right.byteLength + a.mono.byteLength);
  }
  if (tapeSamples) {
    bytes += tapeSamples.byteLength * Math.max(1, Math.min(10, historyCount));
  }
  const mb = bytes / (1024 * 1024);
  return mb < 0.1 && bytes > 0 ? '<0.1 MB' : `${mb.toFixed(1)} MB`;
}

/**
 * Reliable cross-browser Blob download (delayed revokeObjectURL prevents Safari/iOS/PWA download aborts).
 */
export function triggerReliableBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 15000);
}
