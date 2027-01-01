import Dexie, { type Table } from 'dexie';
import type { PackingRecord, ScanRecord } from '../types/models.ts';

class QuetDonDatabase extends Dexie {
  scanRecords!: Table<ScanRecord, number>;
  packingRecords!: Table<PackingRecord, number>;

  constructor() {
    super('QuetDonPWADB');
    this.version(1).stores({
      scanRecords: '++id, serverId, code, mode, createdAt, synced, videoBlobId',
      packingRecords: '++id, serverId, orderCode, packerName, packedAt, synced',
      videoBlobs: 'id, createdAt',
    });
    // Version 2: clips are stored exclusively on the server; drop legacy local videoBlobs store
    this.version(2).stores({
      scanRecords: '++id, serverId, code, mode, createdAt, synced',
      packingRecords: '++id, serverId, orderCode, packerName, packedAt, synced',
      videoBlobs: null,
    });
  }
}

export const db = new QuetDonDatabase();

const DEXIE_OWNER_KEY = 'qd_dexie_owner_id';

/** Clear all cached user records (used on logout, 401, or user switch). */
export async function clearLocalUserData(): Promise<void> {
  await Promise.all([
    db.scanRecords.clear(),
    db.packingRecords.clear(),
  ]);
  try {
    localStorage.removeItem(DEXIE_OWNER_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/** Ensure Dexie local cache belongs strictly to the currently authenticated user ID. */
export async function ensureDexieOwner(userId: number): Promise<void> {
  let prevOwner: string | null = null;
  try {
    prevOwner = localStorage.getItem(DEXIE_OWNER_KEY);
  } catch {
    prevOwner = null;
  }
  const target = String(userId);
  if (prevOwner !== target) {
    await Promise.all([
      db.scanRecords.clear(),
      db.packingRecords.clear(),
    ]);
    try {
      localStorage.setItem(DEXIE_OWNER_KEY, target);
    } catch {
      // Ignore storage access errors
    }
  }
}

export async function getStorageEstimate(): Promise<{ usageBytes: number; quotaBytes: number }> {
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
      };
    } catch {
      return { usageBytes: 0, quotaBytes: 0 };
    }
  }
  return { usageBytes: 0, quotaBytes: 0 };
}
