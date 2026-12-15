// ============================================
// Capsule Infinity - Extension-Origin IndexedDB Vault
// Runs ONLY in chrome-extension:// origin (never in page origin).
// ============================================

const CapsuleVault = {
  DB_NAME: 'capsule_vault',
  DB_VERSION: 2,
  _db: null,

  open() {
    if (typeof location === 'undefined' || location.protocol !== 'chrome-extension:') {
      return Promise.reject(new Error('CapsuleVault can only run in chrome-extension: origin'));
    }
    if (this._db) return Promise.resolve(this._db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.DB_NAME, this.DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        let resStore;
        if (!db.objectStoreNames.contains('resources')) {
          resStore = db.createObjectStore('resources', { keyPath: 'hash' });
        } else {
          resStore = event.target.transaction.objectStore('resources');
        }
        if (!resStore.indexNames.contains('byNameSize')) {
          resStore.createIndex('byNameSize', ['name', 'size'], { unique: false });
        }
        if (!db.objectStoreNames.contains('chunks')) {
          const chunkStore = db.createObjectStore('chunks', { keyPath: ['hash', 'index'] });
          chunkStore.createIndex('byHash', 'hash', { unique: false });
        }
        if (!db.objectStoreNames.contains('digests')) {
          db.createObjectStore('digests', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('links')) {
          db.createObjectStore('links', { keyPath: 'capsuleId' });
        }
      };
      req.onsuccess = () => {
        this._db = req.result;
        this._db.onclose = () => { this._db = null; };
        resolve(this._db);
      };
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });
  },

  _reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
    });
  },

  _txComplete(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  },

  async putResource({ hash, name, type, origType, mime, size, blob, readable, kind, attachable, note, addedAt, tokens, parseStatus, pages, parseError, truncated, outline }) {
    if (!hash) throw new Error('putResource requires hash');
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readwrite');
    const store = tx.objectStore('resources');
    const existing = await this._reqToPromise(store.get(hash));
    if (!existing) {
      store.put({
        hash,
        name: name || 'unnamed',
        type: type || 'unsupported',
        ...(origType ? { origType } : {}),
        ...(kind ? { kind } : {}),
        ...(typeof attachable === 'boolean' ? { attachable } : {}),
        ...(typeof note === 'string' && note ? { note } : {}),
        mime: mime || '',
        size: size || (blob ? blob.size : 0) || 0,
        blob: blob || null,
        readable: !!readable,
        tokens: tokens || 0,
        ...(parseStatus ? { parseStatus } : {}),
        ...(typeof pages === 'number' ? { pages } : {}),
        ...(parseError ? { parseError } : {}),
        ...(typeof truncated === 'boolean' ? { truncated } : {}),
        ...(Array.isArray(outline) ? { outline } : {}),
        addedAt: addedAt || Date.now()
      });
    }
    await this._txComplete(tx);
    return !existing;
  },

  async updateResource(hash, patch) {
    if (!hash) throw new Error('updateResource requires hash');
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readwrite');
    const store = tx.objectStore('resources');
    const existing = await this._reqToPromise(store.get(hash));
    if (!existing) {
      await this._txComplete(tx);
      return false;
    }
    store.put({ ...existing, ...(patch && typeof patch === 'object' ? patch : {}), hash });
    await this._txComplete(tx);
    return true;
  },

  async getResource(hash) {
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readonly');
    const res = await this._reqToPromise(tx.objectStore('resources').get(hash));
    await this._txComplete(tx);
    return res || null;
  },

  async findByNameSize(name, size) {
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readonly');
    const idx = tx.objectStore('resources').index('byNameSize');
    const res = await this._reqToPromise(idx.get([name, size]));
    await this._txComplete(tx);
    if (!res) return null;
    const { blob: _omitted, ...meta } = res;
    return meta;
  },

  async findByName(name) {
    if (!name) return null;
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readonly');
    const store = tx.objectStore('resources');
    let match = null;
    let count = 0;
    await new Promise((resolve, reject) => {
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) { resolve(); return; }
        if (cursor.value && cursor.value.name === name) {
          count++;
          if (count > 1) { match = null; resolve(); return; }
          match = cursor.value;
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
    await this._txComplete(tx);
    if (count !== 1 || !match) return null;
    const { blob: _omitted, ...meta } = match;
    return meta;
  },

  async hasResource(hash) {
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readonly');
    const count = await this._reqToPromise(tx.objectStore('resources').count(hash));
    await this._txComplete(tx);
    return count > 0;
  },

  async putChunks(hash, chunks) {
    if (!hash) throw new Error('putChunks requires hash');
    const db = await this.open();
    const tx = db.transaction(['chunks'], 'readwrite');
    const store = tx.objectStore('chunks');
    const list = Array.isArray(chunks) ? chunks : [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      store.put({
        hash,
        index: typeof c.index === 'number' ? c.index : i,
        ...(typeof c.startLine === 'number' ? { startLine: c.startLine } : {}),
        ...(typeof c.endLine === 'number' ? { endLine: c.endLine } : {}),
        ...(typeof c.startPage === 'number' ? { startPage: c.startPage } : {}),
        ...(typeof c.endPage === 'number' ? { endPage: c.endPage } : {}),
        ref: c.ref,
        text: c.text
      });
    }
    await this._txComplete(tx);
    return list.length;
  },

  async getChunks(hash) {
    const db = await this.open();
    const tx = db.transaction(['chunks'], 'readonly');
    const idx = tx.objectStore('chunks').index('byHash');
    const rows = await this._reqToPromise(idx.getAll(hash));
    await this._txComplete(tx);
    return (rows || []).sort((a, b) => a.index - b.index);
  },

  async putDigest(key, { text, builtAt, meta }) {
    if (!key) throw new Error('putDigest requires key');
    const db = await this.open();
    const tx = db.transaction(['digests'], 'readwrite');
    tx.objectStore('digests').put({ key, text: text || '', builtAt: builtAt || Date.now(), meta: meta || {} });
    await this._txComplete(tx);
  },

  async getDigest(key) {
    const db = await this.open();
    const tx = db.transaction(['digests'], 'readonly');
    const res = await this._reqToPromise(tx.objectStore('digests').get(key));
    await this._txComplete(tx);
    return res || null;
  },

  async linkCapsule(capsuleId, hashes) {
    if (!capsuleId) throw new Error('linkCapsule requires capsuleId');
    const db = await this.open();
    const tx = db.transaction(['links'], 'readwrite');
    tx.objectStore('links').put({
      capsuleId,
      hashes: Array.from(new Set(Array.isArray(hashes) ? hashes : [])),
      linkedAt: Date.now()
    });
    await this._txComplete(tx);
  },

  async getLinks(capsuleId) {
    const db = await this.open();
    const tx = db.transaction(['links'], 'readonly');
    const res = await this._reqToPromise(tx.objectStore('links').get(capsuleId));
    await this._txComplete(tx);
    return res ? res.hashes : [];
  },

  async deleteResource(hash) {
    const db = await this.open();
    const tx = db.transaction(['resources', 'chunks'], 'readwrite');
    tx.objectStore('resources').delete(hash);
    const idx = tx.objectStore('chunks').index('byHash');
    await new Promise((resolve, reject) => {
      const cursorReq = idx.openKeyCursor(IDBKeyRange.only(hash));
      cursorReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          tx.objectStore('chunks').delete(cursor.primaryKey);
          cursor.continue();
        } else {
          resolve();
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
    await this._txComplete(tx);
  },

  async listResources() {
    const db = await this.open();
    const tx = db.transaction(['resources'], 'readonly');
    const rows = await this._reqToPromise(tx.objectStore('resources').getAll());
    await this._txComplete(tx);
    return (rows || [])
      .map((r) => ({
        hash: r.hash,
        name: r.name || 'File',
        type: r.origType || r.type || 'unknown',
        kind: r.kind || r.type || 'unknown',
        attachable: typeof r.attachable === 'boolean' ? r.attachable : (r.type === 'image'),
        note: r.note || '',
        size: r.size || 0,
        readable: !!r.readable,
        parseStatus: r.parseStatus || (r.readable ? 'ok' : 'pending'),
        pages: r.pages || 0,
        addedAt: r.addedAt || 0
      }))
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  },

  async clearAll() {
    const db = await this.open();
    const tx = db.transaction(['resources', 'chunks', 'digests', 'links'], 'readwrite');
    tx.objectStore('resources').clear();
    tx.objectStore('chunks').clear();
    tx.objectStore('digests').clear();
    tx.objectStore('links').clear();
    await this._txComplete(tx);
  },

  async stats() {
    const db = await this.open();
    const tx = db.transaction(['resources', 'chunks'], 'readonly');
    const resources = await this._reqToPromise(tx.objectStore('resources').getAll());
    const chunkCount = await this._reqToPromise(tx.objectStore('chunks').count());
    await this._txComplete(tx);
    const totalBytes = (resources || []).reduce((sum, r) => sum + (r.size || 0), 0);
    return { resources: (resources || []).length, chunks: chunkCount, totalBytes };
  }
};

if (typeof window !== 'undefined') window.CapsuleVault = CapsuleVault;
if (typeof self !== 'undefined') self.CapsuleVault = CapsuleVault;
if (typeof module !== 'undefined' && module.exports) module.exports = CapsuleVault;
