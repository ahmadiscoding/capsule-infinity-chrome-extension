// ============================================
// Capsule Infinity - Sidebar Logic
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
      showScreen('app');
      loadAllData({ triggerSync: true });
    } else if (message.action === 'REFRESH_CAPSULES_UI') {
      loadAllData({ triggerSync: false });
    }
  });

  // ---- DOM helpers ----
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  // ---- State ----
  let state = {
    capsules: [],
    folders: [],
    teams: [],
    activeFolderId: null,
    activeTab: 'library',
    currentCapsuleId: null,
    selectedFolderColor: '#6366f1',
    searchQuery: '',
  };

  const PLATFORM_COLORS = {
    chatgpt: '#10a37f', claude: '#d97706', gemini: '#4285f4',
    deepseek: '#4f46e5', gmail: '#ea4335', copilot: '#0078d4',
    perplexity: '#20b2aa', poe: '#6366f1', phind: '#3b82f6',
    you: '#f97316', kagi: '#eab308', manual: '#64748b', unknown: '#64748b'
  };

  // =============================================
  // TOAST
  // =============================================
  function showToast(message, type = 'info') {
    const container = $('#toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.2s';
    }, 2800);
    setTimeout(() => toast.remove(), 3100);
  }

  // =============================================
  // AUTH
  // =============================================
  function showLoginError(msg) {
    const el = $('#loginError');
    el.textContent = msg;
    el.classList.add('visible');
    setTimeout(() => el.classList.remove('visible'), 5000);
  }

  function showScreen(which) {
    if (which === 'app') {
      $('#loginScreen').style.display = 'none';
      $('#appScreen').classList.add('active');
    } else {
      $('#loginScreen').style.display = 'flex';
      $('#appScreen').classList.remove('active');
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
    modal.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.75);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box;';

    const showWithdraw = forceWithdrawalOption || isAccepted;

    modal.innerHTML = `
      <div style="background:#1d1d25;border:1px solid rgba(255,255,255,0.12);border-radius:14px;width:100%;max-width:360px;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 16px 40px rgba(0,0,0,0.6);overflow:hidden;font-family:inherit;color:#ffffff;text-align:left;">
        <div style="padding:16px 18px 12px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">
          <div style="display:flex;align-items:center;gap:8px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6b58ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
            <h3 style="font-size:15px;font-weight:600;margin:0;color:#ffffff;letter-spacing:-0.01em;">Data Notice & Consent</h3>
          </div>
          <button id="ciConsentCloseTop" style="background:none;border:none;color:#9d9db5;font-size:18px;cursor:pointer;padding:0;line-height:1;">✕</button>
        </div>
        <div style="padding:16px 18px;overflow-y:auto;font-size:12px;line-height:1.55;color:#9d9db5;flex:1;">
          <p style="margin:0 0 12px;color:#e2e8f0;font-size:12px;">
            Capsule Infinity turns your AI chats into reusable knowledge capsules. Before using capture or cloud features, please review how your data is handled:
          </p>
          <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);border-radius:10px;padding:12px;margin-bottom:12px;display:flex;flex-direction:column;gap:10px;">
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
          <p style="margin:0 0 10px;">
            Read our full <a href="https://github.com/ahmadiscoding/capsule-infinity-chrome-extension/blob/main/PRIVACY_POLICY.md" target="_blank" rel="noopener" style="color:#a78bfa;text-decoration:underline;">Privacy Policy</a>.
          </p>
          <p style="margin:0;font-size:11px;color:#71717a;font-style:italic;">
            Note: Without your agreement, conversation capture, AI summarization, and cloud sign-in remain disabled.
          </p>
        </div>
        <div style="padding:12px 18px;border-top:1px solid rgba(255,255,255,0.08);background:rgba(0,0,0,0.2);display:flex;gap:8px;justify-content:flex-end;flex-shrink:0;">
          ${showWithdraw ? `
            <button id="ciConsentWithdrawBtn" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(239,68,68,0.3);background:rgba(239,68,68,0.1);color:#fca5a5;font-size:12px;font-weight:600;cursor:pointer;">Withdraw consent</button>
            <button id="ciConsentCloseBtn" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.05);color:#ffffff;font-size:12px;font-weight:500;cursor:pointer;">Close</button>
          ` : `
            <button id="ciConsentNotNowBtn" style="padding:8px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.05);color:#9d9db5;font-size:12px;font-weight:500;cursor:pointer;">Not now</button>
            <button id="ciConsentAgreeBtn" style="padding:8px 16px;border-radius:8px;border:none;background:#6b58ff;color:#ffffff;font-size:12px;font-weight:600;cursor:pointer;">I Agree</button>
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
        if (state.user) {
          loadAllData();
        }
      };
    }
  }

  // OTP Expiry Countdown Timer
  function startOTPTimer() {
    setInterval(() => {
      document.querySelectorAll('.otp-expiry').forEach(el => {
        const expiresAt = parseInt(el.dataset.expires, 10);
        if (!expiresAt) return;
        const remaining = expiresAt - Date.now();
        if (remaining <= 0) {
          el.textContent = 'Expired';
          el.style.color = '#ef4444';
          const codeEl = el.parentElement?.querySelector('code');
          if (codeEl) {
            codeEl.style.textDecoration = 'line-through';
            codeEl.style.opacity = '0.5';
          }
        } else {
          const m = Math.floor(remaining / 60000);
          const s = Math.floor((remaining % 60000) / 1000);
          el.textContent = `Expires in ${m}m ${s.toString().padStart(2, '0')}s`;
          el.style.color = '#fca5a5';
        }
      });
    }, 1000);
  }

  async function init() {
    if (API) await API.configure();

    // Check data notice and consent
    const consentRes = await chrome.storage.local.get('consent');
    if (!consentRes?.consent?.accepted) {
      showConsentModal();
    }

    const linkPrivacy = $('#linkPrivacySidebar');
    if (linkPrivacy) {
      linkPrivacy.addEventListener('click', (e) => {
        e.preventDefault();
        showConsentModal({ forceWithdrawalOption: true });
      });
    }

    const result = await chrome.storage.local.get(['authToken', 'user', 'googleAuth']);
    if (result.authToken || result.user) {
      showScreen('app');
      await loadAllData({ triggerSync: true });
    } else {
      showScreen('login');
    }
  }

  // ---- Login ----
  $('#loginBtn').addEventListener('click', handleLogin);
  $('#loginPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') handleLogin(); });

  async function handleLogin() {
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
        showScreen('app');
        await loadAllData();
      } else {
        showLoginError(data?.error || 'Login failed');
      }
    } catch (err) {
      showLoginError(err.message || 'Connection failed. Check API settings.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  }

  // ---- Register ----
  $('#registerBtn').addEventListener('click', handleRegister);
  $('#regPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') handleRegister(); });

  async function handleRegister() {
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
        showScreen('app');
        await loadAllData();
      } else {
        showLoginError(data?.error || 'Registration failed');
      }
    } catch (err) {
      showLoginError(err.message || 'Connection failed. Check API settings.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
  }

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
      let authSuccess = false;
      let userObj = null;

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
          authSuccess = true;
          userObj = response.user;
        }
      } catch (err) {
        console.error('[Google Auth Error] Background trigger failed:', err);
        showToast(`Google Sign-in failed: ${err.message || 'Please check your configuration or try again.'}`, 'error');
        showScreen('login');
      }

      if (authSuccess && userObj) {
        try {
          showToast(`Welcome, ${userObj.name || 'User'}!`, 'success');
          showScreen('app');
          await loadAllData();
        } catch (renderErr) {
          console.error('[Google Auth UI Render] Failed to load dashboard after success:', renderErr);
        }
      }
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
    $('#loginForm').style.display = 'none';
    $('#registerForm').style.display = 'block';
    $('#loginError').classList.remove('visible');
  });
  $('#showLogin').addEventListener('click', () => {
    $('#registerForm').style.display = 'none';
    $('#loginForm').style.display = 'block';
    $('#loginError').classList.remove('visible');
  });

  // Logout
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
          console.warn('[Sidebar Logout] Supabase signOut error:', e);
        }
      }
      globalThis.supabaseInstance = null;
      await chrome.storage.local.remove(['authToken', 'user', 'googleAuth', 'lastSync', 'supabaseSession']);
      
      state.capsules = [];
      state.folders = state.folders ? state.folders.slice(0, 1) : [];
      state.teams = [];
      state.activeFolderId = null;

      showToast('Signed out', 'info');
      setTimeout(() => location.reload(), 300);
    } catch (err) {
      console.error('Logout failed:', err);
    }
  }

  $('#btnLogout').addEventListener('click', async () => {
    await performLogout();
  });

  // =============================================
  // DATA LOADING (cache-first, non-blocking sync)
  // =============================================
  let hasRenderedSidebarOnce = false;
  let lastSidebarSig = '';
  let sidebarSyncInFlight = false;

  function computeSidebarSig(capsules, folders) {
    const capSig = (capsules || []).map((c) => `${c?.id || ''}:${c?.updatedAt || c?.createdAt || 0}`).join('|');
    const foldSig = (folders || []).map((f) => `${f?.id || ''}:${f?.name || ''}`).join('|');
    return `${capSig}::${foldSig}`;
  }

  async function loadAllData({ triggerSync = false } = {}) {
    const t0 = performance.now();
    try {
      const cached = await chrome.storage.local.get(['capsules', 'folders', 'consent', 'authToken', 'user']);
      const capsules = Array.isArray(cached.capsules) ? cached.capsules : [];
      const folders = Array.isArray(cached.folders) ? cached.folders : [];
      const sig = computeSidebarSig(capsules, folders);

      state.capsules = capsules;
      state.folders = folders;
      state.teams = [];

      if (!hasRenderedSidebarOnce || sig !== lastSidebarSig) {
        renderAll();
        const elapsedMs = Math.round(performance.now() - t0);
        if (typeof ciLog === 'function') {
          if (!hasRenderedSidebarOnce) ciLog('sidebar-first-render', { ms: elapsedMs });
          else ciLog('sidebar-refresh-render', { ms: elapsedMs });
        }
        hasRenderedSidebarOnce = true;
        lastSidebarSig = sig;
      }

      if (triggerSync && !sidebarSyncInFlight && cached.consent?.accepted && (cached.authToken || cached.user)) {
        sidebarSyncInFlight = true;
        chrome.runtime.sendMessage({ type: 'SYNC_FROM_SERVER' }, () => {
          sidebarSyncInFlight = false;
          if (!chrome.runtime.lastError) {
            loadAllData({ triggerSync: false });
          }
        });
      }
    } catch (err) {
      console.error('[Sidebar] loadAllData cache error:', err);
    }
  }

  // =============================================
  // RENDER
  // =============================================
  function renderAll() {
    renderFolders();
    renderCapsules();
    renderTeams();
    updateTabCount();
    loadSettings();
  }

  function updateTabCount() {
    const filtered = getFilteredCapsules();
    $('#tabCountLibrary').textContent = filtered.length;
    $('#capsuleCountLabel').textContent = `${filtered.length} item${filtered.length !== 1 ? 's' : ''}`;
  }

  function getFilteredCapsules() {
    let list = [...state.capsules];

    // Folder filter
    if (state.activeFolderId) {
      list = list.filter(c => c.folderId === state.activeFolderId);
    }

    // Search filter
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      list = list.filter(c =>
        (c.title || '').toLowerCase().includes(q) ||
        (c.content || '').toLowerCase().includes(q) ||
        (c.platform || '').toLowerCase().includes(q) ||
        (c.tags || []).some(t => t.toLowerCase().includes(q))
      );
    }

    // Sort by updated/created date
    list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    return list;
  }

  // ---- Render Folders ----
  function renderFolders() {
    const container = $('#folderList');
    if (state.folders.length === 0) {
      container.innerHTML = '<div style="font-size:12px;color:#475569;padding:8px 0;">No folders</div>';
      return;
    }

    // "All" item
    let html = `
      <div class="folder-item ${!state.activeFolderId ? 'active' : ''}" data-folder="">
        <div class="folder-dot" style="background:#94a3b8;"></div>
        <span class="folder-name">All Capsules</span>
        <span class="folder-count">${state.capsules.length}</span>
      </div>`;

    html += state.folders.map(f => {
      const count = state.capsules.filter(c => c.folderId === f.id).length;
      return `
        <div class="folder-item ${state.activeFolderId === f.id ? 'active' : ''}" data-folder="${f.id}">
          <div class="folder-dot" style="background:${f.color || '#6366f1'};"></div>
          <span class="folder-name">${escHtml(f.name)}</span>
          <span class="folder-count">${count}</span>
          <div class="folder-actions">
            <button class="folder-action-sm" data-action="edit-folder" data-id="${f.id}" title="Edit">✏️</button>
            <button class="folder-action-sm" data-action="delete-folder" data-id="${f.id}" title="Delete">🗑</button>
          </div>
        </div>`;
    }).join('');

    container.innerHTML = html;

    // Folder click handlers
    container.querySelectorAll('.folder-item').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-action]')) return;
        const folderId = el.dataset.folder || null;
        state.activeFolderId = folderId;
        renderFolders();
        renderCapsules();
        updateTabCount();
        const sectionTitle = $('#capsuleSectionTitle');
        if (folderId) {
          const folder = state.folders.find(f => f.id === folderId);
          sectionTitle.textContent = folder ? folder.name : 'Capsules';
        } else {
          sectionTitle.textContent = 'All Capsules';
        }
      });
    });

    // Folder action handlers
    container.querySelectorAll('[data-action="edit-folder"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const folder = state.folders.find(f => f.id === btn.dataset.id);
        if (folder) openFolderModal(folder);
      });
    });
    container.querySelectorAll('[data-action="delete-folder"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        if (!confirm('Delete this folder? Capsules will be moved to All.')) return;
        try { if (API) { try { await API.deleteFolder(id); } catch {} } } catch {}
        state.folders = state.folders.filter(f => f.id !== id);
        state.capsules.forEach(c => { if (c.folderId === id) c.folderId = null; });
        await chrome.storage.local.set({ folders: state.folders });
        showToast('Folder deleted', 'success');
        renderAll();
      });
    });
  }

  // ---- Render Capsules ----
  function renderCapsules() {
    const container = $('#capsuleList');
    const capsules = getFilteredCapsules();

    if (capsules.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><img src="../assets/logo-square-512.png" alt="Capsule Infinity"></div>
          <div class="empty-state-text">${state.searchQuery ? 'No results found.' : 'No capsules yet.<br>Go capture a conversation!'}</div>
        </div>`;
      return;
    }

    container.innerHTML = capsules.map(c => {
      const platform = c.platform || 'unknown';
      const color = PLATFORM_COLORS[platform] || PLATFORM_COLORS.unknown;
      const title = c.title || 'Untitled Capsule';
      const displayTitle = Utils?.truncate ? Utils.truncate(title, 42) : (title.length > 42 ? title.slice(0, 42) + '…' : title);
      const time = Utils?.timeAgo ? Utils.timeAgo(c.updatedAt || c.createdAt || Date.now()) : '';
      const words = Utils?.wordCount ? Utils.wordCount(c.content || '') : 0;
      const folder = c.folderId ? state.folders.find(f => f.id === c.folderId) : null;
      const savingsBadge = c.savingsPercent > 0 ? `<span style="font-size:9px;font-weight:600;color:#10b981;background:rgba(16,185,129,0.12);padding:1px 6px;border-radius:8px;margin-left:4px;">⚡ ${c.savingsPercent}%</span>` : '';

      return `
        <div class="capsule-item" draggable="true" data-id="${c.id}">
          <div class="capsule-drag-handle" title="Drag to use">⠿</div>
          <div class="capsule-platform-dot" style="background:${color}"></div>
          <div class="capsule-info">
            <div class="capsule-title" title="${escAttr(title)}">${escHtml(displayTitle)}</div>
            <div class="capsule-meta">
              <span class="capsule-platform-tag">${platform}</span>
              ${savingsBadge}
              ${folder ? `<span class="capsule-folder-tag"><span class="dot" style="background:${folder.color}"></span>${escHtml(folder.name)}</span>` : ''}
              <span>${words}w</span>
              <span>${time}</span>
            </div>
          </div>
          <div class="capsule-item-actions">
            <button class="btn btn-primary" data-action="use-in-chat" data-id="${c.id}" title="Insert into active AI chat" style="padding:3px 7px;font-size:10px;border-radius:5px;white-space:nowrap;">Use in chat</button>
            <button class="capsule-act-btn" data-action="copy" data-id="${c.id}" title="Copy">📋</button>
            <button class="capsule-act-btn" data-action="edit" data-id="${c.id}" title="Edit">✏️</button>
            <button class="capsule-act-btn" data-action="delete" data-id="${c.id}" title="Delete">🗑</button>
          </div>
        </div>`;
    }).join('');

    // Click to view
    container.querySelectorAll('.capsule-item').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-action]') || e.target.closest('.capsule-drag-handle')) return;
        const id = el.dataset.id;
        openCapsuleDetail(id);
      });
    });

    // Action buttons
    container.querySelectorAll('[data-action="use-in-chat"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (Utils?.useCapsuleInChat) {
          await Utils.useCapsuleInChat(btn.dataset.id, btn, showToast);
        }
      });
    });
    container.querySelectorAll('[data-action="copy"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const capsule = state.capsules.find(c => c.id === btn.dataset.id);
        if (capsule?.content) {
          const mode = Utils?.chooseCopyMode ? await Utils.chooseCopyMode(btn, capsule) : 'context';
          if (!mode) return;
          const includeResources = mode === 'both';
          const copyText = Utils?.formatCapsuleForClipboard ? Utils.formatCapsuleForClipboard(capsule, { includeResources }) : Utils.formatWithSystemContext(capsule.content);
          await Utils?.copyToClipboard(copyText);
          if (typeof ciLog === 'function') {
            ciLog('inject', {
              path: 'sidebar-copy',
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
          const toastMsg = Utils?.getCopyToastText ? Utils.getCopyToastText(mode, capsule, Utils._lastCopyModeWasStored) : 'Copied!';
          showToast(toastMsg, 'success');
        }
      });
    });
    container.querySelectorAll('[data-action="edit"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openCapsuleModal(btn.dataset.id);
      });
    });
    container.querySelectorAll('[data-action="delete"]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('Delete this capsule?')) return;
        const id = btn.dataset.id;
        try { if (API) { try { await API.deleteCapsule(id); } catch {} } } catch {}
        await Storage.deleteCapsule(id);
        state.capsules = state.capsules.filter(c => c.id !== id);
        showToast('Deleted', 'success');
        renderAll();
      });
    });

    // Drag support
    setupDragAndDrop(container, capsules);
  }

  // ---- Teams (Disabled in v1.0.3 per user decision TEAMS = DISABLE) ----
  function renderTeams() {
    // Teams UI disabled in v1.0.3
  }

  // =============================================
  // DRAG & DROP
  // =============================================
  function setupDragAndDrop(container, capsules) {
    container.querySelectorAll('.capsule-item').forEach(el => {
      el.addEventListener('dragstart', (e) => {
        el.classList.add('dragging');
        e.dataTransfer.setData('text/plain', el.dataset.id);
        e.dataTransfer.effectAllowed = 'copy';
      });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        el.classList.add('drag-over');
      });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', async (e) => {
        e.preventDefault();
        el.classList.remove('drag-over');
        // Dragging capsule content
        const id = e.dataTransfer.getData('text/plain');
        const capsule = capsules.find(c => c.id === id);
        if (capsule?.content) {
          const mode = Utils?.chooseCopyMode ? await Utils.chooseCopyMode(el, capsule) : 'context';
          if (!mode) return;
          const includeResources = mode === 'both';
          const copyText = Utils?.formatCapsuleForClipboard ? Utils.formatCapsuleForClipboard(capsule, { includeResources }) : Utils.formatWithSystemContext(capsule.content);
          await Utils?.copyToClipboard(copyText);
          if (typeof ciLog === 'function') {
            ciLog('inject', {
              path: 'sidebar-drop-copy',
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
          const toastMsg = (capsule.resourcePack && Utils?.getCopyToastText)
            ? Utils.getCopyToastText(mode, capsule, Utils._lastCopyModeWasStored)
            : 'Capsule content copied! Now paste it anywhere.';
          showToast(toastMsg, 'success');
        }
      });
    });
  }

  // =============================================
  // CAPSULE DETAIL VIEW
  // =============================================
  function openCapsuleDetail(id) {
    const capsule = state.capsules.find(c => c.id === id);
    if (!capsule) return;
    state.currentCapsuleId = id;

    const platform = capsule.platform || 'unknown';
    const title = capsule.title || 'Untitled';
    const content = capsule.content || '(empty)';
    const words = Utils?.wordCount ? Utils.wordCount(content) : 0;
    const date = Utils?.formatDate ? Utils.formatDate(capsule.updatedAt || capsule.createdAt || Date.now()) : '';

    $('#detailTitle').textContent = title;
    $('#detailContent').textContent = content;
    $('#detailPlatform').textContent = platform.toUpperCase();
    const savingsText = capsule.savingsPercent > 0 ? ` (⚡ ${capsule.savingsPercent}% tokens saved)` : '';
    $('#detailWords').textContent = `${words} words${savingsText}`;
    $('#detailDate').textContent = date;
    renderDetailResources(capsule);
    $('#capsuleDetail').classList.add('open');
  }

  async function renderDetailResources(capsule) {
    const box = $('#detailResources');
    const packBox = $('#detailResourcePack');
    if (packBox) {
      if (capsule.resourcePack) {
        packBox.innerHTML = `<details style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:8px;padding:8px 10px;"><summary style="cursor:pointer;color:#a5b4fc;font-weight:600;">Resource summary (local, added when you inject)</summary><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0 6px;"><span style="color:#94a3b8;font-size:11px;">This text stays on this device and is not synced.</span><button type="button" class="btn btn-sm btn-secondary" id="detailCopyPack">Copy</button></div><pre id="detailResourcePackText" style="font-family:'SF Mono','Fira Code','Consolas',monospace;font-size:11px;line-height:1.45;max-height:220px;overflow-y:auto;background:rgba(0,0,0,0.35);padding:8px;border-radius:6px;white-space:pre-wrap;word-break:break-word;color:#e2e8f0;margin:0;"></pre></details>`;
        const pre = packBox.querySelector('#detailResourcePackText');
        if (pre) pre.textContent = capsule.resourcePack;
        packBox.querySelector('#detailCopyPack')?.addEventListener('click', async () => {
          await Utils?.copyToClipboard(capsule.resourcePack);
          showToast('Resource summary copied!', 'success');
        });
        packBox.style.display = 'block';
      } else {
        packBox.style.display = 'none';
        packBox.innerHTML = '';
      }
    }
    if (!box) return;
    const detected = Array.isArray(capsule.resourcesDetected) ? capsule.resourcesDetected : [];
    const resIds = Array.isArray(capsule.resourceIds) ? capsule.resourceIds : [];
    if (detected.length === 0 && !capsule.includeSummary && !capsule.linkFiles && resIds.length === 0) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const allHashes = Array.from(new Set([...resIds, ...detected.map(r => r.hash).filter(Boolean)]));
    let existingSet = new Set();
    if (allHashes.length > 0) {
      const resp = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'RESOURCE_HAS', hashes: allHashes }, (r) => resolve(r || { existing: [] }));
      });
      existingSet = new Set(resp.existing || []);
    }
    const cleanDetected = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList)
      ? CapsuleResourceTools.cleanAttachmentList(detected, existingSet)
      : detected;
    const keptCount = capsule.linkFiles ? Array.from(new Set(resIds)).filter(h => existingSet.has(h)).length : 0;
    if (cleanDetected.length === 0 && !capsule.includeSummary && keptCount === 0) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const rowsHtml = cleanDetected.map((r) => {
      const onDevice = r.hash && existingSet.has(r.hash);
      let status = '<span style="color:#94a3b8;">not on this device</span>';
      if (r.type === 'pdf' && r.parseStatus === 'scanned') {
        status = '<span style="color:#fbbf24;">Scanned (no OCR)</span>';
      } else if (r.type === 'pdf' && r.parseStatus === 'failed') {
        status = '<span style="color:#f87171;">Could not read PDF</span>';
      } else if (r.type === 'image' && onDevice) {
        status = '<span style="color:#34d399;">Saved on this device. Attach-only.</span>';
      } else if (onDevice) {
        const pageSuffix = (r.type === 'pdf' && r.pages) ? ` (${r.pages} pages)` : '';
        status = `<span style="color:#34d399;">Ready${pageSuffix}</span>`;
      }
      return `<div style="display:flex;justify-content:space-between;padding:3px 0;"><span>${escHtml(r.name || 'File')}</span>${status}</div>`;
    }).join('');
    let summaryLine = '';
    if (capsule.includeSummary) {
      if (capsule.resourcePack) {
        const tok = Math.ceil(capsule.resourcePack.length / 4);
        summaryLine = `<div style="margin-top:6px;color:#cbd5e1;">Summary: included (~${tok} tokens)</div>`;
      } else {
        summaryLine = `<div style="margin-top:6px;color:#94a3b8;">Summary: not on this device</div>`;
      }
    }
    box.innerHTML = `<div style="font-weight:600;color:#e2e8f0;margin-bottom:6px;">Resources</div>${rowsHtml}${summaryLine}<div style="margin-top:4px;color:#94a3b8;">Original files kept on this device: ${keptCount}</div>`;
    box.style.display = 'block';
  }

  $('#detailBack').addEventListener('click', () => {
    $('#capsuleDetail').classList.remove('open');
    state.currentCapsuleId = null;
  });

  $('#detailUseInChat')?.addEventListener('click', async () => {
    if (state.currentCapsuleId && Utils?.useCapsuleInChat) {
      await Utils.useCapsuleInChat(state.currentCapsuleId, $('#detailUseInChat'), showToast);
    }
  });

  $('#detailCopy').addEventListener('click', async () => {
    const capsule = state.capsules.find(c => c.id === state.currentCapsuleId);
    if (capsule?.content) {
      const btn = $('#detailCopy');
      const mode = Utils?.chooseCopyMode ? await Utils.chooseCopyMode(btn, capsule) : 'context';
      if (!mode) return;
      const includeResources = mode === 'both';
      const copyText = Utils?.formatCapsuleForClipboard ? Utils.formatCapsuleForClipboard(capsule, { includeResources }) : Utils.formatWithSystemContext(capsule.content);
      await Utils?.copyToClipboard(copyText);
      if (typeof ciLog === 'function') {
        ciLog('inject', {
          path: 'sidebar-detail-copy',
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
      const toastMsg = Utils?.getCopyToastText ? Utils.getCopyToastText(mode, capsule, Utils._lastCopyModeWasStored) : 'Copied!';
      showToast(toastMsg, 'success');
    }
  });

  $('#detailDelete').addEventListener('click', async () => {
    if (!confirm('Delete this capsule?')) return;
    const id = state.currentCapsuleId;
    try { if (API) { try { await API.deleteCapsule(id); } catch {} } } catch {}
    await Storage.deleteCapsule(id);
    state.capsules = state.capsules.filter(c => c.id !== id);
    $('#capsuleDetail').classList.remove('open');
    state.currentCapsuleId = null;
    showToast('Deleted', 'success');
    renderAll();
  });

  $('#detailEdit').addEventListener('click', () => {
    $('#capsuleDetail').classList.remove('open');
    openCapsuleModal(state.currentCapsuleId);
  });

  $('#detailVersions').addEventListener('click', () => {
    openVersionModal(state.currentCapsuleId);
  });

  // =============================================
  // CAPSULE CREATE/EDIT MODAL
  // =============================================
  function openCapsuleModal(editId = null) {
    const isEdit = !!editId;
    const capsule = isEdit ? state.capsules.find(c => c.id === editId) : null;

    $('#capsuleModalTitle').textContent = isEdit ? 'Edit Capsule' : 'New Capsule';
    $('#editCapsuleId').value = editId || '';
    $('#capsuleEditTitle').value = capsule?.title || '';
    $('#capsuleEditContent').value = capsule?.content || '';
    $('#capsuleEditPlatform').value = capsule?.platform || 'manual';
    $('#capsuleEditTags').value = (capsule?.tags || []).join(', ');

    // Populate folder dropdown
    const folderSelect = $('#capsuleEditFolder');
    folderSelect.innerHTML = '<option value="">None</option>';
    state.folders.forEach(f => {
      const selected = capsule?.folderId === f.id ? 'selected' : '';
      folderSelect.innerHTML += `<option value="${f.id}" ${selected}>${escHtml(f.name)}</option>`;
    });

    $('#capsuleModal').classList.add('open');
    setTimeout(() => $('#capsuleEditTitle').focus(), 100);
  }

  $('#fabNew').addEventListener('click', async () => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to create capsules.', 'info');
      return;
    }
    openCapsuleModal();
  });

  $('#capsuleModalClose').addEventListener('click', () => $('#capsuleModal').classList.remove('open'));
  $('#capsuleModalCancel').addEventListener('click', () => $('#capsuleModal').classList.remove('open'));

  $('#capsuleModalSave').addEventListener('click', async () => {
    const editId = $('#editCapsuleId').value;
    const title = $('#capsuleEditTitle').value.trim();
    const content = $('#capsuleEditContent').value;
    const platform = $('#capsuleEditPlatform').value;
    const folderId = $('#capsuleEditFolder').value || null;
    const tagsRaw = $('#capsuleEditTags').value;
    const tags = tagsRaw ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : [];

    if (!title) { showToast('Title is required', 'error'); return; }

    const btn = $('#capsuleModalSave');
    btn.disabled = true;
    btn.innerHTML = '<div class="spinner"></div>';

    try {
      if (editId) {
        // Update existing
        const updateData = { title, content, platform, folderId, tags, updatedAt: Date.now() };
        try { if (API) await API.updateCapsule(editId, updateData); } catch {}
        const capsule = state.capsules.find(c => c.id === editId);
        if (capsule) Object.assign(capsule, updateData);
        const saved = await Storage.saveCapsule({ ...capsule, ...updateData });
        const idx = state.capsules.findIndex(c => c.id === saved.id);
        if (idx >= 0) state.capsules[idx] = saved;
        await chrome.storage.local.set({ capsules: state.capsules });
        showToast('Capsule updated!', 'success');
      } else {
        // Create new
        const newCapsule = {
          id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
          title, content, platform, folderId, tags,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        try { if (API) await API.createCapsule(newCapsule); } catch {}
        const saved = await Storage.saveCapsule(newCapsule);
        state.capsules.unshift(saved);
        await chrome.storage.local.set({ capsules: state.capsules });
        showToast('Capsule created!', 'success');
      }

      $('#capsuleModal').classList.remove('open');
      renderAll();
      chrome.runtime.sendMessage({ action: "REFRESH_CAPSULES_UI" });
    } catch (err) {
      console.error("Supabase Save Error:", err);
      showToast("Database Save Failed: " + err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Capsule';
    }
  });

  // =============================================
  // FOLDER MODAL
  // =============================================
  function openFolderModal(folder = null) {
    const isEdit = !!folder;
    $('#folderModalTitle').textContent = isEdit ? 'Edit Folder' : 'New Folder';
    $('#editFolderId').value = folder?.id || '';
    $('#folderNameInput').value = folder?.name || '';
    state.selectedFolderColor = folder?.color || '#6366f1';

    // Highlight selected color
    $$('.color-opt').forEach(el => {
      el.style.borderColor = el.dataset.color === state.selectedFolderColor ? '#e2e8f0' : 'transparent';
    });

    $('#folderModal').classList.add('open');
    setTimeout(() => $('#folderNameInput').focus(), 100);
  }

  $('#btnAddFolder').addEventListener('click', () => openFolderModal());
  $('#folderModalClose').addEventListener('click', () => $('#folderModal').classList.remove('open'));
  $('#folderModalCancel').addEventListener('click', () => $('#folderModal').classList.remove('open'));

  // Color picker
  $$('.color-opt').forEach(el => {
    el.addEventListener('click', () => {
      state.selectedFolderColor = el.dataset.color;
      $$('.color-opt').forEach(o => o.style.borderColor = 'transparent');
      el.style.borderColor = '#e2e8f0';
    });
  });

  $('#folderModalSave').addEventListener('click', async () => {
    const editId = $('#editFolderId').value;
    const name = $('#folderNameInput').value.trim();
    if (!name) { showToast('Folder name is required', 'error'); return; }

    const color = state.selectedFolderColor;

    if (editId) {
      const folder = state.folders.find(f => f.id === editId);
      if (folder) { folder.name = name; folder.color = color; }
      try { if (API) { try { await API.createFolder(name, color); } catch {} } } catch {}
    } else {
      const newFolder = {
        id: 'f_' + Date.now(),
        name, color,
        createdAt: Date.now()
      };
      state.folders.push(newFolder);
      try { if (API) { try { await API.createFolder(name, color); } catch {} } } catch {}
    }

    await chrome.storage.local.set({ folders: state.folders });
    $('#folderModal').classList.remove('open');
    showToast('Folder saved!', 'success');
    renderAll();
  });

  // =============================================
  // VERSION HISTORY MODAL
  // =============================================
  function openVersionModal(capsuleId) {
    const container = $('#versionList');
    container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📋</div><div class="empty-state-text">Version history requires API connection.</div></div>';
    $('#versionModal').classList.add('open');
    // In a full implementation, this would fetch versions from the API
    // For now show a placeholder
    const capsule = state.capsules.find(c => c.id === capsuleId);
    if (capsule) {
      // Show current version as v1
      container.innerHTML = `
        <div class="version-item" data-version="current">
          <div class="version-header">
            <span class="version-note">Current Version</span>
            <span class="version-date">${Utils?.formatDate ? Utils.formatDate(capsule.updatedAt || capsule.createdAt) : ''}</span>
          </div>
          <div class="version-preview">${escHtml((capsule.content || '').slice(0, 120))}</div>
        </div>
        <div style="margin-top:12px;">
          <div class="form-group">
            <label class="form-label">Save New Version</label>
            <input type="text" class="form-input" id="versionNote" placeholder="What changed? (optional)">
          </div>
          <button class="btn btn-primary btn-sm btn-full" id="saveVersionBtn">Save Version</button>
        </div>`;

      $('#saveVersionBtn').addEventListener('click', async () => {
        const note = $('#versionNote').value.trim();
        try {
          if (API) {
            await API.createVersion(capsuleId, capsule.content, note || 'Manual save');
            showToast('Version saved!', 'success');
            $('#versionModal').classList.remove('open');
          } else {
            showToast('API not connected', 'error');
          }
        } catch (err) {
          showToast(err.message || 'Failed to save version', 'error');
        }
      });
    }
  }

  $('#versionModalClose').addEventListener('click', () => $('#versionModal').classList.remove('open'));

  // =============================================
  // SEARCH
  // =============================================
  let searchDebounce = null;
  $('#searchInput').addEventListener('input', (e) => {
    const val = e.target.value;
    $('#searchClear').classList.toggle('visible', val.length > 0);
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      state.searchQuery = val;
      renderCapsules();
      updateTabCount();
    }, 200);
  });

  $('#searchClear').addEventListener('click', () => {
    $('#searchInput').value = '';
    $('#searchClear').classList.remove('visible');
    state.searchQuery = '';
    renderCapsules();
    updateTabCount();
  });

  // =============================================
  // TABS
  // =============================================
  $$('.tab-item').forEach(tab => {
    tab.addEventListener('click', () => {
      const tabName = tab.dataset.tab;
      state.activeTab = tabName;

      $$('.tab-item').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');

      $$('.tab-content').forEach(tc => tc.classList.remove('active'));
      $(`#tab-${tabName}`).classList.add('active');

      // Hide FAB on non-library tabs
      $('#fabNew').style.display = tabName === 'library' ? 'flex' : 'none';
    });
  });

  // =============================================
  // SYNC
  // =============================================
  $('#btnSync').addEventListener('click', async () => {
    showToast('Syncing…', 'info');
    try {
      chrome.runtime.sendMessage({ type: 'SYNC_TO_SERVER' }, (resp) => {
        if (resp?.error) showToast(resp.error, 'error');
        else {
          showToast('Synced!', 'success');
          loadAllData();
        }
      });
    } catch {
      showToast('Sync failed', 'error');
    }
  });

  // =============================================
  // EXPORT / IMPORT
  // =============================================
  async function handleExport() {
    try {
      let data;
      if (API) {
        try { data = await API.exportAll(); } catch {}
      }
      if (!data) {
        data = await Storage.exportCapsules();
      }
      if (data && data.capsules) {
        data.capsules = data.capsules.map(c => ({
          ...c,
          content: Utils.formatWithSystemContext(c.content)
        }));
      } else if (Array.isArray(data)) {
        data = data.map(c => ({
          ...c,
          content: Utils.formatWithSystemContext(c.content)
        }));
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
  }

  $('#btnExport').addEventListener('click', handleExport);
  $('#btnExportSettings').addEventListener('click', handleExport);

  function handleImport() {
    $('#importFileInput').click();
  }

  $('#btnImport').addEventListener('click', handleImport);
  $('#btnImportSettings').addEventListener('click', handleImport);

  $('#importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const capsules = data.capsules || (Array.isArray(data) ? data : []);
      if (API) {
        try { await API.importCapsules({ capsules }); } catch {}
      }
      for (const c of capsules) {
        await Storage.saveCapsule(c);
      }
      showToast(`Imported ${capsules.length} capsules!`, 'success');
      await loadAllData();
    } catch {
      showToast('Invalid file format', 'error');
    }
    e.target.value = '';
  });

  // Clear data
  $('#btnClearData').addEventListener('click', async () => {
    if (!confirm('This will delete ALL local capsules, folders, and saved files on this device. Are you sure?')) return;
    if (!confirm('This cannot be undone. Continue?')) return;
    let vaultFailed = false;
    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'RESOURCE_CLEAR_ALL' }, (r) => {
          resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : (r || {}));
        });
      });
      if (res?.error) vaultFailed = true;
    } catch (_) {
      vaultFailed = true;
    }
    await chrome.storage.local.set({ capsules: [], folders: state.folders.slice(0, 1) || [] });
    if (vaultFailed) {
      showToast('Local capsules cleared, but some saved files could not be removed.', 'warning');
    } else {
      showToast('All local data and saved files cleared', 'success');
    }
    await loadAllData();
  });

  function formatBytesShort(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    if (b >= 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
    return `${b} B`;
  }

  async function loadSavedFiles() {
    const summaryEl = $('#vaultFilesSummary');
    const listEl = $('#vaultFilesList');
    const delAllBtn = $('#btnDeleteAllSavedFiles');
    if (!summaryEl || !listEl) return;
    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'RESOURCE_LIST' }, (r) => {
          resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : (r || {}));
        });
      });
      const files = Array.isArray(res?.files) ? res.files : [];
      const totalBytes = res?.stats?.totalBytes || files.reduce((s, f) => s + (f.size || 0), 0);
      const mbStr = (totalBytes / (1024 * 1024)).toFixed(2);
      summaryEl.textContent = `${files.length} file${files.length === 1 ? '' : 's'} · ${mbStr} MB. These files never leave this device.`;
      if (delAllBtn) delAllBtn.disabled = files.length === 0;

      if (files.length === 0) {
        listEl.innerHTML = '<div style="color:#64748b;font-size:11px;">No saved files.</div>';
        return;
      }

      listEl.innerHTML = files.map((f) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;border-radius:6px;background:rgba(255,255,255,0.03);">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;" title="${escHtml(f.name)}">${escHtml(f.name)}</span>
          <span style="color:#94a3b8;font-size:10.5px;white-space:nowrap;">${formatBytesShort(f.size)}</span>
          <button type="button" class="vault-del-btn" data-hash="${escHtml(f.hash)}" style="padding:2px 6px;font-size:10.5px;border-radius:4px;border:1px solid rgba(239,68,68,0.3);background:transparent;color:#fca5a5;cursor:pointer;">Delete</button>
        </div>
      `).join('');

      listEl.querySelectorAll('.vault-del-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const hash = btn.dataset.hash;
          btn.disabled = true;
          const delRes = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ type: 'RESOURCE_DELETE', hash }, (r) => {
              resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : (r || {}));
            });
          });
          if (delRes?.error) {
            showToast('Could not delete file', 'error');
            btn.disabled = false;
          } else {
            showToast('Saved file deleted', 'success');
            await loadSavedFiles();
          }
        });
      });
    } catch (_) {
      listEl.innerHTML = '<div style="color:#64748b;font-size:11px;">No saved files.</div>';
    }
  }

  $('#btnDeleteAllSavedFiles')?.addEventListener('click', async () => {
    if (!confirm('Delete all saved files from this device? Capsules themselves will not be deleted.')) return;
    const res = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'RESOURCE_CLEAR_ALL' }, (r) => {
        resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : (r || {}));
      });
    });
    if (res?.error) {
      showToast('Could not delete all saved files', 'error');
    } else {
      showToast('All saved files deleted', 'success');
      await loadSavedFiles();
    }
  });

  // =============================================
  // SETTINGS
  // =============================================
  // =============================================
  async function loadSettings() {
    const result = await chrome.storage.local.get(['apiBaseUrl', 'supabaseUrl', 'supabaseKey', 'googleClientId', 'user']);
    const settings = Storage?.getSettings ? await Storage.getSettings() : ((await chrome.storage.local.get('settings')).settings || {});
    $('#toggleFloatingBtn').classList.toggle('on', settings.showFloatingButton !== false);
    $('#toggleDragDrop').classList.toggle('on', settings.dragDropEnabled !== false);
    $('#toggleAutoSync').classList.toggle('on', settings.autoSync !== false);
    $('#toggleAutoCaptureFiles')?.classList.toggle('on', settings.autoCaptureFiles === true);
    $('#toggleSuggestInNewChat')?.classList.toggle('on', settings.suggestInNewChat !== false);
    loadSavedFiles();
    const copyModeSel = $('#selectResourceCopyMode');
    if (copyModeSel) copyModeSel.value = settings.resourceCopyMode || 'ask';
    $('#settingApiUrl').value = result.apiBaseUrl || '';
    $('#settingGoogleClientId').value = result.googleClientId || '';
    $('#settingSupabaseUrl').value = result.supabaseUrl || '';
    $('#settingSupabaseKey').value = result.supabaseKey || '';
 
    // Load profile info
    loadProfileInfo(result.user, state.capsules, state.folders, state.teams);
  }

  async function loadProfileInfo(user, capsules, folders, teams) {
    if (typeof SupabaseClient !== 'undefined') {
      try {
        const liveUser = await SupabaseClient.getUser();
        if (liveUser) {
          user = {
            id: liveUser.id,
            email: liveUser.email,
            name: liveUser.user_metadata?.full_name || liveUser.user_metadata?.name || user?.name || liveUser.email?.split('@')[0] || 'User',
            avatar: liveUser.user_metadata?.avatar_url || liveUser.user_metadata?.picture || user?.avatar || null,
            createdAt: user?.createdAt || Date.now()
          };
          await chrome.storage.local.set({ user });
        }
      } catch {}
    }

    if (!user) {
      // Try fetching from API
      if (API) {
        try {
          const me = await API.getMe();
          if (me?.user) {
            user = me.user;
            await chrome.storage.local.set({ user: me.user });
          }
        } catch {}
      }
    }
    if (!user) return;

    const name = user.name || user.email || 'User';
    const email = user.email || '';
    const created = user.createdAt ? new Date(user.createdAt).toLocaleDateString() : 'N/A';
    const uid = user.id || 'N/A';

    const nameEl = $('#profileName');
    const emailEl = $('#profileEmail');
    const avatarEl = $('#profileAvatar');
    const joinEl = $('#profileJoinDate');
    const uidEl = $('#profileUserId');
    const capCountEl = $('#profileCapsuleCount');
    const foldCountEl = $('#profileFolderCount');
    const teamCountEl = $('#profileTeamCount');

    if (nameEl) nameEl.textContent = escHtml(name);
    if (emailEl) emailEl.textContent = escHtml(email);
    if (avatarEl) avatarEl.textContent = (name[0] || 'U').toUpperCase();
    if (joinEl) joinEl.textContent = created;
    if (uidEl) uidEl.textContent = escHtml(String(uid));
    if (capCountEl) capCountEl.textContent = (capsules || []).length;
    if (foldCountEl) foldCountEl.textContent = (folders || []).length;
    if (teamCountEl) teamCountEl.textContent = (teams || []).length;
  }

  // Toggle switches
  $$('.toggle-switch').forEach(toggle => {
    toggle.addEventListener('click', async () => {
      const key = toggle.dataset.key;
      const isOn = toggle.classList.toggle('on');
      if (Storage?.updateSettings) {
        await Storage.updateSettings({ [key]: isOn });
      } else {
        const result = await chrome.storage.local.get('settings');
        const settings = result.settings || {};
        settings[key] = isOn;
        await chrome.storage.local.set({ settings });
      }
      showToast(`${key.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase())} ${isOn ? 'enabled' : 'disabled'}`, 'info');
    });
  });

  $('#selectResourceCopyMode')?.addEventListener('change', async (e) => {
    const val = e.target.value;
    if (!['ask', 'context', 'both'].includes(val)) return;
    if (Storage?.updateSettings) {
      await Storage.updateSettings({ resourceCopyMode: val });
    }
    showToast('Copy preference saved', 'info');
  });

  // API URL
  $('#btnSaveApiUrl').addEventListener('click', async () => {
    const url = $('#settingApiUrl').value.trim();
    await chrome.storage.local.set({ apiBaseUrl: url });
    if (API) API.baseUrl = url;
    showToast('API URL saved!', 'success');
  });

  // Supabase URL & Anon Key
  $('#btnSaveSupabase').addEventListener('click', async () => {
    const url = $('#settingSupabaseUrl').value.trim();
    const key = $('#settingSupabaseKey').value.trim();
    const googleClientId = $('#settingGoogleClientId').value.trim();
    await chrome.storage.local.set({ supabaseUrl: url, supabaseKey: key, googleClientId: googleClientId });
    showToast('Supabase settings saved!', 'success');
    await loadAllData();
  });

  // =============================================
  // FEEDBACK & SUPPORT MODAL (Part 20 & Part 21)
  // =============================================
  let sidebarSelectedRating = 0;

  $('#btnFeedbackSupport')?.addEventListener('click', () => {
    sidebarSelectedRating = 0;
    $('#feedbackOptionsView').style.display = 'block';
    $('#feedbackRatingView').style.display = 'none';
    $$('#sidebarStarRating .sidebar-star').forEach(s => s.style.color = '#475569');
    $('#sidebarFeedbackReason').value = '';
    $('#feedbackModal').classList.add('open');
  });

  $('#feedbackModalClose')?.addEventListener('click', () => {
    $('#feedbackModal').classList.remove('open');
  });

  $('#btnFeedbackQuickRating')?.addEventListener('click', () => {
    $('#feedbackOptionsView').style.display = 'none';
    $('#feedbackRatingView').style.display = 'block';
  });

  $('#sidebarFeedbackBack')?.addEventListener('click', () => {
    $('#feedbackRatingView').style.display = 'none';
    $('#feedbackOptionsView').style.display = 'block';
  });

  // Star Rating in Sidebar
  $$('#sidebarStarRating .sidebar-star').forEach(star => {
    star.addEventListener('mouseover', () => {
      const val = parseInt(star.dataset.val);
      $$('#sidebarStarRating .sidebar-star').forEach(s => {
        s.style.color = parseInt(s.dataset.val) <= val ? '#fbbf24' : '#475569';
      });
    });
    star.addEventListener('mouseout', () => {
      $$('#sidebarStarRating .sidebar-star').forEach(s => {
        s.style.color = parseInt(s.dataset.val) <= sidebarSelectedRating ? '#fbbf24' : '#475569';
      });
    });
    star.addEventListener('click', () => {
      sidebarSelectedRating = parseInt(star.dataset.val);
      $$('#sidebarStarRating .sidebar-star').forEach(s => {
        s.style.color = parseInt(s.dataset.val) <= sidebarSelectedRating ? '#fbbf24' : '#475569';
      });
    });
  });

  // Submit Sidebar Rating
  $('#sidebarFeedbackSubmit')?.addEventListener('click', async () => {
    const consent = (await chrome.storage.local.get('consent'))?.consent;
    if (!consent?.accepted) {
      showConsentModal();
      showToast('Please accept the data notice to submit feedback.', 'info');
      return;
    }

    if (sidebarSelectedRating === 0) {
      showToast('Please select a star rating', 'info');
      return;
    }
    const reason = $('#sidebarFeedbackReason').value.trim();
    try {
      chrome.runtime.sendMessage({
        type: 'SUBMIT_FEEDBACK',
        rating: sidebarSelectedRating,
        reason: reason || null,
        followUp: false
      });
      showToast('Thank you for your feedback!', 'success');
      $('#feedbackModal').classList.remove('open');
    } catch (e) {
      console.warn('[Sidebar Feedback Error]:', e);
      showToast('Feedback submitted', 'success');
      $('#feedbackModal').classList.remove('open');
    }
  });

  // Contact Support via Gmail Web Compose
  $('#btnFeedbackContactSupport')?.addEventListener('click', async () => {
    let user = null;
    try {
      if (typeof SupabaseClient !== 'undefined') {
        user = await SupabaseClient.getUser();
      }
    } catch (e) {}

    const recipient = 'capsuleinfinity.support@gmail.com';
    const subject = 'Capsule Infinity Support & Feedback';
    const body = 
      `Hi Support Team,\n\n` +
      `User ID: ${user?.id || 'N/A'}\nAccount Email: ${user?.email || 'N/A'}\n\n` +
      `Description of issue or feedback:\n`;

    if (typeof CapsuleUtils !== 'undefined' && CapsuleUtils.openGmailCompose) {
      CapsuleUtils.openGmailCompose(recipient, subject, body);
    } else {
      const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipient)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      window.open(url, '_blank');
    }
    $('#feedbackModal').classList.remove('open');
  });

  // =============================================
  // SIGN OUT & DELETE ACCOUNT
  // =============================================
  $('#btnSignOutSidebar').addEventListener('click', async () => {
    if (!confirm('Are you sure you want to sign out?')) return;
    await performLogout();
  });

  $('#btnDeleteAccountSidebar').addEventListener('click', async () => {
    if (!confirm('This will clear all local capsules, saved files on this device, and settings, and sign you out. Your cloud account remains intact. Continue?')) return;

    showToast('Clearing local data...', 'info');
    let vaultFailed = false;
    try {
      const vRes = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'RESOURCE_CLEAR_ALL' }, (r) => {
          resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : (r || {}));
        });
      });
      if (vRes?.error) vaultFailed = true;
    } catch (_) {
      vaultFailed = true;
    }
    try {
      if (API) await API.clearAuth();
      await chrome.storage.local.clear();
      showToast(vaultFailed ? 'Signed out and storage cleared (some saved files could not be removed)' : 'Signed out and local data cleared', vaultFailed ? 'warning' : 'success');
      setTimeout(() => location.reload(), 500);
    } catch {
      await chrome.storage.local.clear();
      showToast(vaultFailed ? 'Signed out and storage cleared (some saved files could not be removed)' : 'Signed out and local data cleared', vaultFailed ? 'warning' : 'success');
      setTimeout(() => location.reload(), 500);
    }
  });

  // =============================================
  // CLOSE MODALS ON OVERLAY CLICK
  // =============================================
  $$('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.classList.remove('open');
    });
  });

  // =============================================
  // HELPERS
  // =============================================
  function escHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function escAttr(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // =============================================
  // WHAT'S NEW (banner + on-demand settings modal)
  // =============================================
  async function syncSidebarWhatsNew() {
    const banner = $('#sidebarWhatsNewBanner');
    if (!banner || !Utils?.shouldShowWhatsNew) return;
    const show = await Utils.shouldShowWhatsNew();
    banner.style.display = show ? 'block' : 'none';
  }

  const dismissSidebarWhatsNew = async () => {
    const banner = $('#sidebarWhatsNewBanner');
    if (banner) banner.style.display = 'none';
    if (Utils?.markWhatsNewSeen) await Utils.markWhatsNewSeen();
  };
  $('#sidebarWhatsNewGotIt')?.addEventListener('click', dismissSidebarWhatsNew);
  $('#sidebarWhatsNewClose')?.addEventListener('click', dismissSidebarWhatsNew);

  function openWhatsNewModal() {
    const existing = $('#ciSidebarWhatsNewModal');
    if (existing) existing.remove();
    const content = Utils?.WHATS_NEW_CONTENT || {
      title: "What's new in Capsule Infinity",
      bullets: [
        'Save files once. Capsule can keep your PDFs, text and code files on this device only (never uploaded), so you do not have to upload them again. Turn it on in Settings.',
        'Choose what to paste: Context only, or Context + resources. If a file is saved on this device you also get an optional Attach / Download offer (attach is best effort and depends on the site).',
        'Open a new chat and Capsule offers your latest capsule in one tap.'
      ],
      footnote: 'Scanned PDFs without text are not supported yet.'
    };
    const modal = document.createElement('div');
    modal.id = 'ciSidebarWhatsNewModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', content.title);
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.65);z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;';
    const bulletsHtml = content.bullets.map((b) => `<li style="margin-bottom:8px;">${escHtml(b)}</li>`).join('');
    modal.innerHTML = `
      <div style="width:100%;max-width:340px;background:#111322;border:1px solid rgba(129,140,248,0.35);border-radius:12px;padding:16px;color:#e2e8f0;box-shadow:0 16px 40px rgba(0,0,0,0.45);font-size:12px;line-height:1.5;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <strong style="font-size:13.5px;color:#f8fafc;">${escHtml(content.title)}</strong>
          <button type="button" id="ciWhatsNewModalClose" aria-label="Close" style="background:none;border:none;color:#94a3b8;font-size:18px;line-height:1;cursor:pointer;padding:0 2px;">&times;</button>
        </div>
        <ul style="margin:0 0 10px 16px;padding:0;color:#cbd5e1;">${bulletsHtml}</ul>
        <div style="font-size:11px;color:#94a3b8;margin-bottom:14px;">${escHtml(content.footnote)}</div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="button" id="ciWhatsNewModalGotIt" style="padding:6px 14px;border-radius:8px;border:none;background:#6366f1;color:#fff;font-size:12px;font-weight:600;cursor:pointer;">Got it</button>
        </div>
      </div>
    `;
    const closeOnly = () => {
      document.removeEventListener('keydown', onModalKey);
      modal.remove();
    };
    const onModalKey = (e) => {
      if (e.key === 'Escape') closeOnly();
    };
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeOnly();
    });
    modal.querySelector('#ciWhatsNewModalClose')?.addEventListener('click', closeOnly);
    modal.querySelector('#ciWhatsNewModalGotIt')?.addEventListener('click', async () => {
      await dismissSidebarWhatsNew();
      closeOnly();
    });
    document.addEventListener('keydown', onModalKey);
    document.body.appendChild(modal);
    modal.querySelector('#ciWhatsNewModalGotIt')?.focus();
  }

  $('#btnOpenWhatsNew')?.addEventListener('click', openWhatsNewModal);
  document.addEventListener('keydown', (e) => {
    const banner = $('#sidebarWhatsNewBanner');
    if (e.key === 'Escape' && !$('#ciSidebarWhatsNewModal') && banner && banner.style.display !== 'none') {
      dismissSidebarWhatsNew();
    }
  });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.lastSeenWhatsNewId) {
        syncSidebarWhatsNew();
      }
    });
  } catch (_) {}

  // =============================================
  // INIT
  // =============================================
  init();
  syncSidebarWhatsNew();
})();