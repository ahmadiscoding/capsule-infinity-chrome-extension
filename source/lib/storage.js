// ============================================
// Capsule Infinity - Storage Layer (Supabase + Local Fallback)
// ============================================

const CapsuleStorage = {
  supabase: null,

  // Helper to initialize and return the Supabase Client singleton
  async initSupabase() {
    if (typeof window !== 'undefined' && window.SupabaseClient) {
      this.supabase = await window.SupabaseClient.ensureInitialized();
      return this.supabase;
    }
    if (typeof self !== 'undefined' && self.SupabaseClient) {
      this.supabase = await self.SupabaseClient.ensureInitialized();
      return this.supabase;
    }
    return null;
  },

  // Helper for Supabase REST API calls (legacy fallback)
  async supabaseFetch(method, path, body = null, preferHeader = null) {
    const res = await chrome.storage.local.get(['supabaseUrl', 'supabaseKey', 'supabaseSession']);
    const defaultUrl = 'https://saqruqtjjinuslcxryuc.supabase.co';
    const defaultKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNhcXJ1cXRqamludXNsY3hyeXVjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0Mjc5NDUsImV4cCI6MjA5OTAwMzk0NX0.WEWyemWnF_Lz2_Joy0VoYQJCR1QkG0oAqLbRVgdmY6w';
    
    const url = res.supabaseUrl || defaultUrl;
    let key = res.supabaseKey || defaultKey;
    if (key.startsWith('sb_publishable_') || !key.startsWith('eyJ')) {
      key = defaultKey;
    }
    if (!url || !key) return null;

    const token = res.supabaseSession?.access_token || key;

    const headers = {
      'apikey': key,
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
    if (preferHeader) {
      headers['Prefer'] = preferHeader;
    }

    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);

    const response = await fetch(`${url}/rest/v1${path}`, options);
    if (!response.ok) {
      throw new Error(`Supabase error: ${response.statusText} (${response.status})`);
    }
    if (method === 'DELETE' || response.status === 204) return true;
    return response.json();
  },



  async getCloudTeams(email) {
    // Teams remote network calls disabled in v1.0.3 per user decision TEAMS = DISABLE
    return [];
  },

  async getAllCapsules() {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      // Consent not yet accepted: read local cache only, no network calls
      const res = await chrome.storage.local.get('capsules');
      return res.capsules || [];
    }

    const sb = await this.initSupabase();
    const stored = await chrome.storage.local.get(['user', 'authToken', 'supabaseSession']);

    if (sb && (stored.authToken || stored.supabaseSession || stored.user)) {
      try {
        let userId = null;
        const session = await SupabaseClient.getSession();
        if (session?.user?.id) {
          userId = session.user.id;
        } else {
          const u = await SupabaseClient.getUser();
          if (u?.id) userId = u.id;
        }
        if (!userId && stored.user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stored.user.id)) {
          userId = stored.user.id;
        }

        // Auto-heal local storage user ID if it was holding an old string
        if (userId && stored.user && stored.user.id !== userId) {
          stored.user.id = userId;
          await chrome.storage.local.set({ user: stored.user });
        }

        let data = null;
        let error = null;

        if (userId) {
          const res = await sb.from('capsules').select('*').eq('user_id', userId).order('created_at', { ascending: false });
          data = res.data;
          error = res.error;
        } else {
          const res = await sb.from('capsules').select('*').order('created_at', { ascending: false });
          data = res.data;
          error = res.error;
        }

        if (error) throw error;

        if (data) {
          const prevLocal = (await chrome.storage.local.get('capsules'))?.capsules || [];
          const prevById = new Map(prevLocal.map(c => [c.id, c]));
          const mapped = data.map(row => {
            const local = prevById.get(row.id);
            let parsed = {};
            try {
              parsed = JSON.parse(row.content);
            } catch (e) {
              parsed = { content: row.content };
            }
            return {
              id: row.id,
              title: row.title,
              content: parsed.content || '',
              rawTranscript: parsed.rawTranscript || parsed.rawContent || '',
              attachments: parsed.attachments || [],
              resourcesDetected: parsed.resourcesDetected || [],
              includeSummary: !!parsed.includeSummary,
              linkFiles: !!parsed.linkFiles,
              resourceIds: parsed.resourceIds || [],
              platform: parsed.platform || 'unknown',
              sourceUrl: parsed.sourceUrl || '',
              folderId: parsed.folderId || 'default',
              tags: parsed.tags || [],
              messageCount: parsed.messageCount || 1,
              savingsPercent: parsed.savingsPercent || 0,
              rawTokens: parsed.rawTokens || 0,
              compressedTokens: parsed.compressedTokens || 0,
              createdAt: new Date(row.created_at).getTime(),
              updatedAt: parsed.updatedAt || new Date(row.created_at).getTime(),
              metadata: {
                createdAt: new Date(row.created_at).getTime(),
                updatedAt: parsed.updatedAt || new Date(row.created_at).getTime(),
                version: parsed.version || 1,
                versionHistory: parsed.versionHistory || []
              },
              ...(local?.resourcePack ? { resourcePack: local.resourcePack } : {}),
              ...(local?.resourceQuery ? { resourceQuery: local.resourceQuery } : {}),
              ...(local?.rawTranscript ? { rawTranscript: local.rawTranscript } : {}),
              ...(local?.rawContent ? { rawContent: local.rawContent } : {})
            };
          });
          const serverIds = new Set(mapped.map(c => c.id));
          const localOnly = prevLocal.filter(c => !serverIds.has(c.id));
          const merged = [...mapped, ...localOnly];
          chrome.storage.local.set({ capsules: merged });
          return merged;
        }
      } catch (e) {
        console.error('[Storage] Supabase fetch capsules failed, falling back to local:', e.message || e.details || JSON.stringify(e));
      }
    }

    // Local fallback
    return new Promise(r => chrome.storage.local.get('capsules', (res) => r(res.capsules || [])));
  },

  async getCapsule(id) {
    const sb = await this.initSupabase();
    const stored = await chrome.storage.local.get(['user', 'authToken', 'supabaseSession']);

    if (sb && (stored.authToken || stored.supabaseSession)) {
      try {
        const { data, error } = await sb.from('capsules').select('*').eq('id', id);
        if (error) throw error;
        if (data && data.length > 0) {
          const row = data[0];
          const prevLocal = (await chrome.storage.local.get('capsules'))?.capsules || [];
          const local = prevLocal.find(c => c.id === row.id);
          let parsed = {};
          try {
            parsed = JSON.parse(row.content);
          } catch (e) {
            parsed = { content: row.content };
          }
          return {
            id: row.id,
            title: row.title,
            content: parsed.content || '',
            rawTranscript: parsed.rawTranscript || parsed.rawContent || '',
            attachments: parsed.attachments || [],
            resourcesDetected: (parsed.resourcesDetected && parsed.resourcesDetected.length > 0) ? parsed.resourcesDetected : (local?.resourcesDetected || []),
            includeSummary: !!(parsed.includeSummary ?? local?.includeSummary),
            linkFiles: !!(parsed.linkFiles ?? local?.linkFiles),
            resourceIds: (parsed.resourceIds && parsed.resourceIds.length > 0) ? parsed.resourceIds : (local?.resourceIds || []),
            platform: parsed.platform || 'unknown',
            sourceUrl: parsed.sourceUrl || '',
            folderId: parsed.folderId || 'default',
            tags: parsed.tags || [],
            messageCount: parsed.messageCount || 1,
            savingsPercent: parsed.savingsPercent || 0,
            rawTokens: parsed.rawTokens || 0,
            compressedTokens: parsed.compressedTokens || 0,
            createdAt: new Date(row.created_at).getTime(),
            updatedAt: parsed.updatedAt || new Date(row.created_at).getTime(),
            metadata: {
              createdAt: new Date(row.created_at).getTime(),
              updatedAt: parsed.updatedAt || new Date(row.created_at).getTime(),
              version: parsed.version || 1,
              versionHistory: parsed.versionHistory || []
            },
            ...(local?.resourcePack ? { resourcePack: local.resourcePack } : {}),
            ...(local?.resourceQuery ? { resourceQuery: local.resourceQuery } : {}),
            ...(local?.rawTranscript ? { rawTranscript: local.rawTranscript } : {}),
            ...(local?.rawContent ? { rawContent: local.rawContent } : {})
          };
        }
      } catch (e) {
        console.error('[Storage] Supabase getCapsule failed:', e.message || e.details || JSON.stringify(e));
      }
    }
    const all = await this.getAllCapsules();
    return all.find(c => c.id === id) || null;
  },

  async saveCapsule(capsule) {
    if (!chrome?.runtime?.id || !chrome?.storage?.local) {
      throw new Error("Extension reloaded. Please refresh the page to save.");
    }

    const uuid = (capsule.id && capsule.id.length === 36 && !capsule.id.includes('cap_'))
      ? capsule.id
      : ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); }));

    capsule.id = uuid;
    capsule.metadata = capsule.metadata || {};
    capsule.metadata.createdAt = capsule.metadata.createdAt || Date.now();
    capsule.metadata.updatedAt = Date.now();
    capsule.metadata.version = capsule.metadata.version || 1;

    const consent = (await chrome.storage.local.get('consent'))?.consent;
    const sb = consent?.accepted ? await this.initSupabase() : null;
    const stored = await chrome.storage.local.get(['user', 'authToken', 'supabaseSession']);

    if (consent?.accepted && sb && (stored.authToken || stored.supabaseSession || stored.user)) {
      try {
        let userId = null;
        const session = await SupabaseClient.getSession();
        if (session?.user?.id) {
          userId = session.user.id;
        } else {
          const u = await SupabaseClient.getUser();
          if (u?.id) userId = u.id;
        }
        if (!userId && stored.user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stored.user.id)) {
          userId = stored.user.id;
        }

        if (userId) {
          const serializedContent = JSON.stringify({
            content: capsule.content || '',
            attachments: capsule.attachments || [],
            resourcesDetected: capsule.resourcesDetected || [],
            includeSummary: !!capsule.includeSummary,
            linkFiles: !!capsule.linkFiles,
            resourceIds: capsule.resourceIds || [],
            platform: capsule.platform || 'unknown',
            sourceUrl: capsule.sourceUrl || '',
            folderId: capsule.folderId || 'default',
            tags: capsule.tags || [],
            messageCount: capsule.messageCount || 1,
            savingsPercent: capsule.savingsPercent || 0,
            rawTokens: capsule.rawTokens || 0,
            compressedTokens: capsule.compressedTokens || 0,
            updatedAt: capsule.metadata.updatedAt,
            version: capsule.metadata.version,
            versionHistory: capsule.metadata.versionHistory || []
          });

          const dbObj = {
            id: uuid,
            user_id: userId,
            title: capsule.title || 'Untitled',
            content: serializedContent
          };

          const { data, error: insertError } = await sb.from('capsules').upsert(dbObj).select();
          if (insertError) {
            console.error('[Storage] Supabase Save Notice:', insertError.message);
          } else if (data?.[0]?.created_at) {
            capsule.id = data[0].id;
            capsule.metadata.createdAt = new Date(data[0].created_at).getTime();
          }
        }
      } catch (e) {
        console.error('[Storage] Supabase save capsule error:', e.message || e);
      }
    }

    // Always fallback/save locally immediately so Extension UI updates instantly
    return new Promise(r => {
      chrome.storage.local.get('capsules', (res) => {
        let capsules = res.capsules || [];
        const idx = capsules.findIndex(c => c.id === capsule.id);
        if (idx >= 0) {
          const old = { ...capsules[idx] };
          if (!capsule.metadata.versionHistory) capsule.metadata.versionHistory = [];
          capsule.metadata.versionHistory.push({
            content: old.content,
            title: old.title,
            tags: [...(old.tags||[])],
            version: old.metadata?.version||1,
            savedAt: Date.now(),
            note: `v${old.metadata?.version||1}`
          });
          capsule.metadata.version = (capsule.metadata.version || (old.metadata?.version||0)) + 1;
          capsules[idx] = capsule;
        } else {
          capsules.unshift(capsule);
        }
        chrome.storage.local.set({ capsules }, () => r(capsule));
      });
    });
  },

  async deleteCapsule(id) {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    const sb = consent?.accepted ? await this.initSupabase() : null;
    const stored = await chrome.storage.local.get(['user', 'authToken', 'supabaseSession']);
    const user = stored.user;

    if (consent?.accepted && sb && (stored.authToken || stored.supabaseSession || user?.id)) {
      try {
        const { error } = await sb.from('capsules').delete().eq('id', id);
        if (error) {
          await sb.rpc('delete_capsule_atomic', { p_id: id, p_user_id: user?.id || null });
        }
      } catch (e) {
        try {
          await sb.rpc('delete_capsule_atomic', { p_id: id, p_user_id: user?.id || null });
        } catch {}
        console.error('[Storage] Supabase delete capsule failed:', e);
      }
    }

    return new Promise(r => {
      chrome.storage.local.get('capsules', (res) => {
        chrome.storage.local.set({ capsules: (res.capsules||[]).filter(c => c.id !== id) }, () => r(true));
      });
    });
  },

  async searchCapsules(query) {
    const all = await this.getAllCapsules();
    const q = query.toLowerCase();
    return all.filter(c =>
      c.title?.toLowerCase().includes(q) ||
      c.content?.toLowerCase().includes(q) ||
      (c.tags||[]).some(t => t.toLowerCase().includes(q))
    );
  },

  async getFolders() {
    return new Promise(r => chrome.storage.local.get('folders', (res) => r(res.folders || [])));
  },

  async createFolder(name, color = '#6366f1') {
    const folder = { id: 'folder_' + Date.now().toString(36), name, color, createdAt: Date.now() };
    const folders = await this.getFolders();
    folders.push(folder);
    await new Promise(r => chrome.storage.local.set({ folders }, r));
    return folder;
  },

  async deleteFolder(id) {
    let folders = (await this.getFolders()).filter(f => f.id !== id);
    await new Promise(r => chrome.storage.local.set({ folders }, r));
    const capsules = await this.getAllCapsules();
    const updated = capsules.map(c => c.folderId === id ? { ...c, folderId: 'default' } : c);
    await new Promise(r => chrome.storage.local.set({ capsules: updated }, r));
    return true;
  },

  async exportCapsules() {
    const capsules = await this.getAllCapsules();
    return JSON.stringify(capsules, null, 2);
  },

  async importCapsules(json) {
    try {
      const imported = JSON.parse(json);
      const arr = Array.isArray(imported) ? imported : [imported];
      const newCaps = arr.map(c => ({
        ...c,
        id: c.id || ('cap_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2,9)),
        metadata: {
          ...c.metadata,
          createdAt: c.createdAt || Date.now(),
          updatedAt: Date.now(),
          imported: true
        }
      }));

      for (const cap of newCaps) {
        await this.saveCapsule(cap);
      }

      return newCaps.length;
    } catch(e) {
      throw new Error('Invalid import: ' + e.message);
    }
  },

  DEFAULT_SETTINGS: {
    theme: 'dark',
    showFloatingButton: true,
    dragDropEnabled: true,
    autoSync: true,
    syncInterval: 300000,
    autoCaptureFiles: false,
    resourceCopyMode: 'ask',
    suggestInNewChat: true
  },

  async getSettings() {
    return new Promise((r) => chrome.storage.local.get('settings', (res) => {
      const stored = (res && res.settings && typeof res.settings === 'object') ? res.settings : {};
      r({ ...this.DEFAULT_SETTINGS, ...stored });
    }));
  },

  async updateSettings(patch) {
    const current = await this.getSettings();
    const merged = { ...current, ...(patch && typeof patch === 'object' ? patch : {}) };
    await new Promise((r) => chrome.storage.local.set({ settings: merged }, r));
    return merged;
  },

  /**
   * Balanced Head + Tail slicing helper function (Bug #1)
   * Captures the initial requirements/goal (head) and latest decisions/code (tail),
   * omitting middle back-and-forth conversational filler without losing critical context.
   */
  getBalancedTranscript(text, maxChars = 40000) {
    if (!text || typeof text !== 'string') return '';
    if (text.length <= maxChars) {
      return text;
    }
    const half = Math.floor(maxChars / 2); // 20,000 chars
    const startPart = text.slice(0, half);
    const endPart = text.slice(-half);
    return `${startPart}\n\n[... Middle of conversation omitted for length ...]\n\n${endPart}`;
  },

  async requestAICompression(rawTranscript) {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      console.warn('[Storage] Blocked: user consent required before AI compression');
      return { error: 'CONSENT_REQUIRED', message: 'User data notice and consent required before AI processing.' };
    }

    // Balanced Head + Tail slicing (40K max chars)
    const transcript = this.getBalancedTranscript(rawTranscript, 40000);
    if (rawTranscript && rawTranscript.length > 40000) {
      console.log(`[Storage] Sliced transcript from ${rawTranscript.length} to balanced 40000 chars for AI compression`);
    }

    return new Promise((resolve) => {
      // 45s client-side timeout — if background handler doesn't respond, fail gracefully
      const timeout = setTimeout(() => {
        console.warn('[Storage] REQUEST_CAPSULE_COMPRESSION timed out after 45s');
        resolve({ error: 'TIMEOUT' });
      }, 45000);

      chrome.runtime.sendMessage({
        type: 'REQUEST_CAPSULE_COMPRESSION',
        transcript: transcript
      }, (response) => {
        clearTimeout(timeout);
        if (chrome.runtime.lastError) {
          console.warn('[Storage] REQUEST_CAPSULE_COMPRESSION runtime error:', chrome.runtime.lastError.message);
          resolve({ error: 'UNKNOWN' });
        } else {
          resolve(response || { error: 'UNKNOWN' });
        }
      });
    });
  },

  /**
   * Fast, collision-resistant string hash (FNV-1a 32-bit hex)
   */
  hashString(str) {
    if (!str) return '0';
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  },

  /**
   * Conversation Fingerprint Hashing (Bug #5):
   * Hashes total message count + last message length + tail content hash.
   * Guarantees that when a user continues chatting and captures again,
   * it never serves a stale cached compression result.
   */
  generateConversationFingerprint({ platform = '', conversationUrl = '', totalMessageCount = 0, lastMessageText = '', tailContent = '' } = {}) {
    const cleanUrl = (conversationUrl || '').split('#')[0];
    const lastMsgLength = (lastMessageText || '').length;
    // Tail content: either provided tail or last 500 chars of lastMessageText
    const tail = tailContent || (lastMessageText ? lastMessageText.slice(-500) : '');
    const tailHash = this.hashString(tail);
    return `${platform}::${cleanUrl}::cnt:${totalMessageCount}::lastLen:${lastMsgLength}::tail:${tailHash}`;
  },

  // Backward-compatible alias
  generateFingerprint(args) {
    return this.generateConversationFingerprint(args);
  },

  async getStats() {
    const capsules = await this.getAllCapsules();
    const platforms = {};
    const tagCloud = {};
    capsules.forEach(c => {
      platforms[c.platform||'unknown'] = (platforms[c.platform||'unknown']||0)+1;
      (c.tags||[]).forEach(t => {
        tagCloud[t] = (tagCloud[t]||0)+1;
      });
    });
    return {
      totalCapsules: capsules.length,
      totalWords: capsules.reduce((s,c)=>s+(c.metadata?.wordCount||c.wordCount||(c.content ? c.content.split(/\s+/).length : 0)),0),
      platforms,
      tagCloud
    };
  },

  // Collaborations helper
  async getCollaborations() {
    const res = await chrome.storage.local.get(['supabaseUrl', 'supabaseKey']);
    if (res.supabaseUrl && res.supabaseKey) {
      try {
        const collabs = await this.supabaseFetch('GET', '/collaborations');
        return collabs || [];
      } catch (e) {
        console.error('[Storage] Supabase fetch collaborations failed:', e);
      }
    }
    return new Promise(r => chrome.storage.local.get('collaborations', (res) => r(res.collaborations || [])));
  },

  async saveCollaboration(collab) {
    const res = await chrome.storage.local.get(['supabaseUrl', 'supabaseKey']);
    collab.id = collab.id || 'collab_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
    if (res.supabaseUrl && res.supabaseKey) {
      try {
        await this.supabaseFetch('POST', '/collaborations', collab, 'resolution=merge-duplicates');
      } catch (e) {
        console.error('[Storage] Supabase save collaboration failed:', e);
      }
    }

    return new Promise(r => {
      chrome.storage.local.get('collaborations', (res) => {
        let list = res.collaborations || [];
        const idx = list.findIndex(c => c.id === collab.id);
        if (idx >= 0) list[idx] = collab;
        else list.push(collab);
        chrome.storage.local.set({ collaborations: list }, () => r(collab));
      });
    });
  }
};

if (typeof window !== 'undefined') window.CapsuleStorage = CapsuleStorage;
if (typeof self !== 'undefined') self.CapsuleStorage = CapsuleStorage;