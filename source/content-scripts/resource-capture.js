// ============================================
// Capsule Infinity - Opt-In Local File Capture
// Saves attached text/markdown/code files to local vault ONLY when
// settings.autoCaptureFiles === true. Never uploads files anywhere.
// ============================================
(function () {
  'use strict';

  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;

  let enabled = false;
  let listenersAttached = false;

  function showLocalToast(name) {
    const toast = document.createElement('div');
    toast.className = 'ci-toast ci-toast-success';
    toast.style.cssText = 'cursor:pointer;';
    const icon = document.createElement('span');
    icon.textContent = '\u2705';
    const msg = document.createElement('span');
    msg.textContent = `Saved ${name} on this device`;
    toast.appendChild(icon);
    toast.appendChild(msg);
    toast.addEventListener('click', () => toast.remove());
    (document.body || document.documentElement).appendChild(toast);
    setTimeout(() => { toast.classList.add('ci-toast-exit'); setTimeout(() => toast.remove(), 300); }, 3500);
  }

  const sendMsg = (msg) => new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(resp || {});
    });
  });

  const diagLog = (tag, data) => {
    if (typeof ciLog === 'function') ciLog(tag, data);
  };

  async function handleFiles(fileList, eventType = 'unknown') {
    if (!enabled || !fileList || fileList.length === 0) {
      if (fileList?.length) diagLog('auto-capture', { eventType, size: fileList[0]?.size || 0, accepted: false, reason: 'disabled' });
      return;
    }
    if (typeof CapsuleResourceTools === 'undefined') return;
    const maxBytes = CapsuleResourceTools.CAPSULE_LIMITS.MAX_FILE_BYTES;
    for (const file of Array.from(fileList)) {
      if (!file || file.size > maxBytes) {
        diagLog('auto-capture', { eventType, size: file?.size || 0, accepted: false, reason: 'exceeds-max-bytes' });
        continue;
      }
      const fType = CapsuleResourceTools.classifyFile(file.name, file.type);
      if (!['text', 'markdown', 'code', 'unknown'].includes(fType)) {
        diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: `unsupported-${fType}` });
        continue;
      }
      try {
        const uploadId = 'up_ac_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
        const startRes = await sendMsg({ type: 'RESOURCE_PUT_START', uploadId, meta: { name: file.name, mime: file.type, size: file.size } });
        if (startRes.error) {
          diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'put-start-error' });
          continue;
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const CHUNK = 512 * 1024;
        const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
        let failed = false;
        for (let i = 0; i < totalChunks; i++) {
          const slice = bytes.subarray(i * CHUNK, (i + 1) * CHUNK);
          let bin = '';
          for (let j = 0; j < slice.length; j += 8192) {
            bin += String.fromCharCode.apply(null, slice.subarray(j, j + 8192));
          }
          const cRes = await sendMsg({ type: 'RESOURCE_PUT_CHUNK', uploadId, index: i, base64: btoa(bin) });
          if (cRes.error) { failed = true; break; }
        }
        if (failed) {
          diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'put-chunk-error' });
          continue;
        }
        const endRes = await sendMsg({ type: 'RESOURCE_PUT_END', uploadId });
        if (!endRes.error && endRes.hash) {
          diagLog('auto-capture', { eventType, size: file.size || 0, accepted: true, reason: 'saved' });
          showLocalToast(file.name);
        } else {
          diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'put-end-error' });
        }
      } catch (_) {
        diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'exception' });
      }
    }
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    document.addEventListener('change', (e) => {
      if (!enabled) return;
      const t = e.target;
      if (t && t.tagName === 'INPUT' && t.type === 'file' && t.files?.length) {
        handleFiles(t.files, 'change');
      }
    }, true);
    document.addEventListener('drop', (e) => {
      if (!enabled) return;
      if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files, 'drop');
    }, true);
    document.addEventListener('paste', (e) => {
      if (!enabled) return;
      if (e.clipboardData?.files?.length) handleFiles(e.clipboardData.files, 'paste');
    }, true);
  }

  chrome.storage.local.get('settings', (res) => {
    enabled = res?.settings?.autoCaptureFiles === true;
    if (enabled) attachListeners();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      enabled = changes.settings.newValue?.autoCaptureFiles === true;
      if (enabled) attachListeners();
    }
  });
})();
