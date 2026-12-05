// ============================================
// Capsule Infinity - Offscreen Document (Skeleton)
// Owns extension-origin IndexedDB vault & chunked uploads.
// ============================================
(function () {
  'use strict';

  const UPLOAD_IDLE_TIMEOUT_MS = 60000;
  const pendingUploads = new Map();

  function resetTimer(uploadId) {
    const entry = pendingUploads.get(uploadId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      pendingUploads.delete(uploadId);
    }, UPLOAD_IDLE_TIMEOUT_MS);
  }

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') {
      return false;
    }

    switch (message.type) {
      case 'CI_OFFSCREEN_PUT_START': {
        const { uploadId, meta } = message;
        if (!uploadId) {
          sendResponse({ error: 'Missing uploadId' });
          return false;
        }
        pendingUploads.set(uploadId, {
          meta: meta || {},
          chunks: [],
          totalBytes: 0,
          timer: null
        });
        resetTimer(uploadId);
        sendResponse({ ok: true });
        return false;
      }

      case 'CI_OFFSCREEN_PUT_CHUNK': {
        const { uploadId, index, base64 } = message;
        const entry = pendingUploads.get(uploadId);
        if (!entry) {
          sendResponse({ error: 'Upload not found or expired' });
          return false;
        }
        try {
          const bytes = base64ToUint8Array(base64 || '');
          entry.totalBytes += bytes.byteLength;
          if (entry.totalBytes > CapsuleResourceTools.MAX_FILE_BYTES) {
            clearTimeout(entry.timer);
            pendingUploads.delete(uploadId);
            sendResponse({ error: `File exceeds max size (${CapsuleResourceTools.MAX_FILE_BYTES} bytes)` });
            return false;
          }
          entry.chunks[index] = bytes;
          resetTimer(uploadId);
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err?.message || 'Chunk decode failed' });
        }
        return false;
      }

      case 'CI_OFFSCREEN_PUT_END': {
        const { uploadId } = message;
        const entry = pendingUploads.get(uploadId);
        if (!entry) {
          sendResponse({ error: 'Upload not found or expired' });
          return false;
        }
        clearTimeout(entry.timer);
        pendingUploads.delete(uploadId);

        (async () => {
          try {
            const mime = entry.meta?.mime || 'application/octet-stream';
            const name = entry.meta?.name || 'unnamed';
            const blob = new Blob(entry.chunks, { type: mime });
            if (blob.size > CapsuleResourceTools.MAX_FILE_BYTES) {
              sendResponse({ error: `File exceeds max size (${CapsuleResourceTools.MAX_FILE_BYTES} bytes)` });
              return;
            }
            const buf = await blob.arrayBuffer();
            const hash = await CapsuleResourceTools.sha256Hex(buf);
            const fileType = CapsuleResourceTools.classifyFile(name, mime);
            const isReadableText = fileType === 'text' || fileType === 'markdown' || fileType === 'code';

            await CapsuleVault.putResource({
              hash,
              name,
              type: fileType,
              mime,
              size: blob.size,
              blob,
              readable: isReadableText,
              addedAt: Date.now()
            });

            let chunkCount = 0;
            if (isReadableText) {
              const text = new TextDecoder().decode(buf);
              const chunks = CapsuleResourceTools.splitIntoChunks(text, { fileType });
              await CapsuleVault.putChunks(hash, chunks);
              chunkCount = chunks.length;
            }

            sendResponse({ hash, chunkCount, readable: isReadableText });
          } catch (err) {
            sendResponse({ error: err?.message || 'Offscreen vault write failed' });
          }
        })();
        return true;
      }

      default:
        return false;
    }
  });
})();
