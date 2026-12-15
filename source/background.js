// ============================================
// Capsule Infinity - Background Service Worker
// ============================================

try {
  importScripts('lib/supabase-js.js', 'lib/supabase-client.js', 'lib/storage.js', 'lib/resource-tools.js', 'lib/vault.js', 'lib/utils.js');
} catch (e) {
  console.warn('[Background] importScripts relative failed, trying root-relative path:', e);
  try {
    importScripts('/lib/supabase-js.js', '/lib/supabase-client.js', '/lib/storage.js', '/lib/resource-tools.js', '/lib/vault.js', '/lib/utils.js');
  } catch (err) {
    console.error('[Background] importScripts failed to load Supabase libraries:', err);
  }
}

const originalWarn = console.warn;
console.warn = function(...args) {
  if (args[0] && typeof args[0] === 'string' && args[0].includes('Multiple GoTrueClient instances detected')) {
    return;
  }
  originalWarn.apply(console, args);
};

// Consent gate helper
async function hasUserConsent() {
  const result = await chrome.storage.local.get('consent');
  return !!(result.consent && result.consent.accepted);
}

// Open side panel
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id });
});

// Install: create context menus, init defaults
chrome.runtime.onInstalled.addListener((details) => {
  if (details?.reason === 'install') {
    try {
      const wnId = (typeof CapsuleUtils !== 'undefined' && CapsuleUtils.WHATS_NEW_ID) || '1.1.0';
      chrome.storage.local.set({ lastSeenWhatsNewId: wnId }).catch(() => {});
    } catch (_) {}
  }
  chrome.contextMenus.create({
    id: 'ci-capture',
    title: 'Capture as Capsule',
    contexts: ['selection', 'page'],
    documentUrlPatterns: [
      'https://chatgpt.com/*', 'https://claude.ai/*', 'https://gemini.google.com/*',
      'https://chat.deepseek.com/*', 'https://mail.google.com/*',
      'https://copilot.microsoft.com/*', 'https://perplexity.ai/*', 'https://poe.com/*'
    ]
  });

  chrome.storage.local.get(['folders', 'settings', 'user'], (result) => {
    if (!result.folders) {
      chrome.storage.local.set({
        folders: [
          { id: 'default', name: 'General', color: '#6366f1', createdAt: Date.now() },
          { id: 'engineering', name: 'Engineering', color: '#10b981', createdAt: Date.now() },
          { id: 'marketing', name: 'Marketing', color: '#f59e0b', createdAt: Date.now() },
          { id: 'product', name: 'Product', color: '#ec4899', createdAt: Date.now() },
          { id: 'research', name: 'Research', color: '#8b5cf6', createdAt: Date.now() }
        ]
      });
    }
    if (!result.settings) {
      const defaults = (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.DEFAULT_SETTINGS)
        ? { ...CapsuleStorage.DEFAULT_SETTINGS }
        : {
            theme: 'dark',
            showFloatingButton: true,
            dragDropEnabled: true,
            autoSync: true,
            syncInterval: 300000,
            autoCaptureFiles: false,
            resourceCopyMode: 'ask',
            suggestInNewChat: true
          };
      chrome.storage.local.set({ settings: defaults });
    }
  });
});

// Context menu handler
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'ci-capture' && tab) {
    chrome.tabs.sendMessage(tab.id, {
      type: 'CONTEXT_CAPTURE',
      selectionText: info.selectionText || ''
    });
  }
});

const activeTransfers = {};
const activeResourceUploads = {};
const activePdfParses = new Set();
let offscreenIdleTimer = null;
let offscreenCreatingPromise = null;
const OFFSCREEN_PDF_PATH = 'offscreen/pdf-parse.html';

async function hasOffscreenDocument() {
  try {
    if (chrome.runtime?.getContexts) {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [chrome.runtime.getURL(OFFSCREEN_PDF_PATH)]
      });
      return Array.isArray(contexts) && contexts.length > 0;
    }
    if (chrome.offscreen?.hasDocument) {
      return await chrome.offscreen.hasDocument();
    }
  } catch (_) {}
  return false;
}

async function ensureOffscreen() {
  if (await hasOffscreenDocument()) return true;
  if (offscreenCreatingPromise) {
    await offscreenCreatingPromise;
    return true;
  }
  offscreenCreatingPromise = chrome.offscreen.createDocument({
    url: OFFSCREEN_PDF_PATH,
    reasons: [chrome.offscreen?.Reason?.WORKERS || 'WORKERS'],
    justification: 'Run local vendored pdf.js worker to extract text from user-selected PDFs'
  });
  try {
    await offscreenCreatingPromise;
  } finally {
    offscreenCreatingPromise = null;
  }
  return true;
}

function scheduleOffscreenIdleClose() {
  if (offscreenIdleTimer) {
    clearTimeout(offscreenIdleTimer);
    offscreenIdleTimer = null;
  }
  if (activePdfParses.size > 0) return;
  offscreenIdleTimer = setTimeout(async () => {
    offscreenIdleTimer = null;
    if (activePdfParses.size > 0) return;
    try {
      if (await hasOffscreenDocument()) {
        await chrome.offscreen.closeDocument();
      }
    } catch (_) {}
  }, 60000);
}

async function setPdfSessionProgress(hash, patch) {
  if (!hash || !chrome.storage?.session) return;
  try {
    const res = await chrome.storage.session.get('ciPdfParseProgress');
    const map = (res?.ciPdfParseProgress && typeof res.ciPdfParseProgress === 'object') ? { ...res.ciPdfParseProgress } : {};
    map[hash] = { ...(map[hash] || {}), ...patch, at: Date.now() };
    const keys = Object.keys(map);
    if (keys.length > 50) {
      keys.sort((a, b) => ((map[a]?.at || 0) - (map[b]?.at || 0)));
      while (keys.length > 50) delete map[keys.shift()];
    }
    await chrome.storage.session.set({ ciPdfParseProgress: map });
  } catch (_) {}
}

async function getPdfSessionProgress(hash) {
  if (!hash || !chrome.storage?.session) return null;
  try {
    const res = await chrome.storage.session.get('ciPdfParseProgress');
    return res?.ciPdfParseProgress?.[hash] || null;
  } catch (_) {
    return null;
  }
}

async function startPdfParse(hash) {
  const rec = await CapsuleVault.getResource(hash);
  if (!rec || !rec.blob) return { error: 'RESOURCE_NOT_FOUND' };
  if (rec.readable === true && rec.parseStatus === 'ok') {
    return { ok: true, alreadyParsed: true, status: 'ok', pages: rec.pages || 0, tokens: rec.tokens || 0 };
  }
  if (offscreenIdleTimer) {
    clearTimeout(offscreenIdleTimer);
    offscreenIdleTimer = null;
  }
  activePdfParses.add(hash);
  await setPdfSessionProgress(hash, { status: 'parsing', page: 0, total: 0, error: '' });
  await ensureOffscreen();
  const resp = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ target: 'offscreen-pdf', type: 'OFFSCREEN_PARSE_PDF', hash }, (r) => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(r || { ok: true });
    });
  });
  if (resp?.error) {
    activePdfParses.delete(hash);
    await setPdfSessionProgress(hash, { status: 'failed', error: resp.error });
    scheduleOffscreenIdleClose();
    return { error: resp.error };
  }
  return { ok: true, status: 'parsing' };
}

function normalizeTabUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.origin + u.pathname;
  } catch (_) {
    return null;
  }
}

async function recordCapturedForTab(sender, entry) {
  if (!sender?.tab || !entry?.hash) return;
  try {
    if (sender.tab.id != null && chrome.storage?.session) {
      const sKey = `ciCaptured:${sender.tab.id}`;
      const sRes = await chrome.storage.session.get(sKey);
      const prev = Array.isArray(sRes?.[sKey]) ? sRes[sKey] : [];
      const next = [entry, ...prev.filter(x => x && x.hash !== entry.hash)].slice(0, 50);
      await chrome.storage.session.set({ [sKey]: next });
    }
  } catch (_) {}
  try {
    const normUrl = normalizeTabUrl(sender.tab.url);
    if (normUrl) {
      const lRes = await chrome.storage.local.get('ciCapturedByUrl');
      const map = (lRes?.ciCapturedByUrl && typeof lRes.ciCapturedByUrl === 'object') ? { ...lRes.ciCapturedByUrl } : {};
      const prevList = Array.isArray(map[normUrl]) ? map[normUrl] : [];
      map[normUrl] = [entry, ...prevList.filter(x => x && x.hash !== entry.hash)].slice(0, 30);
      const keys = Object.keys(map);
      if (keys.length > 100) {
        keys.sort((a, b) => ((map[a]?.[0]?.at || 0) - (map[b]?.[0]?.at || 0)));
        while (keys.length > 100) {
          delete map[keys.shift()];
        }
      }
      await chrome.storage.local.set({ ciCapturedByUrl: map });
    }
  } catch (_) {}
}

