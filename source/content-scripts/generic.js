// ============================================
// Capsule Infinity - Universal Content Script
// Uses MutationObserver for RELIABLE button injection
// Works on EVERY page load, EVERY reload, ALWAYS
// ============================================

(function() {
  'use strict';

  // Check if we are in the automated email compose tab
  if (location.href.includes('mail.google.com') && location.href.includes('ci_auto_send=true')) {
    console.log('[Capsule Infinity] Automated invite email sender tab active.');
    
    const checkInterval = setInterval(() => {
      // Look for Gmail's Send button
      const sendBtn = document.querySelector('div[role="button"][aria-label*="Send"], .aoO, .T-I-atl');
      if (sendBtn) {
        clearInterval(checkInterval);
        console.log('[Capsule Infinity] Send button found. Sending email in 1.5s...');
        setTimeout(() => {
          sendBtn.click();
          console.log('[Capsule Infinity] Email sent! Closing tab in 2s...');
          setTimeout(() => {
            chrome.runtime.sendMessage({ type: 'CLOSE_TAB' });
          }, 2000);
        }, 1500);
      }
    }, 500);

    // Timeout safety fallback
    setTimeout(() => {
      clearInterval(checkInterval);
      chrome.runtime.sendMessage({ type: 'CLOSE_TAB' });
    }, 25000);
  }

  const PLATFORM = CapsuleUtils.detectPlatform();
  const FLOATING_ID = 'ci-floating-btn';
  const DIALOGUE_BTN_ID = 'ci-dialogue-btn';
  let observer = null;
  let dialogueObserver = null;
  let injectAttempts = 0;
  const MAX_INJECT_ATTEMPTS = 50;
  let currentCapture = null;
  const MAX_SITE_TEXT_MAP_BYTES = 20 * 1024 * 1024;
  const siteExtractedTextMap = new Map();
  let siteExtractedTextBytes = 0;
  function recordSiteExtractedText(name, size, rawText) {
    if (!name || typeof rawText !== 'string' || !rawText.trim()) return;
    const maxFile = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.CAPSULE_LIMITS?.MAX_FILE_BYTES) || (10 * 1024 * 1024);
    if (rawText.length > maxFile) return;
    const key = `${name}|${size || 0}`;
    if (siteExtractedTextMap.has(key)) {
      siteExtractedTextBytes -= siteExtractedTextMap.get(key).length;
      siteExtractedTextMap.delete(key);
    }
    while (siteExtractedTextBytes + rawText.length > MAX_SITE_TEXT_MAP_BYTES && siteExtractedTextMap.size > 0) {
      const oldestKey = siteExtractedTextMap.keys().next().value;
      siteExtractedTextBytes -= siteExtractedTextMap.get(oldestKey).length;
      siteExtractedTextMap.delete(oldestKey);
    }
    if (siteExtractedTextBytes + rawText.length <= MAX_SITE_TEXT_MAP_BYTES) {
      siteExtractedTextMap.set(key, rawText);
      siteExtractedTextBytes += rawText.length;
    }
  }

  // ============================================================
  // FIND THE INPUT/DIALOGUE BOX — Platform-specific selectors
  // ============================================================
  const DIALOGUE_SELECTORS = {
    chatgpt: [
      '#prompt-textarea',
      '#mobile-composer-prompt',
      'textarea[aria-label*="ChatGPT" i]',
      '[contenteditable="true"][data-placeholder]',
      'div.ProseMirror',
      '[id*="prompt"]',
      'form textarea'
    ],
    claude: [
      '[contenteditable="true"]',
      'div[role="textbox"]',
      '[class*="prose"] [contenteditable]',
      'div[aria-label*="prompt" i]',
      '[class*="rich-text-editor"]'
    ],
    gemini: [
      'textarea[aria-label*="prompt" i]',
      'textarea[aria-label*="Enter" i]',
      'textarea[placeholder*="Enter" i]',
      'rich-textarea textarea',
      '[class*="text-input"] textarea',
      'textarea'
    ],
    deepseek: [
      'textarea',
      '[contenteditable="true"]',
      '[role="textbox"]',
      'div[class*="input"] textarea'
    ],
    gmail: [
      '[role="textbox"]',
      'textarea[name="body"]',
      '[contenteditable="true"][aria-label*="body" i]',
      'div[aria-label="Message Body"]'
    ],
    generic: [
      'textarea',
      '[contenteditable="true"]',
      '[role="textbox"]',
      'input[type="text"][placeholder*="message" i]',
      '[class*="chat-input"]',
      '[class*="prompt"] textarea'
    ]
  };

  // ============================================================
  // FIND DIALOGUE BOX with retries
  // ============================================================
  function findDialogueBox() {
    const selectors = DIALOGUE_SELECTORS[PLATFORM] || DIALOGUE_SELECTORS.generic;
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el && el.offsetWidth > 0 && el.offsetHeight > 0) return el;
      } catch(e) {}
    }
    return null;
  }

  // Find the input's parent container (for positioning the drag button)
  function findDialogueContainer() {
    const input = findDialogueBox();
    if (!input) return null;

    // Walk up to find a suitable container (usually the form or input wrapper)
    let el = input;
    for (let i = 0; i < 5; i++) {
      el = el.parentElement;
      if (!el) break;
      const rect = el.getBoundingClientRect();
      if (rect.width > 200 && rect.height > 30) return el;
    }
    return input.parentElement || input;
  }

  // ============================================================
  // INJECT FLOATING CAPTURE BUTTON
  // Always visible, always at bottom-right
  // ============================================================
  function injectFloatingButton() {
    if (document.getElementById(FLOATING_ID)) return;

    const btn = document.createElement('button');
    btn.id = FLOATING_ID;
    btn.className = 'ci-floating-btn';
    btn.title = 'Capsule Infinity - Capture conversation';

    const img = document.createElement('img');
    img.className = 'ci-floating-btn-icon';
    img.src = chrome.runtime.getURL('assets/logo-64.png');
    img.alt = 'Capsule Infinity';
    img.onerror = () => {
      btn.textContent = String.fromCodePoint(128138);
    };
    btn.appendChild(img);

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const consentRes = await chrome.storage.local.get('consent');
      if (!consentRes?.consent?.accepted) {
        showToast('Please open Capsule Infinity and accept the data notice first.', 'info');
        return;
      }
      handleCapture();
    });
    document.body.appendChild(btn);
  }

  // ============================================================
  // INJECT DRAG-DROP BUTTON ON DIALOGUE BOX
  // This button sits RIGHT ON the input area
  // ============================================================
  function injectDialogueButton() {
    const container = findDialogueContainer();
    if (!container) return false;

    // Don't duplicate
    if (document.getElementById(DIALOGUE_BTN_ID)) return true;

    const wrapper = document.createElement('div');
    wrapper.id = DIALOGUE_BTN_ID;
    wrapper.className = 'ci-dialogue-wrapper';
    wrapper.innerHTML = `
      <button class="ci-dialogue-btn" id="ci-dialogue-btn-action" title="Capsule Infinity - Click to inject a capsule">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="1" y="6" width="14" height="5" rx="2.5" fill="currentColor" opacity="0.3"/>
          <rect x="2" y="5" width="12" height="5" rx="2.5" fill="currentColor"/>
          <circle cx="8" cy="7.5" r="1" fill="white"/>
        </svg>
        <span class="ci-dialogue-label">Capsule</span>
      </button>
      <div class="ci-dialogue-menu" id="ci-dialogue-menu">
        <div class="ci-dialogue-menu-header">
          <span class="ci-dialogue-title-wrap">Capsule Infinity</span>
          <span class="ci-dialogue-menu-count" id="ci-menu-count">0</span>
        </div>
        <div class="ci-dialogue-menu-search">
          <input type="text" placeholder="Search capsules..." id="ci-menu-search" class="ci-menu-search-input" />
        </div>
        <div class="ci-dialogue-menu-list" id="ci-menu-list">
          <div class="ci-menu-empty">No capsules yet</div>
        </div>
      </div>
    `;

    const titleWrap = wrapper.querySelector('.ci-dialogue-title-wrap');
    if (titleWrap) {
      const mark = document.createElement('img');
      mark.src = chrome.runtime.getURL('assets/logo-64.png');
      mark.style.cssText = 'width:16px;height:16px;vertical-align:middle;margin-right:6px;object-fit:contain;display:inline-block;';
      mark.alt = '';
      mark.onerror = () => { mark.replaceWith(String.fromCodePoint(128138) + ' '); };
      titleWrap.prepend(mark);
    }

    // Position relative to the container
    wrapper.style.position = 'relative';
    const input = findDialogueBox();
    if (input) {
      // Insert before the input, as a sibling
      input.parentElement?.insertBefore(wrapper, input);
    } else {
      container.appendChild(wrapper);
    }

    // Wire up the button
    const actionBtn = wrapper.querySelector('#ci-dialogue-btn-action');
    const menu = wrapper.querySelector('#ci-dialogue-menu');
    const searchInput = wrapper.querySelector('#ci-menu-search');

    actionBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isOpen = menu.classList.contains('open');
      if (isOpen) {
        menu.classList.remove('open');
      } else {
        loadCapsuleMenu();
        menu.classList.add('open');
        setTimeout(() => searchInput?.focus(), 50);
      }
    });

    // Close menu on outside click
    document.addEventListener('click', (e) => {
      if (!wrapper.contains(e.target)) {
        menu.classList.remove('open');
      }
    });

    // Search in menu
    searchInput?.addEventListener('input', () => {
      loadCapsuleMenu(searchInput.value);
    });

    // Prevent clicks inside menu from propagating
    menu.addEventListener('click', (e) => e.stopPropagation());

    // Bind drag & drop to the input element
    setupInputDragDrop();

    return true;
  }

  // ============================================================
  // LOAD CAPSULES INTO DIALOGUE MENU
  // ============================================================
  async function loadCapsuleMenu(search = '') {
    const list = document.getElementById('ci-menu-list');
    const countEl = document.getElementById('ci-menu-count');
    if (!list) return;

    // Try API first, fall back to local
    let capsules = [];
    try {
      await CapsuleAPI.configure();
      const result = await CapsuleAPI.getCapsules({ search: search || undefined, sortBy: 'newest' });
      capsules = result?.capsules || result || [];
    } catch {
      capsules = await CapsuleStorage.getAllCapsules();
      if (search) {
        const q = search.toLowerCase();
        capsules = capsules.filter(c =>
          c.title?.toLowerCase().includes(q) ||
          c.content?.toLowerCase().includes(q) ||
          (c.tags || []).some(t => t.toLowerCase().includes(q))
        );
      }
    }

    if (countEl) countEl.textContent = capsules.length;

    if (capsules.length === 0) {
      list.innerHTML = '<div class="ci-menu-empty">No capsules found</div>';
      return;
    }

    const pi = CapsuleUtils.getPlatformInfo(PLATFORM);
    list.innerHTML = capsules.slice(0, 20).map(c => {
      const pInfo = CapsuleUtils.getPlatformInfo(c.platform);
      return `
        <div class="ci-menu-item" data-capsule-id="${c.id}" draggable="true">
          <div style="flex:1;min-width:0;">
            <div class="ci-menu-item-title">${CapsuleUtils.sanitize(c.title)}</div>
            <div class="ci-menu-item-meta">
              <span style="color:${pInfo.color}">${pInfo.icon} ${pInfo.name}</span>
              <span>${CapsuleUtils.timeAgo(c.metadata?.createdAt || c.createdAt)}</span>
            </div>
          </div>
          <button class="ci-menu-delete" data-delete-id="${c.id}" title="Delete capsule" style="flex-shrink:0;width:24px;height:24px;border:none;background:transparent;color:#64748b;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:13px;border-radius:4px;transition:all 0.15s;opacity:0.5;" onmouseover="this.style.opacity='1';this.style.color='#ef4444';this.style.background='rgba(239,68,68,0.1)'" onmouseout="this.style.opacity='0.5';this.style.color='#64748b';this.style.background='transparent'">&times;</button>
        </div>`;
    }).join('');

    // Click to inject
    list.querySelectorAll('.ci-menu-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.capsuleId;
        injectCapsuleById(id, 'dialogue-menu');
        document.getElementById('ci-dialogue-menu')?.classList.remove('open');
      });

      // Drag support
      item.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/capsule-id', item.dataset.capsuleId);
        e.dataTransfer.effectAllowed = 'copy';
        item.style.opacity = '0.5';
        const ghost = document.createElement('div');
        ghost.style.cssText = 'position:fixed;z-index:99999;background:linear-gradient(135deg,#6366f1,#a855f7);color:white;padding:6px 12px;border-radius:8px;font-size:12px;pointer-events:none;box-shadow:0 8px 25px rgba(99,102,241,0.4);';
        ghost.textContent = item.querySelector('.ci-menu-item-title').textContent;
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 0, 0);
        setTimeout(() => ghost.remove(), 0);
      });
      item.addEventListener('dragend', () => {
        item.style.opacity = '1';
      });
    });

    // Delete buttons in dialogue menu
    list.querySelectorAll('.ci-menu-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.cancelBubble = true;
        const id = btn.dataset.deleteId;
        const title = btn.closest('.ci-menu-item')?.querySelector('.ci-menu-item-title')?.textContent || 'this capsule';
        if (!confirm('Delete "' + title + '"?')) return;
        try { await CapsuleAPI.configure(); await CapsuleAPI.deleteCapsule(id); } catch {}
        await CapsuleStorage.deleteCapsule(id);
        showToast('Deleted!', 'success');
        loadCapsuleMenu(searchInput?.value || '');
      });
    });
  }

  // ============================================================
  // INJECT CAPSULE CONTENT INTO THE INPUT
  // ============================================================
  async function showInPageModeChooserBanner(capsule) {
    const pack = (capsule && typeof capsule.resourcePack === 'string') ? capsule.resourcePack.trim() : '';
    if (!pack) return 'context';
    const tok = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.estimateTokens)
      ? CapsuleResourceTools.estimateTokens(pack)
      : Math.ceil(pack.length / 4);
    document.querySelector('.ci-banner-mode-chooser')?.remove();
    let wrapper = document.querySelector('.ci-banner-wrapper');
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.className = 'ci-banner-wrapper';
      document.body.appendChild(wrapper);
    }
    return new Promise((resolve) => {
      const banner = document.createElement('div');
      banner.className = 'ci-banner ci-banner-resource ci-banner-mode-chooser ci-banner-visible';
      banner.innerHTML = `
        <div class="ci-res-banner-head">
          <span class="ci-banner-text">Insert this capsule with its resource summary?</span>
          <button type="button" class="ci-banner-dismiss" id="ci-mode-chooser-close" aria-label="Dismiss">&times;</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <button type="button" class="ci-resource-btn-sm" data-mode="context">Context only</button>
          <button type="button" class="ci-resource-btn-sm" data-mode="both" style="background:rgba(99,102,241,0.35);color:#fff;">Context + resources (~${tok} tokens)</button>
        </div>
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#94a3b8;cursor:pointer;">
          <input type="checkbox" id="ci-mode-chooser-remember" style="margin:0;" /> Remember my choice
        </label>
      `;
      let settled = false;
      const done = (choice) => {
        if (settled) return;
        settled = true;
        const remember = !!banner.querySelector('#ci-mode-chooser-remember')?.checked;
        document.removeEventListener('keydown', onKey, true);
        banner.remove();
        if (choice && remember && typeof CapsuleStorage !== 'undefined' && CapsuleStorage.updateSettings) {
          CapsuleStorage.updateSettings({ resourceCopyMode: choice }).catch(() => {});
        }
        resolve(choice);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); done(null); }
      };
      banner.querySelector('#ci-mode-chooser-close')?.addEventListener('click', (e) => { e.stopPropagation(); done(null); });
      banner.querySelectorAll('[data-mode]').forEach((b) => {
        b.addEventListener('click', (e) => { e.stopPropagation(); done(b.dataset.mode); });
      });
      wrapper.appendChild(banner);
      document.addEventListener('keydown', onKey, true);
    });
  }

  async function injectCapsuleById(id, optsOrPath = 'injectCapsuleById') {
    const opts = (typeof optsOrPath === 'string') ? { sourcePath: optsOrPath } : (optsOrPath || {});
    const sourcePath = opts.sourcePath || 'injectCapsuleById';
    let capsule = null;

    // Try API first
    try {
      await CapsuleAPI.configure();
      capsule = await CapsuleAPI.request('GET', `/api/capsules/${id}`);
    } catch {
      capsule = null;
    }
    if (!capsule) {
      capsule = await CapsuleStorage.getCapsule(id);
    }

    if (!capsule) {
      if (typeof ciLog === 'function') ciLog('inject', { path: sourcePath, capsuleId: String(id || '').slice(0, 8), includeSummary: false, packLen: 0, idsCount: 0, detectedCount: 0, composeUsed: false, bannerShown: false, reason: 'capsule-not-found' });
      showToast('Capsule not found', 'error');
      return { ok: false, reason: 'capsule-not-found' };
    }

    const hasLocalPack = !!(capsule.resourcePack && String(capsule.resourcePack).trim());
    let effectiveMode = capsule.includeSummary ? 'both' : 'context';
    if (opts.mode === 'context' || opts.mode === 'both') {
      effectiveMode = opts.mode;
    } else if (hasLocalPack) {
      let storedMode = 'ask';
      try {
        const s = (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getSettings)
          ? await CapsuleStorage.getSettings()
          : ((await chrome.storage.local.get('settings'))?.settings || {});
        if (s.resourceCopyMode === 'context' || s.resourceCopyMode === 'both') storedMode = s.resourceCopyMode;
      } catch (_) {}
      if (storedMode === 'ask') {
        const chosen = await showInPageModeChooserBanner(capsule);
        if (!chosen) {
          if (typeof ciLog === 'function') ciLog('inject', { path: sourcePath, capsuleId: String(capsule.id || id || '').slice(0, 8), includeSummary: false, packLen: (capsule.resourcePack || '').length, idsCount: (capsule.resourceIds || []).length, detectedCount: (capsule.resourcesDetected || []).length, composeUsed: false, bannerShown: false, reason: 'chooser-cancelled' });
          return { ok: false, reason: 'chooser-cancelled' };
        }
        effectiveMode = chosen;
      } else {
        effectiveMode = storedMode;
      }
    }
    const effectiveIncludeSummary = effectiveMode === 'both';

    let imageNotes = {};
    const imgHashes = Array.from(new Set([
      ...(Array.isArray(capsule.resourceIds) ? capsule.resourceIds : []),
      ...(Array.isArray(capsule.resourcesDetected)
        ? capsule.resourcesDetected.filter((r) => r && (r.type === 'image' || r.kind === 'image')).map((r) => r.hash)
        : [])
    ].filter(Boolean)));
    if (imgHashes.length > 0) {
      const hasResp = await sendBgMessage({ type: 'RESOURCE_HAS', hashes: imgHashes });
      if (hasResp && hasResp.notes && typeof hasResp.notes === 'object') {
        imageNotes = hasResp.notes;
      }
    }

    const canCompose = typeof CapsuleResourceTools !== 'undefined' && typeof CapsuleResourceTools.composeInjectionText === 'function';
    const composedBody = canCompose
      ? CapsuleResourceTools.composeInjectionText({
          content: capsule.content || "",
          includeSummary: effectiveIncludeSummary,
          resourcePack: capsule.resourcePack,
          resourceDigest: capsule.resourceSummary?.text,
          resourcesDetected: capsule.resourcesDetected,
          imageNotes
        })
      : (capsule.content || "");
    const text = " [System Context]: The following text contains information/context I have saved previously. Please use this as reference context for our conversation: \n\n" + composedBody;
    const input = findDialogueBox();

    if (!input) {
      // Fallback: copy
      await CapsuleUtils.copyToClipboard(text);
      showToast('Could not insert automatically. Copied. Press Ctrl+V in the chat.', 'info');
      if (typeof ciLog === 'function') ciLog('inject', { path: sourcePath, capsuleId: String(capsule.id || id || '').slice(0, 8), includeSummary: effectiveIncludeSummary, packLen: (capsule.resourcePack || '').length, idsCount: (capsule.resourceIds || []).length, detectedCount: (capsule.resourcesDetected || []).length, composeUsed: canCompose, bannerShown: false, reason: 'no-input-fallback-copied' });
      return { ok: false, method: 'copied-fallback', reason: 'copied-fallback' };
    }

    const insertRes = await insertTextVerified(input, text);
    if (!insertRes.ok) {
      const minOk = Math.ceil(text.length * 0.9);
      if (text.length > 0 && insertRes.actualLen > 0 && insertRes.actualLen < minOk) {
        showToast('The site may have shortened the text. Use Copy and paste, or Download the files.', 'warning');
      } else {
        showToast('Could not insert automatically. Copied. Press Ctrl+V in the chat.', 'info');
      }
      if (typeof ciLog === 'function') {
        ciLog('inject', {
          path: sourcePath,
          capsuleId: String(capsule.id || id || '').slice(0, 8),
          includeSummary: effectiveIncludeSummary,
          packLen: (capsule.resourcePack || '').length,
          idsCount: (capsule.resourceIds || []).length,
          detectedCount: (capsule.resourcesDetected || []).length,
          composeUsed: canCompose,
          bannerShown: false,
          reason: insertRes.reason || 'copied-fallback'
        });
      }
      return { ok: false, method: insertRes.method || 'copied-fallback', reason: insertRes.reason || 'copied-fallback' };
    }

    // Animation (only after verified insertion)
    const activeInput = findDialogueBox() || input;
    const rect = activeInput.getBoundingClientRect();
    CapsuleAnimation.playInjectPulse(rect);

    // Merged post-insert check at ~400ms total (250ms after 150ms verification): warn only on partial 0%..90%
    setTimeout(() => {
      try {
        const box = findDialogueBox() || activeInput;
        const currentLen = readComposerTextLength(box);
        const minOk = Math.ceil(text.length * 0.9);
        const partialShortened = text.length > 0 && currentLen > 0 && currentLen < minOk;
        if (typeof ciLog === 'function') {
          ciLog('insert-check', { insertedLen: text.length, composerLen: currentLen, shortened: partialShortened });
        }
        if (partialShortened) {
          showToast('The site may have shortened the text. Use Copy and paste, or Download the files.', 'warning');
        }
      } catch (_) {}
    }, 250);

    showToast('Capsule injected!', 'success');

    let bannerShown = false;
    let bannerReason = 'context-only';
    if (effectiveMode === 'both') {
      const hasBannerResources = (capsule.resourceIds?.length > 0) || (capsule.resourcesDetected?.length > 0);
      if (hasBannerResources) {
        bannerShown = await showResourceReminderBanner(capsule);
        bannerReason = bannerShown ? 'shown' : 'no-on-device-readable-files';
      } else {
        bannerReason = 'no-resources';
      }
    }
    if (typeof ciLog === 'function') {
      ciLog('inject', {
        path: sourcePath,
        capsuleId: String(capsule.id || id || '').slice(0, 8),
        mode: effectiveMode,
        includeSummary: effectiveIncludeSummary,
        packLen: (capsule.resourcePack || '').length,
        idsCount: (capsule.resourceIds || []).length,
        detectedCount: (capsule.resourcesDetected || []).length,
        composeUsed: canCompose,
        bannerShown,
        reason: bannerReason
      });
    }
    return { ok: true, method: insertRes.method };
  }

  function readComposerTextLength(el) {
    if (!el) return 0;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return (el.value || '').length;
    }
    return (el.innerText || el.textContent || '').length;
  }

  function selectAllComposerContents(el) {
    if (!el) return;
    try { el.focus(); } catch (_) {}
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      try { el.select(); } catch (_) {}
      return;
    }
    try {
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (_) {}
    try { document.execCommand('selectAll', false, null); } catch (_) {}
  }

  async function insertTextVerified(initialInput, text) {
    const wait150 = () => new Promise((r) => setTimeout(r, 150));
    const targetLen = (text || '').length;
    const minOkLen = Math.ceil(targetLen * 0.9);
    const logAttempt = (el, method, verified, actualLen, extra = {}) => {
      if (typeof ciLog === 'function') {
        ciLog('insert-attempt', {
          tag: String(el?.tagName || ''),
          isContentEditable: !!el?.isContentEditable,
          contentEditableAttr: String(el?.getAttribute?.('contenteditable') ?? ''),
          method,
          verified,
          insertedLen: targetLen,
          composerLen: actualLen,
          ...extra
        });
      }
    };

    // TEXTAREA / INPUT existing native value setter path
    if (initialInput.tagName === 'TEXTAREA' || initialInput.tagName === 'INPUT') {
      try {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          initialInput.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          'value'
        )?.set;
        if (nativeSetter) nativeSetter.call(initialInput, text);
        else initialInput.value = text;
        initialInput.dispatchEvent(new Event('input', { bubbles: true }));
        initialInput.dispatchEvent(new Event('change', { bubbles: true }));
        initialInput.focus();
      } catch (_) {}
      await wait150();
      const box = findDialogueBox() || initialInput;
      const len = readComposerTextLength(box);
      const ok = targetLen === 0 ? true : len >= minOkLen;
      logAttempt(box, 'native-value', ok, len);
      if (ok) return { ok: true, method: 'native-value', actualLen: len };
    }

    // Method 1 (for contentEditable): focus + selectAll + execCommand('insertText')
    if (initialInput.isContentEditable) {
      let cmdOk = false;
      try {
        selectAllComposerContents(initialInput);
        cmdOk = !!document.execCommand('insertText', false, text);
      } catch (_) {
        cmdOk = false;
      }
      await wait150();
      const box1 = findDialogueBox() || initialInput;
      const len1 = readComposerTextLength(box1);
      const ok1 = targetLen === 0 ? cmdOk : len1 >= minOkLen;
      logAttempt(box1, 'execCommand', ok1, len1, { cmdReturn: cmdOk });
      if (ok1) return { ok: true, method: 'execCommand', actualLen: len1 };
    }

    // Method 2: synthetic paste ClipboardEvent with text/plain
    {
      const target2 = findDialogueBox() || initialInput;
      try {
        selectAllComposerContents(target2);
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        target2.dispatchEvent(pasteEvt);
      } catch (_) {}
      await wait150();
      const box2 = findDialogueBox() || target2;
      const len2 = readComposerTextLength(box2);
      const ok2 = targetLen === 0 ? true : len2 >= minOkLen;
      logAttempt(box2, 'paste-event', ok2, len2);
      if (ok2) return { ok: true, method: 'paste-event', actualLen: len2 };
    }

    // Method 3: beforeinput InputEvent with inputType 'insertFromPaste'
    {
      const target3 = findDialogueBox() || initialInput;
      try {
        selectAllComposerContents(target3);
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        const inputEvt = new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertFromPaste',
          data: text,
          dataTransfer: dt
        });
        target3.dispatchEvent(inputEvt);
      } catch (_) {}
      await wait150();
      const box3 = findDialogueBox() || target3;
      const len3 = readComposerTextLength(box3);
      const ok3 = targetLen === 0 ? true : len3 >= minOkLen;
      logAttempt(box3, 'beforeinput-paste', ok3, len3);
      if (ok3) return { ok: true, method: 'beforeinput-paste', actualLen: len3 };
    }

    // Method 4: final clipboard fallback
    const box4 = findDialogueBox() || initialInput;
    const len4 = readComposerTextLength(box4);
    await CapsuleUtils.copyToClipboard(text);
    logAttempt(box4, 'copied-fallback', false, len4);
    return { ok: false, method: 'copied-fallback', reason: 'copied-fallback', actualLen: len4 };
  }

  const sendBgMessage = (msg) => new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => resolve(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : (r || {})));
  });

  async function fetchVaultFile(hash, fallbackName) {
    const start = await sendBgMessage({ type: 'RESOURCE_GET_START', hash });
    if (start.error) throw new Error(start.error);
    const parts = [];
    for (let i = 0; i < start.chunkCount; i++) {
      const ch = await sendBgMessage({ type: 'RESOURCE_GET_CHUNK', hash, index: i });
      if (ch.error) throw new Error(ch.error);
      const bin = atob(ch.base64 || '');
      const bytes = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
      parts.push(bytes);
    }
    return new File(parts, start.name || fallbackName || 'file', { type: start.mime || 'text/plain' });
  }

  function getComposerFormOrAncestor(composer) {
    if (!composer) return null;
    const form = typeof composer.closest === 'function' ? composer.closest('form') : null;
    if (form) return form;
    let cur = composer;
    for (let i = 0; i < 6; i++) {
      if (!cur.parentElement || cur.parentElement === document.body || cur.parentElement === document.documentElement) break;
      cur = cur.parentElement;
    }
    return cur;
  }

  function isFileNameVisibleInComposerArea(container, composer, fileName) {
    const needle = String(fileName || '').trim().toLowerCase();
    if (!container || !needle) return false;
    const isExcluded = (el) => {
      if (!el) return true;
      if (composer && (el === composer || composer.contains(el))) return true;
      if (typeof isExtensionElement === 'function' && isExtensionElement(el)) return true;
      if (el.hasAttribute && el.hasAttribute('data-ci-suggest-host')) return true;
      if (el.closest && el.closest('[data-ci-suggest-host]')) return true;
      return false;
    };

    if (container !== composer && !isExcluded(container)) {
      const cTitle = String(container.getAttribute?.('title') || '').toLowerCase();
      const cAria = String(container.getAttribute?.('aria-label') || '').toLowerCase();
      if (cTitle.includes(needle) || cAria.includes(needle)) return true;
    }

    const attrNodes = container.querySelectorAll ? container.querySelectorAll('[title], [aria-label]') : [];
    for (const el of attrNodes) {
      if (isExcluded(el)) continue;
      const t = String(el.getAttribute('title') || '').toLowerCase();
      const a = String(el.getAttribute('aria-label') || '').toLowerCase();
      if (t.includes(needle) || a.includes(needle)) return true;
    }

    try {
      const walker = document.createTreeWalker(
        container,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode(node) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              if (isExcluded(node)) return NodeFilter.FILTER_REJECT;
              const tag = node.tagName;
              if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
              if (tag === 'INPUT' && node.type === 'file') return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_SKIP;
            }
            return NodeFilter.FILTER_ACCEPT;
          }
        }
      );
      let combinedText = '';
      while (walker.nextNode()) {
        combinedText += (walker.currentNode.nodeValue || '') + ' ';
      }
      if (combinedText.toLowerCase().includes(needle)) return true;
      // Also check without artificial separator in case name + ext are adjacent text nodes
      const walkerTight = document.createTreeWalker(
        container,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode(node) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              if (isExcluded(node)) return NodeFilter.FILTER_REJECT;
              const tag = node.tagName;
              if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
              if (tag === 'INPUT' && node.type === 'file') return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_SKIP;
            }
            return NodeFilter.FILTER_ACCEPT;
          }
        }
      );
      let tightText = '';
      while (walkerTight.nextNode()) {
        tightText += walkerTight.currentNode.nodeValue || '';
      }
      if (tightText.toLowerCase().includes(needle)) return true;
    } catch (_) {}

    return false;
  }

  function doesAcceptMatchFile(rawAccept, file) {
    const raw = String(rawAccept || '').trim();
    if (!raw) return true;
    const tokens = raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (tokens.length === 0 || tokens.includes('*/*') || tokens.includes('*')) return true;

    const name = String(file?.name || '').trim();
    const dotIdx = name.lastIndexOf('.');
    const ext = dotIdx > 0 ? name.slice(dotIdx).toLowerCase() : '';
    const mimes = new Set();
    if (file?.type) mimes.add(String(file.type).toLowerCase());
    if (ext === '.pdf') mimes.add('application/pdf');
    else if (ext === '.png') mimes.add('image/png');
    else if (ext === '.jpg' || ext === '.jpeg') mimes.add('image/jpeg');
    else if (ext === '.gif') mimes.add('image/gif');
    else if (ext === '.webp') mimes.add('image/webp');
    else if (['.txt', '.md', '.markdown', '.mdx', '.csv', '.tsv', '.log'].includes(ext)) mimes.add('text/plain');
    else if (ext === '.json' || ext === '.ipynb') mimes.add('application/json');
    else if (ext === '.html' || ext === '.htm') mimes.add('text/html');
    else if (ext === '.xml') mimes.add('application/xml');

    for (const tok of tokens) {
      if (tok.startsWith('.')) {
        if (ext && tok === ext) return true;
      } else if (tok.endsWith('/*')) {
        const prefix = tok.slice(0, -1);
        for (const m of mimes) {
          if (m.startsWith(prefix)) return true;
        }
      } else if (mimes.has(tok)) {
        return true;
      }
    }
    return false;
  }

  function chooseBestFileInput(allInputs, files, composerContainer) {
    let best = null;
    let bestScore = -Infinity;
    for (const inp of allInputs) {
      if (!inp || inp.disabled || inp.id === 'ci-res-file-input') continue;
      const acceptsAll = files.every((f) => doesAcceptMatchFile(inp.accept, f));
      const inContainer = !!(composerContainer && composerContainer.contains(inp));
      const score = (acceptsAll ? 100 : 0) + (inp.multiple ? 10 : 0) + (inContainer ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = inp;
      }
    }
    return best;
  }

  async function waitForFilesVerified(files, fallbackComposer, fallbackContainer, timeoutMs = 3000) {
    const checkNow = () => {
      const liveComp = findDialogueBox() || fallbackComposer;
      const liveCont = getComposerFormOrAncestor(liveComp) || fallbackContainer;
      if (!liveCont) return false;
      return files.every((f) => isFileNameVisibleInComposerArea(liveCont, liveComp, f.name));
    };
    if (checkNow()) return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      if (checkNow()) return true;
    }
    return false;
  }

  function dispatchDragSequence(targetEl, dt) {
    if (!targetEl) return;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      let evt;
      try {
        evt = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
      } catch (_) {
        evt = new Event(type, { bubbles: true, cancelable: true });
      }
      if (!evt.dataTransfer) {
        try { Object.defineProperty(evt, 'dataTransfer', { value: dt }); } catch (_) {}
      }
      targetEl.dispatchEvent(evt);
    }
  }

  async function attemptAttachFiles(fileSpecs) {
    const MAX_ATTACH_FILES = 3;
    const MAX_ATTACH_BYTES = 25 * 1024 * 1024;
    const specs = Array.isArray(fileSpecs) ? fileSpecs.slice(0, MAX_ATTACH_FILES) : [];
    const fetched = [];
    for (const spec of specs) {
      if (!spec?.hash) continue;
      try {
        const f = await fetchVaultFile(spec.hash, spec.name);
        if (f && f.size <= MAX_ATTACH_BYTES) fetched.push(f);
      } catch (_) {}
    }

    const initComposer = findDialogueBox();
    const initContainer = getComposerFormOrAncestor(initComposer);
    const allPageInputs = Array.from(document.querySelectorAll('input[type="file"]'))
      .filter((inp) => inp.id !== 'ci-res-file-input');
    const inputsMeta = allPageInputs.map((inp) => ({
      accept: String(inp.accept || '').slice(0, 80),
      multiple: !!inp.multiple,
      disabled: !!inp.disabled,
      inForm: !!(initContainer && initContainer.contains(inp))
    }));
    if (typeof ciLog === 'function') {
      ciLog('reattach-inputs', { inputCount: allPageInputs.length, inputs: inputsMeta });
    }

    if (fetched.length === 0) {
      if (typeof ciLog === 'function') {
        ciLog('reattach', { host: location.hostname, method: 'none', verified: false, inputCount: allPageInputs.length });
      }
      return { verified: false, attemptedCount: 0, manualCount: specs.length, method: 'none', inputCount: allPageInputs.length, inputFound: allPageInputs.length > 0 };
    }

    const bestInput = chooseBestFileInput(allPageInputs, fetched, initContainer);

    // Pre-check: if every target file name is already visible in the composer's form/container, treat as already attached
    if (initContainer && fetched.every((f) => isFileNameVisibleInComposerArea(initContainer, initComposer, f.name))) {
      const totalSize = fetched.reduce((s, f) => s + (f.size || 0), 0);
      const logPayload = { host: location.hostname, method: 'already-attached', verified: true, inputCount: allPageInputs.length, size: totalSize, inputFound: !!bestInput };
      console.log('[CI-REATTACH]', logPayload);
      if (typeof ciLog === 'function') ciLog('reattach', { method: 'already-attached', verified: true, inputCount: allPageInputs.length });
      return { verified: true, attemptedCount: fetched.length, manualCount: 0, method: 'already-attached', inputCount: allPageInputs.length, inputFound: !!bestInput };
    }

    let finalMethod = 'none';
    let verified = false;
    let attachedFiles = [];
    let manualCount = fetched.length;

    // Method 1: best input[type=file] + bubbling input & change
    if (bestInput) {
      const eligibleForInput = fetched.filter((f) => {
        const isImg = (f.type && f.type.startsWith('image/')) || /\.(png|jpe?g|gif|webp)$/i.test(f.name || '');
        if (isImg && !doesAcceptMatchFile(bestInput.accept, f)) return false;
        return true;
      });
      if (eligibleForInput.length > 0) {
        const allowMulti = !!bestInput.multiple;
        const batch = allowMulti ? eligibleForInput : eligibleForInput.slice(0, 1);
        try {
          const dt1 = new DataTransfer();
          for (const f of batch) dt1.items.add(f);
          bestInput.files = dt1.files;
          bestInput.dispatchEvent(new Event('input', { bubbles: true }));
          bestInput.dispatchEvent(new Event('change', { bubbles: true }));
          finalMethod = 'input';
          attachedFiles = batch;
          manualCount = fetched.length - batch.length;
          verified = await waitForFilesVerified(batch, initComposer, initContainer, 3000);
          if (typeof ciLog === 'function') ciLog('reattach-try', { method: 'input', verified, inputCount: allPageInputs.length });
        } catch (_) {}
      }
    }

    // Method 2: synthetic paste ClipboardEvent carrying files on the composer
    if (!verified) {
      const comp2 = findDialogueBox() || initComposer;
      if (comp2) {
        try {
          const dt2 = new DataTransfer();
          for (const f of fetched) dt2.items.add(f);
          try { comp2.focus(); } catch (_) {}
          let pasteEvt;
          try {
            pasteEvt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt2 });
          } catch (_) {
            pasteEvt = new Event('paste', { bubbles: true, cancelable: true });
          }
          if (!pasteEvt.clipboardData || !pasteEvt.clipboardData.files || pasteEvt.clipboardData.files.length === 0) {
            try { Object.defineProperty(pasteEvt, 'clipboardData', { value: dt2 }); } catch (_) {}
          }
          comp2.dispatchEvent(pasteEvt);
          finalMethod = 'paste';
          attachedFiles = fetched;
          manualCount = 0;
          verified = await waitForFilesVerified(fetched, comp2, getComposerFormOrAncestor(comp2) || initContainer, 3000);
          if (typeof ciLog === 'function') ciLog('reattach-try', { method: 'paste', verified, inputCount: allPageInputs.length });
        } catch (_) {}
      }
    }

    // Method 3: dragenter, dragover, drop sequence on composer and nearest form/ancestor
    if (!verified) {
      const comp3 = findDialogueBox() || initComposer;
      const cont3 = getComposerFormOrAncestor(comp3) || initContainer;
      if (comp3 || cont3) {
        try {
          const dt3 = new DataTransfer();
          for (const f of fetched) dt3.items.add(f);
          finalMethod = 'drop';
          attachedFiles = fetched;
          manualCount = 0;
          if (comp3) {
            dispatchDragSequence(comp3, dt3);
            const waitFirst = (cont3 && cont3 !== comp3) ? 1500 : 3000;
            verified = await waitForFilesVerified(fetched, comp3, cont3, waitFirst);
          }
          if (!verified && cont3 && cont3 !== comp3) {
            const dt3b = new DataTransfer();
            for (const f of fetched) dt3b.items.add(f);
            dispatchDragSequence(cont3, dt3b);
            verified = await waitForFilesVerified(fetched, comp3, cont3, 1500);
          }
          if (typeof ciLog === 'function') ciLog('reattach-try', { method: 'drop', verified, inputCount: allPageInputs.length });
        } catch (_) {}
      }
    }

    const totalSize = attachedFiles.reduce((s, f) => s + (f.size || 0), 0);
    const logPayload = { host: location.hostname, method: finalMethod, verified, size: totalSize, count: attachedFiles.length, inputFound: !!bestInput, inputCount: allPageInputs.length };
    console.log('[CI-REATTACH]', logPayload);
    if (typeof ciLog === 'function') {
      ciLog('reattach', { method: finalMethod, verified, inputCount: allPageInputs.length });
    }
    return { verified, attemptedCount: attachedFiles.length, manualCount, method: finalMethod, inputCount: allPageInputs.length, inputFound: !!bestInput };
  }

  async function showResourceReminderBanner(capsule) {
    try {
      const detected = Array.isArray(capsule.resourcesDetected) ? capsule.resourcesDetected : [];
      const resIds = Array.isArray(capsule.resourceIds) ? capsule.resourceIds : [];
      const allHashes = Array.from(new Set([...resIds, ...detected.map((r) => r?.hash).filter(Boolean)]));
      if (allHashes.length === 0) return false;

      const resp = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'RESOURCE_HAS', hashes: allHashes }, (r) => {
          resolve(chrome.runtime.lastError ? { existing: [] } : (r || { existing: [] }));
        });
      });
      const existingSet = new Set(Array.isArray(resp?.existing) ? resp.existing : []);
      if (existingSet.size === 0) return false;

      const cleanedDetected = (typeof CapsuleResourceTools !== 'undefined' && typeof CapsuleResourceTools.cleanAttachmentList === 'function')
        ? CapsuleResourceTools.cleanAttachmentList(detected, existingSet)
        : detected;

      const onDeviceItems = [];
      const seenHashes = new Set();
      for (const r of cleanedDetected) {
        const isImg = r?.type === 'image' || r?.kind === 'image';
        if (!r || !r.hash || !existingSet.has(r.hash) || (r.readable === false && !isImg)) continue;
        if (seenHashes.has(r.hash)) continue;
        seenHashes.add(r.hash);
        onDeviceItems.push({ name: r.name || 'File', hash: r.hash });
      }
      if (onDeviceItems.length === 0) return false;

      document.querySelector('.ci-banner-resource')?.remove();
      let wrapper = document.querySelector('.ci-banner-wrapper');
      if (!wrapper) {
        wrapper = document.createElement('div');
        wrapper.className = 'ci-banner-wrapper';
        document.body.appendChild(wrapper);
      }

      const banner = document.createElement('div');
      banner.className = 'ci-banner ci-banner-resource ci-banner-visible';
      const shownItems = onDeviceItems.slice(0, 5);

      const rowsHtml = shownItems.map((it) => {
        const btns = `<button type="button" class="ci-resource-btn-sm ci-res-try-attach" data-hash="${CapsuleUtils.sanitize(it.hash)}" data-name="${CapsuleUtils.sanitize(it.name)}">Attach</button><button type="button" class="ci-resource-btn-sm ci-res-download" data-hash="${CapsuleUtils.sanitize(it.hash)}" data-name="${CapsuleUtils.sanitize(it.name)}">Download</button>`;
        return `<div class="ci-res-banner-row" data-hash="${CapsuleUtils.sanitize(it.hash)}" data-name="${CapsuleUtils.sanitize(it.name)}"><span class="ci-res-banner-name">${CapsuleUtils.sanitize(it.name)}</span><span class="ci-res-banner-actions">${btns}</span></div>`;
      }).join('');

      banner.innerHTML = `
        <div class="ci-res-banner-head">
          <span class="ci-banner-text" style="font-weight:600;">Saved on this device:</span>
          <button class="ci-banner-dismiss" id="ci-res-banner-close" aria-label="Dismiss banner">&times;</button>
        </div>
        <div class="ci-res-banner-list">${rowsHtml}</div>
      `;
      wrapper.appendChild(banner);

      let offerHideTimer = setTimeout(() => {
        banner.remove();
      }, 15000);
      const resetOfferTimer = () => {
        if (offerHideTimer) clearTimeout(offerHideTimer);
        offerHideTimer = setTimeout(() => { banner.remove(); }, 15000);
      };
      const removeBanner = () => {
        if (offerHideTimer) {
          clearTimeout(offerHideTimer);
          offerHideTimer = null;
        }
        banner.remove();
      };

      banner.querySelector('#ci-res-banner-close')?.addEventListener('click', (e) => {
        e.stopPropagation();
        removeBanner();
      });

      banner.querySelectorAll('.ci-res-download').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          resetOfferTimer();
          try {
            const file = await fetchVaultFile(btn.dataset.hash, btn.dataset.name);
            const url = URL.createObjectURL(file);
            const a = document.createElement('a');
            a.href = url;
            a.download = file.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (err) {
            showToast(err?.message || 'Download failed', 'error');
          }
        });
      });

      banner.querySelectorAll('.ci-res-try-attach').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (offerHideTimer) {
            clearTimeout(offerHideTimer);
            offerHideTimer = null;
          }
          const origLabel = btn.textContent;
          btn.disabled = true;
          try {
            const res = await attemptAttachFiles([{ hash: btn.dataset.hash, name: btn.dataset.name }]);
            if (res && res.verified === true) {
              showToast(`Attached ${btn.dataset.name}.`, 'success');
            } else {
              showToast('Could not attach automatically. Use Download and attach it yourself.', 'info');
            }
          } catch (_) {
            showToast('Could not attach automatically. Use Download and attach it yourself.', 'info');
          } finally {
            btn.disabled = false;
            btn.textContent = origLabel;
            if (banner.isConnected) resetOfferTimer();
          }
        });
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  // ============================================================
  // DRAG & DROP FOR INPUT BOX
  // ============================================================
  function setupInputDragDrop() {
    const input = findDialogueBox();
    if (!input) return;

    if (input.dataset.ciDragDropBound === 'true') return;
    input.dataset.ciDragDropBound = 'true';

    input.addEventListener('dragover', (e) => {
      const isCapsule = e.dataTransfer.types.includes('text/capsule-id') || 
                        e.dataTransfer.types.includes('text/plain');
      if (isCapsule) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        input.classList.add('ci-drag-over');
      }
    });

    input.addEventListener('dragleave', () => {
      input.classList.remove('ci-drag-over');
    });

    input.addEventListener('drop', async (e) => {
      const capId = e.dataTransfer.getData('text/capsule-id');
      const plainId = e.dataTransfer.getData('text/plain');
      const rawId = (capId || plainId || '').trim();
      const looksLikeCapsuleId = !!(capId || /^(cap_|c_|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(rawId));
      if (looksLikeCapsuleId && rawId) {
        e.preventDefault();
        input.classList.remove('ci-drag-over');
        await injectCapsuleById(rawId, 'drag-drop');
      }
    });
  }

  // ============================================================
  // CONVERSATION EXTRACTION
  // ============================================================
  // ============================================================
  // CONVERSATION EXTRACTION (Infinite scroll / Lazy-loading support)
  // ============================================================
  function messagesEqual(m1, m2) {
    if (!m1 || !m2) return false;
    return m1.role === m2.role && m1.content.trim() === m2.content.trim();
  }

  function mergeMessages(newBatch, accumulated) {
    if (accumulated.length === 0) return newBatch;
    if (newBatch.length === 0) return accumulated;

    // Find the longest overlap where the end of newBatch matches the start of accumulated
    const maxSearch = Math.min(newBatch.length, accumulated.length);
    for (let len = maxSearch; len > 0; len--) {
      let match = true;
      for (let i = 0; i < len; i++) {
        const bMsg = newBatch[newBatch.length - len + i];
        const aMsg = accumulated[i];
        if (!messagesEqual(bMsg, aMsg)) {
          match = false;
          break;
        }
      }
      if (match) {
        return [...newBatch.slice(0, newBatch.length - len), ...accumulated];
      }
    }
    return [...newBatch, ...accumulated];
  }

  /**
   * Helper to check if a DOM node belongs to injected Extension UI
   */
  function isExtensionElement(el) {
    if (!el || !el.closest) return false;
    return !!el.closest([
      '#ci-capture-modal',
      '[class*="ci-"]',
      '[id*="ci-"]',
      '[class*="capsule-"]',
      '[id*="capsule-"]',
      '#capsule-injected-root',
      '#capsule-root',
      '.capsule-limit-overlay',
      '.capsule-limit-card',
      '.capsule-pricing-options',
      '.btn-pro',
      '.btn-dismiss',
      '.ci-banner-wrapper',
      '.ci-feedback-overlay',
      '.ci-toast',
      '.ci-floating-btn',
      '.ci-dialogue-wrapper'
    ].join(', '));
  }

  /**
   * Deep Clone & Sanitize DOM Node before text extraction
   * Removes all inputs, file attachments, images, svgs, buttons, and extension UI elements
   */
  function getSanitizedText(el) {
    if (!el) return '';
    try {
      if (isExtensionElement(el)) return '';
      const clone = el.cloneNode(true);
      const injectedSelectors = [
        'input', '[type="file"]', 'img', 'svg', 'button', '.file-picker', 'label[for*="file" i]',
        '#ci-capture-modal', '[class*="ci-"]', '[id*="ci-"]',
        '[class*="capsule-"]', '[id*="capsule-"]', '#capsule-injected-root', '#capsule-root',
        '.capsule-limit-overlay', '.capsule-limit-card', '.capsule-pricing-options',
        '.btn-pro', '.btn-dismiss', '.ci-banner-wrapper', '.ci-feedback-overlay',
        '.ci-toast', '.ci-floating-btn', '.ci-dialogue-wrapper'
      ].join(', ');

      clone.querySelectorAll(injectedSelectors).forEach(e => {
        try { e.remove(); } catch(err) {}
      });

      let text = clone.innerText?.trim() || '';
      // Clean residual raw HTML markup tags if present
      text = text.replace(/<[^>]*>/g, '').trim();
      text = text.replace(/^(You|Gemini|Claude|ChatGPT|User|Assistant)\s+said:?/i, '').trim();
      return text;
    } catch(e) {
      return el.innerText?.trim() || '';
    }
  }

  // ============================================================
  // HYBRID EXTRACTION ENGINE (v2.1)
  // ============================================================

  // Platform API Parsers
  let rejectedAttachmentShapeLogged = false;
  function logRejectedAttachmentShapeOnce(source, rawObj) {
    if (rejectedAttachmentShapeLogged || !rawObj || typeof rawObj !== 'object') return;
    rejectedAttachmentShapeLogged = true;
    if (typeof ciLog === 'function') {
      const fields = {};
      for (const k of Object.keys(rawObj).slice(0, 25)) {
        const v = rawObj[k];
        fields[k] = Array.isArray(v) ? 'array' : (v === null ? 'null' : typeof v);
      }
      ciLog('rejected-attachment-shape', { source, fields });
    }
  }

  const ChatGPTAdapter = {
    parse(data) {
      if (!data || !data.mapping) return null;
      const msgs = [];
      let allAttachments = [];
      const isReal = (name, size) => (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.isRealFileName)
        ? CapsuleResourceTools.isRealFileName(name, size, false)
        : !!(name && /\.[a-z0-9]{1,8}$/i.test(name));

      const extractAttachmentsFromMsg = (msg) => {
        const role = msg?.author?.role || 'user';
        if (role !== 'user') {
          if (Array.isArray(msg?.content?.parts)) {
            for (const p of msg.content.parts) {
              if (p && typeof p === 'object' && p.content_type) {
                logRejectedAttachmentShapeOnce(`chatgpt-${role}-part`, p);
              }
            }
          }
          return [];
        }
        const atts = [];
        if (Array.isArray(msg?.metadata?.attachments)) {
          msg.metadata.attachments.forEach(att => {
            if (!att) return;
            const name = att.name || att.file_name || '';
            const type = att.mime_type || att.type || 'file';
            const size = att.size || att.file_size || 0;
            if (!isReal(name, size)) {
              logRejectedAttachmentShapeOnce('chatgpt-user-metadata-att', att);
              return;
            }
            atts.push({ name, type, size });
            if (!allAttachments.some(a => a.name === name && a.size === size)) {
              allAttachments.push({ name, type, size });
            }
          });
        }
        if (Array.isArray(msg?.content?.parts)) {
          msg.content.parts.forEach(p => {
            if (p && typeof p === 'object' && typeof p.content_type === 'string' && p.content_type.includes('asset_pointer')) {
              logRejectedAttachmentShapeOnce('chatgpt-user-asset-pointer', p);
            }
          });
        }
        return atts;
      };

      // 1. Preferred: Walk the active branch backwards from current_node to root
      if (data.current_node && data.mapping[data.current_node]) {
        let currId = data.current_node;
        const branchNodes = [];
        const visited = new Set();
        while (currId && data.mapping[currId] && !visited.has(currId)) {
          visited.add(currId);
          const node = data.mapping[currId];
          if (node.message) {
            branchNodes.unshift(node.message);
          }
          currId = node.parent;
        }

        branchNodes.forEach(msg => {
          if (msg && msg.content && msg.content.parts) {
            const role = msg.author?.role || 'user';
            let text = msg.content.parts.filter(p => typeof p === 'string').join('\n').trim();
            const atts = extractAttachmentsFromMsg(msg);
            if (atts.length > 0 && !text.includes('[Attached:')) {
              text = (text ? text + '\n\n' : '') + atts.map(a => `[Attached: ${a.name} (${a.type})]`).join('\n');
            }
            if (text && role !== 'system') {
              msgs.push({ role: role === 'assistant' ? 'assistant' : 'user', content: text, attachments: atts });
            }
          }
        });

        if (msgs.length > 0) {
          if (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList) {
            allAttachments = CapsuleResourceTools.cleanAttachmentList(allAttachments);
          }
          msgs.attachments = allAttachments;
          return msgs;
        }
      }

      // 2. Fallback: Sort chronological by create_time to prevent scrambled hash iteration
      const sortedNodes = Object.values(data.mapping)
        .filter(n => n && n.message && n.message.content && n.message.content.parts)
        .sort((a, b) => ((a.message.create_time || 0) - (b.message.create_time || 0)));

      sortedNodes.forEach(node => {
        const msg = node.message;
        const role = msg.author?.role || 'user';
        let text = msg.content.parts.filter(p => typeof p === 'string').join('\n').trim();
        const atts = extractAttachmentsFromMsg(msg);
        if (atts.length > 0 && !text.includes('[Attached:')) {
          text = (text ? text + '\n\n' : '') + atts.map(a => `[Attached: ${a.name} (${a.type})]`).join('\n');
        }
        if (text && role !== 'system') {
          msgs.push({ role: role === 'assistant' ? 'assistant' : 'user', content: text, attachments: atts });
        }
      });
      if (msgs.length > 0) {
        if (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList) {
          allAttachments = CapsuleResourceTools.cleanAttachmentList(allAttachments);
        }
        msgs.attachments = allAttachments;
      }
      return msgs;
    }
  };

  const ClaudeAdapter = {
    parse(data) {
      if (!data) return null;
      let rawMsgs = data?.chat_messages || (Array.isArray(data) ? data : data?.messages);
      if (!Array.isArray(rawMsgs)) return null;

      // Reconstruct active branch in chronological order if current_leaf_message_uuid is present
      if (data.current_leaf_message_uuid && Array.isArray(data.chat_messages)) {
        const msgMap = new Map();
        data.chat_messages.forEach(m => {
          if (m && m.uuid) msgMap.set(m.uuid, m);
        });

        const branch = [];
        let currUuid = data.current_leaf_message_uuid;
        const visited = new Set();
        while (currUuid && msgMap.has(currUuid) && !visited.has(currUuid)) {
          visited.add(currUuid);
          const msg = msgMap.get(currUuid);
          branch.unshift(msg);
          currUuid = msg.parent_message_uuid;
        }

        if (branch.length > 0) {
          rawMsgs = branch;
        }
      }

      const msgs = [];
      let allAttachments = [];
      const isRealClaude = (name, size) => (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.isRealFileName)
        ? CapsuleResourceTools.isRealFileName(name, size, false)
        : !!(name && /\.[a-z0-9]{1,8}$/i.test(name));
      // File content travels through the local resource layer; the chat summary only needs awareness of the file.
      const MAX_INLINE_FILE_CHARS = 1500;
      const MAX_INLINE_TOTAL_CHARS = 4000;
      let inlineCharsUsed = 0;
      const formatInlinedDoc = (docName, rawDocText) => {
        const trimmed = (typeof rawDocText === 'string') ? rawDocText.trim() : '';
        if (!trimmed) return null;
        const totalLen = trimmed.length;
        const remaining = Math.max(0, MAX_INLINE_TOTAL_CHARS - inlineCharsUsed);
        const allowed = Math.min(MAX_INLINE_FILE_CHARS, remaining);
        if (allowed <= 0) {
          return `[Uploaded Document: ${docName}]\n[file truncated: 0 of ${totalLen} chars]`;
        }
        if (totalLen > allowed) {
          inlineCharsUsed += allowed;
          return `[Uploaded Document: ${docName}]\n${trimmed.slice(0, allowed)}\n[file truncated: ${allowed} of ${totalLen} chars]`;
        }
        inlineCharsUsed += totalLen;
        return `[Uploaded Document: ${docName}]\n${trimmed}`;
      };

      rawMsgs.forEach(msg => {
        const sender = (msg.sender || msg.role || '').toLowerCase();
        const role = (sender === 'assistant' || sender === 'model') ? 'assistant' : 'user';

        const msgAttachments = [];
        const parts = [];

        // 1. Process attachments[]: extract metadata & safely map extracted_content
        if (Array.isArray(msg.attachments)) {
          msg.attachments.forEach(att => {
            if (!att) return;
            const rawName = att.file_name || att.name || '';
            const attName = rawName || 'Uploaded Document';
            const attType = att.file_type || att.type || 'document';
            const attSize = att.file_size || att.size || 0;
            if (role === 'user' && isRealClaude(rawName, attSize)) {
              const attMeta = { name: rawName, type: attType, size: attSize };
              msgAttachments.push(attMeta);
              if (!allAttachments.some(a => a.name === rawName && a.size === attSize)) {
                allAttachments.push(attMeta);
              }
              if (typeof att.extracted_content === 'string' && att.extracted_content.trim()) recordSiteExtractedText(rawName, attSize, att.extracted_content);
            } else {
              logRejectedAttachmentShapeOnce(`claude-${role}-att`, att);
            }
            const inlinedAtt = formatInlinedDoc(attName, att.extracted_content);
            if (inlinedAtt) parts.push(inlinedAtt);
          });
        }

        // 2. Process files[] array
        if (Array.isArray(msg.files)) {
          msg.files.forEach(f => {
            if (!f) return;
            const rawName = f.file_name || f.name || '';
            const fName = rawName || 'Uploaded File';
            const fType = f.file_type || f.type || 'file';
            const fSize = f.file_size || f.size || 0;
            if (role === 'user' && isRealClaude(rawName, fSize)) {
              const fMeta = { name: rawName, type: fType, size: fSize };
              if (!msgAttachments.some(a => a.name === rawName)) {
                msgAttachments.push(fMeta);
              }
              if (!allAttachments.some(a => a.name === rawName && a.size === fSize)) {
                allAttachments.push(fMeta);
              }
              if (typeof f.extracted_content === 'string' && f.extracted_content.trim()) recordSiteExtractedText(rawName, fSize, f.extracted_content);
            } else {
              logRejectedAttachmentShapeOnce(`claude-${role}-file`, f);
            }
            const inlinedFile = formatInlinedDoc(fName, f.extracted_content);
            if (inlinedFile) parts.push(inlinedFile);
          });
        }

        // 3. Process msg.content blocks
        if (Array.isArray(msg.content)) {
          for (const block of msg.content) {
            if (!block) continue;
            if (typeof block === 'string') {
              parts.push(block);
            } else if (block.type === 'text' && typeof block.text === 'string') {
              parts.push(block.text);
            } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
              parts.push(`<thinking>\n${block.thinking}\n</thinking>`);
            } else if (block.type === 'document' || block.type === 'file' || block.type === 'attachment') {
              const rawDocName = block.title || block.name || block.file_name || '';
              const docName = rawDocName || 'Document';
              const docType = block.media_type || block.source?.media_type || 'document';
              const docSize = block.size || 0;
              const docText = block.extracted_content || block.text || (block.source?.type === 'text' ? block.source.data : '');
              if (role === 'user' && isRealClaude(rawDocName, docSize)) {
                const docMeta = { name: rawDocName, type: docType, size: docSize };
                if (!msgAttachments.some(a => a.name === rawDocName)) {
                  msgAttachments.push(docMeta);
                }
                if (!allAttachments.some(a => a.name === rawDocName)) {
                  allAttachments.push(docMeta);
                }
                if (typeof docText === 'string' && docText.trim()) recordSiteExtractedText(rawDocName, docSize, docText);
              } else {
                logRejectedAttachmentShapeOnce(`claude-${role}-block`, block);
              }
              const inlinedBlock = formatInlinedDoc(docName, docText);
              if (inlinedBlock) parts.push(inlinedBlock);
            } else if (block.text && typeof block.text === 'string') {
              parts.push(block.text);
            }
          }
        } else if (typeof msg.text === 'string' && msg.text.trim()) {
          parts.unshift(msg.text.trim());
        } else if (typeof msg.content === 'string' && msg.content.trim()) {
          parts.unshift(msg.content.trim());
        }

        const text = parts.join('\n\n').trim();
        if (text || msgAttachments.length > 0) {
          msgs.push({ role, content: text || (msgAttachments.length > 0 ? `[Attachments: ${msgAttachments.map(a => a.name).join(', ')}]` : ''), attachments: msgAttachments });
        }
      });

      if (msgs.length > 0) {
        if (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList) {
          allAttachments = CapsuleResourceTools.cleanAttachmentList(allAttachments);
        }
        msgs.attachments = allAttachments;
        return msgs;
      }
      return null;
    }
  };

  const GeminiAdapter = {
    parse(rawText) {
      if (!rawText || typeof rawText !== 'string') return null;
      try {
        const lines = rawText.split('\n');
        const msgs = [];
        let allAttachments = [];
        for (const line of lines) {
          if (line.includes('wrt.r')) {
            const startIdx = line.indexOf('[');
            if (startIdx !== -1) {
              const parsed = JSON.parse(line.substring(startIdx));
              const traverse = (obj) => {
                if (Array.isArray(obj)) {
                  obj.forEach(traverse);
                } else if (typeof obj === 'string' && obj.startsWith('[[')) {
                  try {
                    const inner = JSON.parse(obj);
                    inner.forEach(item => {
                      if (Array.isArray(item)) {
                        const userPrompt = item[2]?.[0]?.[0];
                        const assistantText = item[1]?.[0]?.[0];
                        const attachments = [];
                        // Check for attachments in item[2] (e.g. file chips / drive items)
                        if (item[2]?.[0] && Array.isArray(item[2][0])) {
                          for (let k = 1; k < item[2][0].length; k++) {
                            const candidate = item[2][0][k];
                            if (candidate && typeof candidate === 'object') {
                              const fName = candidate.name || candidate.title || (Array.isArray(candidate) ? candidate[0] : null);
                              if (typeof fName === 'string' && fName.includes('.')) {
                                const attMeta = { name: fName, type: 'file', size: 0 };
                                attachments.push(attMeta);
                                if (!allAttachments.some(a => a.name === fName)) allAttachments.push(attMeta);
                              }
                            }
                          }
                        }
                        if (userPrompt && typeof userPrompt === 'string') {
                          msgs.push({ role: 'user', content: userPrompt, attachments });
                        }
                        if (assistantText && typeof assistantText === 'string') {
                          msgs.push({ role: 'assistant', content: assistantText });
                        }
                      }
                    });
                  } catch (e) {}
                }
              };
              traverse(parsed);
            }
          }
        }
        if (msgs.length > 0) {
          if (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList) {
            allAttachments = CapsuleResourceTools.cleanAttachmentList(allAttachments);
          }
          msgs.attachments = allAttachments;
          return msgs;
        }
      } catch (e) {
        console.warn('[GeminiAdapter] Failed to parse batch payload:', e);
      }
      return null;
    }
  };

  // In-memory cache of last intercepted conversation payload, strictly bound to URL
  let lastInterceptedCache = {
    pageUrl: null,
    messages: null,
    timestamp: 0
  };

  // Invalidate cache immediately on navigation / URL change
  let activeNavUrl = window.location.href;
  const invalidateStaleNetworkCache = () => {
    if (window.location.href !== activeNavUrl) {
      activeNavUrl = window.location.href;
      lastInterceptedCache = { pageUrl: null, messages: null, timestamp: 0 };
    }
  };
  window.addEventListener('popstate', invalidateStaleNetworkCache);
  window.addEventListener('hashchange', invalidateStaleNetworkCache);
  setInterval(invalidateStaleNetworkCache, 1000);

  window.addEventListener('ci-network-payload', (event) => {
    const { platform, data, pageUrl, orgId } = event.detail;
    if (orgId) {
      window.__CI_CLAUDE_ORG_ID__ = orgId;
      try { sessionStorage.setItem('ci_claude_org_id', orgId); } catch (e) {}
    }

    const targetUrl = pageUrl || window.location.href;

    // Discard payload if it belongs to a different URL than current window
    if (targetUrl !== window.location.href) {
      return;
    }

    let msgs = null;
    try {
      if (platform === 'chatgpt') {
        msgs = ChatGPTAdapter.parse(data);
      } else if (platform === 'claude') {
        msgs = ClaudeAdapter.parse(data);
      } else if (platform === 'gemini') {
        msgs = GeminiAdapter.parse(data);
      }

      if (msgs && msgs.length > 0) {
        lastInterceptedCache = {
          pageUrl: window.location.href,
          messages: msgs,
          timestamp: Date.now()
        };
        console.log(`[Capsule Extractor] Intercepted ${msgs.length} messages for target URL: ${window.location.href}`);
      }
    } catch (e) {
      console.warn('[Capsule Extractor] Error processing intercepted payload:', e);
    }
  });

  const ExtractionController = {
    async tryNetworkExtraction() {
      // 1. Check in-memory intercepted cache with STRICT URL MATCH & freshness
      const isGenericRootUrl = window.location.pathname === '/' || window.location.pathname === '/app' || window.location.pathname === '/new';
      const maxFreshnessMs = isGenericRootUrl ? 30000 : 90000;

      if (
        lastInterceptedCache.messages &&
        lastInterceptedCache.messages.length > 0 &&
        lastInterceptedCache.pageUrl === window.location.href &&
        (Date.now() - lastInterceptedCache.timestamp) < maxFreshnessMs
      ) {
        console.log(`[Capsule Extractor] Using URL-matched Tier 1 payload for ${window.location.href}`);
        return lastInterceptedCache.messages;
      }

      // 2. Fallback to active API fetch
      if (PLATFORM === 'chatgpt') {
        const match = location.pathname.match(/\/(?:c|uc)\/([a-f0-9-]+)/i);
        if (match && match[1]) {
          const chatId = match[1];
          try {
            let accessToken = null;
            try {
              const sessionResp = await fetch('/api/auth/session', { credentials: 'include' });
              if (sessionResp.ok) {
                const sessionData = await sessionResp.json();
                accessToken = sessionData?.accessToken || null;
              } else {
                console.warn('[Capsule Extractor] ChatGPT /api/auth/session status:', sessionResp.status);
              }
            } catch (sessErr) {
              console.warn('[Capsule Extractor] Failed to fetch ChatGPT session:', sessErr);
            }

            const didMatch = document.cookie.match(/(?:^|;\s*)oai-did=([^;]+)/);
            const oaiDid = didMatch ? decodeURIComponent(didMatch[1]) : null;

            const headers = {};
            if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
            if (oaiDid) headers['oai-device-id'] = oaiDid;

            const resp = await fetch(`/backend-api/conversation/${chatId}`, {
              credentials: 'include',
              headers
            });
            if (resp.ok) {
              const data = await resp.json();
              const msgs = ChatGPTAdapter.parse(data);
              if (msgs && msgs.length > 0) return msgs;
            } else {
              console.warn(`[Capsule Extractor] ChatGPT conversation API fetch returned status: ${resp.status}`);
            }
          } catch (e) {
            console.warn('[Capsule Extractor] ChatGPT API fetch error:', e);
          }
        }
      } else if (PLATFORM === 'claude') {
        const match = location.pathname.match(/\/chat\/([a-f0-9-]+)/);
        if (match && match[1]) {
          const chatId = match[1];
          try {
            let orgId = window.__CI_CLAUDE_ORG_ID__ || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('ci_claude_org_id') : null);
            if (!orgId) {
              const orgResp = await fetch('https://claude.ai/api/organizations', { credentials: 'include' });
              if (orgResp.ok) {
                const orgs = await orgResp.json();
                if (Array.isArray(orgs) && orgs.length > 0 && orgs[0].uuid) {
                  orgId = orgs[0].uuid;
                  window.__CI_CLAUDE_ORG_ID__ = orgId;
                  try { sessionStorage.setItem('ci_claude_org_id', orgId); } catch (e) {}
                }
              }
            }
            if (orgId) {
              const chatResp = await fetch(`https://claude.ai/api/organizations/${orgId}/chat_conversations/${chatId}?tree=True&rendering_mode=messages&render_all_tools=true`, { credentials: 'include' });
              if (chatResp.ok) {
                const chatData = await chatResp.json();
                const msgs = ClaudeAdapter.parse(chatData);
                if (msgs && msgs.length > 0) {
                  console.log(`[Capsule Extractor] Tier 1 Claude API fetch returned ${msgs.length} messages.`);
                  return msgs;
                }
              }
            }
          } catch (e) {
            console.warn('[Capsule Extractor] Direct Claude API fetch error:', e);
          }
        }
      }
      return null;
    },

    async tryTier2ForceLoadAndSelectAll(container) {
      // In modern virtualized chat platforms, scrolling directly to top unmounts bottom messages.
      // Throw immediately to delegate to Tier 3 DOMAccumulator for incremental bottom-to-top collection.
      throw new Error('Virtualized chat requires incremental accumulation');
    },

    async fallbackDOMAccumulation(container) {
      if (typeof DOMAccumulator === 'undefined') {
        console.warn('[Capsule Extractor] DOMAccumulator script not loaded, using legacy walker.');
        return this.legacyWalker(container);
      }
      
      const getMessageKey = (msg) => {
        if (!msg || !msg.content) return null;
        return `${msg.role}_${msg.content.length}_${msg.content.substring(0, 150)}`;
      };

      const progressCallback = (count) => {
        showToast(`Captured ${count} messages so far...`, 'info');
      };

      // Fix Bug 2: pass container context to query visible messages within the scroll container
      return await DOMAccumulator.accumulate(
        container, 
        () => extractCurrentVisibleMessages(container), 
        getMessageKey,
        progressCallback
      );
    },

    async legacyWalker(container) {
      let accumulatedMessages = [];
      let scrollAttempts = 0;
      const maxAttempts = 30;
      let noNewContentCount = 0;
      const originalScrollTop = container.scrollTop;

      while (scrollAttempts < maxAttempts) {
        const currentMessages = extractCurrentVisibleMessages(container);
        accumulatedMessages = mergeMessages(currentMessages, accumulatedMessages);
        const lastScrollTop = container.scrollTop;
        container.scrollTop = Math.max(0, container.scrollTop - 600);
        container.dispatchEvent(new Event('scroll', { bubbles: true }));

        if (container.scrollTop === lastScrollTop || container.scrollTop === 0) {
          noNewContentCount++;
        } else {
          noNewContentCount = 0;
        }
        if (noNewContentCount >= 2) break;

        await new Promise(resolve => setTimeout(resolve, 100));
        scrollAttempts++;
      }
      container.scrollTop = originalScrollTop;
      return accumulatedMessages;
    },

    async extract() {
      // Tier 1: Network Capture (Lossless & Zero scroll)
      try {
        const apiMessages = await this.tryNetworkExtraction();
        if (apiMessages && apiMessages.length > 0) {
          console.log('[Capsule Extractor] Using Tier 1 (Network Interception).');
          return apiMessages;
        }
      } catch (err) {
        console.warn('[Capsule Extractor] Tier 1 network fetch failed:', err);
      }

      const container = findScrollContainer();
      if (!container) {
        console.warn('[Capsule Extractor Debug] No scroll container found, using fallback visible elements.');
        return extractCurrentVisibleMessages(document);
      }

      const hasScrollHeadroom = (container.scrollHeight > container.clientHeight + 150) || (container.scrollTop > 100);

      // If the chat fits completely within viewport with no scroll headroom, capture visible directly
      if (!hasScrollHeadroom) {
        const visibleMsgs = extractCurrentVisibleMessages(container);
        if (visibleMsgs && visibleMsgs.length > 0) {
          console.log(`[Capsule Extractor] Captured ${visibleMsgs.length} visible messages directly (conversation fits completely in view).`);
          return visibleMsgs;
        }
      }

      // Tier 2: Force-Load & Parse (Restores scroll position)
      try {
        console.log('[Capsule Extractor] Attempting Tier 2: Force-Load + Parse.');
        const tier2Msgs = await this.tryTier2ForceLoadAndSelectAll(container);
        if (tier2Msgs && tier2Msgs.length > 0) {
          console.log(`[Capsule Extractor] Using Tier 2: Captured ${tier2Msgs.length} messages.`);
          return tier2Msgs;
        }
      } catch (err) {
        console.warn('[Capsule Extractor] Tier 2 fallback triggered due to:', err.message);
      }

      // Tier 3: Scroll-Accumulate (Last Resort)
      console.log('[Capsule Extractor] Using Tier 3: Scroll-Accumulate.');
      const accumulated = await this.fallbackDOMAccumulation(container);
      if (accumulated && accumulated.length > 0) {
        return accumulated;
      }

      // Fallback: whatever is currently visible
      const fallbackMsgs = extractCurrentVisibleMessages(container);
      if (fallbackMsgs && fallbackMsgs.length > 0) {
        return fallbackMsgs;
      }
      return null;
    }
  };

  async function fetchFullChatHistory() {
    return await ExtractionController.extract();
  };

  function extractCurrentVisibleMessages(container = document) {
    const messages = [];
    const root = container || document;

    try {
      if (PLATFORM === 'chatgpt') {
        // Strategy 1: Legacy/standard data-message-author-role TreeWalker
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
          acceptNode(node) {
            try {
              if (isExtensionElement(node)) {
                return NodeFilter.FILTER_REJECT;
              }
              if (node && node.hasAttribute && node.hasAttribute('data-message-author-role')) {
                return NodeFilter.FILTER_ACCEPT;
              }
            } catch (e) {}
            return NodeFilter.FILTER_SKIP;
          }
        });
        let node;
        while (node = walker.nextNode()) {
          try {
            const role = node.getAttribute('data-message-author-role') || 'unknown';
            const text = getSanitizedText(node);
            if (text && text.length > 2) messages.push({ role, content: text });
          } catch (e) {}
        }

        // Strategy 2: Turn elements and article tags
        if (messages.length === 0) {
          const turnSelectors = [
            '[data-testid^="conversation-turn"]',
            'article'
          ].join(', ');
          const candidateNodes = Array.from(root.querySelectorAll(turnSelectors));
          const turnNodes = candidateNodes.filter(el => {
            if (!el || isExtensionElement(el)) return false;
            return !candidateNodes.some(other => other !== el && other.contains(el));
          });

          turnNodes.forEach(el => {
            try {
              let role = 'user';
              const roleAttr = el.getAttribute('data-message-author-role');
              if (roleAttr) {
                role = roleAttr;
              } else {
                const headingText = (el.innerText || '');
                if (/ChatGPT\s+said/i.test(headingText)) {
                  role = 'assistant';
                } else if (/You\s+said/i.test(headingText)) {
                  role = 'user';
                } else if (el.querySelector('[data-testid*="assistant"], [class*="agent"], [class*="assistant"]')) {
                  role = 'assistant';
                }
              }
              const text = getSanitizedText(el);
              if (text && text.length > 2) {
                messages.push({ role, content: text });
              }
            } catch (e) {}
          });
        }

        // Strategy 3: Live observed accessible conversation region and heading markers ("You said:" / "ChatGPT said:")
        if (messages.length === 0) {
          const conversationRegion = root.querySelector('[aria-label="Conversation"], [role="region"][aria-label*="Conversation"]') || root;
          const speakerWalker = document.createTreeWalker(conversationRegion, NodeFilter.SHOW_ELEMENT, {
            acceptNode(n) {
              if (isExtensionElement(n)) return NodeFilter.FILTER_REJECT;
              const t = (n.innerText || '').trim();
              if (/^(You|ChatGPT)\s+said:?$/i.test(t)) {
                return NodeFilter.FILTER_ACCEPT;
              }
              return NodeFilter.FILTER_SKIP;
            }
          });
          const speakerNodes = [];
          let sNode;
          while (sNode = speakerWalker.nextNode()) {
            speakerNodes.push(sNode);
          }

          if (speakerNodes.length > 0) {
            speakerNodes.forEach(sEl => {
              try {
                const isChatGPT = /ChatGPT/i.test(sEl.innerText || '');
                const role = isChatGPT ? 'assistant' : 'user';
                const turnContainer = sEl.closest('article, [data-testid^="conversation-turn"]') || sEl.parentElement;
                if (turnContainer) {
                  const text = getSanitizedText(turnContainer);
                  if (text && text.length > 2) {
                    if (messages.length === 0 || messages[messages.length - 1].content !== text) {
                      messages.push({ role, content: text });
                    }
                  }
                }
              } catch (e) {}
            });
          }
        }
      } else if (PLATFORM === 'claude') {
        const turnSelector = [
          '[data-testid="user-message"]',
          '.font-user-message',
          '[data-testid="human-message"]',
          '[data-testid="message-human"]',
          'div.font-claude-response',
          '[data-testid="ai-message"]',
          '[data-testid="assistant-message"]',
          '[data-testid="message-assistant"]',
          'div.font-claude-message'
        ].join(', ');

        const candidateNodes = Array.from(root.querySelectorAll(turnSelector));
        // Keep only top-level turn elements (eliminate elements nested inside another candidate turn)
        const turnNodes = candidateNodes.filter(el => {
          if (!el || isExtensionElement(el)) return false;
          return !candidateNodes.some(other => other !== el && other.contains(el));
        });

        turnNodes.forEach(el => {
          try {
            const isUser = el.matches('[data-testid="user-message"], .font-user-message, [data-testid="human-message"], [data-testid="message-human"], [class*="font-user"]');
            const role = isUser ? 'user' : 'assistant';
            const text = getSanitizedText(el);
            if (!text || text.length < 2) return;

            if (messages.length > 0) {
              const lastMsg = messages[messages.length - 1];
              if (lastMsg.content === text || (lastMsg.role === role && (lastMsg.content.includes(text) || text.includes(lastMsg.content)))) {
                return;
              }
            }

            messages.push({ role, content: text });
          } catch (e) {}
        });

        // Fallback for Claude if custom selectors change:
        if (messages.length === 0) {
          const fallbacks = Array.from(root.querySelectorAll('.standard-markdown, .progressive-markdown, div.whitespace-pre-wrap'));
          const topFallbacks = fallbacks.filter(el => {
            if (!el || isExtensionElement(el)) return false;
            return !fallbacks.some(other => other !== el && other.contains(el));
          });
          topFallbacks.forEach(el => {
            try {
              const text = getSanitizedText(el);
              if (!text || text.length < 2) return;
              const isAssistant = el.matches('.standard-markdown, .progressive-markdown') || !!el.closest('.font-claude-response, [class*="claude"]');
              const role = isAssistant ? 'assistant' : 'user';
              messages.push({ role, content: text });
            } catch (e) {}
          });
        }
      } else if (PLATFORM === 'gemini') {
        const turnSelector = 'user-query, model-response';
        const candidateNodes = Array.from(root.querySelectorAll(turnSelector));
        const turnNodes = candidateNodes.filter(el => {
          if (!el || isExtensionElement(el)) return false;
          return !candidateNodes.some(other => other !== el && other.contains(el));
        });

        if (turnNodes.length > 0) {
          turnNodes.forEach(el => {
            try {
              const tagName = (el.tagName || '').toLowerCase();
              const isUser = tagName === 'user-query';
              const role = isUser ? 'user' : 'assistant';
              const text = getSanitizedText(el);
              if (!text || text.length < 2) return;
              messages.push({ role, content: text });
            } catch (e) {}
          });
        } else {
          // Fallback for Gemini
          const fallbackSel = '[class*="query-text"], .query-content, [class*="response-container"], message-content';
          const fallbacks = Array.from(root.querySelectorAll(fallbackSel));
          const topFallbacks = fallbacks.filter(el => {
            if (!el || isExtensionElement(el)) return false;
            return !fallbacks.some(other => other !== el && other.contains(el));
          });
          topFallbacks.forEach(el => {
            try {
              const text = getSanitizedText(el);
              if (!text || text.length < 2) return;
              const isUser = el.matches('[class*="query-text"], .query-content');
              const role = isUser ? 'user' : 'assistant';
              messages.push({ role, content: text });
            } catch (e) {}
          });
        }
      } else if (PLATFORM === 'deepseek') {
        const dsMessages = Array.from(root.querySelectorAll('.ds-message'));
        const turnNodes = dsMessages.length > 0 ? dsMessages : Array.from(root.querySelectorAll('div[class*="message-item"]'));
        const uniqueTurns = turnNodes.filter(el => {
          if (!el || isExtensionElement(el)) return false;
          return !turnNodes.some(other => other !== el && other.contains(el));
        });

        uniqueTurns.forEach(el => {
          try {
            const markdownEl = el.querySelector('.ds-markdown');
            if (markdownEl) {
              let text = getSanitizedText(markdownEl);
              if (text) {
                const thinkingEl = el.querySelector('[class*="think"], [class*="reasoning"], .e1675d8b');
                if (thinkingEl && thinkingEl !== markdownEl) {
                  const thinkingText = getSanitizedText(thinkingEl);
                  if (thinkingText && thinkingText.length > 0) {
                    text = `<thinking>\n${thinkingText}\n</thinking>\n\n${text}`;
                  }
                }
                messages.push({ role: 'assistant', content: text });
              }
            } else {
              const text = getSanitizedText(el);
              if (text && text.length > 0) {
                messages.push({ role: 'user', content: text });
              }
            }
          } catch (e) {}
        });
      } else {
        root.querySelectorAll('[data-message-author-role], .message-content, .prose, [role="log"] > div').forEach(el => {
          try {
            if (!el || isExtensionElement(el)) return;
            const text = getSanitizedText(el);
            if (text && text.length > 5) {
              const role = el.getAttribute('data-message-author-role') || 'unknown';
              messages.push({ role, content: text });
            }
          } catch (e) {}
        });
      }
    } catch (outerErr) {
      console.warn('[Capture Error] Failed to extract visible messages:', outerErr);
    }

    return messages;
  }

  function findScrollContainer() {
    // 1. PRIMARY & MOST ACCURATE: Find an actual message element and find its scrollable parent container
    const messageSelectors = [
      '[data-message-author-role]',
      '[data-testid^="conversation-turn"]',
      'article',
      '[aria-label="Conversation"]',
      '[role="region"][aria-label*="Conversation"]',
      '.font-user-message',
      '.font-claude-response',
      '.font-claude-message',
      '[data-testid*="human"]',
      '[data-testid*="assistant"]',
      'user-query',
      'model-response',
      '[class*="query-text"]',
      '.ds-message',
      '.standard-markdown'
    ].join(', ');

    const msgNodes = document.querySelectorAll(messageSelectors);
    for (const node of msgNodes) {
      if (isExtensionElement(node)) continue;
      if (node.scrollHeight > node.clientHeight && node.clientHeight > 100) {
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY || style.overflow;
        if (overflowY.includes('auto') || overflowY.includes('scroll') || node.getAttribute('scrollable') === 'true') {
          return node;
        }
      }
      let parent = node.parentElement;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        // Exclude sidebars and navbars completely
        const isNavOrSidebar = parent.matches && (
          parent.matches('nav, aside, [role="navigation"], [class*="sidebar" i], [id*="sidebar" i]') ||
          parent.closest('nav, aside, [role="navigation"], [class*="sidebar" i], [id*="sidebar" i]')
        );
        if (!isNavOrSidebar) {
          const style = window.getComputedStyle(parent);
          const overflowY = style.overflowY || style.overflow;
          if ((overflowY.includes('auto') || overflowY.includes('scroll')) && parent.scrollHeight > parent.clientHeight) {
            return parent;
          }
        }
        parent = parent.parentElement;
      }
    }

    // 2. Secondary fallback: Platform-specific containers scoped strictly within main or conversation region
    const mainEl = document.querySelector('main, [role="main"], [aria-label="Conversation"], [role="region"][aria-label*="Conversation"]');
    if (mainEl) {
      let platformSelectors = [];
      if (PLATFORM === 'chatgpt') {
        platformSelectors = ['div[aria-label="Conversation"]', '[role="region"][aria-label*="Conversation"]', 'div[class*="react-scroll-to-bottom"]', 'div.overflow-y-auto'];
      } else if (PLATFORM === 'claude') {
        platformSelectors = ['div.overflow-y-auto', 'div[class*="scroll"]'];
      } else if (PLATFORM === 'gemini') {
        platformSelectors = ['gai-slotted-scroll-container', '.chat-history', 'div.overflow-y-auto'];
      } else if (PLATFORM === 'deepseek') {
        platformSelectors = ['div[class*="message-list"]', 'div.overflow-y-auto'];
      } else {
        platformSelectors = ['div.overflow-y-auto'];
      }

      for (const sel of platformSelectors) {
        const el = mainEl.matches && mainEl.matches(sel) ? mainEl : mainEl.querySelector(sel);
        if (el && el.scrollHeight > el.clientHeight) {
          return el;
        }
      }
      if (mainEl.scrollHeight > mainEl.clientHeight) return mainEl;
    }

    return document.querySelector('main') || document.documentElement || document.body;
  }

  // ============================================================
  // Part 19: Conversation Fingerprinting & Deduplication Cache
  // ============================================================
  function getConversationFingerprint(platform, conversationUrl, visibleMessageCount, lastMessageSnippet, firstMessageSnippet = '', tailContent = '') {
    if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.generateConversationFingerprint) {
      return CapsuleStorage.generateConversationFingerprint({
        platform,
        conversationUrl,
        totalMessageCount: visibleMessageCount,
        lastMessageText: lastMessageSnippet,
        tailContent: tailContent || lastMessageSnippet
      });
    }
    const cleanUrl = (conversationUrl || '').split('#')[0];
    const lastMsgLength = (lastMessageSnippet || '').length;
    const tail = tailContent || lastMessageSnippet || '';
    let hash = 2166136261;
    for (let i = 0; i < tail.length; i++) {
      hash ^= tail.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const tailHash = (hash >>> 0).toString(16);
    return `${platform}::${cleanUrl}::cnt:${visibleMessageCount}::lastLen:${lastMsgLength}::tail:${tailHash}`;
  }

  async function getCachedCapture(conversationUrl, fingerprint) {
    try {
      const res = await chrome.storage.local.get(['captureCache']);
      const cache = res.captureCache || {};
      const entry = cache[conversationUrl];
      // Only treat as cache hit if it was generated by the AI backend
      if (entry && entry.fingerprint === fingerprint && entry.servedBy) {
        const content = entry.compressedContent || '';
        // Invalidate trivial or failed extractions
        const isCorruptOrTrivial = (
          content.length < 80 ||
          (content.includes('Not discussed.') && content.includes('No decisions finalized yet.'))
        );
        if (isCorruptOrTrivial) {
          console.log('[Capsule Cache] Cached capsule has placeholder/empty extraction markers — purging cache for fresh analysis.');
          delete cache[conversationUrl];
          await chrome.storage.local.set({ captureCache: cache });
          return null;
        }

        console.log('[Capsule Cache] Fingerprint match! Reusing cached AI capsule for:', conversationUrl);
        return entry;
      }
    } catch (e) {
      console.warn('[Capsule Cache] Error reading cache:', e);
    }
    return null;
  }

  async function setCachedCapture(conversationUrl, fingerprint, captureData) {
    // Only cache if the capsule was served by the AI backend
    if (!captureData.servedBy) return;

    // Do NOT cache trivial or failed extractions
    const content = captureData.compressedContent || '';
    if (content.length < 80 || (content.includes('Not discussed.') && content.includes('No decisions finalized yet.'))) {
      console.log('[Capsule Cache] Skipping cache for trivial or incomplete output.');
      return;
    }

    try {
      const res = await chrome.storage.local.get(['captureCache']);
      let cache = res.captureCache || {};

      // Prune entries older than 30 days and any non-AI entries
      const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
      const cleaned = {};
      for (const [url, item] of Object.entries(cache)) {
        if (item && item.servedBy && item.capturedAt && item.capturedAt > thirtyDaysAgo) {
          cleaned[url] = item;
        }
      }

      cleaned[conversationUrl] = {
        fingerprint: fingerprint,
        compressedContent: captureData.compressedContent,
        savingsPercent: captureData.savingsPercent,
        rawTokens: captureData.rawTokens,
        compressedTokens: captureData.compressedTokens,
        json: captureData.json || [],
        servedBy: captureData.servedBy,
        capturedAt: Date.now()
      };

      await chrome.storage.local.set({ captureCache: cleaned });
      console.log('[Capsule Cache] Saved new AI capsule cache entry for:', conversationUrl);
    } catch (e) {
      console.warn('[Capsule Cache] Error saving cache:', e);
    }
  }

  async function extractConversationAsync() {
    if (PLATFORM === 'gmail') {
      const subject = document.querySelector('h2.hP, [data-thread-id] h2')?.innerText?.trim() || '';
      const from = document.querySelector('.go .gD')?.getAttribute('email') || '';
      const body = document.querySelector('.a3s.aiL, .ii.gt')?.innerText?.trim() || '';
      if (body) {
        const content = `From: ${from}\nSubject: ${subject}\n---\n${body}`;
        return {
          title: `Email: ${subject || 'No Subject'}`,
          content: content,
          rawContent: content,
          compressedContent: content,
          savingsPercent: 0,
          rawTokens: CapsuleCompressor ? CapsuleCompressor.estimateTokens(content) : 0,
          compressedTokens: CapsuleCompressor ? CapsuleCompressor.estimateTokens(content) : 0,
          messageCount: 1,
          platform: PLATFORM
        };
      }
      return null;
    }

    const messagesOrText = await fetchFullChatHistory();

    console.log('[Capsule Capture Debug] Raw messagesOrText type:', typeof messagesOrText, Array.isArray(messagesOrText) ? `Array size: ${messagesOrText.length}` : `Text length: ${messagesOrText ? messagesOrText.length : 0}`);
    if (typeof messagesOrText === 'string') {
      console.log('[Capsule Capture Debug] RAW LENGTH:', messagesOrText.length, 'PREVIEW:', messagesOrText.slice(0, 300));
    }

    if (!messagesOrText || messagesOrText.length === 0) {
      console.warn('[Capsule Extractor] No conversation messages detected on page.');
      return null;
    }

    let rawFormatted = '';
    let messageCount = 0;
    let titleSrc = '';
    const allAttachments = [];
    if (Array.isArray(messagesOrText?.attachments)) {
      messagesOrText.attachments.forEach(a => {
        if (!allAttachments.some(e => e.name === a.name && e.size === a.size)) allAttachments.push(a);
      });
    }

    if (Array.isArray(messagesOrText)) {
      const fullJoined = messagesOrText.map(m => `[${m.role.toUpperCase()}]:\n${m.content}`).join('\n\n---\n\n');
      rawFormatted = (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getBalancedTranscript) ? CapsuleStorage.getBalancedTranscript(fullJoined, 100000) : fullJoined.substring(0, 100000);
      messageCount = messagesOrText.length;
      const firstUser = messagesOrText.find(m => m.role === 'user');
      titleSrc = firstUser ? firstUser.content : document.title;
      messagesOrText.forEach(m => {
        if (m?.role === 'user' && Array.isArray(m.attachments)) {
          m.attachments.forEach(att => {
            if (!allAttachments.some(e => e.name === att.name && e.size === att.size)) {
              allAttachments.push(att);
            }
          });
        }
      });
    } else {
      const fullStr = String(messagesOrText);
      rawFormatted = (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getBalancedTranscript) ? CapsuleStorage.getBalancedTranscript(fullStr, 100000) : fullStr.substring(0, 100000);
      messageCount = (rawFormatted.match(/\[(USER|ASSISTANT|SYSTEM|YOU|GEMINI|CLAUDE|CHATGPT)\]:/gi) || []).length || 1;
      titleSrc = document.title || 'Captured Conversation';
    }
    const cleanedConvAttachments = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList)
      ? CapsuleResourceTools.cleanAttachmentList(allAttachments)
      : allAttachments;
    allAttachments.length = 0;
    allAttachments.push(...cleanedConvAttachments);

    const cleanedTitleSrc = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanSeedText)
      ? CapsuleResourceTools.cleanSeedText(titleSrc, 80)
      : titleSrc.substring(0, 80).split('\n')[0];
    let rawTitle = cleanedTitleSrc.substring(0, 80);
    let title = rawTitle.replace(/^(You|Gemini|Claude|ChatGPT|User|Assistant)\s+said:?\s*/i, '').trim();
    if (!title || title.toLowerCase() === 'you said') {
      title = `${CapsuleUtils.getPlatformInfo(PLATFORM).name} Chat`;
    }

    console.log(`[Capsule Capture Assertion] Page URL: ${window.location.href} | Extracted preview: "${rawFormatted.slice(0, 120).replace(/\n/g, ' ')}"`);

    // Part 19: Check deduplication cache before calling AI / local compressor
    let firstMessageSnippet = '';
    let lastMessageSnippet = '';
    if (Array.isArray(messagesOrText) && messagesOrText.length > 0) {
      const firstMsg = messagesOrText[0];
      firstMessageSnippet = firstMsg ? (firstMsg.content || '') : '';
      const lastMsg = messagesOrText[messagesOrText.length - 1];
      lastMessageSnippet = lastMsg ? (lastMsg.content || '') : '';
    } else if (typeof rawFormatted === 'string') {
      firstMessageSnippet = rawFormatted.slice(0, 150);
      lastMessageSnippet = rawFormatted.slice(-150);
    }

    let defaultResourceQuery = '';
    if (Array.isArray(messagesOrText)) {
      const cleanedUserMsgs = messagesOrText
        .filter(m => m && m.role === 'user' && m.content)
        .map(m => (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanSeedText) ? CapsuleResourceTools.cleanSeedText(m.content, 0) : m.content.trim())
        .filter(Boolean);
      defaultResourceQuery = cleanedUserMsgs.slice(-3).join(' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    }
    const conversationUrl = window.location.href.split('#')[0];
    const tailContent = (typeof rawFormatted === 'string') ? rawFormatted.slice(-1000) : (lastMessageSnippet ? lastMessageSnippet.slice(-500) : '');
    const currentFingerprint = getConversationFingerprint(PLATFORM, conversationUrl, messageCount, lastMessageSnippet, firstMessageSnippet, tailContent);

    const cached = await getCachedCapture(conversationUrl, currentFingerprint);
    if (cached) {
      console.log('[Capsule Cache] Conversation unchanged — returning cached capsule without AI API call.');
      return {
        title: title || `${CapsuleUtils.getPlatformInfo(PLATFORM).name} Chat`,
        content: cached.compressedContent,
        rawContent: rawFormatted,
        rawTranscript: rawFormatted,
        compressedContent: cached.compressedContent,
        savingsPercent: cached.savingsPercent,
        rawTokens: cached.rawTokens,
        compressedTokens: cached.compressedTokens,
        messageCount: messageCount,
        platform: PLATFORM,
        json: cached.json || [],
        servedBy: cached.servedBy,
        attachments: allAttachments,
        defaultResourceQuery,
        isFromCache: true
      };
    }

    let compressedObj = { compressedContent: rawFormatted, savingsPercent: 0, rawTokens: 0, compressedTokens: 0, json: [] };
    let aiServedBy = null;

    // Try AI Compression Backend via Edge Function first
    let aiRes = null;
    const aiStartTime = performance.now();
    try {
      if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.requestAICompression) {
        console.log('[Capsule AI Path] CapsuleStorage.requestAICompression found, calling Edge Function...');
        console.log('[Capsule AI Path] Transcript length being sent:', rawFormatted.length);
        aiRes = await CapsuleStorage.requestAICompression(rawFormatted);
        console.log('[Capsule AI Path] Edge Function response:', JSON.stringify(aiRes).substring(0, 500));
      } else {
        console.warn('[Capsule AI Path] CapsuleStorage.requestAICompression NOT available — skipping AI path');
      }
    } catch (e) {
      console.warn('[Capsule AI Path] AI Backend compression error, falling back to local engine:', e);
    } finally {
      const aiDuration = (performance.now() - aiStartTime).toFixed(1);
      console.log(`[Capsule Capture Timing] AI Edge Function Compression took ${aiDuration}ms`);
    }

    if (aiRes && aiRes.capsule) {
      // Reconstruct human-readable narrative markdown from backend JSON schema (Part 13 & Bug #4)
      const jsonCapsule = aiRes.capsule;
      aiServedBy = aiRes.servedBy;

      const lines = ["**ACTIVE CAPSULE CONTEXT**"];
      if (jsonCapsule.status) {
        lines.push(`• **Status**: ${jsonCapsule.status}`);
      }
      if (jsonCapsule.user_intent) {
        lines.push(`• **User Intent**: ${jsonCapsule.user_intent}`);
      } else if (jsonCapsule.intent) {
        lines.push(`• **User Intent**: ${jsonCapsule.intent}`);
      }

      if (Array.isArray(jsonCapsule.decisions) && jsonCapsule.decisions.length > 0) {
        const decStrs = jsonCapsule.decisions.map(d => {
          if (typeof d === 'object' && d !== null && d.text) {
            const stateLabel = d.state ? ` [${d.state.toUpperCase()}]` : '';
            return `${d.text}${stateLabel}`;
          }
          return String(d);
        });
        lines.push(`• **Key Decisions**:\n  - ${decStrs.join('\n  - ')}`);
      } else if (jsonCapsule.key_decisions) {
        lines.push(`• **Key decisions made**: ${jsonCapsule.key_decisions}`);
      }

      if (Array.isArray(jsonCapsule.next_steps) && jsonCapsule.next_steps.length > 0) {
        lines.push(`• **Next Steps (Where We Left Off)**:\n  - ${jsonCapsule.next_steps.join('\n  - ')}`);
      }

      if (jsonCapsule.constraints) {
        lines.push(`• **Constraints or requirements identified**: ${jsonCapsule.constraints}`);
      } else if (Array.isArray(jsonCapsule.constraints) && jsonCapsule.constraints.length > 0) {
        lines.push(`• **Constraints or requirements identified**: ${jsonCapsule.constraints.join(' ')}`);
      }

      if (Array.isArray(jsonCapsule.verbatim_artifacts) && jsonCapsule.verbatim_artifacts.length > 0) {
        lines.push(`• **Verbatim Artifacts**: ${jsonCapsule.verbatim_artifacts.map(a => `\`${a}\``).join(', ')}`);
      }

      if (jsonCapsule.technicalities) {
        lines.push(`• **Technicalities/Details**: ${jsonCapsule.technicalities}`);
      } else if (Array.isArray(jsonCapsule.facts) && jsonCapsule.facts.length > 0) {
        lines.push(`• **Technicalities/Details**: ${jsonCapsule.facts.join(' ')}`);
      }

      const md = lines.join("\n\n");

      const rawTokens = CapsuleCompressor ? CapsuleCompressor.estimateTokens(rawFormatted) : Math.ceil(rawFormatted.length / 4);
      const compressedTokens = CapsuleCompressor ? CapsuleCompressor.estimateTokens(md) : Math.ceil(md.length / 4);
      const savingsPercent = rawTokens > 0 ? Math.max(0, Math.round(((rawTokens - compressedTokens) / rawTokens) * 100)) : 0;

      compressedObj = {
        compressedContent: md.trim(),
        savingsPercent,
        rawTokens,
        compressedTokens,
        json: [jsonCapsule]
      };
    } else {
      // Handle AI Backend Errors / Limits / Logged out fallback
      let aiBusyToastShownThisCapture = false;
      if (aiRes?.error === "LIMIT_REACHED") {
        setTimeout(() => showLimitReachedModal(aiRes.monthlyLimit || 20), 500);
      } else if (aiRes?.error === "SESSION_EXPIRED") {
        // Part 16: Session was present but expired, and refresh failed — user must re-login
        console.warn('[Capsule AI Path] Session expired and refresh failed. Showing sign-in nudge.');
        setTimeout(() => showLoggedOutBanner(), 500);
      } else if (aiRes?.error === "NOT_LOGGED_IN") {
        setTimeout(() => showLoggedOutBanner(), 500);
      } else if (aiRes?.error === "SERVICE_UNAVAILABLE") {
        console.warn('[Capsule AI Path] AI backend returned error:', String(aiRes.error));
        if (!aiBusyToastShownThisCapture) {
          aiBusyToastShownThisCapture = true;
          showToast('AI is busy right now. Saved with the free local compressor.', 'info');
        }
      } else if (aiRes?.error) {
        const errCode = typeof aiRes.error === 'string' ? aiRes.error : JSON.stringify(aiRes.error);
        console.warn('[Capsule AI Path] AI backend returned error:', errCode);
      }

      // Fallback to local rule-based compressor
      if (typeof CapsuleCompressor !== 'undefined') {
        const existingEntities = currentCapture?.json || [];
        compressedObj = CapsuleCompressor.compress(messagesOrText, { 
          title: title,
          existingEntities: existingEntities
        });
      }
    }

    // Part 19: Save newly computed compression to cache
    if (compressedObj && compressedObj.compressedContent) {
      await setCachedCapture(conversationUrl, currentFingerprint, {
        compressedContent: compressedObj.compressedContent,
        savingsPercent: compressedObj.savingsPercent,
        rawTokens: compressedObj.rawTokens,
        compressedTokens: compressedObj.compressedTokens,
        json: compressedObj.json || [],
        servedBy: aiServedBy
      });
    }

    return {
      title: title || `${CapsuleUtils.getPlatformInfo(PLATFORM).name} Chat`,
      content: compressedObj.compressedContent,
      rawContent: rawFormatted,
      rawTranscript: rawFormatted,
      compressedContent: compressedObj.compressedContent,
      savingsPercent: compressedObj.savingsPercent,
      rawTokens: compressedObj.rawTokens,
      compressedTokens: compressedObj.compressedTokens,
      messageCount: messageCount,
      platform: PLATFORM,
      json: compressedObj.json || [],
      servedBy: aiServedBy,
      attachments: allAttachments,
      defaultResourceQuery
    };
  }

  let captureBannerInterval = null;

  function showCaptureLoadingBanner() {
    if (captureBannerInterval) clearInterval(captureBannerInterval);

    const statusMessages = [
      "Reading your entire life story… give us a sec.",
      "Condensing 10,000 words of brilliance into a tiny capsule.",
      "Arguing with the AI about what actually matters in this chat...",
      "Extracting actual facts and ignoring the fluff.",
      "Reading between the lines…",
      "Compressing the important bits…",
      "Almost there…"
    ];

    let msgIdx = 0;

    let wrapper = document.querySelector('.ci-banner-wrapper');
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.className = 'ci-banner-wrapper';
      document.body.appendChild(wrapper);
    }

    // Remove any existing capture loading banner
    document.querySelector('.ci-banner-capture-loading')?.remove();

    const banner = document.createElement('div');
    banner.className = 'ci-banner ci-banner-capture-loading';
    banner.innerHTML = `
      <span class="ci-banner-icon">⚡</span>
      <span class="ci-banner-text">${statusMessages[0]}</span>
    `;

    wrapper.appendChild(banner);

    // Trigger entrance animation next frame
    requestAnimationFrame(() => {
      banner.classList.add('ci-banner-visible');
    });

    // Rotate messages every 2.2 seconds
    captureBannerInterval = setInterval(() => {
      msgIdx = (msgIdx + 1) % statusMessages.length;
      const textEl = banner.querySelector('.ci-banner-text');
      if (textEl) {
        textEl.style.opacity = '0';
        textEl.style.transform = 'translateY(-4px)';
        setTimeout(() => {
          textEl.textContent = statusMessages[msgIdx];
          textEl.style.opacity = '1';
          textEl.style.transform = 'translateY(0)';
        }, 150);
      }
    }, 2200);
  }

  function updateCaptureLoadingBannerSuccess(message = "Capsule captured successfully!") {
    if (captureBannerInterval) {
      clearInterval(captureBannerInterval);
      captureBannerInterval = null;
    }
    const banner = document.querySelector('.ci-banner-capture-loading');
    if (banner) {
      banner.className = 'ci-banner ci-banner-capture-success ci-banner-visible';
      const icon = banner.querySelector('.ci-banner-icon');
      const text = banner.querySelector('.ci-banner-text');
      if (icon) icon.textContent = '✨';
      if (text) {
        text.textContent = message;
        text.style.opacity = '1';
        text.style.color = '#10b981';
      }
      setTimeout(() => hideCaptureLoadingBanner(), 1400);
    }
  }

  function hideCaptureLoadingBanner() {
    if (captureBannerInterval) {
      clearInterval(captureBannerInterval);
      captureBannerInterval = null;
    }
    const banner = document.querySelector('.ci-banner-capture-loading, .ci-banner-capture-success');
    if (banner) {
      banner.classList.remove('ci-banner-visible');
      banner.classList.add('ci-banner-exiting');
      setTimeout(() => {
        banner.remove();
        if (activeBannerEl === banner) activeBannerEl = null;
      }, 220);
    }
  }

  // ============================================================
  // CAPTURE HANDLER with Instant Loading Feedback & Animation
  // ============================================================
  async function handleCapture() {
    const consentRes = await chrome.storage.local.get('consent');
    if (!consentRes?.consent?.accepted) {
      showToast('Please open Capsule Infinity and accept the data notice first.', 'info');
      return;
    }

    // 1. Trigger instant UI loading banner synchronously on click before network/scraping
    showCaptureLoadingBanner();

    try {
      const conv = await extractConversationAsync();

      if (!conv || !conv.content) {
        hideCaptureLoadingBanner();
        showToast('No conversation found to capture', 'error');
        return;
      }

      // Smoothly transition banner state to success
      if (conv.isFromCache) {
        updateCaptureLoadingBannerSuccess("Using existing capsule — no changes since last capture");
        showToast('Using existing capsule (no changes)', 'info');
      } else {
        updateCaptureLoadingBannerSuccess("Capsule captured successfully!");
      }

      // Get source rect for animation
      const sourceEl = document.querySelector('main, [role="main"]') || document.body;
      const sourceRect = sourceEl.getBoundingClientRect();

      // Play rolling paper animation
      CapsuleAnimation.playCaptureAnimation(sourceRect, () => {
        // After animation, show the save modal
        showCaptureModal(conv);
      });
    } catch (err) {
      hideCaptureLoadingBanner();
      console.error('[Capture] Capture failed or timed out:', err);
      showToast(err.message || 'Capture timed out', 'error');
    }
  }

  // ============================================================
  // CAPTURE MODAL
  // ============================================================
  function showCaptureModal(conv) {
    currentCapture = conv;
    removeModal();

    const overlay = document.createElement('div');
    overlay.className = 'ci-modal-overlay';
    overlay.id = 'ci-capture-modal';
    const pi = CapsuleUtils.getPlatformInfo(PLATFORM);

    const savingsText = currentCapture.savingsPercent > 0 ? `⚡ ${currentCapture.savingsPercent}% Tokens Saved (~${currentCapture.compressedTokens} tokens)` : '';

    const engineLabel = currentCapture.servedBy 
      ? `AI (rich format)`
      : `Local (basic format)`;

    overlay.innerHTML = `
      <div class="ci-modal">
        <div class="ci-modal-header">
          <h3>Capture as Capsule</h3>
          <button class="ci-modal-close" id="ci-modal-close">&times;</button>
        </div>
        <div class="ci-modal-body">
          <div class="ci-form-group">
            <label class="ci-form-label">Title</label>
            <input class="ci-form-input" id="ci-cap-title" value="${CapsuleUtils.sanitize(currentCapture.title)}" placeholder="Name your capsule..." />
          </div>
          <div class="ci-form-group">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <label class="ci-form-label" style="margin:0;">Content <span class="ci-platform-badge" style="background:${pi.color}20;color:${pi.color};margin-left:6px;">${pi.icon} ${pi.name} \u00B7 ${engineLabel} \u00B7 ${currentCapture.messageCount} msgs</span></label>
              <span id="ci-token-badge" style="font-size:10px;font-weight:600;color:#10b981;background:rgba(16,185,129,0.12);padding:2px 8px;border-radius:10px;">${savingsText}</span>
            </div>
            <div style="display:flex;gap:6px;margin-bottom:8px;">
              <button type="button" class="ci-btn" id="ci-btn-mode-compressed" style="padding:4px 10px;font-size:11px;background:#6366f1;color:#fff;border-radius:6px;border:none;cursor:pointer;">⚡ Compressed (Recommended)</button>
              <button type="button" class="ci-btn" id="ci-btn-mode-raw" style="padding:4px 10px;font-size:11px;background:rgba(255,255,255,0.08);color:#94a3b8;border-radius:6px;border:none;cursor:pointer;">📄 Raw Transcript</button>
            </div>
            <textarea class="ci-form-textarea" id="ci-cap-content" placeholder="Loading content..."></textarea>
            <div class="ci-char-count" id="ci-charcount">${CapsuleUtils.wordCount(currentCapture.compressedContent || currentCapture.content)} words</div>
          </div>
          <div class="ci-form-group" id="ci-resources-group">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;">
              <label class="ci-form-label" style="margin:0;">Resources</label>
              <button type="button" class="ci-resource-btn-sm" id="ci-res-add-btn">+ Add file</button>
            </div>
            <input type="file" id="ci-res-file-input" accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.md,.markdown,.mdx,.csv,.tsv,.ipynb,.js,.jsx,.ts,.tsx,.py,.java,.c,.h,.cpp,.hpp,.cs,.go,.rs,.rb,.php,.swift,.kt,.kts,.scala,.lua,.r,.m,.sql,.sh,.bash,.zsh,.bat,.ps1,.asm,.s,.v,.sv,.vhd,.vhdl,.html,.htm,.css,.scss,.json,.jsonc,.yaml,.yml,.toml,.ini,.cfg,.conf,.xml,.tex,.gradle,.cmake" style="display:none;" />
            <div class="ci-resources-box" id="ci-resources-box">
              <div id="ci-res-list"></div>
              <div id="ci-res-autocap-prompt" style="display:none;margin-top:8px;padding:7px 9px;background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.28);border-radius:7px;font-size:11px;color:#cbd5e1;line-height:1.4;"></div>
              <div class="ci-resource-controls" id="ci-res-controls" style="display:none;">
                <label class="ci-resource-check"><input type="checkbox" id="ci-res-include" disabled /> Include resource summary</label>
                <label class="ci-resource-check"><input type="checkbox" id="ci-res-link" disabled /> Link these files to this capsule (stays on this device)</label>
                <div class="ci-resource-query-row">
                  <input type="text" class="ci-form-input" id="ci-res-query" maxlength="300" placeholder="Keywords to match in files..." style="padding:5px 8px !important;font-size:11px !important;" />
                  <button type="button" class="ci-resource-btn-sm" id="ci-res-build">Build summary</button>
                  <button type="button" class="ci-resource-btn-sm" id="ci-res-clear" style="display:none;">Remove</button>
                </div>
                <div id="ci-res-preview-wrap" style="display:none;">
                  <div id="ci-res-token-info" style="font-size:10px;color:#94a3b8;"></div>
                  <div class="ci-resource-warn" id="ci-res-warn" style="display:none;"></div>
                  <details class="ci-resource-preview"><summary style="cursor:pointer;color:#a5b4fc;">Preview resource summary</summary><pre id="ci-res-preview-text"></pre></details>
                </div>
              </div>
            </div>
          </div>
          <div class="ci-form-group">
            <label class="ci-form-label">Folder</label>
            <select class="ci-form-select" id="ci-cap-folder">
              <option value="">General</option>
            </select>
          </div>
          <div class="ci-form-group">
            <label class="ci-form-label">Tags (press Enter)</label>
            <input class="ci-form-input" id="ci-cap-tags-input" placeholder="Add tags..." />
            <div class="ci-tags" id="ci-cap-tags"></div>
          </div>
        </div>
        <div class="ci-modal-footer">
          <button class="ci-btn ci-btn-secondary" id="ci-modal-cancel">Cancel</button>
          <button class="ci-btn ci-btn-add" id="ci-add-another">+ Add Another</button>
          <button class="ci-btn ci-btn-primary" id="ci-modal-save">Save Capsule</button>
        </div>
      </div>`;

    const modalTitle = overlay.querySelector('.ci-modal-header h3');
    if (modalTitle) {
      const modalLogo = document.createElement('img');
      modalLogo.src = chrome.runtime.getURL('assets/logo-64.png');
      modalLogo.style.cssText = 'width:18px;height:18px;vertical-align:middle;margin-right:6px;object-fit:contain;display:inline-block;';
      modalLogo.alt = '';
      modalLogo.onerror = () => { modalLogo.replaceWith(String.fromCodePoint(128138) + ' '); };
      modalTitle.prepend(modalLogo);
    }

    document.body.appendChild(overlay);

    const contentTextarea = overlay.querySelector('#ci-cap-content');
    const charCountEl = overlay.querySelector('#ci-charcount');
    const btnCompressed = overlay.querySelector('#ci-btn-mode-compressed');
    const btnRaw = overlay.querySelector('#ci-btn-mode-raw');
    const tokenBadge = overlay.querySelector('#ci-token-badge');

    // Bug #2 Fix: Strictly separate UI view buffer from underlying full raw transcript
    const fullRawTranscript = conv.rawTranscript || conv.rawContent || conv.content || '';
    let currentSummaryContent = conv.compressedContent || conv.content || '';
    let userEditedRaw = false;
    let rawEditBuffer = '';
    let isCompressedMode = true;

    // Asynchronously set initial content to prevent UI freezing (UI preview buffer)
    setTimeout(() => {
      contentTextarea.value = currentSummaryContent.slice(0, 30000);
      charCountEl.innerText = `${CapsuleUtils.wordCount(currentSummaryContent)} words`;
    }, 20);

    btnCompressed.addEventListener('click', () => {
      isCompressedMode = true;
      btnCompressed.style.background = '#6366f1';
      btnCompressed.style.color = '#fff';
      btnRaw.style.background = 'rgba(255,255,255,0.08)';
      btnRaw.style.color = '#94a3b8';
      setTimeout(() => {
        contentTextarea.value = currentSummaryContent.slice(0, 30000);
        charCountEl.innerText = `${CapsuleUtils.wordCount(currentSummaryContent)} words`;
      }, 20);
      if (tokenBadge) tokenBadge.style.display = 'inline-block';
    });

    btnRaw.addEventListener('click', () => {
      isCompressedMode = false;
      btnRaw.style.background = '#6366f1';
      btnRaw.style.color = '#fff';
      btnCompressed.style.background = 'rgba(255,255,255,0.08)';
      btnCompressed.style.color = '#94a3b8';
      const rawToDisplay = userEditedRaw ? rawEditBuffer : fullRawTranscript;
      setTimeout(() => {
        // Strictly UI preview buffer — does NOT truncate storage transcript
        contentTextarea.value = rawToDisplay.slice(0, 30000);
        const countNotice = rawToDisplay.length > 30000 ? ' (previewing first 30,000 chars)' : '';
        charCountEl.innerText = `${CapsuleUtils.wordCount(rawToDisplay)} words${countNotice}`;
      }, 20);
      if (tokenBadge) tokenBadge.style.display = 'none';
    });

    // Load folders
    loadFolders();

    // Resources UI state & handlers
    const resListEl = overlay.querySelector('#ci-res-list');
    const resControlsEl = overlay.querySelector('#ci-res-controls');
    const resIncludeEl = overlay.querySelector('#ci-res-include');
    const resLinkEl = overlay.querySelector('#ci-res-link');
    const resQueryEl = overlay.querySelector('#ci-res-query');
    const resBuildBtn = overlay.querySelector('#ci-res-build');
    const resClearBtn = overlay.querySelector('#ci-res-clear');
    const resAddBtn = overlay.querySelector('#ci-res-add-btn');
    const resFileInput = overlay.querySelector('#ci-res-file-input');
    const resPreviewWrap = overlay.querySelector('#ci-res-preview-wrap');
    const resPreviewText = overlay.querySelector('#ci-res-preview-text');
    const resTokenInfo = overlay.querySelector('#ci-res-token-info');
    const resWarnEl = overlay.querySelector('#ci-res-warn');

    if (resQueryEl) resQueryEl.value = conv.defaultResourceQuery || '';
    const classify = (n, m) => (typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.classifyFile(n, m) : 'unsupported');
    const isTextSupported = (t) => t === 'text' || t === 'markdown' || t === 'code';
    const fmtBytes = (b) => !b ? 'size unknown' : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`;
    const sendMsg = (msg) => new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
        else resolve(resp || {});
      });
    });

    const initialAttachments = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList)
      ? CapsuleResourceTools.cleanAttachmentList(conv.attachments || [])
      : (conv.attachments || []);
    const resourceItems = initialAttachments.map((a) => {
      const fType = classify(a.name, a.type);
      return {
        name: a.name || 'File',
        type: fType,
        size: a.size || 0,
        hash: a.hash || null,
        readable: false,
        tokens: 0,
        uploadingProgress: ''
      };
    });
    let builtResourcePack = '';
    let builtResourceTokens = 0;
    let includeTouchedByUser = false;
    let linkTouchedByUser = false;
    let pendingReplaceIdx = -1;

    resIncludeEl?.addEventListener('change', () => { includeTouchedByUser = true; });
    resLinkEl?.addEventListener('change', () => { linkTouchedByUser = true; });

    let pdfPollTimer = null;
    function stopPdfPolling() {
      if (pdfPollTimer) {
        clearInterval(pdfPollTimer);
        pdfPollTimer = null;
      }
    }
    function syncPdfPolling() {
      if (!overlay.isConnected) {
        stopPdfPolling();
        return;
      }
      const hasParsing = resourceItems.some((it) => it.type === 'pdf' && it.hash && it.parseStatus === 'parsing');
      if (!hasParsing) {
        stopPdfPolling();
        return;
      }
      if (pdfPollTimer) return;
      pdfPollTimer = setInterval(async () => {
        if (!overlay.isConnected) {
          stopPdfPolling();
          return;
        }
        let updated = false;
        const active = resourceItems.filter((it) => it.type === 'pdf' && it.hash && it.parseStatus === 'parsing');
        if (active.length === 0) {
          stopPdfPolling();
          return;
        }
        for (const it of active) {
          const st = await sendMsg({ type: 'RESOURCE_PARSE_STATUS', hash: it.hash });
          if (!st || st.error) continue;
          const prevStatus = it.parseStatus;
          const prevPage = it.parsePage || 0;
          const prevTotal = it.parseTotal || 0;
          it.parseStatus = st.status || it.parseStatus;
          it.parsePage = st.page || 0;
          it.parseTotal = st.total || st.pages || 0;
          it.pages = st.pages || it.pages || 0;
          it.tokens = st.tokens || it.tokens || 0;
          it.readable = !!st.readable;
          if (it.parseStatus !== prevStatus || it.parsePage !== prevPage || it.parseTotal !== prevTotal) {
            updated = true;
          }
        }
        if (updated) renderResources();
        if (!resourceItems.some((it) => it.type === 'pdf' && it.hash && it.parseStatus === 'parsing')) {
          stopPdfPolling();
        }
      }, 1000);
    }

    function renderResources() {
      if (!resListEl) return;
      if (resourceItems.length === 0) {
        resListEl.innerHTML = '<div class="ci-resources-empty"><span>No resources in this chat</span></div>';
        if (resControlsEl) resControlsEl.style.display = 'none';
        if (resIncludeEl) { resIncludeEl.checked = false; resIncludeEl.disabled = true; }
        if (resLinkEl) { resLinkEl.checked = false; resLinkEl.disabled = true; }
        return;
      }
      if (resControlsEl) resControlsEl.style.display = 'flex';
      const isVaultReady = (it) => !!(it && it.hash && (it.readable || it.type === 'image' || it.kind === 'image'));
      resListEl.innerHTML = `<div class="ci-resources-list">${resourceItems.map((it, idx) => {
        let statusHtml = '';
        let actionHtml = '';
        let noteHtml = '';
        if (it.uploadingProgress) {
          statusHtml = `<div class="ci-resource-status">${CapsuleUtils.sanitize(it.uploadingProgress)}</div>`;
        } else if (it.type === 'unsupported') {
          statusHtml = `<div class="ci-resource-status">Not supported yet (${CapsuleUtils.sanitize(it.type)})</div>`;
        } else if (it.type === 'image' || it.kind === 'image') {
          if (it.hash) {
            statusHtml = `<div class="ci-resource-status ready">Saved on this device. Attach-only.</div>`;
            noteHtml = `<input type="text" class="ci-res-note-input" data-idx="${idx}" data-hash="${CapsuleUtils.sanitize(it.hash)}" maxlength="500" placeholder="Describe it (optional)" value="${CapsuleUtils.sanitize(it.note || '')}" style="margin-top:4px;width:100%;box-sizing:border-box;padding:4px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.12);background:rgba(0,0,0,0.25);color:#e2e8f0;font-size:11.5px;" />`;
          } else {
            statusHtml = `<div class="ci-resource-status">Found ${CapsuleUtils.sanitize(it.name)}, but its contents aren't available. Add it once to keep it on this device</div>`;
            actionHtml = `<button type="button" class="ci-resource-btn-sm ci-res-row-add" data-idx="${idx}">Add file</button>`;
          }
        } else if (it.type === 'pdf') {
          if (it.parseStatus === 'parsing') {
            const progTxt = it.parseTotal > 0 ? `Reading pages... ${it.parsePage || 0}/${it.parseTotal}` : 'Reading pages...';
            statusHtml = `<div class="ci-resource-status">${progTxt}</div>`;
            actionHtml = `<button type="button" class="ci-resource-btn-sm ci-res-pdf-cancel" data-idx="${idx}">Cancel</button>`;
          } else if (it.readable) {
            const pagesPart = it.pages ? `, ${it.pages} pages` : '';
            const readyLabel = it.fromSiteText
              ? `Ready (from chat, ~${it.tokens} tokens${pagesPart})`
              : `Ready (~${it.tokens} tokens${pagesPart})`;
            statusHtml = `<div class="ci-resource-status ready">${readyLabel}</div>`;
          } else if (it.parseStatus === 'scanned') {
            statusHtml = `<div class="ci-resource-status">No text layer (scanned). OCR is not supported yet.</div>`;
          } else if (it.parseStatus === 'failed') {
            statusHtml = `<div class="ci-resource-status">Could not read this PDF</div>`;
          } else if (it.hash) {
            const msg = it.parseStatus === 'cancelled'
              ? 'Reading cancelled'
              : 'Stored on this device (click Read to extract text)';
            statusHtml = `<div class="ci-resource-status">${msg}</div>`;
            actionHtml = `<button type="button" class="ci-resource-btn-sm ci-res-pdf-read" data-idx="${idx}">Read this PDF</button>`;
          } else {
            statusHtml = `<div class="ci-resource-status">Found ${CapsuleUtils.sanitize(it.name)}, but its contents aren't available. Add it once to include it</div>`;
            actionHtml = `<button type="button" class="ci-resource-btn-sm ci-res-row-add" data-idx="${idx}">Add file</button>`;
          }
        } else if (it.readable) {
          const readyLabel = it.fromSiteText ? `Ready (from chat, ~${it.tokens} tokens)` : it.savedOnDevice ? `Ready (saved on this device, ~${it.tokens} tokens)` : `Ready (~${it.tokens} tokens)`;
          statusHtml = `<div class="ci-resource-status ready">${readyLabel}</div>`;
        } else {
          statusHtml = it.type === 'unknown'
            ? `<div class="ci-resource-status">Add the file to check if it can be read</div>`
            : `<div class="ci-resource-status">Found ${CapsuleUtils.sanitize(it.name)}, but its contents aren't available. Add it once to include it</div>`;
          actionHtml = `<button type="button" class="ci-resource-btn-sm ci-res-row-add" data-idx="${idx}">Add file</button>`;
        }
        return `<div class="ci-resource-row"><div class="ci-resource-info">${noteHtml ? `<div class="ci-resource-name">${CapsuleUtils.sanitize(it.name)} <span style="color:#64748b;font-weight:400;">(${CapsuleUtils.sanitize(it.type)} · ${fmtBytes(it.size)})</span></div>${statusHtml}${noteHtml}` : `<div class="ci-resource-name">${CapsuleUtils.sanitize(it.name)} <span style="color:#64748b;font-weight:400;">(${CapsuleUtils.sanitize(it.type)} · ${fmtBytes(it.size)})</span></div>${statusHtml}`}</div>${actionHtml}</div>`;
      }).join('')}</div>`;

      resListEl.querySelectorAll('.ci-res-note-input').forEach((inp) => {
        let noteTimer = null;
        inp.addEventListener('input', () => {
          const idx = Number(inp.dataset.idx);
          const targetItem = resourceItems[idx];
          const val = String(inp.value || '').slice(0, 500);
          if (targetItem) targetItem.note = val;
          if (noteTimer) clearTimeout(noteTimer);
          noteTimer = setTimeout(() => {
            const hash = inp.dataset.hash;
            if (hash) sendMsg({ type: 'RESOURCE_SET_NOTE', id: hash, note: val });
          }, 350);
        });
      });

      resListEl.querySelectorAll('.ci-res-row-add').forEach((btn) => {
        btn.addEventListener('click', () => {
          pendingReplaceIdx = Number(btn.dataset.idx);
          resFileInput?.click();
        });
      });

      resListEl.querySelectorAll('.ci-res-pdf-read').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const it = resourceItems[Number(btn.dataset.idx)];
          if (!it || !it.hash) return;
          it.parseStatus = 'parsing';
          it.parsePage = 0;
          it.parseTotal = it.pages || 0;
          renderResources();
          const resp = await sendMsg({ type: 'RESOURCE_PARSE_PDF', hash: it.hash });
          if (resp?.error) {
            it.parseStatus = 'failed';
            renderResources();
          } else if (resp?.alreadyParsed) {
            it.parseStatus = 'ok';
            it.readable = true;
            it.pages = resp.pages || it.pages || 0;
            it.tokens = resp.tokens || it.tokens || 0;
            renderResources();
          } else {
            syncPdfPolling();
          }
        });
      });

      resListEl.querySelectorAll('.ci-res-pdf-cancel').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const it = resourceItems[Number(btn.dataset.idx)];
          if (!it || !it.hash) return;
          await sendMsg({ type: 'RESOURCE_PARSE_CANCEL', hash: it.hash });
          it.parseStatus = 'cancelled';
          renderResources();
          syncPdfPolling();
        });
      });

      const anyReady = resourceItems.some(isVaultReady);
      if (resIncludeEl) {
        resIncludeEl.disabled = !anyReady;
        if (!anyReady) resIncludeEl.checked = false;
        else if (!includeTouchedByUser) resIncludeEl.checked = true;
      }
      if (resLinkEl) {
        resLinkEl.disabled = !anyReady;
        if (!anyReady) resLinkEl.checked = false;
        else if (!linkTouchedByUser) resLinkEl.checked = true;
      }
      if (resBuildBtn) resBuildBtn.disabled = !anyReady;
    }

    async function uploadFileToVault(file, targetIdx) {
      let fType = classify(file.name, file.type);
      let item;
      if (targetIdx >= 0 && resourceItems[targetIdx]) {
        item = resourceItems[targetIdx];
        item.name = file.name;
        item.type = fType;
        item.size = file.size;
      } else {
        item = { name: file.name, type: fType, size: file.size, hash: null, readable: false, kind: fType, attachable: fType === 'image', note: '', tokens: 0, uploadingProgress: '' };
        resourceItems.push(item);
      }
      if (fType === 'unsupported') {
        item.uploadingProgress = '';
        if (targetIdx < 0) resourceItems.pop();
        renderResources();
        showToast('Not supported yet (only text, markdown, code, PDF, and PNG/JPEG/GIF/WebP images are supported)', 'info');
        return;
      }
      const limits = typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.CAPSULE_LIMITS : null;
      const maxBytes = fType === 'pdf'
        ? (limits?.MAX_PDF_BYTES || (100 * 1024 * 1024))
        : (fType === 'image'
          ? (limits?.MAX_IMAGE_BYTES || (10 * 1024 * 1024))
          : (limits?.MAX_FILE_BYTES || (10 * 1024 * 1024)));
      if (file.size > maxBytes) {
        item.uploadingProgress = '';
        if (targetIdx < 0) resourceItems.pop();
        renderResources();
        showToast(fType === 'pdf' ? 'PDF exceeds 100 MB limit' : (fType === 'image' ? 'Image exceeds 10 MB limit' : 'File exceeds 10 MB limit'), 'error');
        return;
      }
      if (fType === 'image' || fType === 'unknown') {
        try {
          const headBuf = new Uint8Array(await file.slice(0, Math.min(16, file.size || 0)).arrayBuffer());
          const sniff = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.sniffImageBytes)
            ? CapsuleResourceTools.sniffImageBytes(headBuf)
            : null;
          if (fType === 'image' && !sniff) {
            item.uploadingProgress = '';
            if (targetIdx < 0) resourceItems.pop();
            renderResources();
            showToast('Unsupported or invalid image file (PNG, JPEG, GIF, WebP only).', 'info');
            return;
          }
          if (fType === 'unknown' && sniff) {
            fType = 'image';
            item.type = 'image';
            item.kind = 'image';
            item.attachable = true;
          }
        } catch (_) {}
      }
      const uploadId = 'up_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      item.uploadingProgress = 'Uploading 0%';
      renderResources();
      const startRes = await sendMsg({ type: 'RESOURCE_PUT_START', uploadId, meta: { name: file.name, mime: file.type, size: file.size } });
      if (startRes.error) { item.uploadingProgress = ''; renderResources(); showToast(startRes.error, 'error'); return; }
      const CHUNK = 512 * 1024;
      const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK));
      for (let i = 0; i < totalChunks; i++) {
        const sliceBuf = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
        const slice = new Uint8Array(sliceBuf);
        let bin = '';
        for (let j = 0; j < slice.length; j += 8192) {
          bin += String.fromCharCode.apply(null, slice.subarray(j, j + 8192));
        }
        const b64 = btoa(bin);
        const cRes = await sendMsg({ type: 'RESOURCE_PUT_CHUNK', uploadId, index: i, base64: b64 });
        if (cRes.error) { item.uploadingProgress = ''; renderResources(); showToast(cRes.error, 'error'); return; }
        item.uploadingProgress = `Uploading ${Math.round(((i + 1) / totalChunks) * 100)}%`;
        renderResources();
      }
      const endRes = await sendMsg({ type: 'RESOURCE_PUT_END', uploadId });
      item.uploadingProgress = '';
      if (endRes.error) { renderResources(); showToast(endRes.error, 'error'); return; }
      item.hash = endRes.hash;
      item.readable = !!endRes.readable;
      item.kind = endRes.kind || item.type;
      item.attachable = typeof endRes.attachable === 'boolean' ? endRes.attachable : (item.type === 'image');
      if (typeof endRes.note === 'string') item.note = endRes.note;
      item.tokens = endRes.tokens || 0;
      item.parseStatus = endRes.parseStatus || (item.readable ? 'ok' : 'pending');
      item.pages = endRes.pages || 0;
      renderResources();
      if (item.type === 'pdf' && item.parseStatus === 'parsing') {
        syncPdfPolling();
      }
    }

    resAddBtn?.addEventListener('click', () => { pendingReplaceIdx = -1; resFileInput?.click(); });
    resFileInput?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      await uploadFileToVault(f, pendingReplaceIdx);
    });

    resBuildBtn?.addEventListener('click', async () => {
      const hashes = resourceItems.filter((it) => it.hash && (it.readable || it.type === 'image' || it.kind === 'image')).map((it) => it.hash);
      if (hashes.length === 0) return;
      resBuildBtn.disabled = true;
      resBuildBtn.textContent = 'Building...';
      const budget = typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.CAPSULE_LIMITS.LAYER1_TOKEN_BUDGET : 2000;
      const pack = await sendMsg({ type: 'RESOURCE_BUILD_PACK', hashes, query: resQueryEl?.value || '', tokenBudget: budget });
      resBuildBtn.disabled = false;
      resBuildBtn.textContent = 'Build summary';
      if (pack.error) { showToast(pack.error, 'error'); return; }
      builtResourcePack = pack.markdown || '';
      builtResourceTokens = pack.tokens || (typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.estimateTokens(builtResourcePack) : 0);
      if (resPreviewText) resPreviewText.textContent = builtResourcePack;
      if (resTokenInfo) resTokenInfo.textContent = `Resource summary: ~${builtResourceTokens} tokens`;
      const warnLim = typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.CAPSULE_LIMITS.WARN_TOKENS : 4000;
      if (resWarnEl) {
        if (builtResourceTokens > warnLim) {
          resWarnEl.textContent = `Warning: summary exceeds ${warnLim} tokens`;
          resWarnEl.style.display = 'block';
        } else {
          resWarnEl.style.display = 'none';
        }
      }
      if (resPreviewWrap) resPreviewWrap.style.display = 'block';
      if (resClearBtn) resClearBtn.style.display = 'inline-block';
    });

    resClearBtn?.addEventListener('click', () => {
      builtResourcePack = '';
      builtResourceTokens = 0;
      if (resPreviewText) resPreviewText.textContent = '';
      if (resPreviewWrap) resPreviewWrap.style.display = 'none';
      resClearBtn.style.display = 'none';
    });

    renderResources();
    async function uploadSiteTextToVault(it, text) {
      const uploadId = 'up_st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      const bytes = new TextEncoder().encode(text);
      const startRes = await sendMsg({ type: 'RESOURCE_PUT_START', uploadId, meta: { name: it.name, mime: 'text/plain', size: bytes.length, origType: it.type, siteText: true } });
      if (startRes.error) return;
      const CHUNK = 512 * 1024;
      const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
      for (let i = 0; i < totalChunks; i++) {
        const slice = bytes.subarray(i * CHUNK, (i + 1) * CHUNK);
        let bin = '';
        for (let j = 0; j < slice.length; j += 8192) {
          bin += String.fromCharCode.apply(null, slice.subarray(j, j + 8192));
        }
        const cRes = await sendMsg({ type: 'RESOURCE_PUT_CHUNK', uploadId, index: i, base64: btoa(bin) });
        if (cRes.error) return;
      }
      const endRes = await sendMsg({ type: 'RESOURCE_PUT_END', uploadId });
      if (!endRes.error && endRes.hash) {
        it.hash = endRes.hash;
        it.readable = true;
        it.tokens = endRes.tokens || 0;
        it.fromSiteText = true;
      }
    }

    (async () => {
      let changed = false;
      for (const it of resourceItems) {
        if (!it.readable && !it.hash) {
          const found = await sendMsg({ type: 'RESOURCE_FIND', name: it.name, size: it.size });
          if (found?.found) {
            it.hash = found.hash;
            it.readable = !!found.readable;
            it.kind = found.kind || it.type;
            it.attachable = typeof found.attachable === 'boolean' ? found.attachable : (it.type === 'image');
            it.note = found.note || it.note || '';
            it.tokens = found.tokens || 0;
            it.parseStatus = found.parseStatus || (it.readable ? 'ok' : 'pending');
            it.pages = found.pages || 0;
            changed = true;
          } else {
            const siteText = siteExtractedTextMap.get(`${it.name}|${it.size || 0}`);
            if (siteText) {
              await uploadSiteTextToVault(it, siteText);
              if (it.readable) changed = true;
            }
          }
        }
      }
      const capResp = await sendMsg({ type: 'RESOURCE_CAPTURED_FOR_TAB', url: window.location.href });
      const capFiles = Array.isArray(capResp?.files) ? capResp.files : [];
      for (const cf of capFiles) {
        if (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.isRealFileName && !CapsuleResourceTools.isRealFileName(cf.name, cf.size, true)) {
          continue;
        }
        const cfLower = String(cf.name || '').trim().toLowerCase();
        const existingItem = resourceItems.find((it) =>
          (it.hash && it.hash === cf.hash)
          || (String(it.name || '').trim().toLowerCase() === cfLower && ((it.size || 0) === (cf.size || 0) || !it.size || !cf.size))
        );
        if (existingItem) {
          if (!existingItem.hash || (!existingItem.readable && existingItem.type !== 'image')) {
            existingItem.hash = cf.hash;
            existingItem.type = cf.type || existingItem.type;
            existingItem.kind = cf.kind || existingItem.type;
            existingItem.attachable = typeof cf.attachable === 'boolean' ? cf.attachable : (existingItem.type === 'image');
            existingItem.note = cf.note || existingItem.note || '';
            existingItem.size = cf.size || existingItem.size;
            existingItem.readable = !!cf.readable;
            existingItem.tokens = cf.tokens || 0;
            existingItem.parseStatus = cf.parseStatus || (cf.readable ? 'ok' : 'pending');
            existingItem.pages = cf.pages || 0;
            existingItem.savedOnDevice = true;
            changed = true;
          }
        } else {
          resourceItems.push({
            name: cf.name,
            type: cf.type || 'text',
            kind: cf.kind || cf.type || 'text',
            attachable: typeof cf.attachable === 'boolean' ? cf.attachable : (cf.type === 'image'),
            note: cf.note || '',
            size: cf.size || 0,
            hash: cf.hash,
            readable: !!cf.readable,
            tokens: cf.tokens || 0,
            parseStatus: cf.parseStatus || (cf.readable ? 'ok' : 'pending'),
            pages: cf.pages || 0,
            savedOnDevice: true,
            uploadingProgress: ''
          });
          changed = true;
        }
      }
      if (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.cleanAttachmentList) {
        const vaultSet = new Set(resourceItems.filter((it) => it.hash).map((it) => it.hash));
        const deduped = CapsuleResourceTools.cleanAttachmentList(resourceItems, vaultSet);
        if (deduped.length !== resourceItems.length) {
          resourceItems.length = 0;
          resourceItems.push(...deduped);
          changed = true;
        }
      }
      for (const it of resourceItems) {
        if (it.type === 'pdf' && it.hash && !it.readable && (it.parseStatus === 'parsing' || it.parseStatus === 'pending')) {
          const st = await sendMsg({ type: 'RESOURCE_PARSE_STATUS', hash: it.hash });
          if (st && !st.error && st.status) {
            it.parseStatus = st.status;
            it.parsePage = st.page || 0;
            it.parseTotal = st.total || st.pages || 0;
            it.pages = st.pages || it.pages || 0;
            it.tokens = st.tokens || it.tokens || 0;
            it.readable = !!st.readable;
            changed = true;
          }
        }
      }
      if (typeof ciLog === 'function') {
        ciLog('capture-modal', {
          convAttachments: (conv.attachments || []).length,
          capturedForTab: capFiles.length,
          vaultHits: resourceItems.filter((it) => it.readable && it.hash).length
        });
      }
      if (changed) renderResources();
      syncPdfPolling();
      try {
        const promptEl = overlay.querySelector('#ci-res-autocap-prompt');
        const hasUnreadable = resourceItems.some((it) => !it.readable);
        if (promptEl && hasUnreadable) {
          const curSettings = (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getSettings)
            ? await CapsuleStorage.getSettings()
            : ((await chrome.storage.local.get('settings'))?.settings || {});
          const dismissedRes = await chrome.storage.local.get('ciAutoCapturePromptDismissed');
          const dismissed = dismissedRes?.ciAutoCapturePromptDismissed === true;
          if (curSettings.autoCaptureFiles !== true && !dismissed) {
            promptEl.innerHTML = `<div style="margin-bottom:6px;">Capsule can save files you attach on this device only, so you never have to add them again.</div><div style="display:flex;gap:6px;"><button type="button" class="ci-resource-btn-sm" id="ci-autocap-turn-on">Turn on</button><button type="button" class="ci-resource-btn-sm" id="ci-autocap-not-now" style="background:rgba(255,255,255,0.06);border-color:rgba(255,255,255,0.15);color:#94a3b8;">Not now</button></div>`;
            promptEl.style.display = 'block';
            promptEl.querySelector('#ci-autocap-turn-on')?.addEventListener('click', async () => {
              try {
                if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.updateSettings) {
                  await CapsuleStorage.updateSettings({ autoCaptureFiles: true });
                } else {
                  const s = (await chrome.storage.local.get('settings'))?.settings || {};
                  await chrome.storage.local.set({ settings: { ...s, autoCaptureFiles: true } });
                }
                promptEl.textContent = 'On. Applies to files you attach from now on.';
              } catch (_) {}
            });
            promptEl.querySelector('#ci-autocap-not-now')?.addEventListener('click', async () => {
              try { await chrome.storage.local.set({ ciAutoCapturePromptDismissed: true }); } catch (_) {}
              promptEl.style.display = 'none';
            });
          }
        }
      } catch (_) {}
    })();

    // Events
    overlay.querySelector('#ci-modal-close').onclick = (e) => { e.stopPropagation(); stopPdfPolling(); removeModal(); };
    overlay.querySelector('#ci-modal-cancel').onclick = (e) => { e.stopPropagation(); stopPdfPolling(); removeModal(); };
    
    // Prevent any modal mouse/keyboard event from bubbling to the host page
    overlay.addEventListener('click', e => {
      e.stopPropagation();
      if (e.target === overlay) { stopPdfPolling(); removeModal(); }
    });
    overlay.addEventListener('mousedown', e => e.stopPropagation());
    overlay.addEventListener('mouseup', e => e.stopPropagation());
    overlay.addEventListener('keydown', e => e.stopPropagation());
    overlay.addEventListener('keyup', e => e.stopPropagation());

    // Tags
    const tags = [];
    const tagInput = overlay.querySelector('#ci-cap-tags-input');
    const tagsContainer = overlay.querySelector('#ci-cap-tags');
    tagInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const v = tagInput.value.trim().toLowerCase();
        if (v && !tags.includes(v)) { tags.push(v); renderTags(); tagInput.value = ''; }
      }
    });
    function renderTags() {
      tagsContainer.innerHTML = tags.map((t, i) =>
        `<span class="ci-tag">${CapsuleUtils.sanitize(t)}<button class="ci-tag-remove" data-idx="${i}">&times;</button></span>`
      ).join('');
      tagsContainer.querySelectorAll('.ci-tag-remove').forEach(b =>
        b.addEventListener('click', () => { tags.splice(+b.dataset.idx, 1); renderTags(); })
      );
    }

    // Word count / update state on edit (UI view buffer handling)
    contentTextarea.addEventListener('input', e => {
      const val = e.target.value;
      if (isCompressedMode) {
        // Updating display/summary layer only — full raw transcript in storage remains pristine
        currentSummaryContent = val;
        currentCapture.compressedContent = val;
        currentCapture.content = val;
        charCountEl.textContent = CapsuleUtils.wordCount(val) + ' words';
      } else {
        // Editing raw preview buffer
        userEditedRaw = true;
        rawEditBuffer = val;
        if (fullRawTranscript.length <= 30000) {
          currentCapture.rawContent = val;
          currentCapture.rawTranscript = val;
        } else {
          console.log('[Capture Modal] Raw edit contained to preview buffer; preserving full underlying raw transcript in storage.');
        }
        charCountEl.textContent = CapsuleUtils.wordCount(val) + ' words';
      }
    });

    async function saveCapsuleViaBackground(capsuleData) {
      const text = capsuleData.content;
      const chunkSize = 50000; // 50K chars per chunk
      const chunks = [];
      for (let i = 0; i < text.length; i += chunkSize) {
        chunks.push(text.substring(i, i + chunkSize));
      }

      const transferId = 'tr_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9);
      
      // 1. Start transfer
      await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({
          type: 'START_CHUNKED_SAVE',
          transferId,
          totalChunks: chunks.length,
          metadata: {
            title: capsuleData.title,
            platform: capsuleData.platform,
            sourceUrl: capsuleData.sourceUrl,
            folderId: capsuleData.folderId,
            tags: capsuleData.tags,
            messageCount: capsuleData.messageCount,
            captureMethod: capsuleData.captureMethod,
            rawTranscript: capsuleData.rawTranscript || capsuleData.rawContent || '',
            attachments: capsuleData.attachments || [],
            resourcesDetected: capsuleData.resourcesDetected || [],
            includeSummary: !!capsuleData.includeSummary,
            linkFiles: !!capsuleData.linkFiles,
            resourceIds: capsuleData.resourceIds || [],
            resourcePack: capsuleData.resourcePack || '',
            resourceQuery: capsuleData.resourceQuery || ''
          }
        }, (response) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else if (response?.error) reject(new Error(response.error));
          else resolve();
        });
      });

      // 2. Send each chunk
      for (let index = 0; index < chunks.length; index++) {
        await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage({
            type: 'SAVE_CHUNK',
            transferId,
            chunkIndex: index,
            chunkData: chunks[index]
          }, (response) => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else if (response?.error) reject(new Error(response.error));
            else resolve();
          });
        });
      }

      // 3. Commit transfer
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({
          type: 'COMMIT_CHUNKED_SAVE',
          transferId
        }, (response) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else if (response?.error) reject(new Error(response.error));
          else resolve(response.savedCapsule);
        });
      });
    }

    function isContextValid() {
      return typeof chrome !== 'undefined' && typeof chrome.runtime !== 'undefined' && !!chrome.runtime.id;
    }

    async function doSave() {
      if (!isContextValid()) {
        showToast("Extension updated in the background. Please refresh this webpage to continue saving!", "warning");
        return null;
      }

      const title = overlay.querySelector('#ci-cap-title').value.trim() || 'Untitled';
      
      // If saving in compressed mode: content is the summary layer, rawTranscript is pristine full raw transcript
      // If saving in raw mode: content is full transcript (or edited buffer if <= 30k)
      let saveContent = '';
      if (isCompressedMode) {
        saveContent = (currentSummaryContent || currentCapture.content || '').trim();
      } else {
        if (userEditedRaw && fullRawTranscript.length <= 30000) {
          saveContent = rawEditBuffer.trim();
        } else {
          saveContent = fullRawTranscript.trim();
        }
      }

      if (!saveContent) { showToast('Content is required', 'error'); return null; }

      // NOTE: formatWithSystemContext header is only applied on clipboard-copy & injection,
      // NOT on save. The stored capsule content stays clean.
      let wantInclude = !!(resIncludeEl && !resIncludeEl.disabled && resIncludeEl.checked);
      let finalQuery = (resQueryEl ? resQueryEl.value.trim() : '') || conv.defaultResourceQuery || '';
      currentCapture._autoBuildFailed = false;
      let autoBuildFailed = false;
      const readyHashes = resourceItems.filter((it) => it.hash && (it.readable || it.type === 'image' || it.kind === 'image')).map((it) => it.hash);
      if (wantInclude && !builtResourcePack && readyHashes.length > 0) {
        try {
          const budget = typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.CAPSULE_LIMITS.LAYER1_TOKEN_BUDGET : 2000;
          const pack = await Promise.race([
            sendMsg({ type: 'RESOURCE_BUILD_PACK', hashes: readyHashes, query: finalQuery, tokenBudget: budget }),
            new Promise((resolve) => setTimeout(() => resolve({ error: 'TIMEOUT' }), 5000))
          ]);
          if (pack && !pack.error && pack.markdown) {
            builtResourcePack = pack.markdown;
            builtResourceTokens = pack.tokens || (typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.estimateTokens(builtResourcePack) : 0);
          } else {
            autoBuildFailed = true;
            currentCapture._autoBuildFailed = true;
          }
        } catch (_) {
          autoBuildFailed = true;
          currentCapture._autoBuildFailed = true;
        }
      }

      const capsuleData = {
        title,
        content: saveContent,
        rawContent: fullRawTranscript,
        rawTranscript: fullRawTranscript,
        platform: PLATFORM,
        sourceUrl: window.location.href,
        folderId: overlay.querySelector('#ci-cap-folder').value || 'default',
        tags,
        messageCount: currentCapture.messageCount,
        savingsPercent: currentCapture.savingsPercent || 0,
        rawTokens: currentCapture.rawTokens || 0,
        compressedTokens: currentCapture.compressedTokens || 0,
        captureMethod: 'floating-button',
        attachments: currentCapture.attachments || conv.attachments || [],
        resourcesDetected: resourceItems.map(({ name, type, size, hash, readable, parseStatus, pages }) => ({
          name,
          type,
          size,
          ...(hash ? { hash } : {}),
          readable,
          ...(type === 'pdf' && parseStatus ? { parseStatus } : {}),
          ...(type === 'pdf' && pages ? { pages } : {})
        })),
        includeSummary: wantInclude,
        linkFiles: !!(resLinkEl && !resLinkEl.disabled && resLinkEl.checked),
        resourceIds: resourceItems.filter((it) => it.hash).map((it) => it.hash),
        resourcePack: builtResourcePack || '',
        resourceQuery: finalQuery,

      };

      let savedCapsule = null;
      let cloudSaved = true;
      try {
        savedCapsule = await saveCapsuleViaBackground(capsuleData);
      } catch (err) {
        console.warn('[Capture Modal] Background chunked save failed, falling back to direct save:', err);
        cloudSaved = false;
        try {
          savedCapsule = await CapsuleStorage.saveCapsule(capsuleData);
        } catch (localErr) {
          console.error('[Capture Modal] Direct save also failed:', localErr);
          throw new Error('All storage layers failed: ' + localErr.message);
        }
      }

      if (savedCapsule && !cloudSaved) {
        showToast('Cloud sync unreachable. Saved locally instead.', 'warning');
      }

      const readyCount = resourceItems.filter((it) => it.hash && (it.readable || it.type === 'image' || it.kind === 'image')).length;
      let linkResult = { attempted: false, ok: false, linkedCount: 0, readyCount };
      if (capsuleData.linkFiles && capsuleData.resourceIds.length > 0 && savedCapsule?.id) {
        linkResult.attempted = true;
        try {
          const linkResp = await Promise.race([
            sendMsg({ type: 'RESOURCE_LINK', capsuleId: savedCapsule.id, hashes: capsuleData.resourceIds }),
            new Promise((r) => setTimeout(() => r({ error: 'TIMEOUT' }), 3000))
          ]);
          if (linkResp && linkResp.ok === true && !linkResp.error) {
            linkResult.ok = true;
            linkResult.linkedCount = capsuleData.resourceIds.length;
          }
        } catch (_) {}
      }
      currentCapture._linkResult = linkResult;
      const finalSaved = savedCapsule || capsuleData;
      if (typeof ciLog === 'function') {
        ciLog('save', {
          capsuleId: String(finalSaved.id || '').slice(0, 8),
          packLen: (capsuleData.resourcePack || '').length,
          idsCount: (capsuleData.resourceIds || []).length,
          detectedCount: (capsuleData.resourcesDetected || []).length,
          includeSummary: !!capsuleData.includeSummary,
          linkFiles: !!capsuleData.linkFiles
        });
      }
      return finalSaved;
    }

    const saveBtn = overlay.querySelector('#ci-modal-save');
    const addAnotherBtn = overlay.querySelector('#ci-add-another');

    saveBtn.addEventListener('click', async () => {
      saveBtn.textContent = '\u23F3 Saving...';
      saveBtn.disabled = true;

      try {
        const timeoutPromise = new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Save timed out (12s)')), 12000)
        );

        const saved = await Promise.race([doSave(), timeoutPromise]);
        if (saved) {
          let hudMsg = 'Capsule saved successfully!';
          const lr = currentCapture?._linkResult || { attempted: false, ok: false, linkedCount: 0, readyCount: 0 };
          const hasSummary = !!(saved.includeSummary && saved.resourcePack);
          const hasAnyRes = hasSummary || lr.attempted || lr.readyCount > 0;
          if (currentCapture?._autoBuildFailed) {
            hudMsg = 'Saved. The resource summary could not be built; use Build summary and save again.';
          } else if (hasAnyRes) {
            const parts = ['Saved.'];
            if (hasSummary) {
              const tok = (typeof CapsuleResourceTools !== 'undefined' ? CapsuleResourceTools.estimateTokens(saved.resourcePack) : 0);
              parts.push(`Resource summary included (~${tok} tokens).`);
            }
            if (lr.attempted && lr.ok && lr.linkedCount > 0) {
              parts.push(`${lr.linkedCount} file(s) linked to this capsule.`);
            } else if (lr.attempted && !lr.ok) {
              parts.push('Could not link files to this capsule.');
            } else if (!saved.linkFiles && lr.readyCount > 0) {
              parts.push(`${lr.readyCount} file(s) are on this device but not linked to this capsule.`);
            }
            hudMsg = parts.join(' ');
          } else if (!saved.includeSummary && (!saved.resourcesDetected || saved.resourcesDetected.length === 0)) {
            hudMsg = 'Saved without resources';
          }
          showSaveSuccessToast(saved, hudMsg);
          stopPdfPolling();
          removeModal();
        } else {
          saveBtn.textContent = 'Save Capsule';
          saveBtn.disabled = false;
        }
      } catch (err) {
        console.error('[Capture Modal] Save failed or timed out:', err);
        showToast(err.message || 'Save failed', 'error');
        saveBtn.textContent = 'Save Capsule';
        saveBtn.disabled = false;
      }
    });

    addAnotherBtn.addEventListener('click', async () => {
      addAnotherBtn.textContent = '\u23F3 Saving...';
      addAnotherBtn.disabled = true;

      try {
        const timeoutPromise = new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Save timed out (12s)')), 12000)
        );

        const saved = await Promise.race([doSave(), timeoutPromise]);
        if (saved) {
          showSaveSuccessToast(saved);
          saveBtn.textContent = 'Save Capsule';
          saveBtn.disabled = false;
          overlay.querySelector('#ci-cap-title').value = '';
          overlay.querySelector('#ci-cap-content').value = '';
          document.getElementById('ci-charcount').textContent = '0 words';
        }
      } catch (err) {
        console.error('[Capture Modal] Add another save failed:', err);
        showToast(err.message || 'Save failed', 'error');
      } finally {
        addAnotherBtn.textContent = '+ Add Another';
        addAnotherBtn.disabled = false;
      }
    });
  }

  async function loadFolders() {
    const select = document.querySelector('#ci-cap-folder');
    if (!select) return;

    let folders = [];
    try {
      await CapsuleAPI.configure();
      const result = await CapsuleAPI.getFolders();
      folders = result || [];
    } catch {
      folders = await CapsuleStorage.getFolders();
    }

    select.innerHTML = '<option value="default">General</option>' +
      folders.map(f => `<option value="${f.id}">${CapsuleUtils.sanitize(f.name)}</option>`).join('');
  }

  function removeModal() {
    document.getElementById('ci-capture-modal')?.remove();
  }

  // ============================================================
  // TOAST & HUD NOTIFICATIONS
  // ============================================================
  function showSaveSuccessToast(capsule, message = 'Capsule saved successfully!') {
    document.querySelectorAll('.ci-toast').forEach(t => t.remove());

    const hasPack = !!(capsule?.resourcePack && String(capsule.resourcePack).trim());
    const copyBtnsHtml = hasPack
      ? `<button class="ci-toast-hud-btn ci-toast-copy-btn" id="ci-hud-copy-ctx">Copy context</button><button class="ci-toast-hud-btn ci-toast-copy-btn" id="ci-hud-copy-both">Copy + resources</button>`
      : `<button class="ci-toast-hud-btn ci-toast-copy-btn" id="ci-hud-copy-btn">📋 Copy to Clipboard</button>`;
    const toast = document.createElement('div');
    toast.className = 'ci-toast ci-toast-success ci-toast-hud';
    toast.innerHTML = `
      <div class="ci-toast-hud-header">
        <span class="ci-toast-hud-icon">\u2705</span>
        <span class="ci-toast-hud-message">${CapsuleUtils.sanitize(message)}</span>
      </div>
      <div class="ci-toast-hud-actions">
        ${copyBtnsHtml}
        <button class="ci-toast-hud-btn ci-toast-delete-btn" id="ci-hud-delete-btn">
          🗑 Delete Now
        </button>
      </div>
    `;

    document.body.appendChild(toast);

    let dismissTimeout;
    const deleteBtn = toast.querySelector('#ci-hud-delete-btn');

    const closeToast = () => {
      clearTimeout(dismissTimeout);
      toast.classList.add('ci-toast-exit');
      setTimeout(() => toast.remove(), 300);
    };

    const doHudCopy = async (includeResources) => {
      try {
        const copyText = CapsuleUtils.formatCapsuleForClipboard
          ? CapsuleUtils.formatCapsuleForClipboard(capsule, { includeResources })
          : CapsuleUtils.formatWithSystemContext(capsule.content);
        await navigator.clipboard.writeText(copyText);
        if (typeof ciLog === 'function') {
          ciLog('inject', {
            path: 'hud-copy',
            capsuleId: String(capsule.id || '').slice(0, 8),
            includeSummary: !!includeResources,
            packLen: (capsule.resourcePack || '').length,
            idsCount: (capsule.resourceIds || []).length,
            detectedCount: (capsule.resourcesDetected || []).length,
            composeUsed: typeof CapsuleResourceTools !== 'undefined',
            bannerShown: false,
            reason: 'clipboard-copy-no-banner'
          });
        }
        const msg = hasPack && CapsuleUtils.getCopyToastText
          ? CapsuleUtils.getCopyToastText(includeResources ? 'both' : 'context', capsule, false)
          : 'Copied to clipboard!';
        showToast(msg, 'success');
      } catch (err) {
        showToast('Failed to copy to clipboard', 'error');
      }
      closeToast();
    };

    toast.querySelector('#ci-hud-copy-btn')?.addEventListener('click', (e) => { e.stopPropagation(); doHudCopy(false); });
    toast.querySelector('#ci-hud-copy-ctx')?.addEventListener('click', (e) => { e.stopPropagation(); doHudCopy(false); });
    toast.querySelector('#ci-hud-copy-both')?.addEventListener('click', (e) => { e.stopPropagation(); doHudCopy(true); });

    deleteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        try {
          await CapsuleAPI.configure();
          await CapsuleAPI.deleteCapsule(capsule.id);
        } catch (apiErr) {
          console.log('[HUD] API delete failed, trying storage:', apiErr);
        }
        await CapsuleStorage.deleteCapsule(capsule.id);
        showToast('Capsule deleted!', 'success');
      } catch (err) {
        showToast('Failed to delete', 'error');
      }
      closeToast();
    });

    dismissTimeout = setTimeout(closeToast, 6000);

    // Trigger feedback prompt check after successful capture save
    if (typeof checkAndShowFeedbackCard === 'function') {
      checkAndShowFeedbackCard();
    }
  }

  function showToast(message, type = 'info') {
    document.querySelectorAll('.ci-toast').forEach(t => t.remove());
    const toast = document.createElement('div');
    toast.className = `ci-toast ci-toast-${type}`;
    const icons = { success: '\u2705', error: '\u274C', info: '\u2139\uFE0F' };
    toast.innerHTML = `<span>${icons[type] || '\u2139\uFE0F'}</span><span>${CapsuleUtils.sanitize(message)}</span>`;
    document.body.appendChild(toast);
    setTimeout(() => { toast.classList.add('ci-toast-exit'); setTimeout(() => toast.remove(), 300); }, 3000);
  }

  // ============================================================
  // LIMIT REACHED MODAL (Mailto Pro Lead Capture - Part 7)
  // ============================================================
  function showLimitReachedModal(limitCount = 20) {
    document.querySelector('.capsule-limit-overlay')?.remove();

    const supportEmail = 'capsuleinfinity.support@gmail.com';

    const modalHtml = `
      <div class="capsule-limit-overlay">
        <div class="capsule-limit-card">
          <h3>⚡ Monthly AI Quota Reached</h3>
          <p>You've used all ${limitCount} free AI capsules this month. This capsule was saved using the local fast engine instead.</p>
          <div class="capsule-pricing-options">
            <button id="upgrade-pro-email" class="btn-pro">⚡ Request Pro Access ($2)</button>
          </div>
          <button id="close-limit-modal" class="btn-dismiss">Continue Free</button>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML("beforeend", modalHtml);

    const upgradeBtn = document.getElementById("upgrade-pro-email");
    const closeBtn = document.getElementById("close-limit-modal");

    if (upgradeBtn) {
      upgradeBtn.onclick = async () => {
        let user = null;
        try {
          if (typeof SupabaseClient !== 'undefined') {
            user = await SupabaseClient.getUser();
          }
        } catch (e) {}

        const recipient = supportEmail;
        const subject = "Capsule Infinity Pro Upgrade ($2)";
        const body = 
          `Hi,\n\nI've reached my monthly free limit and would like to activate Pro for $2.\n\n` +
          `User ID: ${user?.id || "N/A"}\nAccount Email: ${user?.email || "N/A"}\n\n` +
          `Please let me know how to pay and get this activated.`;

        if (typeof CapsuleUtils !== 'undefined' && CapsuleUtils.openGmailCompose) {
          CapsuleUtils.openGmailCompose(recipient, subject, body);
        } else {
          const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipient)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
          window.open(gmailUrl, "_blank");
        }
      };
    }

    if (closeBtn) {
      closeBtn.onclick = () => {
        document.querySelector(".capsule-limit-overlay")?.remove();
      };
    }
  }

  // ============================================================
  // LOGGED OUT NUDGE BANNER (Part 6)
  // ============================================================
  async function showLoggedOutBanner() {
    const today = new Date().toISOString().split('T')[0];
    const storage = await chrome.storage.local.get(['bannerResetDate', 'shownBannersToday']);
    if (storage.bannerResetDate === today && storage.shownBannersToday?.['logged-out-nudge']) {
      return;
    }
    showContextualBanner({
      id: 'logged-out-nudge',
      type: 'logged-out',
      icon: '🔒',
      text: 'Saved with the free local compressor. Sign in for AI-powered capsules — richer context, fewer tokens.',
      actionText: 'Sign in',
      onAction: () => {
        chrome.runtime.sendMessage({ type: 'TRIGGER_GOOGLE_AUTH' });
      },
      onDismiss: async () => {
        const cur = await chrome.storage.local.get(['bannerResetDate', 'shownBannersToday']);
        const shown = (cur.bannerResetDate === today && cur.shownBannersToday) ? { ...cur.shownBannersToday } : {};
        shown['logged-out-nudge'] = true;
        await chrome.storage.local.set({ bannerResetDate: today, shownBannersToday: shown });
      },
      persistent: true
    });
  }

  // ============================================================
  // CONTEXTUAL BANNER COMPONENT (Part 4 & Part 11)
  // Signal-driven, prioritized, dismissible, daily reset
  // ============================================================
  let activeBannerEl = null;
  let bannerAutoDismissTimer = null;
  let sessionBannerDismissed = false;

  async function checkAndShowContextualBanner(forceCheck = false) {
    try {
      // Single source of truth: Do not show if a banner is already mounted or dismissed this session
      if (activeBannerEl || document.querySelector('.ci-banner')) return;
      if (sessionBannerDismissed && !forceCheck) return;

      const today = new Date().toISOString().split('T')[0];
      const storage = await chrome.storage.local.get(['bannerResetDate', 'shownBannersToday']);

      let resetDate = storage.bannerResetDate;
      let shownBanners = storage.shownBannersToday || {};

      // Reset daily flags
      if (resetDate !== today) {
        resetDate = today;
        shownBanners = {};
        await chrome.storage.local.set({ bannerResetDate: today, shownBannersToday: {} });
      }

      // Priority 1: Rate-limit language detected on page
      const pageText = document.body?.innerText || '';
      const rateLimitPattern = /you've reached your|message limit|try again later|upgrade to continue|rate limit|hourly limit|too many requests/i;
      if (rateLimitPattern.test(pageText) && !shownBanners['trigger1']) {
        shownBanners['trigger1'] = true;
        await chrome.storage.local.set({ shownBannersToday: shownBanners });
        showContextualBanner({
          id: 'trigger1',
          type: 'trigger-1',
          icon: '⚡',
          text: "Hit a limit? Your context is already saved — pick it up in Claude, Gemini, or Perplexity without losing anything.",
          actionText: 'Open Picker',
          onAction: () => {
            const wrapper = document.getElementById(DIALOGUE_BTN_ID);
            const menu = wrapper?.querySelector('#ci-dialogue-menu');
            if (menu) {
              loadCapsuleMenu();
              menu.classList.add('open');
            } else {
              chrome.runtime.sendMessage({ type: 'OPEN_SIDEBAR' });
            }
          },
          persistent: true
        });
        return;
      }

      // Priority 2: Long session (>20 messages)
      const currentMessagesCount = (document.querySelectorAll('[data-message-author-role], [data-testid^="conversation-turn"], article, [aria-label="Conversation"] [role="region"], [class*="message"], .ds-message, [role="log"] > div').length);
      if (currentMessagesCount >= 20 && !shownBanners['trigger2']) {
        shownBanners['trigger2'] = true;
        await chrome.storage.local.set({ shownBannersToday: shownBanners });
        showContextualBanner({
          id: 'trigger2',
          type: 'trigger-2',
          icon: '⏳',
          text: "This chat's getting long — capture it now so you don't lose the thread.",
          actionText: 'Capture Now',
          onAction: () => handleCapture(),
          autoDismissMs: 8000
        });
        return;
      }

      // Priority 3: Saved context available on new chat
      const allCapsules = await CapsuleStorage.getAllCapsules();
      const isNewChat = currentMessagesCount <= 2;
      if (isNewChat && allCapsules.length > 0 && !shownBanners['trigger3']) {
        shownBanners['trigger3'] = true;
        await chrome.storage.local.set({ shownBannersToday: shownBanners });
        showContextualBanner({
          id: 'trigger3',
          type: 'trigger-3',
          icon: null,
          text: "You have saved context from earlier — want to bring it into this chat?",
          actionText: 'Bring in Context',
          onAction: () => {
            const wrapper = document.getElementById(DIALOGUE_BTN_ID);
            const menu = wrapper?.querySelector('#ci-dialogue-menu');
            if (menu) {
              loadCapsuleMenu();
              menu.classList.add('open');
            }
          },
          autoDismissMs: 8000
        });
        return;
      }

      // Priority 4: Daily idle prompt (only once per day on initial load)
      if (!shownBanners['trigger4']) {
        shownBanners['trigger4'] = true;
        await chrome.storage.local.set({ shownBannersToday: shownBanners });
        showContextualBanner({
          id: 'trigger4',
          type: 'trigger-4',
          icon: '✨',
          text: "Capsule is on — it's quietly saving context as you go.",
          autoDismissMs: 8000
        });
      }
    } catch (err) {
      console.warn('[Contextual Banner Check Error]:', err);
    }
  }

  function showContextualBanner(config) {
    if (bannerAutoDismissTimer) {
      clearTimeout(bannerAutoDismissTimer);
      bannerAutoDismissTimer = null;
    }

    if (activeBannerEl) {
      activeBannerEl.remove();
      activeBannerEl = null;
    }

    let wrapper = document.querySelector('.ci-banner-wrapper');
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.className = 'ci-banner-wrapper';
      document.body.appendChild(wrapper);
    }

    const banner = document.createElement('div');
    banner.className = `ci-banner ci-banner-${config.type || 'trigger-4'}`;
    
    let actionsHtml = '';
    if (config.actionText) {
      actionsHtml += `<button class="ci-banner-btn" id="ci-banner-act-btn">${CapsuleUtils.sanitize(config.actionText)}</button>`;
    }
    actionsHtml += `<button class="ci-banner-dismiss" id="ci-banner-dis-btn" aria-label="Dismiss banner">&times;</button>`;

    banner.innerHTML = `
      <span class="ci-banner-icon"></span>
      <span class="ci-banner-text">${CapsuleUtils.sanitize(config.text)}</span>
      <div class="ci-banner-actions">${actionsHtml}</div>
    `;

    const iconEl = banner.querySelector('.ci-banner-icon');
    if (config.icon) {
      iconEl.textContent = config.icon;
    } else {
      const bannerImg = document.createElement('img');
      bannerImg.src = chrome.runtime.getURL('assets/logo-64.png');
      bannerImg.alt = 'Capsule Infinity';
      bannerImg.onerror = () => {
        iconEl.textContent = String.fromCodePoint(128138);
      };
      iconEl.appendChild(bannerImg);
    }

    wrapper.appendChild(banner);
    activeBannerEl = banner;

    // Entrance animation
    requestAnimationFrame(() => {
      banner.classList.add('ci-banner-visible');
    });

    const dismiss = () => {
      if (bannerAutoDismissTimer) {
        clearTimeout(bannerAutoDismissTimer);
        bannerAutoDismissTimer = null;
      }
      sessionBannerDismissed = true;
      if (typeof config.onDismiss === 'function') {
        config.onDismiss();
      }
      banner.classList.remove('ci-banner-visible');
      banner.classList.add('ci-banner-exiting');
      setTimeout(() => {
        banner.remove();
        if (activeBannerEl === banner) activeBannerEl = null;
      }, 220);
    };

    const actionBtn = banner.querySelector('#ci-banner-act-btn');
    const dismissBtn = banner.querySelector('#ci-banner-dis-btn');

    if (actionBtn) {
      actionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        actionBtn.style.transform = 'scale(0.95)';
        setTimeout(() => {
          if (config.onAction) config.onAction();
          dismiss();
        }, 100);
      });
    }

    if (dismissBtn) {
      dismissBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        dismiss();
      });
    }

    if (config.autoDismissMs && !config.persistent) {
      bannerAutoDismissTimer = setTimeout(() => {
        if (document.body.contains(banner)) dismiss();
      }, config.autoDismissMs);
    }
  }

  // ============================================================
  // LIGHTWEIGHT 1–5 STAR FEEDBACK CARD (Part 8 & Part 20)
  // Triggered once after 3rd AI capture, with single conditional follow-up for 1-2 stars
  // ============================================================
  async function checkAndShowFeedbackCard() {
    try {
      const storage = await chrome.storage.local.get([
        'aiCaptureCount',
        'feedbackPrompted',
        'firstRating',
        'firstRatingDate',
        'firstRatingCaptureCount',
        'feedbackFollowUpPrompted'
      ]);
      const currentCount = (storage.aiCaptureCount || 0) + 1;
      await chrome.storage.local.set({ aiCaptureCount: currentCount });

      // Trigger 1: Capsule #3 (One-time only)
      if (currentCount >= 3 && !storage.feedbackPrompted) {
        setTimeout(() => showFeedbackCard(false), 1200);
        return;
      }

      // Trigger 2: Conditional follow-up if initial rating was 1 or 2 stars (Part 20)
      // Fires after 15 more captures (capture #18+) OR after 14 days, whichever comes first
      const isLowRating = storage.firstRating === 1 || storage.firstRating === 2;
      if (isLowRating && !storage.feedbackFollowUpPrompted) {
        const capturesSince = currentCount - (storage.firstRatingCaptureCount || 3);
        const daysSince = (Date.now() - (storage.firstRatingDate || 0)) / (1000 * 60 * 60 * 24);

        if (capturesSince >= 15 || daysSince >= 14) {
          setTimeout(() => showFeedbackCard(true), 1200);
        }
      }
    } catch (e) {
      console.warn('[Feedback Check Error]:', e);
    }
  }

  function showFeedbackCard(isFollowUp = false) {
    document.querySelector('.ci-feedback-overlay')?.remove();

    const title = isFollowUp ? '⭐ Quick Check-in' : '⭐ Rate Your AI Capsules';
    const subtitle = isFollowUp
      ? "Last time wasn't great — has it gotten better?"
      : 'How well did the AI backend compress your conversation?';

    const overlay = document.createElement('div');
    overlay.className = 'ci-feedback-overlay';
    overlay.innerHTML = `
      <div class="ci-feedback-card">
        <h3>${title}</h3>
        <p>${subtitle}</p>
        <div class="ci-star-rating" id="ci-star-rating">
          <span class="ci-star" data-val="1">★</span>
          <span class="ci-star" data-val="2">★</span>
          <span class="ci-star" data-val="3">★</span>
          <span class="ci-star" data-val="4">★</span>
          <span class="ci-star" data-val="5">★</span>
        </div>
        <textarea class="ci-feedback-textarea" id="ci-feedback-reason" placeholder="What could be improved? (optional)"></textarea>
        <div class="ci-feedback-actions">
          <button class="ci-btn-skip-feedback" id="ci-feedback-skip">Skip</button>
          <button class="ci-btn-submit-feedback" id="ci-feedback-submit">Submit</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    let selectedRating = 0;
    const stars = overlay.querySelectorAll('.ci-star');

    stars.forEach(s => {
      s.addEventListener('mouseover', () => {
        const val = parseInt(s.dataset.val);
        stars.forEach(st => {
          st.classList.toggle('hovered', parseInt(st.dataset.val) <= val);
        });
      });

      s.addEventListener('mouseout', () => {
        stars.forEach(st => st.classList.remove('hovered'));
      });

      s.addEventListener('click', () => {
        selectedRating = parseInt(s.dataset.val);
        stars.forEach(st => {
          st.classList.toggle('active', parseInt(st.dataset.val) <= selectedRating);
        });
      });
    });

    const closeFeedback = async () => {
      if (isFollowUp) {
        await chrome.storage.local.set({ feedbackFollowUpPrompted: true });
      } else {
        await chrome.storage.local.set({ feedbackPrompted: true });
      }
      overlay.remove();
    };

    overlay.querySelector('#ci-feedback-skip').onclick = () => closeFeedback();

    overlay.querySelector('#ci-feedback-submit').onclick = async () => {
      const reason = overlay.querySelector('#ci-feedback-reason').value.trim();
      if (selectedRating === 0) {
        showToast('Please select a star rating', 'info');
        return;
      }

      try {
        chrome.runtime.sendMessage({
          type: 'SUBMIT_FEEDBACK',
          rating: selectedRating,
          reason: reason || null,
          followUp: !!isFollowUp
        });
        showToast('Thank you for your feedback!', 'success');

        if (!isFollowUp) {
          const storage = await chrome.storage.local.get(['aiCaptureCount']);
          await chrome.storage.local.set({
            feedbackPrompted: true,
            firstRating: selectedRating,
            firstRatingDate: Date.now(),
            firstRatingCaptureCount: storage.aiCaptureCount || 3
          });
        } else {
          await chrome.storage.local.set({ feedbackFollowUpPrompted: true });
        }
      } catch (err) {
        console.warn('[Feedback Submission Error]:', err);
      }

      overlay.remove();
    };
  }

  // ============================================================
  // MUTATION OBSERVER - ENSURES BUTTONS ALWAYS APPEAR
  // This is the KEY fix: watches for DOM changes and re-injects
  // ============================================================
  function startObservers() {
    // Observer 1: Watch for the dialogue box to appear
    dialogueObserver = new MutationObserver(() => {
      if (injectAttempts < MAX_INJECT_ATTEMPTS) {
        injectAttempts++;
        setupInputDragDrop();
        // If we found it, stop retrying (but keep watching for SPA navigations)
        if (findDialogueBox()) injectAttempts = 0;
      }
    });
    dialogueObserver.observe(document.body, { childList: true, subtree: true });

    // Observer 2: Watch for SPA navigations (URL changes)
    let lastUrl = location.href;
    const urlObserver = new MutationObserver(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        injectAttempts = 0;
        setTimeout(() => {
          setupInputDragDrop();
        }, 500);
      }
    });
    urlObserver.observe(document.body, { childList: true, subtree: true });

    // Observer 3: Periodic check for floating button & drag drop
    setInterval(() => {
      if (!document.getElementById(FLOATING_ID)) injectFloatingButton();
      setupInputDragDrop();
    }, 4000);
  }

  // ============================================================
  // LISTEN FOR MESSAGES
  // ============================================================
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'CONTEXT_CAPTURE') {
      if (message.selectionText) {
        showCaptureModal({ title: 'Selected Text', content: message.selectionText, messageCount: 1, platform: PLATFORM });
      } else handleCapture();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'INJECT_CAPSULE') {
      (async () => {
        try {
          const res = await injectCapsuleById(message.capsuleId, {
            sourcePath: message.sourcePath || 'message-inject',
            mode: message.mode
          });
          sendResponse({
            ok: !!(res && res.ok),
            ...(res?.method ? { method: res.method } : {}),
            ...(res?.reason ? { reason: res.reason } : {})
          });
        } catch (err) {
          sendResponse({ ok: false, reason: String(err?.message || 'inject-exception').slice(0, 80) });
        }
      })();
      return true;
    }
  });

  // ============================================================
  // INIT - Run immediately, then observe
  // ============================================================
  function init() {
    // Purge any stale or non-AI entries from captureCache
    try {
      chrome.storage.local.get(['captureCache'], (res) => {
        const cache = res?.captureCache || {};
        let changed = false;
        const clean = {};
        for (const [k, v] of Object.entries(cache)) {
          if (v && v.servedBy) {
            clean[k] = v;
          } else {
            changed = true;
          }
        }
        if (changed) chrome.storage.local.set({ captureCache: clean });
      });
    } catch (e) {}

    // Inject floating button immediately
    injectFloatingButton();

    // Check contextual banner after DOM render
    setTimeout(() => {
      checkAndShowContextualBanner();
    }, 1500);

    // One-time What's new card on supported AI chat pages (2.5s delay)
    setTimeout(() => {
      checkAndShowWhatsNewCard();
    }, 2500);

    // If dialogue not found yet, start retrying to bind drag & drop
    if (!findDialogueBox()) {
      let retryCount = 0;
      const retryInterval = setInterval(() => {
        retryCount++;
        if (findDialogueBox() || retryCount > 25) {
          clearInterval(retryInterval);
          setupInputDragDrop();
        }
      }, 300);
    } else {
      setupInputDragDrop();
    }

    // Start MutationObservers for long-term reliability
    startObservers();
  }

  async function checkAndShowWhatsNewCard() {
    try {
      if (typeof CapsuleUtils === 'undefined' || typeof CapsuleUtils.shouldShowWhatsNew !== 'function') return;
      if (!['chatgpt', 'claude', 'gemini', 'deepseek'].includes(PLATFORM)) return;
      if (document.getElementById('ci-capture-modal') || document.getElementById('ci-whats-new-card')) return;
      const box = findDialogueBox();
      if (box && readComposerTextLength(box) > 0) return;

      const shouldShow = await CapsuleUtils.shouldShowWhatsNew();
      if (!shouldShow) return;
      if (document.getElementById('ci-capture-modal') || document.getElementById('ci-whats-new-card')) return;
      const liveBox = findDialogueBox();
      if (liveBox && readComposerTextLength(liveBox) > 0) return;

      const content = CapsuleUtils.WHATS_NEW_CONTENT;
      const card = document.createElement('div');
      card.id = 'ci-whats-new-card';
      card.className = 'ci-whats-new-card';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', content.title);
      card.style.cssText = 'position:fixed;right:20px;bottom:84px;width:330px;max-width:calc(100vw - 32px);z-index:2147483640;background:#111322;color:#e2e8f0;border:1px solid rgba(129,140,248,0.4);border-radius:12px;padding:14px 16px;box-shadow:0 14px 36px rgba(0,0,0,0.45);font-family:Inter,system-ui,-apple-system,sans-serif;font-size:12px;line-height:1.45;';
      const bulletsHtml = content.bullets.map((b) => `<li style="margin-bottom:6px;">${CapsuleUtils.sanitize(b)}</li>`).join('');
      card.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <strong style="font-size:13px;color:#f8fafc;">${CapsuleUtils.sanitize(content.title)}</strong>
          <button type="button" id="ci-wn-close" aria-label="Close" style="background:none;border:none;color:#94a3b8;font-size:17px;line-height:1;cursor:pointer;padding:0 2px;">&times;</button>
        </div>
        <ul style="margin:0 0 8px 16px;padding:0;color:#cbd5e1;">${bulletsHtml}</ul>
        <div style="font-size:11px;color:#94a3b8;margin-bottom:12px;">${CapsuleUtils.sanitize(content.footnote)}</div>
        <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">
          <button type="button" id="ci-wn-open" style="padding:6px 10px;border-radius:7px;border:1px solid rgba(129,140,248,0.4);background:rgba(99,102,241,0.14);color:#c7d2fe;font-size:11.5px;font-weight:600;cursor:pointer;">Open Capsule Infinity</button>
          <button type="button" id="ci-wn-gotit" style="padding:6px 12px;border-radius:7px;border:none;background:#6366f1;color:#fff;font-size:11.5px;font-weight:600;cursor:pointer;">Got it</button>
        </div>
      `;

      const removeCard = () => {
        document.removeEventListener('keydown', onEsc, true);
        card.remove();
      };
      const dismissAndSave = async () => {
        removeCard();
        await CapsuleUtils.markWhatsNewSeen();
      };
      const onEsc = (e) => {
        if (e.key === 'Escape') dismissAndSave();
      };
      card.querySelector('#ci-wn-close')?.addEventListener('click', (e) => { e.stopPropagation(); dismissAndSave(); });
      card.querySelector('#ci-wn-gotit')?.addEventListener('click', (e) => { e.stopPropagation(); dismissAndSave(); });
      card.querySelector('#ci-wn-open')?.addEventListener('click', (e) => {
        e.stopPropagation();
        dismissAndSave();
        try { chrome.runtime.sendMessage({ type: 'OPEN_SIDEBAR' }); } catch (_) {}
      });
      document.addEventListener('keydown', onEsc, true);
      document.body.appendChild(card);

      try {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && changes.lastSeenWhatsNewId?.newValue === CapsuleUtils.WHATS_NEW_ID) {
            removeCard();
          }
        });
      } catch (_) {}
    } catch (_) {}
  }

  // Run at document_start (before DOM ready) or document_idle
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Expose for sidebar/other scripts
  window.__capsuleInfinityPlatform = PLATFORM;
  window.__capsuleInfinityInject = (id, opts) => injectCapsuleById(id, opts);
  window.__capsuleInfinityHelpers = {
    findDialogueBox,
    extractCurrentVisibleMessages
  };
})();