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
    const resIds = Array.isArray(best.resourceIds) ? best.resourceIds.filter(Boolean) : [];
    const detected = Array.isArray(best.resourcesDetected) ? best.resourcesDetected : [];
    const packStr = (typeof best.resourcePack === 'string') ? best.resourcePack.trim() : '';
    const hasPack = packStr.length > 0;
    const rt = getResourceTools();
    const packTokens = hasPack
      ? (rt && typeof rt.estimateTokens === 'function' ? rt.estimateTokens(packStr) : Math.ceil(packStr.length / 4))
      : 0;

    return {
      id: best.id,
      title: cleanChipTitle(best.title),
      createdAt: bestTs,
      platform: best.platform || 'unknown',
      fileCount: resIds.length > 0 ? resIds.length : detected.length,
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

  function handlePossibleUrlChange() {
    if (location.href !== lastHref) {
      lastHref = location.href;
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

  window.__capsuleNewChatSuggest = {
    SUGGEST_LIMITS,
    isNewChat,
    startSpaWatcher,
    stopSpaWatcher
  };
})();
