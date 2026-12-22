// Firebase Cloud Archive + Local IndexedDB Hybrid Sync for مطبعة طارق أبوهمام (matbaamaker)
// يحفظ جميع مشروعات العملاء القديمة سحابياً في Firestore + Storage مع مزامنة فورية بين الأجهزة،
// ويحتفظ بنسخة محلية سريعة في IndexedDB حتى يعمل بسلاسة حتى في حالة ضعف الإنترنت.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-analytics.js';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  orderBy,
  limit,
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';
import {
  getStorage,
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-storage.js';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAwccddZfEaSf0iV0aTcZEwfn2Np7HWaLY',
  authDomain: 'matbaamaker.firebaseapp.com',
  projectId: 'matbaamaker',
  storageBucket: 'matbaamaker.firebasestorage.app',
  messagingSenderId: '111510800070',
  appId: '1:111510800070:web:d061a401939d2cbb2079c7',
  measurementId: 'G-21H1DYGZCP',
};

const COLLECTION_NAME = 'projects';
const IDB_NAME = 'tarek_abohammam_projects_db';
const IDB_STORE = 'projects';

let app = null;
let db = null;
let storage = null;
let storageDisabled = (() => {
  try { return sessionStorage.getItem('matbaamaker_storage_disabled') === '1'; } catch { return false; }
})();

try {
  app = initializeApp(FIREBASE_CONFIG);
  db = getFirestore(app);
  storage = getStorage(app);
  if (storage) {
    storage.maxUploadRetryTime = 3500;
    storage.maxOperationRetryTime = 3500;
  }
  isAnalyticsSupported()
    .then((ok) => { if (ok) getAnalytics(app); })
    .catch(() => {});
} catch (err) {
  console.warn('Firebase init warning:', err);
}

// =========================================================================
// Local IndexedDB Layer (Instant 0ms load + Offline resilience)
// =========================================================================
function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadLocalProjects() {
  try {
    const idb = await openIDB();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveLocalProject(project) {
  try {
    const idb = await openIDB();
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(project);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

export async function deleteLocalProject(id) {
  try {
    const idb = await openIDB();
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

// =========================================================================
// Image Compression & Firebase Storage Upload Helpers
// =========================================================================
async function compressDataUrl(src, maxDim = 1100, quality = 0.78) {
  if (!src || !src.startsWith('data:image/')) return src;
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.max(16, Math.round(im.width * scale));
        c.height = Math.max(16, Math.round(im.height * scale));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(im, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      } catch {
        resolve(src);
      }
    };
    im.onerror = () => resolve(src);
    im.src = src;
  });
}

async function dataUrlToBlob(dataUrl) {
  const resp = await fetch(dataUrl);
  return await resp.blob();
}

function disableStorageForSession() {
  storageDisabled = true;
  try { sessionStorage.setItem('matbaamaker_storage_disabled', '1'); } catch {}
}

async function persistImageForCloud(projectId, src, slotKey) {
  if (!src) return '';
  // Already an external / Firebase Storage URL
  if (!src.startsWith('data:image/')) return src;

  // 1) Try Firebase Storage with strict 4s fail-fast timeout so a missing/unconfigured bucket never hangs saves
  if (storage && !storageDisabled) {
    try {
      const compressedForUpload = await compressDataUrl(src, 2200, 0.9);
      const blob = await dataUrlToBlob(compressedForUpload);
      const path = `projects/${projectId}/${slotKey}.jpg`;
      const ref = storageRef(storage, path);
      const url = await Promise.race([
        (async () => {
          await uploadBytes(ref, blob, { contentType: 'image/jpeg' });
          return await getDownloadURL(ref);
        })(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('storage-timeout')), 4000)),
      ]);
      if (url) return url;
    } catch {
      disableStorageForSession();
    }
  }

  // 2) Graceful fallback: compact JPEG preview inside Firestore (safe under 1MB document limit)
  return await compressDataUrl(src, 960, 0.72);
}

function getLatestThumbnailSource(project) {
  const msgs = project.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].images?.length) return msgs[i].images[0];
  }
  return '';
}

function extractProductMeta(project) {
  const msgs = project.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].product || msgs[i].spec) {
      return {
        product: msgs[i].product || project.product || 'sign',
        spec: msgs[i].spec || project.spec || null,
      };
    }
  }
  return { product: project.product || 'sign', spec: project.spec || null };
}