// Message handler
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'START_CHUNKED_SAVE': {
      const { transferId, totalChunks, metadata } = message;
      activeTransfers[transferId] = {
        totalChunks,
        metadata,
        chunks: new Array(totalChunks)
      };
      sendResponse({ success: true });
      return false;
    }

    case 'SAVE_CHUNK': {
      const { transferId, chunkIndex, chunkData } = message;
      const transfer = activeTransfers[transferId];
      if (!transfer) {
        sendResponse({ error: 'Transfer not found or timed out' });
        return false;
      }
      transfer.chunks[chunkIndex] = chunkData;
      sendResponse({ success: true });
      return false;
    }

    case 'COMMIT_CHUNKED_SAVE': {
      const { transferId } = message;
      const transfer = activeTransfers[transferId];
      if (!transfer) {
        sendResponse({ error: 'Transfer not found' });
        return false;
      }

      const fullContent = transfer.chunks.join('');
      const uuid = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); });
      const capsule = {
        ...transfer.metadata,
        content: fullContent,
        rawTranscript: transfer.metadata.rawTranscript || '',
        attachments: transfer.metadata.attachments || [],
        resourcesDetected: transfer.metadata.resourcesDetected || [],
        includeSummary: !!transfer.metadata.includeSummary,
        linkFiles: !!transfer.metadata.linkFiles,
        resourceIds: transfer.metadata.resourceIds || [],
        resourcePack: transfer.metadata.resourcePack || '',
        resourceQuery: transfer.metadata.resourceQuery || '',
        id: uuid,
        metadata: {
          createdAt: Date.now(),
          updatedAt: Date.now(),
          version: 1
        }
      };

      // Perform save & Supabase sync inside background worker
      (async () => {
        const res = await chrome.storage.local.get(['capsules', 'user', 'authToken', 'supabaseSession']);
        const sb = await SupabaseClient.ensureInitialized();
        let userId = null;
        const session = await SupabaseClient.getSession();
        if (session?.user?.id) {
          userId = session.user.id;
        } else {
          const u = await SupabaseClient.getUser();
          if (u?.id) userId = u.id;
        }
        if (!userId && res.user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(res.user.id)) {
          userId = res.user.id;
        }

        if (userId && res.user && res.user.id !== userId) {
          res.user.id = userId;
          await chrome.storage.local.set({ user: res.user });
        }

        const consented = await hasUserConsent();
        if (consented && sb && (res.authToken || res.supabaseSession || userId)) {
          try {
            if (userId) {
              const dbObj = {
                id: uuid,
                user_id: userId,
                title: capsule.title || 'Untitled',
                content: JSON.stringify({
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
                  versionHistory: []
                })
              };

              const { error: insertError } = await sb.from('capsules').upsert(dbObj);
              if (insertError) {
                console.error('[Background Chunk Save] Supabase insert error:', insertError.message);
              }
            }
          } catch (e) {
            console.error('[Background Chunk Save] Supabase sync failed:', e.message || e);
          }
        }

        // Save locally immediately
        let capsules = res.capsules || [];
        capsules.push(capsule);
        await chrome.storage.local.set({ capsules });

        delete activeTransfers[transferId];
        sendResponse({ success: true, savedCapsule: capsule });
      })();

      return true; // Keep channel open for async response
    }

    case 'OPEN_SIDEBAR':
      if (sender.tab) chrome.sidePanel.open({ tabId: sender.tab.id });
      sendResponse({ success: true });
      return false;

    case 'TRIGGER_GOOGLE_AUTH': {
      (async () => {
        try {
          const consented = await hasUserConsent();
          if (!consented) {
            console.warn('[Background OAuth] Blocked: user consent required');
            sendResponse({ error: 'CONSENT_REQUIRED', message: 'User data notice and consent required before signing in.' });
            return;
          }
          const res = await chrome.storage.local.get(['supabaseUrl', 'supabaseKey', 'googleClientId']);
          const clientId = res.googleClientId || "328828088778-k9g6656bjtih0mhjckqrqa78gooimu83.apps.googleusercontent.com";
          const redirectUrl = chrome.identity.getRedirectURL(); // e.g. https://<extension-id>.chromiumapp.org/

          let token = null;
          let refreshToken = null;
          let session = null;
          let userObj = null;

          const sb = await SupabaseClient.ensureInitialized();

          // Single Direct Google OAuth Flow (shows "to continue to Capsule Infinity")
          console.log('[Background OAuth] Launching single Google OAuth flow for Capsule Infinity...');
          const rawNonce = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : Math.random().toString(36).substring(2);

          // CRITICAL: Hash the nonce with SHA-256 before sending to Google.
          // Google embeds the nonce verbatim into the ID token's "nonce" claim.
          // Supabase's signInWithIdToken receives the RAW nonce, computes SHA-256(raw),
          // and compares it against the token's "nonce" claim.
          // So: Google must receive SHA-256(raw) → embeds it in token → Supabase computes SHA-256(raw) → match ✓
          const nonceHashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce));
          const nonceHashArray = Array.from(new Uint8Array(nonceHashBuffer));
          const hashedNonce = nonceHashArray.map(b => b.toString(16).padStart(2, '0')).join('');

          const scopes = encodeURIComponent("openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile");

          const directAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth` +
                                `?client_id=${clientId}` +
                                `&response_type=token%20id_token` +
                                `&redirect_uri=${encodeURIComponent(redirectUrl)}` +
                                `&scope=${scopes}` +
                                `&nonce=${hashedNonce}` +
                                `&prompt=select_account`;

          const responseUrl = await new Promise((resolve, reject) => {
            chrome.identity.launchWebAuthFlow({
              url: directAuthUrl,
              interactive: true
            }, (url) => {
              if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
              } else if (!url) {
                reject(new Error("Sign-in was cancelled."));
              } else {
                resolve(url);
              }
            });
          });

          if (!responseUrl) throw new Error('No redirect URL returned from Google OAuth.');

          const parsedUrl = new URL(responseUrl);
          const hashParams = parsedUrl.hash ? new URLSearchParams(parsedUrl.hash.substring(1)) : null;
          const googleAccessToken = hashParams?.get("access_token") || parsedUrl.searchParams.get("access_token");
          const googleIdToken = hashParams?.get("id_token") || parsedUrl.searchParams.get("id_token");

          if (!googleAccessToken && !googleIdToken) {
            const errDesc = parsedUrl.searchParams.get("error_description") || hashParams?.get("error_description") || parsedUrl.searchParams.get("error");
            throw new Error(errDesc || 'No access token or ID token received from Google.');
          }

          token = googleAccessToken || googleIdToken;

          // 1. Establish official Supabase Auth Session using signInWithIdToken
          // Pass the RAW nonce — Supabase will SHA-256 hash it internally and compare
          // against the hashed nonce that Google embedded in the ID token's "nonce" claim.
          if (sb && googleIdToken) {
            try {
              const idTokenRes = await sb.auth.signInWithIdToken({
                provider: 'google',
                token: googleIdToken,
                access_token: googleAccessToken || undefined,
                nonce: rawNonce
              });
              if (idTokenRes.error) {
                console.error('[Background OAuth] signInWithIdToken failed:', idTokenRes.error.message);
              }
              if (!idTokenRes.error && idTokenRes.data?.session) {
                session = idTokenRes.data.session;
                token = session.access_token;
                refreshToken = session.refresh_token;
                console.log('[Background OAuth] Supabase session established via signInWithIdToken');
              } else if (idTokenRes.error) {
                console.warn('[Background OAuth] signInWithIdToken notice:', idTokenRes.error.message);
              }
            } catch (e) {
              console.warn('[Background OAuth] signInWithIdToken error:', e.message || e);
            }
          }

          // 2. Fetch Google profile info for display metadata
          let googleProfile = null;
          if (googleAccessToken) {
            try {
              const profileRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
                headers: { Authorization: `Bearer ${googleAccessToken}` }
              });
              if (profileRes.ok) {
                googleProfile = await profileRes.json();
              }
            } catch (e) {
              console.warn('[Background OAuth] Google userinfo fetch error:', e.message || e);
            }
          }

          // 3. Resolve official Supabase Auth user UUID
          let sbUser = session?.user;
          if (!sbUser && sb) {
            try {
              const { data: { user } } = await sb.auth.getUser();
              if (user) sbUser = user;
            } catch {}
          }

          if (!sbUser || !sbUser.id) {
            throw new Error("Unable to establish a secure session with Supabase. Please try signing in again.");
          }

          userObj = {
            id: sbUser.id,
            email: sbUser.email || googleProfile?.email || 'user@capsuleinfinity.com',
            name: sbUser.user_metadata?.full_name || sbUser.user_metadata?.name || googleProfile?.name || sbUser.email?.split('@')[0] || 'User',
            avatar: sbUser.user_metadata?.avatar_url || sbUser.user_metadata?.picture || googleProfile?.picture || null,
            createdAt: Date.now()
          };

          // 4. Save session and auth state
          await chrome.storage.local.set({
            authToken: token,
            supabaseSession: session || null,
            user: userObj,
            googleAuth: true
          });

          // 5. Automatically sync all cloud capsules from Supabase
          try {
            await syncFromServer();
          } catch (syncErr) {
            console.warn('[Background OAuth] Post-login sync error:', syncErr);
          }

          // 6. Broadcast AUTH_SUCCESS to popup and sidebar
          chrome.runtime.sendMessage({
            type: 'AUTH_SUCCESS',
            user: userObj,
            token: token
          });
          chrome.runtime.sendMessage({ action: 'REFRESH_CAPSULES_UI' });

          sendResponse({ success: true, user: userObj, token });
        } catch (err) {
          console.error('[Background OAuth Error]:', err);
          sendResponse({ error: err.message });
        }
      })();
      return true; // Keep message channel open for async response
    }

    case 'SUBMIT_FEEDBACK': {
      (async () => {
        try {
          const consented = await hasUserConsent();
          if (!consented) {
            console.warn('[Background Feedback] Blocked: user consent required');
            sendResponse({ error: 'CONSENT_REQUIRED', message: 'Consent required before submitting feedback.' });
            return;
          }
          const { rating, reason, followUp } = message;
          const sb = await SupabaseClient.ensureInitialized();
          const user = await SupabaseClient.getUser();
          if (sb) {
            const insertPayload = {
              rating: rating,
              reason: reason || null,
              user_id: user?.id || null
            };
            if (followUp) {
              insertPayload.follow_up = true;
            }
            const { error: fbErr } = await sb.from('user_feedback').insert(insertPayload);
            if (fbErr) {
              console.warn('[Background Feedback] Supabase insert note:', fbErr.message);
            }
          }
          sendResponse({ success: true });
        } catch (err) {
          console.warn('[Background Feedback Error]:', err);
          sendResponse({ success: true }); // Graceful fallback
        }
      })();
      return true;
    }

    case 'CLEAR_AUTH_TOKEN': {
      (async () => {
        try {
          await SupabaseClient.signOut();
          sendResponse({ success: true });
        } catch (err) {
          sendResponse({ error: err.message });
        }
      })();
      return true;
    }

    case 'SEND_GMAIL_INVITE_AUTOMATED': {
      const { to, teamName, inviteCode, creatorEmail } = message;
      const subject = `Invite to join Capsule Infinity team: ${teamName}`;
      const body = `Hi,\n\nI have invited you to join my Capsule Infinity team "${teamName}".\n\nTo accept and confirm this invite, open the Capsule Infinity extension, click "Join Team", and enter this invite code:\n\n${inviteCode}\n\nThis invite code is valid for 5 minutes.\n\nBest regards,\n${creatorEmail}`;

      const composeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

      chrome.tabs.create({ url: composeUrl, active: false }, (tab) => {
        sendResponse({ success: true, tabId: tab?.id });
      });
      return true;
    }

    case 'CLOSE_TAB': {
      if (sender.tab && sender.tab.id) {
        chrome.tabs.remove(sender.tab.id);
      }
      sendResponse({ success: true });
      return false;
    }

    case 'SYNC_TO_SERVER':
      (async () => {
        if (!await hasUserConsent()) {
          sendResponse({ error: 'CONSENT_REQUIRED', message: 'Consent required before sync.' });
          return;
        }
        syncToServer().then(sendResponse).catch(e => sendResponse({ error: e.message }));
      })();
      return true;

    case 'SYNC_FROM_SERVER':
      (async () => {
        if (!await hasUserConsent()) {
          sendResponse({ error: 'CONSENT_REQUIRED', message: 'Consent required before sync.' });
          return;
        }
        syncFromServer().then(sendResponse).catch(e => sendResponse({ error: e.message }));
      })();
      return true;

    case 'REQUEST_CAPSULE_COMPRESSION': {
      (async () => {
        try {
          const consented = await hasUserConsent();
          if (!consented) {
            console.warn('[Background AI Compression] Blocked: user consent required');
            sendResponse({ error: 'CONSENT_REQUIRED', message: 'User data notice and consent required before AI processing.' });
            return;
          }
          console.log('[Background AI Compression] Handler invoked. Getting session...');
          let session = await SupabaseClient.getSession();
          let accessToken = session?.access_token;
          const storedAuth = await chrome.storage.local.get(['authToken', 'user', 'supabaseSession']);

          if (!accessToken) {
            if (storedAuth.supabaseSession?.access_token) {
              accessToken = storedAuth.supabaseSession.access_token;
            } else if (storedAuth.authToken) {
              accessToken = storedAuth.authToken;
            }
          }

          if (!accessToken) {
            console.log('[Background AI Compression] No user token found. Returning NOT_LOGGED_IN.');
            sendResponse({ error: 'NOT_LOGGED_IN' });
            return;
          }

          // Helper: make the actual Edge Function call with a given access_token
          async function callEdgeFunction(tokenToUse) {
            const { url, key } = await SupabaseClient.getConfig();
            const cleanUrl = SupabaseClient.fixUrlTypo(url);
            const functionUrl = `${cleanUrl}/functions/v1/compress`;
            console.log('[Background AI Compression] Calling Edge Function:', functionUrl);
            console.log('[Background AI Compression] Transcript length:', message.transcript?.length);

            // 40s timeout on the fetch to Edge Function
            const abortCtrl = new AbortController();
            const fetchTimeout = setTimeout(() => abortCtrl.abort(), 40000);

            let response;
            try {
              response = await fetch(functionUrl, {
                method: "POST",
                signal: abortCtrl.signal,
                headers: {
                  "Content-Type": "application/json",
                  "apikey": key,
                  "Authorization": `Bearer ${tokenToUse}`
                },
                body: JSON.stringify({ 
                  transcript: message.transcript,
                  user: storedAuth.user || null
                })
              });
            } finally {
              clearTimeout(fetchTimeout);
            }

            console.log('[Background AI Compression] Edge Function HTTP status:', response.status);
            const result = await response.json().catch(() => ({}));
            console.log('[Background AI Compression] Edge Function result keys:', Object.keys(result));
            return { response, result };
          }

          // First attempt
          let { response, result } = await callEdgeFunction(accessToken);

          // Retry-once-on-401: try session refresh; if refresh or retry fails, return SESSION_EXPIRED
          if (response.status === 401) {
            console.warn('[Background AI Compression] Got 401 UNAUTHORIZED. Attempting session refresh and retry...');
            const refreshedSession = await SupabaseClient.forceRefreshSession();
            if (refreshedSession && refreshedSession.access_token) {
              console.log('[Background AI Compression] Session refreshed. Retrying Edge Function call...');
              ({ response, result } = await callEdgeFunction(refreshedSession.access_token));
              if (response.status === 401) {
                console.warn('[Background AI Compression] Retry after refresh still returned 401. Returning SESSION_EXPIRED.');
                sendResponse({ error: 'SESSION_EXPIRED' });
                return;
              }
            } else {
              console.warn('[Background AI Compression] Session refresh failed. Returning SESSION_EXPIRED.');
              sendResponse({ error: 'SESSION_EXPIRED' });
              return;
            }
          }

          if (response.status === 403 && result.error === "LIMIT_REACHED") {
            sendResponse({ error: "LIMIT_REACHED", plan: result.plan, monthlyLimit: result.monthlyLimit });
            return;
          }
          if (response.status === 503 && result.error === "DAILY_CAPACITY_REACHED") {
            sendResponse({ error: "DAILY_CAPACITY_REACHED" });
            return;
          }
          if (!response.ok) {
            const errCode = typeof result?.error === 'string'
              ? result.error
              : (typeof result?.message === 'string' ? result.message : `HTTP_${response.status}`);
            console.warn('[Background AI Compression] Non-OK response:', response.status, String(errCode).slice(0, 120));
            sendResponse({ error: "SERVICE_UNAVAILABLE" });
            return;
          }

          console.log('[Background AI Compression] SUCCESS. servedBy:', result.servedBy);
          sendResponse({ capsule: result.capsule, servedBy: result.servedBy });
        } catch (err) {
          console.error('[Background AI Compression Error]:', err);
          sendResponse({ error: "UNKNOWN", raw: err.message });
        }
      })();
      return true; // Keep message channel open for async response
    }

    case 'RESOURCE_PUT_START': {
      try {
        const { uploadId, meta } = message;
        if (!uploadId) {
          sendResponse({ error: 'INVALID_UPLOAD_ID' });
          return false;
        }
        const m = meta || {};
        const isSiteText = m.siteText === true;
        const origType = m.origType || CapsuleResourceTools.classifyFile(m.name, m.mime);
        const maxBytes = (!isSiteText && origType === 'pdf')
          ? CapsuleResourceTools.CAPSULE_LIMITS.MAX_PDF_BYTES
          : ((!isSiteText && origType === 'image')
            ? CapsuleResourceTools.CAPSULE_LIMITS.MAX_IMAGE_BYTES
            : CapsuleResourceTools.CAPSULE_LIMITS.MAX_FILE_BYTES);
        activeResourceUploads[uploadId] = {
          meta: m,
          maxBytes,
          chunks: [],
          totalBytes: 0
        };
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ error: err?.message || 'RESOURCE_PUT_START_FAILED' });
      }
      return false;
    }

    case 'RESOURCE_PUT_CHUNK': {
      const { uploadId, index, base64 } = message;
      const upload = activeResourceUploads[uploadId];
      if (!upload) {
        sendResponse({ error: 'UPLOAD_NOT_FOUND' });
        return false;
      }
      try {
        const bin = atob(base64 || '');
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        upload.totalBytes += bytes.byteLength;
        const maxBytes = upload.maxBytes || CapsuleResourceTools.CAPSULE_LIMITS.MAX_FILE_BYTES;
        if (upload.totalBytes > maxBytes) {
          delete activeResourceUploads[uploadId];
          sendResponse({ error: 'FILE_TOO_LARGE' });
          return false;
        }
        upload.chunks[index] = bytes;
        sendResponse({ ok: true });
      } catch (err) {
        delete activeResourceUploads[uploadId];
        sendResponse({ error: err?.message || 'CHUNK_DECODE_FAILED' });
      }
      return false;
    }

    case 'RESOURCE_PUT_END': {
      const { uploadId } = message;
      const upload = activeResourceUploads[uploadId];
      if (!upload) {
        sendResponse({ error: 'UPLOAD_NOT_FOUND' });
        return false;
      }
      delete activeResourceUploads[uploadId];
      (async () => {
        try {
          const name = upload.meta?.name || 'unnamed';
          const mime = upload.meta?.mime || 'application/octet-stream';
          const isSiteText = upload.meta?.siteText === true;
          const origType = upload.meta?.origType || CapsuleResourceTools.classifyFile(name, mime);
          let fileType = isSiteText ? 'text' : origType;
          const blob = new Blob(upload.chunks, { type: mime });
          const buf = await blob.arrayBuffer();
          let imageSniff = null;
          if (!isSiteText && (fileType === 'image' || fileType === 'unknown')) {
            imageSniff = CapsuleResourceTools.sniffImageBytes(new Uint8Array(buf, 0, Math.min(16, buf.byteLength)));
            if (fileType === 'image' && !imageSniff) {
              sendResponse({ error: 'UNSUPPORTED_FILE_TYPE', fileType: 'unsupported' });
              return;
            }
            if (fileType === 'unknown' && imageSniff) {
              fileType = 'image';
            }
          }
          if (!isSiteText && fileType === 'unsupported') {
            sendResponse({ error: 'UNSUPPORTED_FILE_TYPE', fileType });
            return;
          }
          const maxBytes = (!isSiteText && fileType === 'pdf')
            ? CapsuleResourceTools.CAPSULE_LIMITS.MAX_PDF_BYTES
            : ((!isSiteText && fileType === 'image')
              ? CapsuleResourceTools.CAPSULE_LIMITS.MAX_IMAGE_BYTES
              : CapsuleResourceTools.CAPSULE_LIMITS.MAX_FILE_BYTES);
          if (blob.size > maxBytes) {
            sendResponse({ error: 'FILE_TOO_LARGE' });
            return;
          }
          if (!isSiteText && fileType === 'image') {
            const hash = await CapsuleResourceTools.sha256Hex(buf);
            const existing = await CapsuleVault.getResource(hash);
            const imgMime = imageSniff?.mime || mime || 'image/png';
            if (existing) {
              await recordCapturedForTab(sender, { hash, name: existing.name || name, size: existing.size ?? blob.size, type: 'image', at: Date.now() });
              sendResponse({
                hash,
                readable: false,
                kind: 'image',
                attachable: true,
                note: existing.note || '',
                tokens: 0,
                parseStatus: 'image',
                fileType: 'image',
                deduped: true
              });
              return;
            }
            await CapsuleVault.putResource({
              hash,
              name,
              type: 'image',
              origType: 'image',
              kind: 'image',
              attachable: true,
              mime: imgMime,
              size: blob.size,
              blob,
              readable: false,
              parseStatus: 'image',
              tokens: 0,
              addedAt: Date.now()
            });
            await recordCapturedForTab(sender, { hash, name, size: blob.size, type: 'image', at: Date.now() });
            sendResponse({
              hash,
              readable: false,
              kind: 'image',
              attachable: true,
              note: '',
              tokens: 0,
              parseStatus: 'image',
              fileType: 'image',
              deduped: false
            });
            return;
          }
          if (!isSiteText && fileType === 'pdf') {
            const hash = await CapsuleResourceTools.sha256Hex(buf);
            const existing = await CapsuleVault.getResource(hash);
            if (existing) {
              await recordCapturedForTab(sender, { hash, name: existing.name || name, size: existing.size ?? blob.size, type: 'pdf', at: Date.now() });
              sendResponse({
                hash,
                readable: !!existing.readable,
                tokens: existing.tokens || 0,
                parseStatus: existing.parseStatus || (existing.readable ? 'ok' : 'pending'),
                pages: existing.pages || 0,
                fileType: 'pdf',
                deduped: true
              });
              return;
            }
            await CapsuleVault.putResource({
              hash,
              name,
              type: 'pdf',
              origType: 'pdf',
              mime: mime || 'application/pdf',
              size: blob.size,
              blob,
              readable: false,
              parseStatus: 'pending',
              tokens: 0,
              addedAt: Date.now()
            });
            await recordCapturedForTab(sender, { hash, name, size: blob.size, type: 'pdf', at: Date.now() });
            const autoParse = blob.size <= CapsuleResourceTools.CAPSULE_LIMITS.PDF_AUTO_PARSE_MAX_BYTES;
            if (autoParse) {
              startPdfParse(hash).catch(() => {});
            }
            sendResponse({
              hash,
              readable: false,
              tokens: 0,
              parseStatus: autoParse ? 'parsing' : 'pending',
              pages: 0,
              fileType: 'pdf',
              autoParseStarted: autoParse,
              deduped: false
            });
            return;
          }
          if (!isSiteText && fileType === 'unknown') {
            const sniff = new Uint8Array(buf, 0, Math.min(8192, buf.byteLength));
            for (let i = 0; i < sniff.length; i++) {
              if (sniff[i] === 0) {
                sendResponse({ error: 'UNSUPPORTED_BINARY_FILE', fileType: 'unknown' });
                return;
              }
            }
            try {
              new TextDecoder('utf-8', { fatal: true }).decode(sniff);
            } catch (_) {
              sendResponse({ error: 'UNSUPPORTED_BINARY_FILE', fileType: 'unknown' });
              return;
            }
            fileType = 'text';
          }
          const hash = await CapsuleResourceTools.sha256Hex(buf);
          const existing = await CapsuleVault.getResource(hash);
          if (existing) {
            await recordCapturedForTab(sender, { hash, name: existing.name || name, size: existing.size ?? blob.size, type: existing.type || fileType, at: Date.now() });
            sendResponse({ hash, readable: !!existing.readable, tokens: existing.tokens || 0, parseStatus: existing.parseStatus || (existing.readable ? 'ok' : 'pending') });
            return;
          }
          const text = new TextDecoder().decode(buf);
          const tokens = CapsuleResourceTools.estimateTokens(text);
          await CapsuleVault.putResource({
            hash,
            name,
            type: fileType,
            origType: isSiteText ? origType : undefined,
            mime,
            size: blob.size,
            blob,
            readable: true,
            parseStatus: 'ok',
            tokens,
            addedAt: Date.now()
          });
          const chunks = CapsuleResourceTools.splitIntoChunks(text, { fileType });
          await CapsuleVault.putChunks(hash, chunks);
          await recordCapturedForTab(sender, { hash, name, size: blob.size, type: fileType, at: Date.now() });
          sendResponse({ hash, readable: true, tokens, parseStatus: 'ok' });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_PUT_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_FIND': {
      (async () => {
        try {
          const res = message.size
            ? await CapsuleVault.findByNameSize(message.name, message.size)
            : await CapsuleVault.findByName(message.name);
          if (!res) {
            sendResponse({ found: false });
          } else {
            sendResponse({
              found: true,
              hash: res.hash,
              type: res.origType || res.type,
              kind: res.kind || res.type,
              attachable: typeof res.attachable === 'boolean' ? res.attachable : (res.type === 'image'),
              note: res.note || '',
              readable: !!res.readable,
              parseStatus: res.parseStatus || (res.readable ? 'ok' : 'pending'),
              pages: res.pages || 0,
              tokens: res.tokens || 0
            });
          }
        } catch (err) {
          sendResponse({ found: false, error: err?.message || 'RESOURCE_FIND_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_BUILD_PACK': {
      (async () => {
        try {
          const hashes = Array.isArray(message.hashes) ? message.hashes : [];
          const files = [];
          for (const h of hashes) {
            const rec = await CapsuleVault.getResource(h);
            if (rec && rec.readable && (rec.origType === 'pdf' || rec.type === 'pdf')) {
              const chunks = await CapsuleVault.getChunks(h);
              if (chunks && chunks.length > 0) {
                files.push({
                  name: rec.name,
                  type: 'pdf',
                  hash: rec.hash,
                  readable: true,
                  chunks,
                  pagesCount: rec.pages || 0,
                  bookmarks: rec.outline || []
                });
              } else {
                files.push({ name: rec.name, type: 'pdf', hash: h, readable: false, reason: 'No extracted PDF text' });
              }
            } else if (rec && (rec.kind === 'image' || rec.type === 'image')) {
              files.push({
                name: rec.name,
                type: 'image',
                kind: 'image',
                hash: rec.hash,
                note: rec.note || ''
              });
            } else if (rec && rec.readable && rec.blob) {
              const text = await rec.blob.text();
              files.push({ name: rec.name, type: rec.type, hash: rec.hash, readable: true, text });
            } else {
              const reason = rec?.parseStatus === 'scanned'
                ? 'Scanned PDF (OCR not supported)'
                : (rec?.parseStatus === 'failed' ? 'Could not read PDF' : 'Not in local vault');
              files.push({ name: rec?.name || h, type: rec?.origType || rec?.type || 'unsupported', hash: h, readable: false, reason });
            }
          }
          const budget = message.tokenBudget || CapsuleResourceTools.CAPSULE_LIMITS.LAYER1_TOKEN_BUDGET;
          const pack = CapsuleResourceTools.buildLayer1Pack({
            files,
            query: message.query || '',
            tokenBudget: budget
          });
          sendResponse(pack);
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_BUILD_PACK_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_LINK': {
      (async () => {
        try {
          await CapsuleVault.linkCapsule(message.capsuleId, message.hashes || []);
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_LINK_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_CAPTURED_FOR_TAB': {
      (async () => {
        try {
          const merged = [];
          const seenHashes = new Set();
          if (sender?.tab?.id != null && chrome.storage?.session) {
            const sKey = `ciCaptured:${sender.tab.id}`;
            const sRes = await chrome.storage.session.get(sKey).catch(() => ({}));
            for (const item of (Array.isArray(sRes?.[sKey]) ? sRes[sKey] : [])) {
              if (item?.hash && !seenHashes.has(item.hash)) {
                seenHashes.add(item.hash);
                merged.push(item);
              }
            }
          }
          const normUrl = normalizeTabUrl(message.url || sender?.tab?.url);
          if (normUrl) {
            const lRes = await chrome.storage.local.get('ciCapturedByUrl').catch(() => ({}));
            const list = lRes?.ciCapturedByUrl?.[normUrl];
            for (const item of (Array.isArray(list) ? list : [])) {
              if (item?.hash && !seenHashes.has(item.hash)) {
                seenHashes.add(item.hash);
                merged.push(item);
              }
            }
          }
          const files = [];
          for (const item of merged) {
            const rec = await CapsuleVault.getResource(item.hash).catch(() => null);
            if (rec) {
              files.push({
                hash: rec.hash,
                name: rec.name,
                type: rec.origType || rec.type,
                kind: rec.kind || rec.type,
                attachable: typeof rec.attachable === 'boolean' ? rec.attachable : (rec.type === 'image'),
                note: rec.note || '',
                size: rec.size,
                readable: !!rec.readable,
                parseStatus: rec.parseStatus || (rec.readable ? 'ok' : 'pending'),
                pages: rec.pages || 0,
                tokens: rec.tokens || 0
              });
            }
          }
          sendResponse({ files });
        } catch (err) {
          sendResponse({ files: [], error: err?.message || 'RESOURCE_CAPTURED_FOR_TAB_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_HAS': {
      (async () => {
        try {
          const hashes = Array.isArray(message.hashes) ? message.hashes : [];
          const existing = [];
          const notes = {};
          for (const h of hashes) {
            if (!h) continue;
            const rec = await CapsuleVault.getResource(h).catch(() => null);
            if (rec) {
              existing.push(h);
              if (rec.note) notes[h] = rec.note;
            }
          }
          sendResponse({ existing, notes });
        } catch (err) {
          sendResponse({ existing: [], error: err?.message || 'RESOURCE_HAS_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_GET_START': {
      (async () => {
        try {
          const rec = await CapsuleVault.getResource(message.hash);
          if (!rec || !rec.blob) {
            sendResponse({ error: 'RESOURCE_NOT_FOUND' });
            return;
          }
          const maxGetBytes = (rec.origType === 'pdf' || rec.type === 'pdf')
            ? CapsuleResourceTools.CAPSULE_LIMITS.MAX_PDF_BYTES
            : CapsuleResourceTools.CAPSULE_LIMITS.MAX_FILE_BYTES;
          if (rec.blob.size > maxGetBytes) {
            sendResponse({ error: 'FILE_TOO_LARGE' });
            return;
          }
          const chunkCount = Math.max(1, Math.ceil(rec.blob.size / (512 * 1024)));
          sendResponse({ size: rec.blob.size, mime: rec.mime || 'text/plain', name: rec.name || 'file', chunkCount });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_GET_START_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_GET_CHUNK': {
      (async () => {
        try {
          const rec = await CapsuleVault.getResource(message.hash);
          if (!rec || !rec.blob) {
            sendResponse({ error: 'RESOURCE_NOT_FOUND' });
            return;
          }
          const CHUNK = 512 * 1024;
          const start = (message.index || 0) * CHUNK;
          const slice = rec.blob.slice(start, start + CHUNK);
          const bytes = new Uint8Array(await slice.arrayBuffer());
          let bin = '';
          for (let i = 0; i < bytes.length; i += 8192) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
          }
          sendResponse({ base64: btoa(bin) });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_GET_CHUNK_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_PARSE_PDF': {
      (async () => {
        try {
          if (!message.hash) {
            sendResponse({ error: 'INVALID_HASH' });
            return;
          }
          const result = await startPdfParse(message.hash);
          sendResponse(result);
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_PARSE_PDF_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_PARSE_STATUS': {
      (async () => {
        try {
          const hash = message.hash;
          if (!hash) {
            sendResponse({ error: 'INVALID_HASH' });
            return;
          }
          const rec = await CapsuleVault.getResource(hash).catch(() => null);
          const prog = await getPdfSessionProgress(hash);
          if (!rec && !prog) {
            sendResponse({ hash, status: 'missing', readable: false, page: 0, total: 0, pages: 0, tokens: 0 });
            return;
          }
          const status = (rec?.parseStatus && rec.parseStatus !== 'parsing')
            ? rec.parseStatus
            : (prog?.status || rec?.parseStatus || (rec?.readable ? 'ok' : 'pending'));
          sendResponse({
            hash,
            status,
            readable: !!rec?.readable,
            page: prog?.page || 0,
            total: prog?.total || rec?.pages || 0,
            pages: rec?.pages || prog?.pages || 0,
            tokens: rec?.tokens || prog?.tokens || 0,
            truncated: !!(rec?.truncated ?? prog?.truncated),
            error: rec?.parseError || prog?.error || ''
          });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_PARSE_STATUS_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_PARSE_CANCEL': {
      (async () => {
        try {
          const hash = message.hash;
          if (!hash) {
            sendResponse({ error: 'INVALID_HASH' });
            return;
          }
          activePdfParses.delete(hash);
          await setPdfSessionProgress(hash, { status: 'cancelled' });
          if (await hasOffscreenDocument()) {
            await new Promise((resolve) => {
              chrome.runtime.sendMessage({ target: 'offscreen-pdf', type: 'OFFSCREEN_CANCEL_PDF', hash }, () => {
                void chrome.runtime.lastError;
                resolve();
              });
            });
          }
          const rec = await CapsuleVault.getResource(hash).catch(() => null);
          if (rec && !rec.readable && (rec.parseStatus === 'parsing' || rec.parseStatus === 'pending')) {
            await CapsuleVault.updateResource(hash, { parseStatus: 'cancelled' }).catch(() => {});
          }
          scheduleOffscreenIdleClose();
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_PARSE_CANCEL_FAILED' });
        }
      })();
      return true;
    }

    case 'OFFSCREEN_PARSE_PROGRESS': {
      if (sender.id !== chrome.runtime.id) {
        sendResponse({ error: 'UNAUTHORIZED' });
        return false;
      }
      (async () => {
        try {
          if (message.hash) {
            await setPdfSessionProgress(message.hash, {
              status: 'parsing',
              page: Number(message.page || 0),
              total: Number(message.total || 0)
            });
          }
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'PROGRESS_UPDATE_FAILED' });
        }
      })();
      return true;
    }

    case 'OFFSCREEN_PARSE_DONE': {
      if (sender.id !== chrome.runtime.id) {
        sendResponse({ error: 'UNAUTHORIZED' });
        return false;
      }
      (async () => {
        try {
          if (message.hash) {
            activePdfParses.delete(message.hash);
            await setPdfSessionProgress(message.hash, {
              status: message.status || 'failed',
              pages: Number(message.pages || 0),
              tokens: Number(message.tokens || 0),
              truncated: !!message.truncated,
              error: message.error || ''
            });
          }
          scheduleOffscreenIdleClose();
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'DONE_UPDATE_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_LIST': {
      (async () => {
        try {
          if (sender?.id !== chrome.runtime.id) {
            sendResponse({ error: 'FORBIDDEN' });
            return;
          }
          const [files, stats] = await Promise.all([
            CapsuleVault.listResources(),
            CapsuleVault.stats()
          ]);
          sendResponse({ ok: true, files, stats });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_LIST_FAILED', files: [], stats: { resources: 0, chunks: 0, totalBytes: 0 } });
        }
      })();
      return true;
    }

    case 'RESOURCE_CLEAR_ALL': {
      (async () => {
        try {
          if (sender?.id !== chrome.runtime.id) {
            sendResponse({ error: 'FORBIDDEN' });
            return;
          }
          await CapsuleVault.clearAll();
          await chrome.storage.local.remove('ciCapturedByUrl').catch(() => {});
          if (chrome.storage?.session) {
            try {
              const allSession = await chrome.storage.session.get(null);
              const capKeys = Object.keys(allSession || {}).filter((k) => k.startsWith('ciCaptured:'));
              if (capKeys.length > 0) await chrome.storage.session.remove(capKeys);
            } catch (_) {}
          }
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_CLEAR_ALL_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_SET_NOTE': {
      (async () => {
        try {
          if (sender?.id !== chrome.runtime.id) {
            sendResponse({ ok: false, error: 'FORBIDDEN' });
            return;
          }
          const targetHash = message.id || message.hash;
          if (!targetHash) {
            sendResponse({ ok: false, error: 'INVALID_HASH' });
            return;
          }
          const cleanNote = CapsuleResourceTools.normalizeResourceNote(message.note || '');
          const updated = await CapsuleVault.updateResource(targetHash, { note: cleanNote });
          if (!updated) {
            sendResponse({ ok: false, error: 'NOT_FOUND' });
            return;
          }
          sendResponse({ ok: true, note: cleanNote });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || 'RESOURCE_SET_NOTE_FAILED' });
        }
      })();
      return true;
    }

    case 'RESOURCE_DELETE': {
      (async () => {
        try {
          if (sender?.id !== chrome.runtime.id) {
            sendResponse({ error: 'FORBIDDEN' });
            return;
          }
          const hash = message.hash;
          await CapsuleVault.deleteResource(hash);
          try {
            const lRes = await chrome.storage.local.get('ciCapturedByUrl');
            const byUrl = lRes?.ciCapturedByUrl;
            if (byUrl && typeof byUrl === 'object') {
              let changed = false;
              for (const key of Object.keys(byUrl)) {
                const arr = Array.isArray(byUrl[key]) ? byUrl[key] : [];
                const filtered = arr.filter((it) => it?.hash !== hash);
                if (filtered.length !== arr.length) {
                  changed = true;
                  if (filtered.length > 0) byUrl[key] = filtered;
                  else delete byUrl[key];
                }
              }
              if (changed) await chrome.storage.local.set({ ciCapturedByUrl: byUrl });
            }
          } catch (_) {}
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'RESOURCE_DELETE_FAILED' });
        }
      })();
      return true;
    }

    default:
      sendResponse({ error: 'Unknown message type' });
      return false;
  }
});

function detectPlatform(url) {
  if (!url) return 'unknown';
  if (url.includes('chatgpt.com') || url.includes('openai.com')) return 'chatgpt';
  if (url.includes('claude.ai')) return 'claude';
  if (url.includes('gemini.google.com')) return 'gemini';
  if (url.includes('deepseek.com')) return 'deepseek';
  if (url.includes('mail.google.com')) return 'gmail';
  if (url.includes('copilot.microsoft.com')) return 'copilot';
  if (url.includes('perplexity.ai')) return 'perplexity';
  if (url.includes('poe.com')) return 'poe';
  if (url.includes('phind.com')) return 'phind';
  if (url.includes('you.com')) return 'you';
  if (url.includes('kagi.com')) return 'kagi';
  return 'unknown';
}

// Auto-sync every 5 minutes
let syncIntervalId = null;

chrome.runtime.onStartup.addListener(() => {
  startAutoSync();
});

chrome.runtime.onInstalled.addListener(() => {
  startAutoSync();
});

function startAutoSync() {
  if (syncIntervalId) clearInterval(syncIntervalId);
  syncIntervalId = setInterval(async () => {
    const consented = await hasUserConsent();
    if (!consented) return;
    const result = await chrome.storage.local.get(['settings', 'authToken']);
    if (result.settings?.autoSync && result.authToken) {
      try { await syncToServer(); } catch {}
    }
  }, 300000);
}

chrome.runtime.onSuspend.addListener(() => {
  if (syncIntervalId) clearInterval(syncIntervalId);
});

async function syncToServer() {
  const result = await chrome.storage.local.get(['authToken', 'capsules', 'lastSync', 'supabaseUrl', 'supabaseKey', 'user']);
  const user = result.user;

  const sb = await SupabaseClient.ensureInitialized();
  if (sb && user) {
    const capsules = result.capsules || [];
    const since = result.lastSync || 0;
    const toSync = capsules.filter(c => (c.metadata?.updatedAt || c.createdAt || 0) > since);
    if (toSync.length === 0) return { synced: 0 };

    let successCount = 0;
    for (const capsule of toSync) {
      try {
        const uuid = (capsule.id && capsule.id.length === 36 && !capsule.id.includes('cap_'))
          ? capsule.id
          : ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); }));

        capsule.id = uuid;

        const dbObj = {
          id: uuid,
          user_id: user.id,
          title: capsule.title || 'Untitled',
          content: JSON.stringify({
            content: capsule.content || '',
            attachments: capsule.attachments || [],
            resourcesDetected: capsule.resourcesDetected || [],
            includeSummary: !!capsule.includeSummary,
            linkFiles: !!capsule.linkFiles,
            resourceIds: capsule.resourceIds || [],
            savingsPercent: capsule.savingsPercent || 0,
            rawTokens: capsule.rawTokens || 0,
            compressedTokens: capsule.compressedTokens || 0,
            platform: capsule.platform || 'unknown',
            sourceUrl: capsule.sourceUrl || '',
            folderId: capsule.folderId || 'default',
            tags: capsule.tags || [],
            messageCount: capsule.messageCount || 1,
            updatedAt: capsule.metadata?.updatedAt || capsule.updatedAt || Date.now(),
            version: capsule.metadata?.version || 1,
            versionHistory: capsule.metadata?.versionHistory || []
          })
        };

        const { error } = await sb.from('capsules').upsert(dbObj);
        if (!error) {
          successCount++;
        }
      } catch (e) {
        console.error('[Background Sync] Supabase capsule sync failed:', e);
      }
    }
    await chrome.storage.local.set({ capsules, lastSync: Date.now() });
    return { synced: successCount };
  }

  if (!result.authToken) return { synced: 0 };

  const capsules = result.capsules || [];
  const since = result.lastSync || 0;
  const toSync = capsules.filter(c => (c.metadata?.updatedAt || c.createdAt || 0) > since);

  if (toSync.length === 0) return { synced: 0 };

  const sanitizedCapsules = toSync.map(({ resourcePack, resourceQuery, rawTranscript, rawContent, ...rest }) => rest);

  const response = await fetch('/api/sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${result.authToken}`
    },
    body: JSON.stringify({ capsules: sanitizedCapsules })
  });

  if (response.ok) {
    await chrome.storage.local.set({ lastSync: Date.now() });
    return { synced: toSync.length };
  }
  throw new Error('Sync failed');
}

