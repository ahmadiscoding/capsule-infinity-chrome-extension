// ============================================
// Capsule Infinity - New-Chat Suggestion Chip
// Suggests the newest recent local capsule when opening a fresh AI chat.
// Strictly local-only: makes no network calls and never reads file contents.
// ============================================
(function () {
  'use strict';

  const SUGGEST_LIMITS = {
    WINDOW_MS: 6 * 60 * 60 * 1000, // Placeholder: 6 hours
    AUTO_HIDE_MS: 90 * 1000,       // Placeholder: 90 seconds
    COMPOSER_WAIT_MS: 6000,        // Placeholder: 6 seconds
    STATE_MAX_ENTRIES: 50          // Placeholder: 50 entries
  };

  // Confirmed against generic.js (isGenericRootUrl + chat ID regexes)
  const NEW_CHAT_URL_PATTERNS = {
    'chatgpt.com': /^\/?$/,
    'claude.ai': /^\/(?:new\/?)?$/,
    'gemini.google.com': /^(?:\/u\/\d+)?\/app\/?$/,
    'chat.deepseek.com': /^\/?$/
  };

  function normalizeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const u = new URL(rawUrl);
      const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
      return u.origin + path;
    } catch (_) {
      return '';
    }
  }

  function isNewChatUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const u = new URL(rawUrl);
      const pattern = NEW_CHAT_URL_PATTERNS[u.hostname];
      if (!pattern) return false;
      return pattern.test(u.pathname);
    } catch (_) {
      return false;
    }
  }

  function getComposerText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el.value || '';
    return el.innerText || el.textContent || '';
  }

  function getVisibleMessageCount() {
    try {
      const extractor = typeof window !== 'undefined' && window.__capsuleInfinityHelpers?.extractCurrentVisibleMessages;
      if (typeof extractor === 'function') {
        const msgs = extractor(document);
        return Array.isArray(msgs) ? msgs.length : 0;
      }
    } catch (_) {}
    return 0;
  }

  function isNewChat(composerEl) {
    if (typeof location === 'undefined') return false;
    if (!isNewChatUrl(location.href)) return false;
    if (getVisibleMessageCount() > 0) return false;
    const box = composerEl || (typeof window !== 'undefined' && window.__capsuleInfinityHelpers?.findDialogueBox ? window.__capsuleInfinityHelpers.findDialogueBox() : null);
    if (box && getComposerText(box).trim().length > 0) return false;
    return true;
  }

  function getResourceTools() {
    if (typeof CapsuleResourceTools !== 'undefined') return CapsuleResourceTools;
    if (typeof require === 'function') {
      try { return require('../lib/resource-tools.js'); } catch (_) {}
    }
    return null;
  }

  function cleanChipTitle(rawTitle) {
    const rt = getResourceTools();
    let s = String(rawTitle || '');
    if (rt && typeof rt.cleanSeedText === 'function') {
      s = rt.cleanSeedText(s, 80);
    } else {
      s = s.replace(/\s+/g, ' ').trim();
    }
    s = s.replace(/^(You|Gemini|Claude|ChatGPT|User|Assistant)\s+said:?\s*/i, '').trim();
    if (!s || s.toLowerCase() === 'you said') return 'Untitled';
    if (s.length > 28) return s.slice(0, 27).trimEnd() + '\u2026';
    return s;
  }

  function pickSuggestion({ capsules = [], state = {}, now = Date.now(), currentUrl = '', limits = SUGGEST_LIMITS } = {}) {
    if (!Array.isArray(capsules) || capsules.length === 0) return null;
    const winMs = (limits && typeof limits.WINDOW_MS === 'number') ? limits.WINDOW_MS : SUGGEST_LIMITS.WINDOW_MS;
    const normCur = normalizeUrl(currentUrl);
    const stMap = (state && typeof state === 'object') ? state : {};

    let best = null;
    let bestTs = -Infinity;
    for (const c of capsules) {
      if (!c || !c.id) continue;
      const createdAt = Number(c.createdAt || c.metadata?.createdAt || 0);
      if (!createdAt || (now - createdAt) > winMs || (now - createdAt) < -60000) continue;
      const st = stMap[c.id]?.state;
      if (st === 'used' || st === 'dismissed') continue;
      const normSrc = normalizeUrl(c.sourceUrl || c.metadata?.sourceUrl || '');
      if (normSrc && normCur && normSrc === normCur) continue;
      if (createdAt > bestTs) {
        bestTs = createdAt;
        best = c;
      }
    }

    if (!best) return null;
    const resIds = Array.isArray(best.resourceIds) ? Array.from(new Set(best.resourceIds.filter(Boolean))) : [];
    const rawDetected = Array.isArray(best.resourcesDetected) ? best.resourcesDetected : [];
    const rt = getResourceTools();
    const detected = (rt && typeof rt.cleanAttachmentList === 'function')
      ? rt.cleanAttachmentList(rawDetected, new Set(resIds))
      : rawDetected;
    const packStr = (typeof best.resourcePack === 'string') ? best.resourcePack.trim() : '';
    const hasPack = packStr.length > 0;
    const packTokens = hasPack
      ? (rt && typeof rt.estimateTokens === 'function' ? rt.estimateTokens(packStr) : Math.ceil(packStr.length / 4))
      : 0;

    return {
      id: best.id,
      title: cleanChipTitle(best.title),
      createdAt: bestTs,
      platform: best.platform || 'unknown',
      fileCount: detected.length > 0 ? detected.length : resIds.length,
      hasPack,
      packTokens
    };
  }

  const exported = {
    SUGGEST_LIMITS,
    NEW_CHAT_URL_PATTERNS,
    normalizeUrl,
    isNewChatUrl,
    cleanChipTitle,
    pickSuggestion,
    getComposerText,
    isNewChat
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
    return;
  }

  // Only run on the four main AI sites
  if (typeof location === 'undefined' || !NEW_CHAT_URL_PATTERNS[location.hostname]) return;

  let lastHref = location.href;
  let spaActive = false;
  let urlPollTimer = null;
  let onUrlChangeCallback = null;
  let activeChipCleanup = null;
  let shownForCurrentLoad = false;

  function handlePossibleUrlChange() {
    if (location.href !== lastHref) {
      lastHref = location.href;
      shownForCurrentLoad = false;
      hideChip();
      if (typeof onUrlChangeCallback === 'function') onUrlChangeCallback(lastHref);
    }
  }

  function onNavEvent() {
    setTimeout(handlePossibleUrlChange, 0);
  }

  function startSpaWatcher(cb) {
    onUrlChangeCallback = cb;
    if (spaActive) return;
    spaActive = true;
    lastHref = location.href;
    if (typeof window !== 'undefined' && window.navigation && typeof window.navigation.addEventListener === 'function') {
      window.navigation.addEventListener('navigate', onNavEvent);
    }
    window.addEventListener('popstate', onNavEvent);
    urlPollTimer = setInterval(handlePossibleUrlChange, 1000);
  }

  function stopSpaWatcher() {
    if (!spaActive) return;
    spaActive = false;
    onUrlChangeCallback = null;
    if (typeof window !== 'undefined' && window.navigation && typeof window.navigation.removeEventListener === 'function') {
      window.navigation.removeEventListener('navigate', onNavEvent);
    }
    window.removeEventListener('popstate', onNavEvent);
    if (urlPollTimer) {
      clearInterval(urlPollTimer);
      urlPollTimer = null;
    }
  }

  function hideChip() {
    if (typeof activeChipCleanup === 'function') {
      try { activeChipCleanup(); } catch (_) {}
      activeChipCleanup = null;
    }
  }

  function isDarkTheme() {
    try {
      const html = document.documentElement;
      const body = document.body;
      const cls = `${html?.className || ''} ${body?.className || ''}`.toLowerCase();
      const attr = `${html?.getAttribute('data-theme') || ''} ${html?.getAttribute('data-color-mode') || ''}`.toLowerCase();
      if (cls.includes('light') || attr.includes('light')) {
        if (!cls.includes('dark') && !attr.includes('dark')) return false;
      }
      if (cls.includes('dark') || attr.includes('dark')) return true;
      if (body) {
        const bg = getComputedStyle(body).backgroundColor || '';
        const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (m) {
          const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          return lum < 128;
        }
      }
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (_) {
      return true;
    }
  }

  function waitForComposer(timeoutMs = SUGGEST_LIMITS.COMPOSER_WAIT_MS) {
    return new Promise((resolve) => {
      const findBox = () => (window.__capsuleInfinityHelpers?.findDialogueBox ? window.__capsuleInfinityHelpers.findDialogueBox() : null);
      const immediate = findBox();
      if (immediate) { resolve(immediate); return; }
      const deadline = Date.now() + timeoutMs;
      const timer = setInterval(() => {
        const box = findBox();
        if (box) {
          clearInterval(timer);
          resolve(box);
        } else if (Date.now() >= deadline) {
          clearInterval(timer);
          resolve(null);
        }
      }, 250);
    });
  }

  function renderChip({ suggestion, filesOnDevice = 0, composer, onUsed, onDismissed, onTurnOff, onActionClick }) {
    hideChip();
    if (!suggestion || !composer) return false;
    shownForCurrentLoad = true;

    const host = document.createElement('div');
    host.setAttribute('data-ci-suggest-host', '1');
    const shadow = host.attachShadow({ mode: 'closed' });
    const dark = isDarkTheme();

    const colors = dark
      ? {
          bg: 'rgba(24, 24, 40, 0.96)',
          border: 'rgba(129, 140, 248, 0.35)',
          fg: '#f1f5f9',
          sub: '#94a3b8',
          secBg: 'rgba(255, 255, 255, 0.09)',
          secFg: '#e2e8f0',
          link: '#a5b4fc',
          err: '#fca5a5'
        }
      : {
          bg: 'rgba(255, 255, 255, 0.97)',
          border: 'rgba(99, 102, 241, 0.3)',
          fg: '#0f172a',
          sub: '#475569',
          secBg: '#f1f5f9',
          secFg: '#1e293b',
          link: '#4f46e5',
          err: '#dc2626'
        };

    const style = document.createElement('style');
    style.textContent = `
      .wrap {
        position: fixed;
        z-index: 2147483645;
        left: 50%;
        bottom: 96px;
        transform: translateX(-50%);
        max-width: min(92vw, 560px);
        background: ${colors.bg};
        color: ${colors.fg};
        border: 1px solid ${colors.border};
        border-radius: 999px;
        padding: 8px 14px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
        backdrop-filter: blur(10px);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 12px;
        display: flex;
        align-items: center;
        gap: 10px;
        box-sizing: border-box;
      }
      .wrap.expanded { border-radius: 16px; flex-wrap: wrap; }
      .icon { flex-shrink: 0; display: flex; align-items: center; }
      .meta { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sub { font-size: 11px; color: ${colors.sub}; white-space: nowrap; }
      .err { font-size: 11px; color: ${colors.err}; display: none; }
      .actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
      button {
        font-family: inherit;
        cursor: pointer;
        border-radius: 999px;
        font-size: 11px;
        line-height: 1.2;
        padding: 5px 10px;
        border: none;
        white-space: nowrap;
      }
      button:focus-visible { outline: 2px solid #6366f1; outline-offset: 1px; }
      .btn-pri { background: linear-gradient(135deg, #6366f1, #8b5cf6); color: #ffffff; font-weight: 600; }
      .btn-sec { background: ${colors.secBg}; color: ${colors.secFg}; font-weight: 500; }
      .btn-link { background: transparent; color: ${colors.link}; padding: 4px 6px; text-decoration: underline; }
      .btn-close { background: transparent; color: ${colors.sub}; font-size: 15px; padding: 2px 5px; line-height: 1; }
      .btn-close:hover { color: ${colors.fg}; }
    `;

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-live', 'polite');

    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><rect x="1" y="5" width="14" height="6" rx="3" fill="#6366f1" opacity="0.25"/><rect x="2" y="5.5" width="12" height="5" rx="2.5" fill="#6366f1"/><circle cx="8" cy="8" r="1.2" fill="#ffffff"/></svg>`;

    const meta = document.createElement('div');
    meta.className = 'meta';
    const titleEl = document.createElement('div');
    titleEl.className = 'title';
    titleEl.textContent = `Continue \u201C${suggestion.title}\u201D?`;
    meta.appendChild(titleEl);

    let subText = '';
    if (suggestion.fileCount > 0 && !suggestion.hasPack && filesOnDevice === 0) {
      subText = `${suggestion.fileCount} file${suggestion.fileCount === 1 ? '' : 's'} (not on this device)`;
    } else if (suggestion.fileCount > 0 && suggestion.hasPack) {
      subText = `${suggestion.fileCount} file${suggestion.fileCount === 1 ? '' : 's'} \u00B7 ~${suggestion.packTokens} tokens`;
    } else if (suggestion.hasPack) {
      subText = `~${suggestion.packTokens} tokens`;
    } else if (suggestion.fileCount > 0) {
      subText = `${suggestion.fileCount} file${suggestion.fileCount === 1 ? '' : 's'}`;
    }
    if (subText) {
      const subEl = document.createElement('div');
      subEl.className = 'sub';
      subEl.textContent = subText;
      meta.appendChild(subEl);
    }

    const errEl = document.createElement('div');
    errEl.className = 'err';
    meta.appendChild(errEl);

    const actions = document.createElement('div');
    actions.className = 'actions';

    const insertBtn = document.createElement('button');
    insertBtn.type = 'button';
    insertBtn.className = (suggestion.hasPack || filesOnDevice > 0) ? 'btn-sec' : 'btn-pri';
    insertBtn.textContent = 'Insert';
    insertBtn.setAttribute('aria-label', 'Insert capsule context into chat');
    actions.appendChild(insertBtn);

    let insertBothBtn = null;
    if (suggestion.hasPack || filesOnDevice > 0) {
      insertBothBtn = document.createElement('button');
      insertBothBtn.type = 'button';
      insertBothBtn.className = 'btn-pri';
      insertBothBtn.textContent = 'Insert + resources';
      insertBothBtn.setAttribute('aria-label', 'Insert capsule context and resources into chat');
      actions.appendChild(insertBothBtn);
    }

    const otherBtn = document.createElement('button');
    otherBtn.type = 'button';
    otherBtn.className = 'btn-link';
    otherBtn.textContent = 'Choose another';
    otherBtn.setAttribute('aria-label', 'Open Capsule Infinity sidebar to choose another capsule');
    actions.appendChild(otherBtn);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-close';
    closeBtn.textContent = '\u00D7';
    closeBtn.setAttribute('aria-label', 'Dismiss suggestion');
    actions.appendChild(closeBtn);

    wrap.appendChild(icon);
    wrap.appendChild(meta);
    wrap.appendChild(actions);
    shadow.appendChild(style);
    shadow.appendChild(wrap);
    (document.documentElement || document.body).appendChild(host);

    const positionChip = () => {
      try {
        const cRect = composer.getBoundingClientRect ? composer.getBoundingClientRect() : null;
        let leftPx = window.innerWidth / 2;
        let bottomPx = 96;
        if (cRect && cRect.width > 0 && cRect.height > 0) {
          leftPx = cRect.left + cRect.width / 2;
          bottomPx = Math.max(96, window.innerHeight - cRect.top + 12);
        }
        const bannerWrap = document.querySelector('.ci-banner-wrapper');
        if (bannerWrap) {
          const bRect = bannerWrap.getBoundingClientRect();
          if (bRect.width > 0 && bRect.height > 0) {
            const neededBottom = window.innerHeight - bRect.top + 12;
            if (neededBottom > bottomPx) bottomPx = neededBottom;
          }
        }
        bottomPx = Math.min(bottomPx, Math.max(96, window.innerHeight - 72));
        wrap.style.left = `${Math.round(leftPx)}px`;
        wrap.style.bottom = `${Math.round(bottomPx)}px`;
      } catch (_) {}
    };
    positionChip();

    let ro = null;
    if (typeof ResizeObserver === 'function') {
      try {
        ro = new ResizeObserver(positionChip);
        ro.observe(composer);
      } catch (_) {}
    }
    window.addEventListener('resize', positionChip);

    const onComposerInput = () => {
      if (getComposerText(composer).trim().length > 0) hideChip();
    };
    composer.addEventListener('input', onComposerInput);
    const typingPoll = setInterval(onComposerInput, 500);
    const autoHideTimer = setTimeout(hideChip, SUGGEST_LIMITS.AUTO_HIDE_MS);

    let dismissNoteTimer = null;
    const onShadowKeydown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        triggerDismiss();
      }
    };
    shadow.addEventListener('keydown', onShadowKeydown);

    const doCleanup = () => {
      if (ro) { try { ro.disconnect(); } catch (_) {} ro = null; }
      window.removeEventListener('resize', positionChip);
      composer.removeEventListener('input', onComposerInput);
      clearInterval(typingPoll);
      clearTimeout(autoHideTimer);
      if (dismissNoteTimer) clearTimeout(dismissNoteTimer);
      shadow.removeEventListener('keydown', onShadowKeydown);
      host.remove();
    };
    activeChipCleanup = doCleanup;

    const runInsert = async (mode, actionName) => {
      if (typeof onActionClick === 'function') onActionClick(actionName, suggestion);
      insertBtn.disabled = true;
      if (insertBothBtn) insertBothBtn.disabled = true;
      errEl.style.display = 'none';
      try {
        if (typeof window.__capsuleInfinityInject !== 'function') {
          throw new Error('Inject helper unavailable');
        }
        const res = await window.__capsuleInfinityInject(suggestion.id, {
          mode,
          sourcePath: 'new-chat-chip'
        });
        if (res && res.ok === false) throw new Error('Insert failed');
        if (typeof ciLog === 'function') ciLog('suggest-insert', { action: actionName, capsuleId: String(suggestion.id || '').slice(0, 8), ok: true });
        if (typeof onUsed === 'function') await onUsed(suggestion.id);
        hideChip();
      } catch (_) {
        if (typeof ciLog === 'function') ciLog('suggest-insert', { action: actionName, capsuleId: String(suggestion.id || '').slice(0, 8), ok: false });
        wrap.classList.add('expanded');
        errEl.textContent = 'Could not insert. Open Capsule Infinity to copy it instead.';
        errEl.style.display = 'block';
        insertBtn.disabled = false;
        if (insertBothBtn) insertBothBtn.disabled = false;
      }
    };

    const triggerDismiss = async () => {
      if (typeof onActionClick === 'function') onActionClick('dismiss', suggestion);
      if (typeof onDismissed === 'function') {
        try { await onDismissed(suggestion.id); } catch (_) {}
      }
      wrap.innerHTML = '';
      wrap.classList.remove('expanded');
      const note = document.createElement('span');
      note.textContent = 'Dismissed.';
      const offBtn = document.createElement('button');
      offBtn.type = 'button';
      offBtn.className = 'btn-link';
      offBtn.textContent = 'Turn off suggestions';
      offBtn.setAttribute('aria-label', 'Turn off new-chat suggestions');
      offBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (typeof onTurnOff === 'function') {
          try { await onTurnOff(); } catch (_) {}
        }
        hideChip();
      });
      wrap.appendChild(note);
      wrap.appendChild(offBtn);
      dismissNoteTimer = setTimeout(hideChip, 4000);
    };

    insertBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      runInsert('context', 'insert');
    });
    insertBothBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      runInsert('both', 'insert-both');
    });
    otherBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof onActionClick === 'function') onActionClick('choose-another', suggestion);
      try { chrome.runtime.sendMessage({ type: 'OPEN_SIDEBAR' }); } catch (_) {}
    });
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerDismiss();
    });

    return true;
  }

  let suggestEnabled = false;
  let evalSeq = 0;

  async function recordSuggestState(capsuleId, stateVal) {
    if (!capsuleId || !chrome?.storage?.local) return;
    try {
      const res = await chrome.storage.local.get('ciSuggestState');
      const map = (res?.ciSuggestState && typeof res.ciSuggestState === 'object') ? { ...res.ciSuggestState } : {};
      map[capsuleId] = { state: stateVal, at: Date.now() };
      const entries = Object.entries(map);
      if (entries.length > SUGGEST_LIMITS.STATE_MAX_ENTRIES) {
        entries.sort((a, b) => ((a[1]?.at || 0) - (b[1]?.at || 0)));
        while (entries.length > SUGGEST_LIMITS.STATE_MAX_ENTRIES) {
          const [oldestKey] = entries.shift();
          delete map[oldestKey];
        }
      }
      await chrome.storage.local.set({ ciSuggestState: map });
    } catch (_) {}
  }

  function queryResourceHas(hashes) {
    return new Promise((resolve) => {
      if (!Array.isArray(hashes) || hashes.length === 0) { resolve([]); return; }
      try {
        chrome.runtime.sendMessage({ type: 'RESOURCE_HAS', hashes }, (resp) => {
          if (chrome.runtime.lastError) resolve([]);
          else resolve(Array.isArray(resp?.existing) ? resp.existing : []);
        });
      } catch (_) {
        resolve([]);
      }
    });
  }

  const logSuggest = (tag, obj) => {
    if (typeof ciLog === 'function') ciLog(tag, obj);
  };

  async function evaluateNewChat() {
    const seq = ++evalSeq;
    if (!suggestEnabled) {
      logSuggest('suggest', { shown: false, reason: 'setting-off' });
      return;
    }
    if (shownForCurrentLoad) {
      logSuggest('suggest', { shown: false, reason: 'already-shown' });
      return;
    }
    if (!isNewChatUrl(location.href)) {
      logSuggest('suggest', { shown: false, reason: 'not-a-new-chat' });
      return;
    }

    const composer = await waitForComposer(SUGGEST_LIMITS.COMPOSER_WAIT_MS);
    if (seq !== evalSeq || !suggestEnabled) return;
    if (!composer) {
      logSuggest('suggest', { shown: false, reason: 'composer-not-found' });
      return;
    }
    if (!isNewChat(composer)) {
      logSuggest('suggest', { shown: false, reason: 'not-a-new-chat' });
      return;
    }

    // Read capsule list ONLY after confirming this is an empty new chat
    let capsules = [];
    let stateMap = {};
    try {
      const stored = await chrome.storage.local.get(['capsules', 'ciSuggestState']);
      capsules = Array.isArray(stored?.capsules) ? stored.capsules : [];
      stateMap = (stored?.ciSuggestState && typeof stored.ciSuggestState === 'object') ? stored.ciSuggestState : {};
    } catch (_) {
      return;
    }
    if (seq !== evalSeq || !suggestEnabled || !isNewChat(composer)) return;

    const now = Date.now();
    const suggestion = pickSuggestion({
      capsules,
      state: stateMap,
      now,
      currentUrl: location.href,
      limits: SUGGEST_LIMITS
    });
    if (!suggestion) {
      const anyWithoutState = pickSuggestion({ capsules, state: {}, now, currentUrl: location.href, limits: SUGGEST_LIMITS });
      logSuggest('suggest', {
        shown: false,
        reason: anyWithoutState ? 'excluded-by-state' : 'no-capsule-in-window',
        capsulesCount: capsules.length
      });
      return;
    }

    const fullCap = capsules.find((c) => c && c.id === suggestion.id);
    const rt = getResourceTools();
    const rawDet = Array.isArray(fullCap?.resourcesDetected) ? fullCap.resourcesDetected : [];
    const resIdsList = Array.isArray(fullCap?.resourceIds) ? fullCap.resourceIds.filter(Boolean) : [];
    const cleanedDet = (rt && typeof rt.cleanAttachmentList === 'function')
      ? rt.cleanAttachmentList(rawDet, new Set(resIdsList))
      : rawDet;
    const hashes = Array.from(new Set([
      ...resIdsList,
      ...cleanedDet.map((r) => r?.hash)
    ].filter(Boolean)));

    const existing = await queryResourceHas(hashes);
    if (seq !== evalSeq || !suggestEnabled || shownForCurrentLoad || !isNewChat(composer)) return;

    const ok = renderChip({
      suggestion,
      filesOnDevice: existing.length,
      composer,
      onActionClick: (action, sug) => {
        logSuggest('suggest-action', { action, capsuleId: String(sug?.id || '').slice(0, 8) });
      },
      onUsed: (id) => recordSuggestState(id, 'used'),
      onDismissed: (id) => recordSuggestState(id, 'dismissed'),
      onTurnOff: async () => {
        if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.updateSettings) {
          await CapsuleStorage.updateSettings({ suggestInNewChat: false });
        } else {
          const s = (await chrome.storage.local.get('settings'))?.settings || {};
          await chrome.storage.local.set({ settings: { ...s, suggestInNewChat: false } });
        }
      }
    });
    logSuggest('suggest', {
      shown: ok,
      reason: ok ? 'shown' : 'render-skipped',
      capsuleId: String(suggestion.id || '').slice(0, 8),
      fileCount: suggestion.fileCount,
      filesOnDevice: existing.length,
      hasPack: suggestion.hasPack,
      packTokens: suggestion.packTokens
    });
  }

  function applySuggestSetting(val) {
    const nextEnabled = val !== false;
    if (nextEnabled === suggestEnabled) return;
    suggestEnabled = nextEnabled;
    if (suggestEnabled) {
      startSpaWatcher(() => { evaluateNewChat(); });
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => { evaluateNewChat(); }, { once: true });
      } else {
        evaluateNewChat();
      }
    } else {
      evalSeq++;
      stopSpaWatcher();
      hideChip();
      logSuggest('suggest', { shown: false, reason: 'setting-off' });
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getSettings) {
      CapsuleStorage.getSettings()
        .then((s) => applySuggestSetting(s?.suggestInNewChat !== false))
        .catch(() => applySuggestSetting(true));
    } else {
      chrome.storage.local.get('settings', (res) => {
        applySuggestSetting(res?.settings?.suggestInNewChat !== false);
      });
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.settings) {
        applySuggestSetting(changes.settings.newValue?.suggestInNewChat !== false);
      }
    });
  }

  window.__capsuleNewChatSuggest = {
    SUGGEST_LIMITS,
    isNewChat,
    waitForComposer,
    renderChip,
    hideChip,
    startSpaWatcher,
    stopSpaWatcher,
    evaluateNewChat,
    hasShownForCurrentLoad: () => shownForCurrentLoad
  };
})();
