import { IDB_NAME, IDB_STORE } from '../config.js';

const IDEAL_STILLS_STORE = 'ideal_stills';
const RECORDINGS_STORE = 'recordings';
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(IDEAL_STILLS_STORE)) {
        db.createObjectStore(IDEAL_STILLS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
        db.createObjectStore(RECORDINGS_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

export async function getCachedFrames(sessionId) {
  if (!sessionId) return null;
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(sessionId);
      req.onsuccess = () => {
        const rec = req.result;
        resolve(rec && Array.isArray(rec.frames) && rec.frames.length ? rec.frames : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function setCachedFrames(sessionId, frames) {
  if (!sessionId || !Array.isArray(frames) || !frames.length) return;
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ id: sessionId, frames, cachedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

export async function getAllIdealStills() {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDEAL_STILLS_STORE, 'readonly');
      const req = tx.objectStore(IDEAL_STILLS_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        list.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function putIdealStill(still) {
  if (!still || !still.id) return;
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDEAL_STILLS_STORE, 'readwrite');
      tx.objectStore(IDEAL_STILLS_STORE).put(still);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

export async function deleteIdealStill(id) {
  if (!id) return;
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDEAL_STILLS_STORE, 'readwrite');
      tx.objectStore(IDEAL_STILLS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

export async function getLocalRecordingBlob(id) {
  if (!id) return null;
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(RECORDINGS_STORE, 'readonly');
      const req = tx.objectStore(RECORDINGS_STORE).get(id);
      req.onsuccess = () => {
        const rec = req.result;
        resolve(rec && rec.blob instanceof Blob ? rec.blob : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function putLocalRecordingBlob(id, blob, meta = {}) {
  if (!id || !(blob instanceof Blob)) return false;
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(RECORDINGS_STORE, 'readwrite');
      tx.objectStore(RECORDINGS_STORE).put({
        id,
        blob,
        mimeType: blob.type || '',
        savedAt: Date.now(),
        ...meta
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

export async function deleteLocalRecordingBlob(id) {
  if (!id) return;
  try {
    const db = await openDb();
    await new Promise((resolve) => {
      const tx = db.transaction(RECORDINGS_STORE, 'readwrite');
      tx.objectStore(RECORDINGS_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}