function trimCloudDocUnderLimit(cloudDoc) {
  // Firestore hard limit is 1,048,576 bytes; stay safely below 820,000 bytes
  const jsonLen = (obj) => new TextEncoder().encode(JSON.stringify(obj)).length;
  if (jsonLen(cloudDoc) <= 820_000) return cloudDoc;

  // Strip older inline data-URL images first (keep external URLs and the most recent image)
  const clone = structuredClone(cloudDoc);
  let keptNewest = false;
  for (let i = clone.messages.length - 1; i >= 0; i--) {
    const m = clone.messages[i];
    if (Array.isArray(m.attachments)) {
      m.attachments = m.attachments.filter((a) => !String(a).startsWith('data:'));
    }
    if (Array.isArray(m.images)) {
      m.images = m.images.filter((img) => {
        if (!String(img).startsWith('data:')) return true;
        if (!keptNewest) { keptNewest = true; return true; }
        return false;
      });
    }
  }
  return clone;
}

// =========================================================================
// Public Cloud + Local Project Archive API
// =========================================================================
async function probeFirestoreHealth() {
  if (!navigator.onLine) {
    return { ok: false, state: 'offline', label: 'وضع محلي (بدون إنترنت)', code: 'offline' };
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_CONFIG.projectId)}/databases/(default)/documents/${encodeURIComponent(COLLECTION_NAME)}?pageSize=1&key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (r.ok) return { ok: true, state: 'synced', label: 'متصل بـ Firebase' };
    const j = await r.json().catch(() => null);
    const msg = String(j?.error?.message || '').toLowerCase();
    const reason = String(j?.error?.details?.[0]?.reason || '').toUpperCase();
    if (r.status === 404 || msg.includes('does not exist') || reason === 'ACCESS_DENIED' || msg.includes('permission denied on the service') || msg.includes('has not been used') || msg.includes('disabled')) {
      return {
        ok: false,
        state: 'rules-needed',
        label: '⚠ يلزم إنشاء وتفعيل Firestore في Firebase',
        code: 'firestore-not-enabled',
      };
    }
    if (r.status === 403 || msg.includes('insufficient permissions') || msg.includes('permission_denied')) {
      return {
        ok: false,
        state: 'rules-needed',
        label: '⚠ يلزم تفعيل قواعد Firestore',
        code: 'permission-denied',
      };
    }
    return { ok: false, state: 'offline', label: `تعذر الاتصال بـ Firebase (${r.status})`, code: String(r.status) };
  } catch {
    return { ok: false, state: 'offline', label: 'حفظ محلي نشط (تعذر الوصول لـ Firebase)', code: 'network' };
  }
}

let cloudWritableConfirmed = null; // null = unknown, true = confirmed server ok, false = server blocked/not created

function classifyFirebaseError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('permission denied on the service') || msg.includes('access_denied') || code.includes('not-found') || msg.includes('database (default) does not exist')) {
    return { state: 'rules-needed', label: '⚠ يلزم إنشاء وتفعيل Firestore في Firebase', code: 'firestore-not-enabled' };
  }
  if (code.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
    return { state: 'rules-needed', label: '⚠ يلزم تفعيل قواعد Firestore', code: 'permission-denied' };
  }
  if (code.includes('unavailable') || msg.includes('offline') || !navigator.onLine) {
    return { state: 'offline', label: 'وضع محلي (بدون إنترنت)', code: 'offline' };
  }
  return { state: 'offline', label: 'حفظ محلي فقط (تعذر المزامنة السحابية)', code: code || 'unknown' };
}

async function ensureDocUnderLimit(cloudDoc) {
  let docObj = trimCloudDocUnderLimit(cloudDoc);
  const jsonLen = (obj) => new TextEncoder().encode(JSON.stringify(obj)).length;
  if (jsonLen(docObj) <= 820_000) return docObj;

  // Aggressive pass: recompress any remaining inline data URL image to compact preview under 760KB
  const clone = structuredClone(docObj);
  if (clone.thumbnail && String(clone.thumbnail).startsWith('data:')) {
    clone.thumbnail = await compressDataUrl(clone.thumbnail, 240, 0.6);
  }
  for (const m of clone.messages || []) {
    if (Array.isArray(m.images)) {
      for (let k = 0; k < m.images.length; k++) {
        if (String(m.images[k]).startsWith('data:')) {
          m.images[k] = await compressDataUrl(m.images[k], 720, 0.62);
        }
      }
    }
  }
  return clone;
}

