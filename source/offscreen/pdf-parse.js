// ============================================
// Capsule Infinity - Local Offscreen PDF Parser
// Reads PDF blobs directly from CapsuleVault (extension origin),
// extracts text/bookmarks via vendored pdf.js, writes chunks & status
// straight back to CapsuleVault. Zero network calls.
// ============================================
import * as pdfjsLib from '../lib/vendor/pdfjs/pdf.min.mjs';

const WORKER_URL = chrome.runtime.getURL('lib/vendor/pdfjs/pdf.worker.min.mjs');
if (pdfjsLib?.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER_URL;
}

const parseQueue = [];
const queuedSet = new Set();
const cancelSet = new Set();
let isRunning = false;

function sendBg(msg) {
  try {
    chrome.runtime.sendMessage(msg, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {}
}

function extractPageText(tc) {
  const items = Array.isArray(tc?.items) ? tc.items : [];
  if (items.length === 0) return '';
  let out = '';
  let lastY = null;
  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const y = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform[5] : null;
    if (out.length > 0) {
      if (y !== null && lastY !== null && Math.abs(y - lastY) > 2) {
        out += '\n';
      } else if (!out.endsWith('\n') && !out.endsWith(' ') && item.str && !item.str.startsWith(' ')) {
        out += ' ';
      }
    }
    out += item.str;
    if (item.hasEOL) out += '\n';
    if (y !== null) lastY = y;
  }
  return out
    .split('\n')
    .map((ln) => ln.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

async function resolveOutline(pdf) {
  const out = [];
  try {
    const raw = await pdf.getOutline();
    if (!Array.isArray(raw) || raw.length === 0) return out;
    const walk = async (nodes, level) => {
      for (const n of nodes) {
        if (!n || out.length >= 40) break;
        const title = String(n.title || '').trim().slice(0, 100);
        if (title) {
          let page = 1;
          try {
            let dest = n.dest;
            if (typeof dest === 'string') dest = await pdf.getDestination(dest);
            if (Array.isArray(dest) && dest[0]) {
              const idx = await pdf.getPageIndex(dest[0]);
              if (typeof idx === 'number' && idx >= 0) page = idx + 1;
            }
          } catch (_) {}
          out.push({ title, page, level });
        }
        if (Array.isArray(n.items) && n.items.length > 0 && out.length < 40) {
          await walk(n.items, Math.min(6, level + 1));
        }
      }
    };
    await walk(raw, 1);
  } catch (_) {}
  return out;
}

async function openPdfDocument(bytes) {
  try {
    const task = pdfjsLib.getDocument({
      data: bytes.slice(),
      isEvalSupported: false,
      useWorkerFetch: false
    });
    const pdf = await task.promise;
    return { task, pdf };
  } catch (workerErr) {
    // Fallback: run pdf.js locally in-page without spawning a module worker
    const prevWorkerSrc = pdfjsLib?.GlobalWorkerOptions?.workerSrc;
    try {
      if (pdfjsLib?.GlobalWorkerOptions) pdfjsLib.GlobalWorkerOptions.workerSrc = '';
      const task = pdfjsLib.getDocument({
        data: bytes.slice(),
        isEvalSupported: false,
        useWorkerFetch: false,
        disableWorker: true
      });
      const pdf = await task.promise;
      return { task, pdf };
    } finally {
      if (pdfjsLib?.GlobalWorkerOptions) pdfjsLib.GlobalWorkerOptions.workerSrc = prevWorkerSrc || WORKER_URL;
    }
  }
}

async function parseOnePdf(hash) {
  const RT = window.CapsuleResourceTools;
  const Vault = window.CapsuleVault;
  const limits = RT?.CAPSULE_LIMITS || { PDF_MAX_PAGES: 1500, PDF_MAX_CHARS: 5000000 };

  let data = null;
  let task = null;
  let pdf = null;
  let finalStatus = 'failed';
  let finalPages = 0;
  let finalTokens = 0;
  let finalTruncated = false;
  let finalError = '';

  try {
    const rec = await Vault.getResource(hash);
    if (!rec || !rec.blob) {
      finalStatus = 'failed';
      finalError = 'PDF not found in local vault';
      return;
    }
    if (rec.readable === true && rec.parseStatus === 'ok') {
      finalStatus = 'ok';
      finalPages = rec.pages || 0;
      finalTokens = rec.tokens || 0;
      finalTruncated = !!rec.truncated;
      return;
    }
    if (cancelSet.has(hash)) {
      finalStatus = 'cancelled';
      await Vault.updateResource(hash, { readable: false, parseStatus: 'cancelled', parseError: '' });
      return;
    }

    await Vault.updateResource(hash, { parseStatus: 'parsing', parseError: '' });
    data = new Uint8Array(await rec.blob.arrayBuffer());

    const opened = await openPdfDocument(data);
    task = opened.task;
    pdf = opened.pdf;

    const totalDocPages = Number(pdf.numPages || 0);
    const maxPages = Math.min(totalDocPages, limits.PDF_MAX_PAGES);
    let truncated = totalDocPages > limits.PDF_MAX_PAGES;
    const allPagesForScanCheck = [];
    const nonEmptyPages = [];
    let totalChars = 0;

    for (let p = 1; p <= maxPages; p++) {
      if (cancelSet.has(hash)) {
        finalStatus = 'cancelled';
        await Vault.updateResource(hash, { readable: false, parseStatus: 'cancelled', pages: totalDocPages, parseError: '' });
        return;
      }
      let pageObj = null;
      let pageText = '';
      try {
        pageObj = await pdf.getPage(p);
        const tc = await pageObj.getTextContent();
        pageText = extractPageText(tc);
      } finally {
        try { pageObj?.cleanup?.(); } catch (_) {}
      }

      if (totalChars + pageText.length > limits.PDF_MAX_CHARS) {
        const remain = Math.max(0, limits.PDF_MAX_CHARS - totalChars);
        pageText = pageText.slice(0, remain);
        truncated = true;
      }
      totalChars += pageText.length;
      allPagesForScanCheck.push({ page: p, text: pageText });
      if (pageText.trim()) {
        nonEmptyPages.push({ page: p, text: pageText });
      }

      sendBg({ type: 'OFFSCREEN_PARSE_PROGRESS', hash, page: p, total: maxPages });
      if (truncated && totalChars >= limits.PDF_MAX_CHARS) break;
      await new Promise((r) => setTimeout(r, 0));
    }

    if (cancelSet.has(hash)) {
      finalStatus = 'cancelled';
      await Vault.updateResource(hash, { readable: false, parseStatus: 'cancelled', pages: totalDocPages, parseError: '' });
      return;
    }

    const scanned = (RT && typeof RT.isScannedLike === 'function')
      ? RT.isScannedLike(allPagesForScanCheck)
      : (allPagesForScanCheck.length >= 3 && (totalChars / allPagesForScanCheck.length) < 30);

    if (scanned || nonEmptyPages.length === 0) {
      finalStatus = 'scanned';
      finalPages = totalDocPages;
      finalTokens = 0;
      finalTruncated = truncated;
      await Vault.updateResource(hash, {
        readable: false,
        pages: totalDocPages,
        parseStatus: 'scanned',
        origType: 'pdf',
        tokens: 0,
        truncated,
        parseError: ''
      });
      return;
    }

    const bookmarks = await resolveOutline(pdf);
    const chunks = RT.splitPagesIntoChunks(nonEmptyPages, { maxChars: 2000 });
    await Vault.putChunks(hash, chunks);
    const tokens = RT.estimateTokens(nonEmptyPages.map((p) => p.text).join('\n\n'));

    finalStatus = 'ok';
    finalPages = totalDocPages;
    finalTokens = tokens;
    finalTruncated = truncated;

    await Vault.updateResource(hash, {
      readable: true,
      pages: totalDocPages,
      parseStatus: 'ok',
      origType: 'pdf',
      tokens,
      truncated,
      outline: bookmarks,
      parseError: ''
    });
  } catch (err) {
    finalStatus = 'failed';
    finalError = String(err?.message || 'Could not read PDF').slice(0, 140);
    try {
      await Vault.updateResource(hash, {
        readable: false,
        parseStatus: 'failed',
        origType: 'pdf',
        parseError: finalError
      });
    } catch (_) {}
  } finally {
    try {
      if (pdf && typeof pdf.destroy === 'function') await pdf.destroy();
      else if (task && typeof task.destroy === 'function') await task.destroy();
    } catch (_) {}
    try { await pdf?.cleanup?.(); } catch (_) {}
    pdf = null;
    task = null;
    data = null;
    cancelSet.delete(hash);
    sendBg({
      type: 'OFFSCREEN_PARSE_DONE',
      hash,
      status: finalStatus,
      pages: finalPages,
      tokens: finalTokens,
      truncated: finalTruncated,
      error: finalError
    });
  }
}

async function drainQueue() {
  if (isRunning) return;
  isRunning = true;
  try {
    while (parseQueue.length > 0) {
      const nextHash = parseQueue.shift();
      queuedSet.delete(nextHash);
      if (!nextHash) continue;
      await parseOnePdf(nextHash);
    }
  } finally {
    isRunning = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (!message || message.target !== 'offscreen-pdf') return false;

  if (message.type === 'OFFSCREEN_PARSE_PDF') {
    const hash = message.hash;
    if (!hash) {
      sendResponse({ error: 'INVALID_HASH' });
      return false;
    }
    cancelSet.delete(hash);
    if (!queuedSet.has(hash)) {
      queuedSet.add(hash);
      parseQueue.push(hash);
    }
    void drainQueue();
    sendResponse({ ok: true, queued: true });
    return false;
  }

  if (message.type === 'OFFSCREEN_CANCEL_PDF') {
    const hash = message.hash;
    if (hash) {
      cancelSet.add(hash);
      const idx = parseQueue.indexOf(hash);
      if (idx >= 0) {
        parseQueue.splice(idx, 1);
        queuedSet.delete(hash);
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  sendResponse({ error: 'UNKNOWN_OFFSCREEN_MESSAGE' });
  return false;
});
