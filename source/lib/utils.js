// ============================================
// Capsule Infinity - Utilities
// ============================================

let _ciDebugEnabled = false;
let _ciDebugInitialized = false;
function initCiDebugFlag() {
  if (_ciDebugInitialized) return;
  _ciDebugInitialized = true;
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get('ciDebug', (res) => {
        _ciDebugEnabled = res?.ciDebug === true;
      });
      chrome.storage.onChanged?.addListener((changes, area) => {
        if (area === 'local' && changes.ciDebug) {
          _ciDebugEnabled = changes.ciDebug.newValue === true;
        }
      });
    }
  } catch (_) {}
}
initCiDebugFlag();

function ciLog(tag, objOrFn) {
  if (!_ciDebugEnabled) return;
  try {
    const payload = typeof objOrFn === 'function' ? objOrFn() : objOrFn;
    console.log(`[CI-RES] ${tag}`, payload);
  } catch (_) {}
}

const CapsuleUtils = {
  ciLog,
  platformInfo: {
    chatgpt:{name:'ChatGPT',color:'#10a37f',icon:'\u{1F7E2}'},claude:{name:'Claude',color:'#d97706',icon:'\u{1F7E0}'},gemini:{name:'Gemini',color:'#4285f4',icon:'\u{1F535}'},deepseek:{name:'DeepSeek',color:'#4f6df5',icon:'\u{1F7E3}'},gmail:{name:'Gmail',color:'#ea4335',icon:'\u{1F4E7}'},copilot:{name:'Copilot',color:'#00bcf2',icon:'\u{1F537}'},perplexity:{name:'Perplexity',color:'#20b2aa',icon:'\u{1F52E}'},poe:{name:'Poe',color:'#6c5ce7',icon:'\u{1F4AC}'},phind:{name:'Phind',color:'#45a29e',icon:'\u{1F50D}'},you:{name:'You.com',color:'#7c3aed',icon:'\u{1F3AF}'},kagi:{name:'Kagi',color:'#ffb703',icon:'\u26A1'},manual:{name:'Manual',color:'#6366f1',icon:'\u270F\uFE0F'},unknown:{name:'Other',color:'#6b7280',icon:'\u2753'}
  },
  getPlatformInfo(p) { return this.platformInfo[p] || this.platformInfo.unknown; },
  timeAgo(ts) { const s=Math.floor((Date.now()-ts)/1000); if(s<60)return'just now';if(s<3600)return Math.floor(s/60)+'m ago';if(s<86400)return Math.floor(s/3600)+'h ago';if(s<604800)return Math.floor(s/86400)+'d ago';return new Date(ts).toLocaleDateString(); },
  formatDate(ts) { return new Date(ts).toLocaleString(); },
  truncate(t, m=200) { return !t?'':t.length>m?t.substring(0,m)+'...':t; },
  wordCount(t) { return !t?0:t.split(/\s+/).filter(Boolean).length; },
  formatWithSystemContext(content) {
    if (!content) return '';
    const header = `======================================================================\n[CAPSULE INFINITY SYSTEM CONTEXT]\nThe text below is an exported snapshot of a historical AI conversation. \nThe user is pasting this to provide you with the exact context of what \nhas been accomplished so far. Review this history to understand the \nprevious logic, troubleshooting steps, and outcomes before responding \nto the user's latest prompt.\n======================================================================\n\n`;
    if (content.includes('[CAPSULE INFINITY SYSTEM CONTEXT]')) return content;
    return header + content;
  },
  formatCapsuleForClipboard(c, opts) {
    if (!c) return '';
    const hasExplicit = opts && typeof opts.includeResources === 'boolean';
    const includeSummary = hasExplicit ? opts.includeResources : !!c.includeSummary;
    if (!includeSummary) return this.formatWithSystemContext(c.content || '');
    const body = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.composeInjectionText)
      ? CapsuleResourceTools.composeInjectionText({
          content: c.content || '',
          includeSummary: true,
          resourcePack: c.resourcePack,
          resourceDigest: c.resourceSummary?.text,
          resourcesDetected: c.resourcesDetected
        })
      : (c.content || '');
    return this.formatWithSystemContext(body);
  },
  _lastCopyModeWasStored: false,
  getCopyToastText(mode, capsule, fromStored = false) {
    const pack = (capsule && typeof capsule.resourcePack === 'string') ? capsule.resourcePack.trim() : '';
    if (!pack) return 'Copied to clipboard!';
    const tok = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.estimateTokens)
      ? CapsuleResourceTools.estimateTokens(pack)
      : Math.ceil(pack.length / 4);
    if (mode === 'both') {
      return fromStored
        ? `Copied context + resources (~${tok} tokens). Change this in Settings.`
        : `Copied context + resources (~${tok} tokens).`;
    }
    return fromStored ? 'Copied context only. Change this in Settings.' : 'Copied context only.';
  },
  async chooseCopyMode(anchorEl, capsule) {
    this._lastCopyModeWasStored = false;
    const pack = (capsule && typeof capsule.resourcePack === 'string') ? capsule.resourcePack.trim() : '';
    if (!pack) return 'context';
    let storedMode = 'ask';
    try {
      const settings = (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getSettings)
        ? await CapsuleStorage.getSettings()
        : ((await chrome.storage.local.get('settings'))?.settings || {});
      if (settings.resourceCopyMode === 'context' || settings.resourceCopyMode === 'both') {
        storedMode = settings.resourceCopyMode;
      }
    } catch (_) {}
    if (storedMode === 'context' || storedMode === 'both') {
      this._lastCopyModeWasStored = true;
      return storedMode;
    }
    if (typeof document === 'undefined') return 'context';
    document.querySelectorAll('.ci-copy-chooser-popover').forEach((el) => el.remove());

    const tok = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.estimateTokens)
      ? CapsuleResourceTools.estimateTokens(pack)
      : Math.ceil(pack.length / 4);

    return new Promise((resolve) => {
      const isLight = typeof window !== 'undefined'
        && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
        && document.documentElement && !document.documentElement.classList.contains('dark')
        && (!document.body || getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)');
      const bg = isLight ? '#ffffff' : '#1a1a2e';
      const fg = isLight ? '#0f172a' : '#e2e8f0';
      const muted = isLight ? '#475569' : '#94a3b8';
      const border = isLight ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.14)';
      const btnBg = isLight ? '#f1f5f9' : 'rgba(255,255,255,0.07)';

      const pop = document.createElement('div');
      pop.className = 'ci-copy-chooser-popover';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Choose what to copy');
      pop.style.cssText = `position:fixed;z-index:2147483647;width:236px;background:${bg};color:${fg};border:1px solid ${border};border-radius:10px;padding:10px;box-shadow:0 12px 32px rgba(0,0,0,0.45);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:12px;box-sizing:border-box;`;

      const rect = anchorEl?.getBoundingClientRect ? anchorEl.getBoundingClientRect() : { left: window.innerWidth / 2 - 118, bottom: window.innerHeight / 2, top: window.innerHeight / 2 };
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 244));
      const preferBelow = rect.bottom + 145 < window.innerHeight;
      const top = preferBelow ? Math.min(window.innerHeight - 145, rect.bottom + 6) : Math.max(8, rect.top - 138);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;

      pop.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <span style="font-weight:600;font-size:12px;">Include resources?</span>
          <button type="button" class="ci-cc-close" aria-label="Close" style="background:none;border:none;color:${muted};cursor:pointer;font-size:15px;line-height:1;padding:0 2px;">&times;</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          <button type="button" class="ci-cc-btn" data-choice="context" style="width:100%;text-align:left;padding:7px 9px;border-radius:7px;border:1px solid ${border};background:${btnBg};color:${fg};font-size:12px;font-weight:500;cursor:pointer;">Context only</button>
          <button type="button" class="ci-cc-btn" data-choice="both" style="width:100%;text-align:left;padding:7px 9px;border-radius:7px;border:none;background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#ffffff;font-size:12px;font-weight:600;cursor:pointer;">Context + resources (~${tok} tokens)</button>
        </div>
        <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:11px;color:${muted};cursor:pointer;user-select:none;">
          <input type="checkbox" class="ci-cc-remember" style="margin:0;" /> Remember my choice
        </label>
      `;

      let settled = false;
      const cleanup = () => {
        document.removeEventListener('mousedown', onOutside, true);
        document.removeEventListener('keydown', onKey, true);
        pop.remove();
      };
      const finish = (choice) => {
        if (settled) return;
        settled = true;
        const remember = !!pop.querySelector('.ci-cc-remember')?.checked;
        cleanup();
        if (choice && remember && typeof CapsuleStorage !== 'undefined' && CapsuleStorage.updateSettings) {
          CapsuleStorage.updateSettings({ resourceCopyMode: choice }).catch(() => {});
        }
        resolve(choice);
      };
      const onOutside = (e) => {
        if (!pop.contains(e.target)) finish(null);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          finish(null);
        }
      };

      pop.querySelector('.ci-cc-close')?.addEventListener('click', (e) => { e.stopPropagation(); finish(null); });
      pop.querySelectorAll('.ci-cc-btn').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          finish(b.dataset.choice);
        });
      });

      document.body.appendChild(pop);
      setTimeout(() => {
        if (!settled) {
          document.addEventListener('mousedown', onOutside, true);
          document.addEventListener('keydown', onKey, true);
        }
      }, 0);
    });
  },
  formatForInjection(c) {
    let f=`--- Capsule: ${c.title} ---\nSource: ${this.getPlatformInfo(c.platform).name}`;
    if (c.sourceUrl) f+=` | ${c.sourceUrl}`;
    f+=`\n`;
    if (c.tags?.length) f+=`Tags: ${c.tags.join(', ')}\n`;
    f+=`Version: ${c.metadata?.version||c.version||1}\n---\n\n`;
    const body = (typeof CapsuleResourceTools !== 'undefined' && CapsuleResourceTools.composeInjectionText)
      ? CapsuleResourceTools.composeInjectionText({
          content: c.content || '',
          includeSummary: c.includeSummary,
          resourcePack: c.resourcePack,
          resourceDigest: c.resourceSummary?.text,
          resourcesDetected: c.resourcesDetected
        })
      : (c.content || '');
    return this.formatWithSystemContext(f + body);
  },
  formatAttachments(c) { if(!c.attachments?.length)return''; let t='\n\nAttachments:\n'; c.attachments.forEach(a=>{t+=`- ${a.name||'File'} (${a.type||'file'})\n`;}); return t; },
  sanitize(s) { if(!s)return''; const d=document.createElement('div'); d.textContent=s; return d.innerHTML; },
  openGmailCompose(recipient, subject, body) {
    const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipient || '')}&su=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
    window.open(url, "_blank");
  },
  detectPlatform() { const u=window.location.href; if(u.includes('chatgpt.com'))return'chatgpt';if(u.includes('claude.ai'))return'claude';if(u.includes('gemini.google.com'))return'gemini';if(u.includes('deepseek.com'))return'deepseek';if(u.includes('mail.google.com'))return'gmail';if(u.includes('copilot.microsoft.com'))return'copilot';if(u.includes('perplexity.ai'))return'perplexity';if(u.includes('poe.com'))return'poe';if(u.includes('phind.com'))return'phind';if(u.includes('you.com'))return'you';if(u.includes('kagi.com'))return'kagi';return'unknown'; },
  getSupportedAISitePatterns() {
    const patterns = [];
    try {
      const manifest = chrome?.runtime?.getManifest ? chrome.runtime.getManifest() : null;
      const scripts = Array.isArray(manifest?.content_scripts) ? manifest.content_scripts : [];
      for (const entry of scripts) {
        if (Array.isArray(entry.js) && entry.js.some((p) => p.endsWith('generic.js')) && Array.isArray(entry.matches)) {
          for (const m of entry.matches) {
            if (!patterns.includes(m)) patterns.push(m);
          }
        }
      }
    } catch (_) {}
    return patterns;
  },
  isSupportedAISiteUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const patterns = this.getSupportedAISitePatterns();
    if (typeof CapsuleResourceTools !== 'undefined' && typeof CapsuleResourceTools.matchesSupportedSitePatterns === 'function') {
      return CapsuleResourceTools.matchesSupportedSitePatterns(patterns, url);
    }
    return false;
  },
  async useCapsuleInChat(capsuleId, anchorEl, showToastFn) {
    const toast = typeof showToastFn === 'function' ? showToastFn : () => {};
    let capsule = null;
    try {
      if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getCapsule) {
        capsule = await CapsuleStorage.getCapsule(capsuleId);
      }
    } catch (_) {}
    if (!capsule) {
      toast('Capsule not found', 'error');
      return false;
    }
    const hasPack = !!(capsule.resourcePack && String(capsule.resourcePack).trim());
    const mode = hasPack ? await this.chooseCopyMode(anchorEl, capsule) : 'context';
    if (!mode) return false;

    const patterns = this.getSupportedAISitePatterns();
    let targetTab = null;
    let fallbackReason = 'no-tab';
    try {
      const curTabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const curActive = Array.isArray(curTabs) && curTabs.length > 0 ? curTabs[0] : null;
      const curWindowId = curActive?.windowId;
      if (curActive?.id && curActive?.url && this.isSupportedAISiteUrl(curActive.url)) {
        targetTab = curActive;
      } else {
        fallbackReason = curActive ? 'unsupported-url' : 'no-tab';
        if (patterns.length > 0) {
          const matchingTabs = await chrome.tabs.query({ url: patterns });
          const activeMatches = (Array.isArray(matchingTabs) ? matchingTabs : []).filter(
            (t) => t && t.id && t.active && t.url && this.isSupportedAISiteUrl(t.url)
          );
          if (activeMatches.length > 0) {
            targetTab = activeMatches.find((t) => curWindowId != null && t.windowId === curWindowId) || activeMatches[0];
          }
        }
      }
    } catch (qErr) {
      fallbackReason = 'query-error:' + String(qErr?.message || qErr || '').slice(0, 80);
    }

    const copyFallback = async (reasonObj, toastMessage, toastType = 'info') => {
      const copyText = this.formatCapsuleForClipboard(capsule, { includeResources: mode === 'both' });
      await this.copyToClipboard(copyText);
      if (typeof ciLog === 'function') {
        ciLog('use-in-chat-fallback', {
          capsuleId: String(capsule.id || '').slice(0, 8),
          mode,
          ...reasonObj
        });
      }
      toast(toastMessage, toastType);
      return true;
    };

    if (!targetTab) {
      return copyFallback(
        { reason: fallbackReason },
        'Open a supported AI chat to insert it directly. Copied instead.',
        'info'
      );
    }

    const { resp, sendError } = await new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(
          targetTab.id,
          { type: 'INJECT_CAPSULE', capsuleId: capsule.id, mode, sourcePath: 'use-in-chat' },
          (r) => {
            if (chrome.runtime.lastError) {
              resolve({ resp: null, sendError: chrome.runtime.lastError.message || 'sendMessage failed' });
            } else {
              resolve({ resp: r || null, sendError: null });
            }
          }
        );
      } catch (err) {
        resolve({ resp: null, sendError: err?.message || 'sendMessage threw' });
      }
    });

    if (sendError) {
      const needsRefresh = /Receiving end does not exist|Could not establish connection/i.test(sendError);
      return copyFallback(
        { reason: 'send-error', sendError: String(sendError).slice(0, 120) },
        needsRefresh
          ? 'Refresh the chat page once, then try again (the extension was updated). Copied instead.'
          : 'Could not insert here. Copied. Press Ctrl+V in the chat.',
        'info'
      );
    }

    if (resp && resp.ok === true) {
      toast('Inserted into the chat.', 'success');
      return true;
    }

    return copyFallback(
      { reason: 'handler-false', handlerReason: String(resp?.reason || 'unknown').slice(0, 80), method: String(resp?.method || '') },
      'Could not insert here. Copied. Press Ctrl+V in the chat.',
      'info'
    );
  },
  WHATS_NEW_ID: '1.1.0',
  WHATS_NEW_CONTENT: {
    title: "What's new in Capsule Infinity",
    bullets: [
      'Save files once. Capsule can keep your PDFs, text and code files on this device only (never uploaded), so you do not have to upload them again. Turn it on in Settings.',
      'Choose what to paste: Context only, or Context + resources. If a file is saved on this device you also get an optional Attach / Download offer (attach is best effort and depends on the site).',
      'Open a new chat and Capsule offers your latest capsule in one tap.'
    ],
    footnote: 'Scanned PDFs without text are not supported yet.',
    shortSummary: 'Save PDFs, text & code locally once, choose Context vs Context + resources, and get a one-tap chip on new chats.'
  },
  async shouldShowWhatsNew() {
    try {
      const res = await chrome.storage.local.get('lastSeenWhatsNewId');
      return res?.lastSeenWhatsNewId !== this.WHATS_NEW_ID;
    } catch (_) {
      return false;
    }
  },
  async markWhatsNewSeen() {
    try {
      await chrome.storage.local.set({ lastSeenWhatsNewId: this.WHATS_NEW_ID });
      return true;
    } catch (_) {
      return false;
    }
  },
  async copyToClipboard(text) { try{await navigator.clipboard.writeText(text);return true;}catch{const ta=document.createElement('textarea');ta.value=text;ta.style.cssText='position:fixed;left:-9999px';document.body.appendChild(ta);ta.select();document.execCommand('copy');document.body.removeChild(ta);return true;} }
};
if(typeof window!=='undefined'){window.CapsuleUtils=CapsuleUtils;window.ciLog=ciLog;}
if(typeof self!=='undefined'){self.CapsuleUtils=CapsuleUtils;}