export async function saveProjectToCloudAndLocal(project, onStatus) {
  const { product, spec } = extractProductMeta(project);
  const latestThumbSrc = getLatestThumbnailSource(project);
  const thumbDataUrl = latestThumbSrc ? await compressDataUrl(latestThumbSrc, 320, 0.72) : (project.thumbnail || '');

  const localRecord = {
    ...project,
    product,
    spec,
    thumbnail: thumbDataUrl,
    createdAt: project.createdAt || Date.now(),
    updatedAt: project.updatedAt || Date.now(),
    synced: false,
  };

  // Always persist locally immediately so user never waits or loses work
  await saveLocalProject(localRecord);

  if (!db) {
    onStatus?.({ state: 'offline', label: 'حفظ محلي فقط' });
    return localRecord;
  }

  // Verify Firestore is actually enabled & writable on Google servers (never lie with local pending writes!)
  if (cloudWritableConfirmed !== true) {
    const health = await probeFirestoreHealth();
    cloudWritableConfirmed = health.ok;
    if (!health.ok) {
      onStatus?.(health);
      return localRecord;
    }
  }

  onStatus?.({ state: 'syncing', label: 'جاري الحفظ في قاعدة البيانات…' });
  try {
    const cloudMessages = [];
    for (let i = 0; i < (localRecord.messages || []).length; i++) {
      const m = localRecord.messages[i];
      if (m.loading) continue;
      const cleanMsg = {
        role: m.role,
        text: m.text || '',
        product: m.product || product,
        spec: m.spec || spec || null,
        isEdit: Boolean(m.isEdit),
        model: m.model || '',
        error: m.error || '',
      };
      if (Array.isArray(m.images) && m.images.length) {
        cleanMsg.images = [];
        for (let j = 0; j < m.images.length; j++) {
          const cloudImg = await persistImageForCloud(localRecord.id, m.images[j], `m${i}-i${j}`);
          if (cloudImg) cleanMsg.images.push(cloudImg);
        }
      }
      if (Array.isArray(m.attachments) && m.attachments.length) {
        cleanMsg.attachments = [];
        for (let j = 0; j < m.attachments.length; j++) {
          const cloudAtt = await persistImageForCloud(localRecord.id, m.attachments[j], `m${i}-a${j}`);
          if (cloudAtt) cleanMsg.attachments.push(cloudAtt);
        }
      }
      cloudMessages.push(cleanMsg);
    }

    const cloudThumb = latestThumbSrc
      ? (cloudMessages.slice().reverse().find((x) => x.images?.length)?.images?.[0] || thumbDataUrl)
      : '';

    const rawCloudDoc = {
      id: localRecord.id,
      title: localRecord.title || 'مشروع جديد',
      product,
      spec: spec || null,
      thumbnail: cloudThumb.startsWith('http') ? cloudThumb : thumbDataUrl,
      createdAt: localRecord.createdAt,
      updatedAt: localRecord.updatedAt,
      messages: cloudMessages,
    };

    const safeCloudDoc = await ensureDocUnderLimit(rawCloudDoc);
    await Promise.race([
      setDoc(doc(db, COLLECTION_NAME, localRecord.id), safeCloudDoc, { merge: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('firestore-write-timeout')), 10000)),
    ]);

    const syncedRecord = { ...localRecord, synced: true };
    await saveLocalProject(syncedRecord);
    onStatus?.({ state: 'synced', label: 'متصل بـ Firebase • محفوظ سحابياً' });
    return syncedRecord;
  } catch (err) {
    console.warn('Firestore save error:', err);
    cloudWritableConfirmed = false;
    onStatus?.(classifyFirebaseError(err));
    return localRecord;
  }
}

export async function syncAllLocalToCloud(onStatus) {
  const health = await probeFirestoreHealth();
  cloudWritableConfirmed = health.ok;
  if (!health.ok) {
    onStatus?.(health);
    return { ok: false, uploaded: 0, status: health };
  }
  const local = await loadLocalProjects();
  const unsynced = local.filter((p) => !p.synced);
  let uploaded = 0;
  for (const proj of unsynced) {
    const res = await saveProjectToCloudAndLocal(proj, onStatus);
    if (res.synced) uploaded++;
  }
  return { ok: true, uploaded, total: local.length };
}

export async function renameProjectEverywhere(project, newTitle, onStatus) {
  const updated = { ...project, title: newTitle, updatedAt: Date.now() };
  await saveLocalProject(updated);
  if (db && cloudWritableConfirmed !== false) {
    try {
      await Promise.race([
        setDoc(doc(db, COLLECTION_NAME, project.id), {
          title: newTitle,
          updatedAt: updated.updatedAt,
        }, { merge: true }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('firestore-write-timeout')), 8000)),
      ]);
      updated.synced = true;
      await saveLocalProject(updated);
      onStatus?.({ state: 'synced', label: 'متصل بـ Firebase • تم تحديث الاسم' });
    } catch (err) {
      onStatus?.(classifyFirebaseError(err));
    }
  }
  return updated;
}

