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

  const exported = {
    SUGGEST_LIMITS,
    NEW_CHAT_URL_PATTERNS,
    normalizeUrl,
    isNewChatUrl,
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
