// ============================================
// Capsule Infinity - Opt-In Local File Capture
// Saves attached text/markdown/code files to local vault ONLY when
// settings.autoCaptureFiles === true. Never uploads files anywhere.
// ============================================
(function () {
  'use strict';

  function shouldAcceptCaptureEvent(e) {
    return Boolean(e && e.isTrusted !== false);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { shouldAcceptCaptureEvent };
    return;
  }

  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;

  let enabled = false;
  let listenersAttached = false;
  let capturing = false;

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

  async function isUnknownUtf8Text(file) {
    try {
      const headBuf = await file.slice(0, Math.min(8192, file.size || 0)).arrayBuffer();
      const sniff = new Uint8Array(headBuf);
      for (let i = 0; i < sniff.length; i++) {
        if (sniff[i] === 0) return false;
      }
      new TextDecoder('utf-8', { fatal: true }).decode(sniff);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function handleFiles(fileList, eventType = 'unknown') {
    if (!enabled || !fileList || fileList.length === 0) {
      if (fileList?.length) diagLog('auto-capture', { eventType, size: fileList[0]?.size || 0, accepted: false, reason: 'disabled' });
      return;
    }
    if (capturing) {
      diagLog('auto-capture', { eventType, size: fileList[0]?.size || 0, accepted: false, reason: 'busy' });
      return;
    }
    if (typeof CapsuleResourceTools === 'undefined') return;
    capturing = true;
    try {
      const limits = CapsuleResourceTools.CAPSULE_LIMITS;
      const CHUNK = 512 * 1024;
      for (const file of Array.from(fileList)) {
        try {
          if (!file) continue;
          let fType = CapsuleResourceTools.classifyFile(file.name, file.type);
          if (!['text', 'markdown', 'code', 'unknown', 'pdf', 'image'].includes(fType)) {
            diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: `unsupported-${fType}` });
            continue;
          }
          const maxBytes = fType === 'pdf'
            ? limits.PDF_AUTO_CAPTURE_MAX_BYTES
            : (fType === 'image' ? (limits.MAX_IMAGE_BYTES || limits.MAX_FILE_BYTES) : limits.MAX_FILE_BYTES);
          if (file.size > maxBytes) {
            diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'exceeds-max-bytes' });
            continue;
          }
          if (fType === 'image') {
            const headImg = new Uint8Array(await file.slice(0, Math.min(16, file.size || 0)).arrayBuffer());
            if (!CapsuleResourceTools.sniffImageBytes || !CapsuleResourceTools.sniffImageBytes(headImg)) {
              diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'invalid-image-bytes' });
              continue;
            }
          } else if (fType === 'unknown') {
            const headImg = new Uint8Array(await file.slice(0, Math.min(16, file.size || 0)).arrayBuffer());
            if (CapsuleResourceTools.sniffImageBytes && CapsuleResourceTools.sniffImageBytes(headImg)) {
              fType = 'image';
            } else if (!(await isUnknownUtf8Text(file))) {
              diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'unsupported-binary' });
              continue;
            }
          }
          const uploadName = file.name || (fType === 'image' ? 'pasted-image.png' : 'unnamed');
          const uploadId = 'up_ac_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
          const startRes = await sendMsg({ type: 'RESOURCE_PUT_START', uploadId, meta: { name: uploadName, mime: file.type, size: file.size } });
          if (startRes.error) {
            diagLog('auto-capture', { eventType, size: file.size || 0, accepted: false, reason: 'put-start-error' });
            continue;
          }
          const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK));
          let failed = false;
          for (let i = 0; i < totalChunks; i++) {
            const sliceBuf = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
            const slice = new Uint8Array(sliceBuf);
            let bin = '';
            for (let j = 0; j < slice.length; j += 8192) {
              bin += String.fromCharCode.apply(null, slice.subarray(j, j + 8192));
            }
            const cRes = await sendMsg({ type: 'RESOURCE_PUT_CHUNK', uploadId, index: i, base64: btoa(bin) });
            if (cRes.error) { failed = true; break; }
            if (i + 1 < totalChunks) await new Promise((r) => setTimeout(r, 0));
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
          diagLog('auto-capture', { eventType, size: file?.size || 0, accepted: false, reason: 'exception' });
        }
      }
    } catch (_) {
      diagLog('auto-capture', { eventType, size: 0, accepted: false, reason: 'handler-exception' });
    } finally {
      capturing = false;
    }
  }

  function scheduleCapture(files, eventType) {
    try {
      const snapshot = files ? Array.from(files) : [];
      if (snapshot.length === 0) return;
      setTimeout(() => { handleFiles(snapshot, eventType); }, 0);
    } catch (_) {}
  }

  function onFileChange(e) {
    try {
      if (!enabled) return;
      if (!shouldAcceptCaptureEvent(e)) {
        diagLog('auto-capture', { eventType: 'change', size: 0, accepted: false, reason: 'synthetic-event' });
        return;
      }
      const t = e.target;
      if (t && t.tagName === 'INPUT' && t.type === 'file' && t.id !== 'ci-res-file-input' && t.files?.length) {
        scheduleCapture(t.files, 'change');
      }
    } catch (_) {}
  }

  function onFileDrop(e) {
    try {
      if (!enabled) return;
      if (!shouldAcceptCaptureEvent(e)) {
        diagLog('auto-capture', { eventType: 'drop', size: 0, accepted: false, reason: 'synthetic-event' });
        return;
      }
      if (e.dataTransfer?.files?.length) scheduleCapture(e.dataTransfer.files, 'drop');
    } catch (_) {}
  }

  function onFilePaste(e) {
    try {
      if (!enabled) return;
      if (!shouldAcceptCaptureEvent(e)) {
        diagLog('auto-capture', { eventType: 'paste', size: 0, accepted: false, reason: 'synthetic-event' });
        return;
      }
      if (e.clipboardData?.files?.length) scheduleCapture(e.clipboardData.files, 'paste');
    } catch (_) {}
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    document.addEventListener('change', onFileChange, true);
    document.addEventListener('drop', onFileDrop, true);
    document.addEventListener('paste', onFilePaste, true);
  }

  function detachListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    document.removeEventListener('change', onFileChange, true);
    document.removeEventListener('drop', onFileDrop, true);
    document.removeEventListener('paste', onFilePaste, true);
  }

  function applyEnabled(val) {
    enabled = val === true;
    if (enabled) attachListeners();
    else detachListeners();
  }

  if (typeof CapsuleStorage !== 'undefined' && CapsuleStorage.getSettings) {
    CapsuleStorage.getSettings().then((s) => applyEnabled(s?.autoCaptureFiles === true)).catch(() => applyEnabled(false));
  } else {
    chrome.storage.local.get('settings', (res) => {
      applyEnabled(res?.settings?.autoCaptureFiles === true);
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      applyEnabled(changes.settings.newValue?.autoCaptureFiles === true);
    }
  });
})();