export async function deleteProjectEverywhere(projectId, onStatus) {
  await deleteLocalProject(projectId);
  if (db && cloudWritableConfirmed !== false) {
    try {
      await Promise.race([
        deleteDoc(doc(db, COLLECTION_NAME, projectId)),
        new Promise((_, reject) => setTimeout(() => reject(new Error('firestore-delete-timeout')), 8000)),
      ]);
      onStatus?.({ state: 'synced', label: 'متصل بـ Firebase • السحابة مفعّلة' });
    } catch (err) {
      onStatus?.(classifyFirebaseError(err));
    }
  }
}

function mergeProjects(localList, cloudList) {
  const map = new Map();
  for (const item of localList) {
    map.set(item.id, item);
  }
  for (const cloudItem of cloudList) {
    const existing = map.get(cloudItem.id);
    if (!existing || (cloudItem.updatedAt || 0) >= (existing.updatedAt || 0)) {
      const merged = { ...cloudItem, synced: true };
      if (existing && (!merged.messages?.length) && existing.messages?.length) {
        merged.messages = existing.messages;
      }
      map.set(cloudItem.id, merged);
    }
  }
  return [...map.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function subscribeProjectsArchive(onProjectsUpdate, onStatus) {
  let unsubscribe = () => {};
  let stopped = false;

  // 1) Immediately paint local cache so user sees local work in 0ms
  loadLocalProjects().then((local) => {
    if (!stopped) onProjectsUpdate(local);
  });

  if (!db) {
    onStatus?.({ state: 'offline', label: 'حفظ محلي فقط' });
    return () => { stopped = true; };
  }

  onStatus?.({ state: 'syncing', label: 'جاري التحقق من قاعدة بيانات Firebase…' });

  // 2) Verify REAL server health first so we NEVER show a fake green dot from empty local cache!
  probeFirestoreHealth().then(async (health) => {
    if (stopped) return;
    cloudWritableConfirmed = health.ok;
    if (!health.ok) {
      onStatus?.(health);
      return;
    }

    // Firestore server IS truly alive! Subscribe to live server updates
    const q = query(collection(db, COLLECTION_NAME), orderBy('updatedAt', 'desc'), limit(120));
    unsubscribe = onSnapshot(
      q,
      { includeMetadataChanges: true },
      async (snap) => {
        if (stopped) return;
        // Ignore pure local-cache / pending-write events for cloud status truth
        const isServerConfirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
        const cloudItems = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (d && d.id) cloudItems.push({ ...d, synced: isServerConfirmed });
        });

        const localNow = await loadLocalProjects();
        const merged = mergeProjects(localNow, cloudItems);

        if (isServerConfirmed) {
          for (const item of cloudItems) {
            await saveLocalProject({ ...item, synced: true });
          }
          onStatus?.({
            state: 'synced',
            label: `متصل بـ Firebase (${cloudItems.length} مشروع محفوظ)`,
          });
        }
        onProjectsUpdate(merged);
      },
      (err) => {
        console.warn('Firestore snapshot error:', err);
        cloudWritableConfirmed = false;
        onStatus?.(classifyFirebaseError(err));
      }
    );

    // Auto-push any unsynced local projects from previous sessions up to Firestore!
    syncAllLocalToCloud(onStatus).catch(() => {});
  });

  return () => {
    stopped = true;
    try { unsubscribe(); } catch {}
  };
}

export async function forceRefreshFromCloud(onStatus) {
  if (!db) {
    onStatus?.({ state: 'offline', label: 'حفظ محلي فقط' });
    return await loadLocalProjects();
  }
  onStatus?.({ state: 'syncing', label: 'جاري التحقق وتحديث المشروعات من السحابة…' });
  const health = await probeFirestoreHealth();
  cloudWritableConfirmed = health.ok;
  if (!health.ok) {
    onStatus?.(health);
    return await loadLocalProjects();
  }
  try {
    // Push any local-only projects first, then fetch authoritative server list!
    await syncAllLocalToCloud(onStatus);
    const q = query(collection(db, COLLECTION_NAME), orderBy('updatedAt', 'desc'), limit(120));
    const snap = await Promise.race([
      getDocsFromServer(q),
      new Promise((_, reject) => setTimeout(() => reject(new Error('firestore-read-timeout')), 10000)),
    ]);
    const cloudItems = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d && d.id) cloudItems.push({ ...d, synced: true });
    });
    const localNow = await loadLocalProjects();
    const merged = mergeProjects(localNow, cloudItems);
    for (const item of cloudItems) await saveLocalProject(item);
    onStatus?.({ state: 'synced', label: `متصل بـ Firebase (${cloudItems.length} مشروع محفوظ)` });
    return merged;
  } catch (err) {
    cloudWritableConfirmed = false;
    onStatus?.(classifyFirebaseError(err));
    return await loadLocalProjects();
  }
}
