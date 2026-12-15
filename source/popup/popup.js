// ============================================
// Capsule Infinity - Popup Logic
// ============================================

const originalWarn = console.warn;
console.warn = function(...args) {
  if (args[0] && typeof args[0] === 'string' && args[0].includes('Multiple GoTrueClient instances detected')) {
    return;
  }
  originalWarn.apply(console, args);
};

(function () {
  'use strict';

  const API = window.CapsuleAPI;
  const Storage = window.CapsuleStorage;
  const Utils = window.CapsuleUtils;

  // Auth state change and UI refresh listener
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'AUTH_SUCCESS') {
      const user = message.user;
      showToast(`Welcome, ${user.name || 'User'}!`, 'success');
      showDashboard(user);
    } else if (message.action === 'REFRESH_CAPSULES_UI') {
      loadDashboardData({ triggerSync: false });
    }
  });

  // ---- DOM refs ----
  const $ = (sel) => document.querySelector(sel);
  const loginScreen = $('#loginScreen');
  const dashboardScreen = $('#dashboardScreen');
  const mainHeader = $('#mainHeader');
  const loginError = $('#loginError');
  const loginForm = $('#loginForm');
  const registerForm = $('#registerForm');
  const userDropdown = $('#userDropdown');

  // ---- Platform colors ----
  const PLATFORM_COLORS = {
    chatgpt: '#10a37f', claude: '#d97706', gemini: '#4285f4',
    deepseek: '#4f46e5', gmail: '#ea4335', copilot: '#0078d4',
    perplexity: '#20b2aa', poe: '#6366f1', phind: '#3b82f6',
    you: '#f97316', kagi: '#eab308', unknown: '#64748b'
  };

  // ---- Toast ----
  function showToast(message, type = 'info') {
    const container = $('#toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => { toast.style.opacity = '0'; toast.style.transform = 'translateY(8px)'; toast.style.transition = 'all 0.2s'; }, 2500);
    setTimeout(() => toast.remove(), 2800);
  }

  // ---- Auth ----
  function showLoginError(msg) {
    loginError.textContent = msg;
    loginError.classList.add('visible');
    setTimeout(() => loginError.classList.remove('visible'), 4000);
  }

  function showScreen(screen) {
    loginScreen.classList.remove('active');
    dashboardScreen.classList.remove('active');
    screen.classList.add('active');
    mainHeader.style.display = screen === dashboardScreen ? 'flex' : 'none';
  }

  async function init() {
    // Read and display manifest version
    try {
      const manifest = chrome.runtime.getManifest();
      if (manifest?.version) {
        const badge = $('#headerBadge');
        if (badge) badge.textContent = `v${manifest.version}`;
        const footerVer = $('#footerVersion');
        if (footerVer) footerVer.textContent = manifest.version;
      }
    } catch {}

    // Configure API
    if (API) await API.configure();

    // Check data notice and consent
    const consentRes = await chrome.storage.local.get('consent');
    if (!consentRes?.consent?.accepted) {
      showConsentModal();
    }

    const linkPrivacy = $('#linkPrivacyPopup');
    if (linkPrivacy) {
      linkPrivacy.addEventListener('click', (e) => {
        e.preventDefault();
        showConsentModal({ forceWithdrawalOption: true });
      });
    }

    const result = await chrome.storage.local.get(['authToken', 'user', 'googleAuth']);
    if (result.authToken || result.user) {
      showDashboard(result.user);
    } else {
      showScreen(loginScreen);
    }
  }

  // =============================================
  // DATA NOTICE & CONSENT MODAL
  // =============================================
  async function showConsentModal({ forceWithdrawalOption = false } = {}) {
    const existing = document.getElementById('ci-consent-modal');
    if (existing) existing.remove();

    const consentRes = await chrome.storage.local.get('consent');
    const isAccepted = !!(consentRes.consent && consentRes.consent.accepted);

    const modal = document.createElement('div');
    modal.id = 'ci-consent-modal';
    modal.className = 'modal-overlay open';
    modal.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.75);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;';

    const showWithdraw = forceWithdrawalOption || isAccepted;

    modal.innerHTML = `
      <div style="background:#1d1d25;border:1px solid rgba(255,255,255,0.12);border-radius:14px;width:100%;max-width:350px;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 16px 40px rgba(0,0,0,0.6);overflow:hidden;font-family:inherit;color:#ffffff;text-align:left;">
        <div style="padding:14px 16px 12px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
          <div style="display:flex;align-items:center;gap:8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6b58ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
            <h3 style="font-size:14px;font-weight:600;margin:0;color:#ffffff;letter-spacing:-0.01em;">Data Notice & Consent</h3>
          </div>
          <button id="ciConsentCloseTop" style="background:none;border:none;color:#9d9db5;font-size:18px;cursor:pointer;padding:0;line-height:1;">✕</button>
        </div>
        <div style="padding:14px 16px;overflow-y:auto;font-size:11.5px;line-height:1.5;color:#9d9db5;flex:1;">
          <p style="margin:0 0 10px;color:#e2e8f0;font-size:11.5px;">
            Capsule Infinity turns your AI chats into reusable knowledge capsules. Before using capture or cloud features, please review how your data is handled:
          </p>
          <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);border-radius:9px;padding:10px;margin-bottom:10px;display:flex;flex-direction:column;gap:8px;">
            <div>
              <strong style="color:#ffffff;display:block;margin-bottom:2px;">• What is sent:</strong>
              <span>Only the AI conversations you choose to capture, together with the webpage title and source URL.</span>
            </div>
            <div>
              <strong style="color:#ffffff;display:block;margin-bottom:2px;">• Who receives it:</strong>
              <span>Our backend server and AI service providers (Google Gemini and Groq) process your conversation text under their respective privacy policies and terms to generate structured summaries when you are signed in (signed-out captures are processed locally on your device). When signed in, our cloud provider (Supabase) securely syncs your capsules, folders, and profile.</span>
            </div>
            <div>
              <strong style="color:#ffffff;display:block;margin-bottom:2px;">• Your privacy:</strong>
              <span>We never sell your data and never use it for advertising, tracking, or credit scoring.</span>
            </div>
          </div>
          <p style="margin:0 0 8px;">
            Read our full <a href="https://github.com/ahmadiscoding/capsule-infinity-chrome-extension/blob/main/PRIVACY_POLICY.md" target="_blank" rel="noopener" style="color:#a78bfa;text-decoration:underline;">Privacy Policy</a>.
          </p>
          <p style="margin:0;font-size:10.5px;color:#71717a;font-style:italic;">
            Note: Without your agreement, conversation capture, AI summarization, and cloud sign-in remain disabled.
          </p>
        </div>
        <div style="padding:10px 16px;border-top:1px solid rgba(255,255,255,0.08);background:rgba(0,0,0,0.2);display:flex;gap:8px;justify-content:flex-end;flex-shrink:0;">
          ${showWithdraw ? `
            <button id="ciConsentWithdrawBtn" style="padding:7px 12px;border-radius:7px;border:1px solid rgba(239,68,68,0.3);background:rgba(239,68,68,0.1);color:#fca5a5;font-size:11.5px;font-weight:600;cursor:pointer;">Withdraw consent</button>
            <button id="ciConsentCloseBtn" style="padding:7px 12px;border-radius:7px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.05);color:#ffffff;font-size:11.5px;font-weight:500;cursor:pointer;">Close</button>
          ` : `
            <button id="ciConsentNotNowBtn" style="padding:7px 12px;border-radius:7px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.05);color:#9d9db5;font-size:11.5px;font-weight:500;cursor:pointer;">Not now</button>
            <button id="ciConsentAgreeBtn" style="padding:7px 15px;border-radius:7px;border:none;background:#6b58ff;color:#ffffff;font-size:11.5px;font-weight:600;cursor:pointer;">I Agree</button>
          `}
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    modal.querySelector('#ciConsentCloseTop').onclick = () => modal.remove();

    if (showWithdraw) {
      modal.querySelector('#ciConsentCloseBtn').onclick = () => modal.remove();
      modal.querySelector('#ciConsentWithdrawBtn').onclick = async () => {
        await chrome.storage.local.remove('consent');
        modal.remove();
        showToast('Consent withdrawn. Capture and cloud sync are now disabled.', 'info');
      };
    } else {
      modal.querySelector('#ciConsentNotNowBtn').onclick = () => {
        modal.remove();
        showToast('Consent not accepted. Capture and cloud sync remain off.', 'info');
      };
      modal.querySelector('#ciConsentAgreeBtn').onclick = async () => {
        await chrome.storage.local.set({
          consent: { accepted: true, version: 1, at: Date.now() }
        });
        modal.remove();
        showToast('Notice accepted. All features are enabled.', 'success');
        const res = await chrome.storage.local.get(['authToken', 'user']);
        if (res.authToken || res.user) {
          loadDashboardData({ triggerSync: true });
        }
      };
    }
  }

  let hasRenderedDashboardOnce = false;
  let lastDashboardSig = '';
  let popupSyncInFlight = false;
  let popupSyncIndicatorTimer = null;

  function computeDashboardSig(capsules, folders) {
    const capSig = (capsules || []).map((c) => `${c?.id || ''}:${c?.updatedAt || c?.createdAt || 0}`).join('|');
    const foldSig = (folders || []).map((f) => `${f?.id || ''}:${f?.name || ''}`).join('|');
    return `${capSig}::${foldSig}`;
  }

  function showDashboard(user) {
    showScreen(dashboardScreen);
    if (user) {
      const name = user.name || user.email || 'User';
      $('#userName').textContent = name.length > 14 ? name.slice(0, 14) + '…' : name;
      $('#userAvatar').textContent = (name[0] || 'U').toUpperCase();
    }
    loadDashboardData({ triggerSync: true });
  }

  async function loadDashboardData({ triggerSync = false } = {}) {
    const t0 = performance.now();
    try {
      const cached = await chrome.storage.local.get(['capsules', 'folders', 'consent', 'authToken', 'user']);
      const rawCaps = Array.isArray(cached.capsules) ? cached.capsules : [];
      const capsules = [...rawCaps].sort((a, b) => (b?.updatedAt || b?.createdAt || 0) - (a?.updatedAt || a?.createdAt || 0));
      const folders = Array.isArray(cached.folders) ? cached.folders : [];
      const sig = computeDashboardSig(capsules, folders);

      if (!hasRenderedDashboardOnce || sig !== lastDashboardSig) {
        $('#statTotal').textContent = capsules.length;
        $('#statFolders').textContent = folders.length;
        $('#statTeams').textContent = 0;
        renderRecentCapsules(capsules.slice(0, 6));
        const elapsedMs = Math.round(performance.now() - t0);
        if (typeof ciLog === 'function') {
          if (!hasRenderedDashboardOnce) ciLog('popup-first-render', { ms: elapsedMs });
          else ciLog('popup-refresh-render', { ms: elapsedMs });
        }
        hasRenderedDashboardOnce = true;
        lastDashboardSig = sig;
      }

      if (triggerSync && !popupSyncInFlight && cached.consent?.accepted && (cached.authToken || cached.user)) {
        popupSyncInFlight = true;
        const syncEl = $('#popupSyncStatus');
        if (popupSyncIndicatorTimer) clearTimeout(popupSyncIndicatorTimer);
        popupSyncIndicatorTimer = setTimeout(() => {
          if (syncEl) syncEl.style.display = 'inline';
        }, 5000);

        chrome.runtime.sendMessage({ type: 'SYNC_FROM_SERVER' }, () => {
          if (popupSyncIndicatorTimer) {
            clearTimeout(popupSyncIndicatorTimer);
            popupSyncIndicatorTimer = null;
          }
          if (syncEl) syncEl.style.display = 'none';
          popupSyncInFlight = false;
          if (!chrome.runtime.lastError) {
            loadDashboardData({ triggerSync: false });
          }
        });
      }
    } catch (err) {
      console.error('[Popup] Dashboard load error:', err);
      showToast('Failed to load cached capsules: ' + (err?.message || 'Unknown error'), 'error');
    }
  }

  function renderRecentCapsules(capsules) {
    const container = $('#recentCapsules');
    if (!capsules || capsules.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><img src="../assets/logo-square-512.png" alt="Capsule Infinity" style="width:40px;height:40px;opacity:1;"></div>
          <div class="empty-state-title">No capsules yet.</div>
          <div class="empty-state-text">Start by capturing a conversation!</div>
        </div>`;
      return;
    }

    container.innerHTML = capsules.map(c => {
      const platform = c.platform || c.metadata?.platform || 'unknown';
      const color = PLATFORM_COLORS[platform] || PLATFORM_COLORS.unknown;
      const title = c.title || 'Untitled Capsule';
      const time = Utils?.timeAgo ? Utils.timeAgo(c.updatedAt || c.createdAt || Date.now()) : '';
      const words = Utils?.wordCount ? Utils.wordCount(c.content || '') : 0;
      const truncatedTitle = Utils?.truncate ? Utils.truncate(title, 38) : (title.length > 38 ? title.slice(0, 38) + '…' : title);
      const savingsBadge = c.savingsPercent > 0 ? `<span style="font-size:9px;font-weight:600;color:#10b981;background:rgba(16,185,129,0.12);padding:1px 6px;border-radius:8px;margin-left:4px;">⚡ ${c.savingsPercent}%</span>` : '';

      return `
        <div class="capsule-item" data-id="${c.id}">
          <div class="capsule-platform-dot" style="background:${color}"></div>
          <div class="capsule-info">
            <div class="capsule-title" title="${escHtml(title)}">${escHtml(truncatedTitle)}</div>
            <div class="capsule-meta">
              <span class="capsule-platform-tag">${platform}</span>
              ${savingsBadge}
              <span>${words}w</span>
              <span>${time}</span>
            </div>
          </div>
          <div class="capsule-actions-popup">
            <button class="capsule-action-btn" title="Insert into active AI chat" data-action="use-in-chat" data-id="${c.id}" style="width:auto;padding:0 7px;font-size:10px;font-weight:600;background:#6366f1;color:#fff;">Use in chat</button>
            <button class="capsule-action-btn" title="Copy content" data-action="copy" data-id="${c.id}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg></button>
            <button class="capsule-action-btn danger" title="Delete" data-action="delete" data-id="${c.id}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg></button>
          </div>
        </div>`;
    }).join('');

    // Use in chat button handler
    container.querySelectorAll('[data-action="use-in-chat"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (Utils?.useCapsuleInChat) {
          await Utils.useCapsuleInChat(btn.dataset.id, btn, showToast);
        }
      });
    });

    // Copy button handler
    container.querySelectorAll('[data-action="copy"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const capsule = capsules.find(c => c.id === id);
        if (capsule?.content && Utils?.copyToClipboard) {
          const mode = Utils.chooseCopyMode ? await Utils.chooseCopyMode(btn, capsule) : 'context';
          if (!mode) return;
          const includeResources = mode === 'both';
          const copyText = Utils.formatCapsuleForClipboard ? Utils.formatCapsuleForClipboard(capsule, { includeResources }) : Utils.formatWithSystemContext(capsule.content);
          await Utils.copyToClipboard(copyText);
          if (typeof ciLog === 'function') {
            ciLog('inject', {
              path: 'popup-copy',
              capsuleId: String(capsule.id || '').slice(0, 8),
              includeSummary: includeResources,
              packLen: (capsule.resourcePack || '').length,
              idsCount: (capsule.resourceIds || []).length,
              detectedCount: (capsule.resourcesDetected || []).length,
              composeUsed: typeof CapsuleResourceTools !== 'undefined',
              bannerShown: false,
              reason: 'clipboard-copy-no-banner'
            });
          }
          const toastMsg = Utils.getCopyToastText ? Utils.getCopyToastText(mode, capsule, Utils._lastCopyModeWasStored) : 'Copied to clipboard!';
          showToast(toastMsg, 'success');
        }
      });
    });

    // Delete button handler
    container.querySelectorAll('[data-action="delete"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        try {
          if (API) { try { await API.deleteCapsule(id); } catch {} }
          await Storage.deleteCapsule(id);
          showToast('Capsule deleted', 'success');
          loadDashboardData();
        } catch (err) {
          showToast('Failed to delete', 'error');
        }
      });
    });
  }

  // ---- Login handlers ----
  $('#loginBtn').addEventListener('click', async () => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to sign in.', 'info');
      return;
    }

    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;

    if (!email || !password) { showLoginError('Please enter email and password'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showLoginError('Please enter a valid email'); return; }

    const btn = $('#loginBtn');
    btn.disabled = true;
    btn.innerHTML = '<div class="spinner"></div>';

    try {
      const data = await API.login(email, password);
      if (data?.token) {
        showToast('Welcome back!', 'success');
        showDashboard(data.user);
      } else {
        showLoginError(data?.error || 'Login failed');
      }
    } catch (err) {
      showLoginError(err.message || 'Connection failed. Check API settings.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });

  $('#registerBtn').addEventListener('click', async () => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to sign in.', 'info');
      return;
    }

    const name = $('#regName').value.trim();
    const email = $('#regEmail').value.trim();
    const password = $('#regPassword').value;

    if (!name || !email || !password) { showLoginError('All fields are required'); return; }
    if (password.length < 6) { showLoginError('Password must be at least 6 characters'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showLoginError('Please enter a valid email'); return; }

    const btn = $('#registerBtn');
    btn.disabled = true;
    btn.innerHTML = '<div class="spinner"></div>';

    try {
      const data = await API.register(email, password, name);
      if (data?.token) {
        showToast('Account created!', 'success');
        showDashboard(data.user);
      } else if (data?.confirmationSent) {
        showToast('Verification email sent! Check your inbox.', 'success');
        $('#showLogin').click();
      } else {
        showLoginError(data?.error || 'Registration failed');
      }
    } catch (err) {
      showLoginError(err.message || 'Connection failed. Check API settings.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
  });

  // Universal Google OAuth Flow using background delegation
  async function handleGoogleAuth() {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to sign in.', 'info');
      return;
    }

    const btn = $('#googleLoginBtn') || $('#googleRegBtn');
    const orgText = btn ? btn.textContent : 'Sign in with Google';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<div class="spinner"></div>';
    }

    try {
      const response = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: 'TRIGGER_GOOGLE_AUTH' }, (res) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else if (res?.error) {
            reject(new Error(res.error));
          } else {
            resolve(res);
          }
        });
      });

      if (response && response.success) {
        showToast(`Welcome, ${response.user.name || 'User'}!`, 'success');
        showDashboard(response.user);
      }
    } catch (err) {
      console.error('[Google Auth Error] Sign-in failed:', err);
      showToast(`Google Sign-in failed: ${err.message || 'Please check your connection or try again.'}`, 'error');
      showScreen(loginScreen);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orgText;
      }
    }
  }

  $('#googleLoginBtn').addEventListener('click', handleGoogleAuth);
  $('#googleRegBtn').addEventListener('click', handleGoogleAuth);

  // Toggle login/register
  $('#showRegister').addEventListener('click', () => {
    loginForm.style.display = 'none';
    registerForm.style.display = 'block';
    loginError.classList.remove('visible');
  });
  $('#showLogin').addEventListener('click', () => {
    registerForm.style.display = 'none';
    loginForm.style.display = 'block';
    loginError.classList.remove('visible');
  });

  // Enter key for login/register
  $('#loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#loginBtn').click(); });
  $('#regPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#registerBtn').click(); });

  // ---- User dropdown ----
  $('#userMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    userDropdown.classList.toggle('open');
  });
  document.addEventListener('click', () => userDropdown.classList.remove('open'));

  async function performLogout() {
    try {
      const res = await chrome.storage.local.get('authToken');
      const token = res.authToken;
      if (token) {
        await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'CLEAR_AUTH_TOKEN', token }, () => {
            resolve();
          });
        });
      }
      if (API) await API.clearAuth();
      if (Storage) {
        try {
          const sb = await Storage.initSupabase();
          if (sb) {
            await sb.auth.signOut();
          }
        } catch (e) {
          console.warn('[Popup Logout] Supabase signOut error:', e);
        }
      }
      globalThis.supabaseInstance = null;
      await chrome.storage.local.remove(['authToken', 'user', 'googleAuth', 'lastSync', 'supabaseSession']);
      showToast('Signed out', 'info');
      setTimeout(() => location.reload(), 300);
    } catch (err) {
      console.error('Logout failed:', err);
    }
  }

  $('#dropdownLogout').addEventListener('click', async () => {
    userDropdown.classList.remove('open');
    await performLogout();
  });

  // Account profile & delete
  $('#dropdownAccount').addEventListener('click', async () => {
    userDropdown.classList.remove('open');
    showAccountProfile();
  });

  async function showAccountProfile() {
    document.getElementById('accountModal')?.remove();
    let result = await chrome.storage.local.get('user');
    let user = result.user || {};
    try {
      if (typeof SupabaseClient !== 'undefined') {
        const liveUser = await SupabaseClient.getUser();
        if (liveUser) {
          user = {
            id: liveUser.id,
            email: liveUser.email,
            name: liveUser.user_metadata?.full_name || liveUser.user_metadata?.name || user.name || liveUser.email?.split('@')[0] || 'User',
            createdAt: user.createdAt || Date.now()
          };
          await chrome.storage.local.set({ user });
        }
      }
    } catch {}

    const email = user.email || 'N/A';
    const name = user.name || 'User';
    const created = user.createdAt ? new Date(user.createdAt).toLocaleDateString() : 'N/A';
    const id = user.id || 'N/A';

    const stats = await Storage.getStats();

    const modal = document.createElement('div');
    modal.id = 'accountModal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:200;display:flex;align-items:center;justify-content:center;';
    modal.innerHTML = `
      <div style="background:#1a1a2e;border:1px solid rgba(255,255,255,0.1);border-radius:16px;width:340px;max-height:90vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,0.5);">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:18px 20px 14px;border-bottom:1px solid rgba(255,255,255,0.06);">
          <span style="font-size:15px;font-weight:700;color:#e2e8f0;">My Account</span>
          <button id="accountClose" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:20px;padding:2px 4px;border-radius:4px;">&times;</button>
        </div>
        <div style="padding:20px;">
          <div style="text-align:center;margin-bottom:18px;">
            <div style="width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#a855f7);display:flex;align-items:center;justify-content:center;font-size:24px;color:white;margin:0 auto 10px;font-weight:700;">${name[0]?.toUpperCase() || 'U'}</div>
            <div style="font-size:16px;font-weight:700;color:#e2e8f0;">${escHtml(name)}</div>
            <div style="font-size:13px;color:#64748b;margin-top:2px;">${escHtml(email)}</div>
          </div>
          <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);border-radius:10px;padding:14px;">
            <div style="display:flex;justify-content:space-between;margin-bottom:10px;">
              <span style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;">Member Since</span>
              <span style="font-size:12px;color:#e2e8f0;">${created}</span>
            </div>
            <div style="display:flex;justify-content:space-between;margin-bottom:10px;">
              <span style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;">Capsules</span>
              <span style="font-size:12px;color:#e2e8f0;">${stats.totalCapsules}</span>
            </div>
            <div style="display:flex;justify-content:space-between;margin-bottom:10px;">
              <span style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;">Total Words</span>
              <span style="font-size:12px;color:#e2e8f0;">${stats.totalWords}</span>
            </div>
            <div style="display:flex;justify-content:space-between;">
              <span style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;">User ID</span>
              <span style="font-size:10px;color:#475569;font-family:monospace;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(id)}</span>
            </div>
          </div>
          <div style="margin-top:20px;padding-top:16px;border-top:1px solid rgba(255,255,255,0.06);">
            <button id="accountDeleteBtn" style="width:100%;padding:10px;border-radius:8px;border:1px solid rgba(239,68,68,0.3);background:rgba(239,68,68,0.08);color:#fca5a5;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;transition:all 0.2s;">
              Sign out and clear local data
            </button>
            <div style="font-size:11px;color:#475569;text-align:center;margin-top:8px;line-height:1.4;">Clears local data and signs out. Does not delete cloud account.</div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    modal.querySelector('#accountClose').onclick = () => modal.remove();
    modal.onclick = (e) => { if (e.target === modal) modal.remove(); };

    modal.querySelector('#accountDeleteBtn').onclick = async () => {
      if (!confirm('This will clear all local capsules, settings, and sign you out of this device. Your cloud account remains intact. Continue?')) return;

      const btn = modal.querySelector('#accountDeleteBtn');
      btn.textContent = 'Clearing...';
      btn.disabled = true;

      try {
        modal.remove();
        if (API) await API.clearAuth();
        await chrome.storage.local.clear();
        showToast('Signed out and local data cleared', 'info');
        showScreen(loginScreen);
      } catch {
        await chrome.storage.local.clear();
        modal.remove();
        showToast('Signed out and local data cleared', 'info');
        showScreen(loginScreen);
      }
    };
  }

  function escHtml(s) { if(!s)return''; const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }

  $('#dropdownSync').addEventListener('click', async () => {
    userDropdown.classList.remove('open');
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to sync.', 'info');
      return;
    }
    showToast('Syncing…', 'info');
    try {
      chrome.runtime.sendMessage({ type: 'SYNC_TO_SERVER' }, (resp) => {
        if (resp?.error) showToast(resp.error, 'error');
        else showToast('Synced!', 'success');
        loadDashboardData();
      });
    } catch {
      showToast('Sync failed', 'error');
    }
  });

  $('#dropdownExport').addEventListener('click', async () => {
    userDropdown.classList.remove('open');
    try {
      let data;
      if (API) {
        data = await API.exportAll();
      }
      if (!data) {
        data = await Storage.exportCapsules();
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `capsule-infinity-export-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported!', 'success');
    } catch {
      showToast('Export failed', 'error');
    }
  });

  async function handleFeedbackClick() {
    if (userDropdown) userDropdown.classList.remove('open');
    let user = null;
    try {
      if (typeof SupabaseClient !== 'undefined') {
        user = await SupabaseClient.getUser();
      }
    } catch (e) {}

    const recipient = 'capsuleinfinity.support@gmail.com';
    const subject = 'Capsule Infinity Feedback & Support';
    const body = 
      `Hi Support Team,\n\n` +
      `User ID: ${user?.id || 'N/A'}\nAccount Email: ${user?.email || 'N/A'}\n\n` +
      `Feedback or Support Request:\n`;

    if (typeof CapsuleUtils !== 'undefined' && CapsuleUtils.openGmailCompose) {
      CapsuleUtils.openGmailCompose(recipient, subject, body);
    } else {
      const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipient)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.open(url, '_blank');
    }
  }

  $('#floatingFeedbackBtn')?.addEventListener('click', async (e) => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to submit feedback.', 'info');
      return;
    }
    handleFeedbackClick(e);
  });

  // ---- Quick Actions ----
  $('#qaCapture').addEventListener('click', async () => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to capture.', 'info');
      return;
    }
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return;
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          // Try to get selected text or page content
          const selection = window.getSelection()?.toString() || '';
          return {
            title: document.title,
            url: window.location.href,
            text: selection || document.body?.innerText?.slice(0, 3000) || '',
          };
        }
      });
      if (results?.[0]?.result) {
        const r = results[0].result;
        const capsule = {
          title: r.title || `Captured from ${new URL(r.url).hostname}`,
          content: r.text,
          platform: 'unknown',
          metadata: { sourceUrl: r.url },
        };
        try { if (API) await API.createCapsule(capsule); } catch {}
        try {
          const saved = await Storage.saveCapsule(capsule);
          const res = await chrome.storage.local.get(['capsules']);
          let capsList = res.capsules || [];
          const idx = capsList.findIndex(c => c.id === saved.id);
          if (idx >= 0) capsList[idx] = saved;
          else capsList.unshift(saved);
          await chrome.storage.local.set({ capsules: capsList });
          showToast('Page captured!', 'success');
          loadDashboardData();
          chrome.runtime.sendMessage({ action: "REFRESH_CAPSULES_UI" });
        } catch (dbErr) {
          console.error("Supabase Save Error:", dbErr);
          showToast(dbErr.message || 'Database Save Failed', 'error');
        }
      }
    } catch (err) {
      showToast('Cannot capture this page: ' + err.message, 'error');
    }
  });

  $('#qaNewCapsule').addEventListener('click', async () => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to create capsules.', 'info');
      return;
    }
    const title = prompt('Capsule title:');
    if (!title) return;
    const capsule = {
      id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      title,
      content: '',
      platform: 'manual',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    try { if (API) await API.createCapsule(capsule); } catch {}
    try {
      const saved = await Storage.saveCapsule(capsule);
      const res = await chrome.storage.local.get(['capsules']);
      let capsList = res.capsules || [];
      const idx = capsList.findIndex(c => c.id === saved.id);
      if (idx >= 0) capsList[idx] = saved;
      else capsList.unshift(saved);
      await chrome.storage.local.set({ capsules: capsList });
      showToast('Capsule created!', 'success');
      loadDashboardData();
      chrome.runtime.sendMessage({ action: "REFRESH_CAPSULES_UI" });
    } catch (dbErr) {
      console.error("Supabase Save Error:", dbErr);
      showToast(dbErr.message || 'Database Save Failed', 'error');
    }
  });

  $('#qaNewFolder').addEventListener('click', async () => {
    const name = prompt('Folder name:');
    if (!name) return;
    const colors = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#ef4444', '#06b6d4'];
    const color = colors[Math.floor(Math.random() * colors.length)];
    const folder = { id: 'f_' + Date.now(), name, color, createdAt: Date.now() };
    try { if (API) await API.createFolder(name, color); } catch {}
    const fr = await chrome.storage.local.get('folders');
    const folders = fr.folders || [];
    folders.push(folder);
    await chrome.storage.local.set({ folders });
    showToast('Folder created!', 'success');
    loadDashboardData();
  });

  $('#qaOpenSidebar').addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) chrome.sidePanel.open({ tabId: tab.id });
    } catch {}
  });

  $('#openSidebarBtn').addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) chrome.sidePanel.open({ tabId: tab.id });
    } catch {}
  });

  $('#viewAllBtn').addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) chrome.sidePanel.open({ tabId: tab.id });
    } catch {}
  });

  // ---- What's new banner ----
  async function syncPopupWhatsNew() {
    const banner = $('#popupWhatsNewBanner');
    if (!banner || !Utils?.shouldShowWhatsNew) return;
    const show = await Utils.shouldShowWhatsNew();
    banner.style.display = show ? 'block' : 'none';
  }

  const dismissPopupWhatsNew = async () => {
    const banner = $('#popupWhatsNewBanner');
    if (banner) banner.style.display = 'none';
    if (Utils?.markWhatsNewSeen) await Utils.markWhatsNewSeen();
  };
  $('#popupWhatsNewGotIt')?.addEventListener('click', dismissPopupWhatsNew);
  $('#popupWhatsNewClose')?.addEventListener('click', dismissPopupWhatsNew);
  document.addEventListener('keydown', (e) => {
    const banner = $('#popupWhatsNewBanner');
    if (e.key === 'Escape' && banner && banner.style.display !== 'none') {
      dismissPopupWhatsNew();
    }
  });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.lastSeenWhatsNewId) {
        syncPopupWhatsNew();
      }
    });
  } catch (_) {}

  // ---- Init ----
  init();
  syncPopupWhatsNew();
})();