async function syncFromServer() {
  const result = await chrome.storage.local.get(['authToken', 'supabaseUrl', 'supabaseKey', 'user', 'supabaseSession', 'capsules', 'lastSync']);
  const sb = await SupabaseClient.ensureInitialized();
  let userId = null;
  const session = await SupabaseClient.getSession();
  if (session?.user?.id) {
    userId = session.user.id;
  } else {
    const u = await SupabaseClient.getUser();
    if (u?.id) userId = u.id;
  }
  if (!userId && result.user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.user.id)) {
    userId = result.user.id;
  }

  if (userId && result.user && result.user.id !== userId) {
    result.user.id = userId;
    await chrome.storage.local.set({ user: result.user });
  }

  if (sb && (result.authToken || result.supabaseSession || userId)) {
    try {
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
        const existingLocal = Array.isArray(result.capsules) ? result.capsules : [];
        const localById = new Map(existingLocal.map(c => [c.id, c]));
        const localCapsules = data.map(row => {
          let parsed = {};
          try {
            parsed = JSON.parse(row.content);
          } catch (e) {
            parsed = { content: row.content };
          }
          const local = localById.get(row.id);
          const cap = {
            id: row.id,
            title: row.title,
            content: parsed.content || '',
            platform: parsed.platform || 'unknown',
            sourceUrl: parsed.sourceUrl || '',
            folderId: parsed.folderId || 'default',
            tags: parsed.tags || [],
            messageCount: parsed.messageCount || 1,
            savingsPercent: parsed.savingsPercent ?? local?.savingsPercent ?? 0,
            rawTokens: parsed.rawTokens ?? local?.rawTokens ?? 0,
            compressedTokens: parsed.compressedTokens ?? local?.compressedTokens ?? 0,
            resourcesDetected: parsed.resourcesDetected ?? local?.resourcesDetected ?? [],
            includeSummary: parsed.includeSummary ?? local?.includeSummary ?? false,
            linkFiles: parsed.linkFiles ?? local?.linkFiles ?? false,
            resourceIds: parsed.resourceIds ?? local?.resourceIds ?? [],
            createdAt: new Date(row.created_at).getTime(),
            updatedAt: parsed.updatedAt || new Date(row.created_at).getTime(),
            metadata: {
              createdAt: new Date(row.created_at).getTime(),
              updatedAt: parsed.updatedAt || new Date(row.created_at).getTime(),
              version: parsed.version || 1,
              versionHistory: parsed.versionHistory || []
            }
          };
          if (local) {
            if (local.rawTranscript !== undefined) cap.rawTranscript = local.rawTranscript;
            if (local.rawContent !== undefined) cap.rawContent = local.rawContent;
            if (local.resourcePack !== undefined) cap.resourcePack = local.resourcePack;
            if (local.resourceQuery !== undefined) cap.resourceQuery = local.resourceQuery;
            cap.attachments = local.attachments || parsed.attachments || [];
          } else if (parsed.attachments) {
            cap.attachments = parsed.attachments;
          }
          return cap;
        });
        const serverIds = new Set(localCapsules.map(c => c.id));
        const localOnly = existingLocal.filter(c => !serverIds.has(c.id));
        const merged = [...localCapsules, ...localOnly].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const nextLastSync = localOnly.length > 0 ? (result.lastSync || 0) : Date.now();
        await chrome.storage.local.set({
          capsules: merged,
          lastSync: nextLastSync
        });
        return { downloaded: localCapsules.length };
      }
    } catch (e) {
      console.error('[Background Sync] Supabase download failed:', e);
    }
  }

  if (!result.authToken) return { downloaded: 0 };

  const response = await fetch('/api/capsules', {
    headers: { 'Authorization': `Bearer ${result.authToken}` }
  });

  if (response.ok) {
    const data = await response.json();
    const capsules = data.capsules || data || [];
    await chrome.storage.local.set({
      capsules,
      lastSync: Date.now()
    });
    return { downloaded: capsules.length };
  }
  return { downloaded: 0 };
}