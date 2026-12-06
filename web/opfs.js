/**
 * Persistent storage manager for imported PSP games and Memory Stick files.
 * Uses Origin Private File System (OPFS) when available, with IndexedDB fallback.
 */

const DB_NAME = 'ppsspp-wasm-storage';
const DB_VERSION = 1;
const STORE_FILES = 'files';

const OPFS_ROOT = 'ppsspp-wasm';
const GAMES_SUBDIR = 'games';
const MEMSTICK_SUBDIR = 'memstick';

let opfsSupportedCache = null;

async function hasOPFS() {
  if (opfsSupportedCache !== null) return opfsSupportedCache;
  try {
    if (!navigator.storage?.getDirectory) {
      opfsSupportedCache = false;
      return false;
    }
    const root = await navigator.storage.getDirectory();
    await root.getDirectoryHandle(OPFS_ROOT, { create: true });
    opfsSupportedCache = true;
    return true;
  } catch {
    opfsSupportedCache = false;
    return false;
  }
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'path' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key, blobOrBytes, meta = {}) {
  const db = await openDB();
  const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes]);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).put({
      path: key,
      blob,
      size: blob.size,
      modified: Date.now(),
      ...meta,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const req = tx.objectStore(STORE_FILES).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    tx.objectStore(STORE_FILES).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbListPrefix(prefix) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const store = tx.objectStore(STORE_FILES);
    const items = [];
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(items);
        return;
      }
      const val = cursor.value;
      if (typeof val.path === 'string' && val.path.startsWith(prefix)) {
        items.push({
          relPath: val.path.slice(prefix.length),
          size: val.size ?? val.blob?.size ?? 0,
          modified: val.modified ?? 0,
        });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

function sanitizeRelPath(relPath) {
  return String(relPath)
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

async function getOpfsSubdir(subdir, create = true) {
  const root = await navigator.storage.getDirectory();
  const appDir = await root.getDirectoryHandle(OPFS_ROOT, { create });
  const parts = sanitizeRelPath(subdir).split('/').filter(Boolean);
  let cur = appDir;
  for (const part of parts) {
    cur = await cur.getDirectoryHandle(part, { create });
  }
  return cur;
}

async function opfsWriteStreamed(bucket, relPath, blobOrBytes, onProgress) {
  const clean = sanitizeRelPath(relPath);
  const parts = clean.split('/');
  const filename = parts.pop();
  const parent = await getOpfsSubdir([bucket, ...parts].join('/'), true);
  const handle = await parent.getFileHandle(filename, { create: true });
  const writable = await handle.createWritable();
  try {
    if (blobOrBytes instanceof Blob) {
      const total = blobOrBytes.size;
      const chunkSize = 4 * 1024 * 1024;
      let offset = 0;
      while (offset < total) {
        const end = Math.min(offset + chunkSize, total);
        const buf = await blobOrBytes.slice(offset, end).arrayBuffer();
        await writable.write(new Uint8Array(buf));
        offset = end;
        onProgress?.(offset, total);
      }
      if (total === 0) onProgress?.(0, 0);
    } else {
      const view = blobOrBytes instanceof Uint8Array ? blobOrBytes : new Uint8Array(blobOrBytes);
      await writable.write(view);
      onProgress?.(view.byteLength, view.byteLength);
    }
  } finally {
    await writable.close();
  }
}

async function opfsGetFileHandle(bucket, relPath) {
  const clean = sanitizeRelPath(relPath);
  const parts = clean.split('/');
  const filename = parts.pop();
  const parent = await getOpfsSubdir([bucket, ...parts].join('/'), false);
  return await parent.getFileHandle(filename, { create: false });
}

async function opfsDeleteFile(bucket, relPath) {
  const clean = sanitizeRelPath(relPath);
  const parts = clean.split('/');
  const filename = parts.pop();
  const parent = await getOpfsSubdir([bucket, ...parts].join('/'), false);
  await parent.removeEntry(filename, { recursive: true });
}

async function opfsListRecursive(dirHandle, prefix = '') {
  const results = [];
  for await (const [name, handle] of dirHandle.entries()) {
    const relPath = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'file') {
      const file = await handle.getFile();
      results.push({ relPath, size: file.size, modified: file.lastModified });
    } else if (handle.kind === 'directory') {
      const nested = await opfsListRecursive(handle, relPath);
      results.push(...nested);
    }
  }
  return results;
}

export async function getStorageMode() {
  return (await hasOPFS()) ? 'OPFS' : 'IndexedDB';
}

export async function saveBucketFile(bucket, relPath, blobOrBytes, onProgress) {
  const clean = sanitizeRelPath(relPath);
  if (!clean) throw new Error('Invalid file path');
  if (await hasOPFS()) {
    await opfsWriteStreamed(bucket, clean, blobOrBytes, onProgress);
  } else {
    if (blobOrBytes instanceof Blob) {
      onProgress?.(0, blobOrBytes.size);
      await idbPut(`${bucket}/${clean}`, blobOrBytes);
      onProgress?.(blobOrBytes.size, blobOrBytes.size);
    } else {
      const view = blobOrBytes instanceof Uint8Array ? blobOrBytes : new Uint8Array(blobOrBytes);
      await idbPut(`${bucket}/${clean}`, view);
      onProgress?.(view.byteLength, view.byteLength);
    }
  }
  return clean;
}

export async function listBucketFiles(bucket) {
  if (await hasOPFS()) {
    try {
      const dir = await getOpfsSubdir(bucket, true);
      const list = await opfsListRecursive(dir);
      return list.toSorted((a, b) => a.relPath.localeCompare(b.relPath));
    } catch {
      return [];
    }
  }
  const list = await idbListPrefix(`${bucket}/`);
  return list.toSorted((a, b) => a.relPath.localeCompare(b.relPath));
}

export async function getBucketFileBlob(bucket, relPath) {
  const clean = sanitizeRelPath(relPath);
  if (await hasOPFS()) {
    const fh = await opfsGetFileHandle(bucket, clean);
    return await fh.getFile();
  }
  const rec = await idbGet(`${bucket}/${clean}`);
  return rec?.blob || null;
}

export async function deleteBucketFile(bucket, relPath) {
  const clean = sanitizeRelPath(relPath);
  if (await hasOPFS()) {
    await opfsDeleteFile(bucket, clean);
  } else {
    await idbDelete(`${bucket}/${clean}`);
  }
}

export async function deleteBucketPrefix(bucket, relPrefix) {
  const clean = sanitizeRelPath(relPrefix);
  if (!clean) return;
  if (await hasOPFS()) {
    try {
      await opfsDeleteFile(bucket, clean);
    } catch {}
    return;
  }
  const items = await idbListPrefix(`${bucket}/${clean}`);
  for (const item of items) {
    await idbDelete(`${bucket}/${clean}${item.relPath}`);
  }
  await idbDelete(`${bucket}/${clean}`);
}

export function ensureFSDir(FS, dirPath) {
  const parts = dirPath.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur += '/' + part;
    try {
      FS.mkdir(cur);
    } catch {
      // Directory already exists
    }
  }
}

export async function streamBlobToEmscriptenFS(FS, blob, fsPath, onProgress) {
  const cleanDir = fsPath.slice(0, fsPath.lastIndexOf('/')) || '/';
  ensureFSDir(FS, cleanDir);
  try {
    FS.unlink(fsPath);
  } catch {}
  const stream = FS.open(fsPath, 'w+');
  const total = blob.size;
  const chunkSize = 4 * 1024 * 1024;
  let offset = 0;
  try {
    while (offset < total) {
      const end = Math.min(offset + chunkSize, total);
      const buf = await blob.slice(offset, end).arrayBuffer();
      const view = new Uint8Array(buf);
      FS.write(stream, view, 0, view.byteLength, offset);
      offset = end;
      onProgress?.(offset, total);
    }
    if (total === 0) onProgress?.(0, 0);
  } finally {
    FS.close(stream);
  }
}

export const BUCKETS = {
  GAMES: GAMES_SUBDIR,
  MEMSTICK: MEMSTICK_SUBDIR,
};
