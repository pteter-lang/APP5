/* ===== IndexedDB 本地自动保存数据库 ===== */
const DB_NAME = 'WangZhiliCuotiDB';
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('questions')) {
        const qStore = db.createObjectStore('questions', { keyPath: 'id' });
        qStore.createIndex('subject', 'subject', { unique: false });
        qStore.createIndex('nextReviewAt', 'nextReviewAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('events')) {
        const eStore = db.createObjectStore('events', { keyPath: 'id' });
        eStore.createIndex('date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

async function txStore(storeName, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(storeName, mode).objectStore(storeName);
}

export async function getAll(storeName) {
  const store = await txStore(storeName, 'readonly');
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function putItem(storeName, item) {
  const store = await txStore(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.put(item);
    req.onsuccess = () => resolve(item);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteItem(storeName, id) {
  const store = await txStore(storeName, 'readwrite');
  return new Promise((resolve, reject) => {
    const req = store.delete(id);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

export async function getMeta(key, fallback = null) {
  const store = await txStore('meta', 'readonly');
  return new Promise((resolve) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
    req.onerror = () => resolve(fallback);
  });
}

export async function setMeta(key, value) {
  return putItem('meta', { key, value });
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function seedIfEmpty() {
  // 清理旧版本遗留的示例错题，确保初始没有任何示例错题
  const existingQuestions = await getAll('questions');
  for (const q of existingQuestions) {
    if (q.isSample) await deleteItem('questions', q.id);
  }
  const existingEvents = await getAll('events');
  for (const ev of existingEvents) {
    if (ev.source === '示例日历') await deleteItem('events', ev.id);
  }

  const initialized = await getMeta('seeded', false);
  if (initialized) return;

  await setMeta('settings', {
    studentName: '王智立',
    reminderEnabled: true,
    reminderTime: '19:30',
    dailyGoal: 5,
    streakDays: 0,
    lastReviewDate: ''
  });
  await setMeta('seeded', true);
}
