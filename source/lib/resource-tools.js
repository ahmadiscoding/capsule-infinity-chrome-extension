// ============================================
// Capsule Infinity - Resource Tools (Pure JS)
// Chunking, Outline, BM25 Search, Layer 1 Pack
// ============================================

const CAPSULE_LIMITS = {
  LAYER1_TOKEN_BUDGET: 2000,
  WARN_TOKENS: 4000,
  MAX_FILE_BYTES: 10 * 1024 * 1024,            // Placeholder 10 MB cap for text/markdown/code
  MAX_IMAGE_BYTES: 10 * 1024 * 1024,           // Placeholder 10 MB cap for images (manual & auto-capture)
  MAX_PDF_BYTES: 100 * 1024 * 1024,            // Placeholder 100 MB cap for manual PDF add
  PDF_AUTO_CAPTURE_MAX_BYTES: 25 * 1024 * 1024,// Placeholder 25 MB cap for auto-captured PDFs
  PDF_AUTO_PARSE_MAX_BYTES: 25 * 1024 * 1024,  // Placeholder 25 MB cap for auto-parsing PDFs
  PDF_MAX_PAGES: 1500,                         // Placeholder max PDF pages to parse
  PDF_MAX_CHARS: 5000000,                      // Placeholder max extracted PDF chars
  CHARS_PER_TOKEN: 4                           // Rough estimate (~4 chars per token)
};

const CapsuleResourceTools = {
  CAPSULE_LIMITS,
  MAX_FILE_BYTES: CAPSULE_LIMITS.MAX_FILE_BYTES,
  CHARS_PER_TOKEN: CAPSULE_LIMITS.CHARS_PER_TOKEN,

  STOPWORDS: new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from',
    'had', 'has', 'have', 'he', 'her', 'his', 'in', 'is', 'it', 'its',
    'of', 'on', 'or', 'our', 'she', 'that', 'the', 'their', 'them', 'then',
    'there', 'these', 'they', 'this', 'to', 'was', 'we', 'were', 'what',
    'when', 'where', 'which', 'who', 'will', 'with', 'you', 'your'
  ]),

  EXT_GROUPS: {
    markdown: new Set(['md', 'markdown', 'mdx']),
    text: new Set(['txt', 'log', 'csv', 'tsv', 'ipynb']),
    code: new Set([
      'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'c', 'h', 'cpp', 'hpp', 'cs',
      'go', 'rs', 'rb', 'php', 'swift', 'kt', 'kts', 'scala', 'lua', 'r', 'm',
      'sql', 'sh', 'bash', 'zsh', 'bat', 'ps1', 'asm', 's', 'v', 'sv', 'vhd',
      'vhdl', 'html', 'htm', 'css', 'scss', 'json', 'jsonc', 'yaml', 'yml',
      'toml', 'ini', 'cfg', 'conf', 'xml', 'tex', 'gradle', 'cmake'
    ]),
    codeFilenames: new Set(['makefile', 'dockerfile']),
    pdf: new Set(['pdf']),
    image: new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']),
    unsupported: new Set(['svg', 'bmp', 'ico', 'avif'])
  },

  ALLOWED_IMAGE_MIMES: new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']),

  sniffImageBytes(bytesInput) {
    if (!bytesInput) return null;
    const u8 = bytesInput instanceof Uint8Array
      ? bytesInput
      : (bytesInput instanceof ArrayBuffer ? new Uint8Array(bytesInput) : null);
    if (!u8 || u8.length < 4) return null;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47
      && u8[4] === 0x0D && u8[5] === 0x0A && u8[6] === 0x1A && u8[7] === 0x0A) {
      return { isImage: true, mime: 'image/png', ext: 'png' };
    }
    // JPEG: FF D8 FF
    if (u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) {
      return { isImage: true, mime: 'image/jpeg', ext: 'jpg' };
    }
    // GIF: GIF87a / GIF89a
    if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38
      && (u8[4] === 0x37 || u8[4] === 0x39) && u8[5] === 0x61) {
      return { isImage: true, mime: 'image/gif', ext: 'gif' };
    }
    // WebP: RIFF....WEBP
    if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46
      && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) {
      return { isImage: true, mime: 'image/webp', ext: 'webp' };
    }
    return null;
  },

  normalizeResourceNote(note) {
    if (typeof note !== 'string') return '';
    return note.trim().slice(0, 500);
  },

  classifyFile(name = '', mime = '') {
    const full = String(name || '').trim().toLowerCase();
    const base = full.split(/[\\/]/).pop() || '';
    if (this.EXT_GROUPS.codeFilenames.has(base)) return 'code';
    const dotIdx = base.lastIndexOf('.');
    const ext = dotIdx > 0 ? base.slice(dotIdx + 1) : '';

    if (ext) {
      if (this.EXT_GROUPS.markdown.has(ext)) return 'markdown';
      if (this.EXT_GROUPS.code.has(ext)) return 'code';
      if (this.EXT_GROUPS.text.has(ext)) return 'text';
      if (this.EXT_GROUPS.pdf.has(ext)) return 'pdf';
      if (this.EXT_GROUPS.image.has(ext)) return 'image';
      if (this.EXT_GROUPS.unsupported.has(ext)) return 'unsupported';
      return 'unknown';
    }

    const m = String(mime || '').toLowerCase().split(';')[0].trim();
    if (m === 'application/pdf') return 'pdf';
    if (m === 'image/svg+xml') return 'unsupported';
    if (this.ALLOWED_IMAGE_MIMES.has(m)) return 'image';
    if (m.startsWith('image/')) return 'unsupported';
    if (m === 'text/markdown' || m === 'text/x-markdown') return 'markdown';
    if (m === 'application/json' || m.includes('javascript') || m.includes('typescript') || m.includes('xml')) return 'code';
    if (m.startsWith('text/')) return 'text';
    return 'unknown';
  },

  classifyWithBytes(name = '', mime = '', firstBytes = null) {
    const baseType = this.classifyFile(name, mime);
    const sniff = firstBytes ? this.sniffImageBytes(firstBytes) : null;
    if (baseType === 'image') {
      return sniff ? 'image' : 'unsupported';
    }
    if (baseType === 'unknown' && sniff) {
      return 'image';
    }
    return baseType;
  },

  estimateTokens(text) {
    if (!text) return 0;
    return Math.ceil(String(text).length / this.CHARS_PER_TOKEN);
  },

  tokenize(text) {
    if (!text) return [];
    const raw = String(text).toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
    return raw.filter((t) => t.length >= 2 && !this.STOPWORDS.has(t));
  },

  stripInjectedCapsule(text) {
    if (!text) return '';
    let s = String(text);
    const hasWrapper = /\[CAPSULE INFINITY SYSTEM CONTEXT\]|\*\*ACTIVE CAPSULE CONTEXT\*\*|\[System Context\]:\s*The following text contains information\/context I have saved previously/i.test(s);
    if (hasWrapper) {
      // Find earliest wrapper start
      const markers = [
        /^={10,}\s*\r?\n\[CAPSULE INFINITY SYSTEM CONTEXT\]/m,
        /\[CAPSULE INFINITY SYSTEM CONTEXT\]/,
        /\[System Context\]:\s*The following text contains information\/context I have saved previously/i,
        /\*\*ACTIVE CAPSULE CONTEXT\*\*/
      ];
      let startIdx = s.length;
      for (const re of markers) {
        const m = s.match(re);
        if (m && m.index < startIdx) startIdx = m.index;
      }
      const before = s.slice(0, startIdx).trim();
      const rest = s.slice(startIdx);
      // Look for a clear end of the wrapper + capsule block: a double-newline followed by a line
      // that is not part of the header, capsule bullets, metadata, or ## RESOURCES section.
      const restLines = rest.split(/\r?\n/);
      let inCapsule = true;
      let inHeaderBox = false;
      let afterStart = [];
      const isCapsuleLine = (ln) => {
        const t = ln.trim();
        if (!t) return true;
        if (/^={10,}$/.test(t) || /^-{3,}$/.test(t)) return true;
        if (/^\[(?:CAPSULE INFINITY SYSTEM CONTEXT|System Context)\]/i.test(t)) return true;
        if (/^(?:The text below is an exported snapshot|The user is pasting this|has been accomplished so far|previous logic, troubleshooting|to the user's latest prompt)/i.test(t)) return true;
        if (/^(?:--- Capsule:|Source:|Tags:|Version:|\*\*ACTIVE CAPSULE CONTEXT\*\*|\u2022 \*\*|  - |\* |- |Outline:|### |## RESOURCES|## Files not readable|Use only the excerpts below|Resource summary is not available|Unreadable files)/i.test(t)) return true;
        if (/^\[[^\]]+:L\d+-\d+\]/.test(t)) return true;
        return false;
      };
      let sawBlankAfterCapsule = false;
      for (let i = 0; i < restLines.length; i++) {
        const ln = restLines[i];
        const t = ln.trim();
        if (inCapsule) {
          if (/^={10,}$/.test(t)) { inHeaderBox = !inHeaderBox; continue; }
          if (inHeaderBox) continue;
          if (isCapsuleLine(ln)) {
            sawBlankAfterCapsule = (t === '');
            continue;
          }
          if (sawBlankAfterCapsule) {
            inCapsule = false;
            afterStart.push(ln);
          }
        } else {
          afterStart.push(ln);
        }
      }
      s = [before, afterStart.join('\n').trim()].filter(Boolean).join('\n');
    }
    // Strip appended ## RESOURCES section if standalone
    s = s.replace(/(?:\r?\n---\r?\n+)?## RESOURCES[\s\S]*$/i, '');
    return s;
  },

  cleanSeedText(text, maxChars = 200) {
    if (!text) return '';
    let s = this.stripInjectedCapsule(text);
    // Remove [Uploaded Document: ...] blocks up to [file truncated ...] line or end
    s = s.replace(/\[Uploaded Document:[^\n]*\][\s\S]*?(?:\[file truncated[^\n]*\]|$)/gi, '\n');
    const lines = s.split(/\r?\n/).filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (/^\[ATTACHED FILE\b/i.test(t) || /^\[Attached:/i.test(t)) return false;
      if (!/[\p{L}\p{N}]/u.test(t)) return false;
      return true;
    }).map((line) => line.replace(/([^\p{L}\p{N}\s])\1{4,}/gu, ' '));
    const collapsed = lines.join(' ').replace(/\s+/g, ' ').trim();
    return maxChars > 0 ? collapsed.slice(0, maxChars) : collapsed;
  },

  normalizeQuery(text) {
    const tokens = this.tokenize(text);
    if (tokens.length === 0) return '';
    return Array.from(new Set(tokens)).sort().join(' ');
  },

  splitIntoChunks(text, { maxChars = 2000, overlapChars = 200, fileType = 'text' } = {}) {
    if (typeof text !== 'string' || text.length === 0) return [];
    const lines = text.split(/\r?\n/);
    const chunks = [];
    let startIdx = 0;

    while (startIdx < lines.length) {
      let endIdx = startIdx;
      let charLen = 0;
      let bestBreak = -1;

      while (endIdx < lines.length) {
        const line = lines[endIdx];
        const added = (endIdx === startIdx ? 0 : 1) + line.length;
        if (endIdx > startIdx && charLen + added > maxChars) {
          break;
        }
        if (endIdx > startIdx && charLen >= maxChars * 0.5) {
          if (fileType === 'markdown' && /^#{1,6}\s+/.test(line)) {
            bestBreak = endIdx - 1;
          } else if (fileType === 'code' && /^\s*$/.test(line)) {
            bestBreak = endIdx;
          }
        }
        charLen += added;
        endIdx++;
      }

      let actualEnd = endIdx - 1;
      if (bestBreak >= startIdx && endIdx < lines.length) {
        actualEnd = bestBreak;
      }
      if (actualEnd < startIdx) actualEnd = startIdx;

      const startLine = startIdx + 1;
      const endLine = actualEnd + 1;
      chunks.push({
        index: chunks.length,
        startLine,
        endLine,
        ref: `L${startLine}-${endLine}`,
        text: lines.slice(startIdx, actualEnd + 1).join('\n')
      });

      if (actualEnd >= lines.length - 1) break;

      let nextStart = actualEnd + 1;
      if (overlapChars > 0) {
        let overlapLen = 0;
        let backIdx = actualEnd;
        while (backIdx > startIdx) {
          const candidateLen = overlapLen + lines[backIdx].length + 1;
          if (candidateLen > overlapChars) break;
          overlapLen = candidateLen;
          nextStart = backIdx;
          backIdx--;
        }
        if (nextStart <= startIdx) nextStart = actualEnd + 1;
      }
      startIdx = nextStart;
    }

    return chunks;
  },

  splitPagesIntoChunks(pages, { maxChars = 2000 } = {}) {
    if (!Array.isArray(pages) || pages.length === 0) return [];
    const chunks = [];
    let pending = null;

    const flushPending = () => {
      if (!pending) return;
      const ref = pending.startPage === pending.endPage
        ? `p${pending.startPage}`
        : `p${pending.startPage}-${pending.endPage}`;
      chunks.push({
        index: chunks.length,
        startPage: pending.startPage,
        endPage: pending.endPage,
        ref,
        text: pending.text
      });
      pending = null;
    };

    const splitLongPageText = (text, limit) => {
      const parts = [];
      let pos = 0;
      while (pos < text.length) {
        if (text.length - pos <= limit) {
          parts.push(text.slice(pos));
          break;
        }
        let cut = pos + limit;
        const nl = text.lastIndexOf('\n', cut);
        if (nl > pos + Math.floor(limit * 0.5)) {
          cut = nl + 1;
        } else {
          const sp = text.lastIndexOf(' ', cut);
          if (sp > pos + Math.floor(limit * 0.5)) cut = sp + 1;
        }
        parts.push(text.slice(pos, cut));
        pos = cut;
      }
      return parts;
    };

    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (!p) continue;
      const pageNum = typeof p.page === 'number' ? p.page : (i + 1);
      const rawText = typeof p.text === 'string' ? p.text : '';
      if (!rawText.trim()) continue;

      if (rawText.length > maxChars) {
        flushPending();
        const parts = splitLongPageText(rawText, maxChars);
        for (const part of parts) {
          chunks.push({
            index: chunks.length,
            startPage: pageNum,
            endPage: pageNum,
            ref: `p${pageNum}`,
            text: part
          });
        }
        continue;
      }

      if (pending && pageNum === pending.endPage + 1 && (pending.text.length + 2 + rawText.length) <= maxChars) {
        pending.text += '\n\n' + rawText;
        pending.endPage = pageNum;
      } else {
        flushPending();
        pending = { startPage: pageNum, endPage: pageNum, text: rawText };
      }
    }
    flushPending();
    return chunks;
  },

  isScannedLike(pages) {
    if (!Array.isArray(pages) || pages.length < 3) return false;
    let totalChars = 0;
    for (const p of pages) {
      totalChars += String(p?.text || '').trim().length;
    }
    return (totalChars / pages.length) < 30;
  },

  buildOutline(text, fileType = 'text', opts = {}) {
    const outline = [];
    const MAX_ENTRIES = 40;

    if (fileType === 'pdf') {
      const bookmarks = Array.isArray(opts?.bookmarks) ? opts.bookmarks : [];
      if (bookmarks.length > 0) {
        for (let i = 0; i < bookmarks.length && outline.length < MAX_ENTRIES; i++) {
          const b = bookmarks[i];
          const title = String(b?.title || '').trim().slice(0, 100);
          if (!title) continue;
          const page = Math.max(1, Number(b?.page || 1));
          const level = Math.max(1, Number(b?.level || 1));
          outline.push({ level, title, page, ref: `p${page}` });
        }
        if (outline.length > 0) return outline;
      }
      const totalPages = Number(opts?.totalPages || (Array.isArray(opts?.pages) ? opts.pages.length : 0));
      for (let start = 1; start <= totalPages && outline.length < MAX_ENTRIES; start += 10) {
        const end = Math.min(totalPages, start + 9);
        outline.push({
          level: 1,
          title: start === end ? `Page ${start}` : `Pages ${start}-${end}`,
          page: start,
          ref: `p${start}`
        });
      }
      return outline;
    }

    if (!text) return [];
    const lines = String(text).split(/\r?\n/);

    if (fileType === 'markdown') {
      for (let i = 0; i < lines.length && outline.length < MAX_ENTRIES; i++) {
        const m = lines[i].match(/^(#{1,6})\s+(.+)$/);
        if (m) {
          outline.push({ level: m[1].length, title: m[2].trim(), line: i + 1 });
        }
      }
      return outline;
    }

    if (fileType === 'code') {
      const codeRe = /^\s*(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z0-9_$]+)|class\s+([A-Za-z0-9_$]+)|def\s+([A-Za-z0-9_]+)|func\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)|(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z0-9_]+)|interface\s+([A-Za-z0-9_$]+)|struct\s+([A-Za-z0-9_]+)|(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s+)?(?:function|\([^)]*\)\s*=>))/;
      for (let i = 0; i < lines.length && outline.length < MAX_ENTRIES; i++) {
        const m = lines[i].match(codeRe);
        if (m) {
          const name = m.slice(1).find(Boolean);
          if (name) outline.push({ level: 1, title: name, line: i + 1 });
        }
      }
      return outline;
    }

    let prevBlank = true;
    for (let i = 0; i < lines.length && outline.length < MAX_ENTRIES; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed) {
        prevBlank = true;
      } else if (prevBlank) {
        outline.push({ level: 1, title: trimmed.slice(0, 100), line: i + 1 });
        prevBlank = false;
      }
    }
    return outline;
  },

  bm25Build(chunks) {
    const docs = (chunks || []).map((c, i) => {
      const tokens = this.tokenize(c.text || '');
      const tf = new Map();
      for (const t of tokens) {
        tf.set(t, (tf.get(t) || 0) + 1);
      }
      return { chunkIndex: typeof c.index === 'number' ? c.index : i, len: tokens.length, tf };
    });
    const N = docs.length;
    const avgdl = N > 0 ? docs.reduce((s, d) => s + d.len, 0) / N : 0;
    const df = new Map();
    for (const d of docs) {
      for (const term of d.tf.keys()) {
        df.set(term, (df.get(term) || 0) + 1);
      }
    }
    return { N, avgdl, df, docs };
  },

  bm25Search(index, normalizedQuery, k = 6) {
    if (!index || !index.N || !normalizedQuery) return [];
    const terms = Array.from(new Set(this.tokenize(normalizedQuery)));
    if (terms.length === 0) return [];
    const k1 = 1.5;
    const b = 0.75;
    const results = [];

    for (const doc of index.docs) {
      if (doc.len === 0) continue;
      let score = 0;
      for (const term of terms) {
        const tf = doc.tf.get(term) || 0;
        if (tf === 0) continue;
        const df = index.df.get(term) || 0;
        const idf = Math.log((index.N - df + 0.5) / (df + 0.5) + 1);
        const denom = tf + k1 * (1 - b + b * (doc.len / (index.avgdl || 1)));
        score += idf * ((tf * (k1 + 1)) / denom);
      }
      if (score > 0) {
        results.push({ chunkIndex: doc.chunkIndex, score });
      }
    }

    results.sort((a, bRes) => (bRes.score - a.score) || (a.chunkIndex - bRes.chunkIndex));
    return results.slice(0, k);
  },

  async sha256Hex(stringOrArrayBuffer) {
    let cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!cryptoObj?.subtle && typeof require === 'function') {
      cryptoObj = require('crypto').webcrypto;
    }
    if (!cryptoObj?.subtle) throw new Error('WebCrypto subtle is unavailable');

    let bytes;
    if (typeof stringOrArrayBuffer === 'string') {
      bytes = new TextEncoder().encode(stringOrArrayBuffer);
    } else if (stringOrArrayBuffer instanceof ArrayBuffer) {
      bytes = new Uint8Array(stringOrArrayBuffer);
    } else if (ArrayBuffer.isView(stringOrArrayBuffer)) {
      bytes = new Uint8Array(stringOrArrayBuffer.buffer, stringOrArrayBuffer.byteOffset, stringOrArrayBuffer.byteLength);
    } else {
      throw new Error('sha256Hex expects a string or ArrayBuffer');
    }

    const digest = await cryptoObj.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  },

  formatImagesSection(images = []) {
    if (!Array.isArray(images) || images.length === 0) return '';
    const lines = images.map((img) => {
      const name = img?.name || 'image';
      const cleanNote = this.normalizeResourceNote(img?.note || '');
      return `- ${name}${cleanNote ? `: "${cleanNote}"` : ''} (image file, not readable as text; attach it to share it)`;
    });
    return `## Images\n${lines.join('\n')}`;
  },

  buildLayer1Pack({ files = [], query = '', tokenBudget = CAPSULE_LIMITS.LAYER1_TOKEN_BUDGET, maxChunksPerFile = 6 } = {}) {
    const GROUNDING = 'Use only the excerpts below. Cite as [file:ref]. If the answer is not in them, say so.';
    const normQuery = this.normalizeQuery(query);
    const skipped = [];
    const fileStates = [];
    const imagesList = [];

    for (const file of files) {
      if (file && (file.kind === 'image' || file.type === 'image')) {
        imagesList.push({ name: file.name || 'image', note: this.normalizeResourceNote(file.note || '') });
        continue;
      }
      const hasChunks = Array.isArray(file?.chunks) && file.chunks.length > 0;
      const hasPages = Array.isArray(file?.pages) && file.pages.length > 0;
      const hasText = typeof file?.text === 'string' && file.text.length > 0;
      if (!file || !file.readable || (!hasChunks && !hasPages && !hasText)) {
        skipped.push({
          file: file?.name || 'unknown',
          reason: file?.reason || (file?.readable === false ? 'Contents not available' : 'Empty or unreadable')
        });
        continue;
      }
      const fileType = file.type || this.classifyFile(file.name);
      const chunks = hasChunks
        ? file.chunks
        : (hasPages ? this.splitPagesIntoChunks(file.pages) : this.splitIntoChunks(file.text, { fileType }));
      if (!chunks || chunks.length === 0) {
        skipped.push({
          file: file?.name || 'unknown',
          reason: file?.reason || 'Empty or unreadable'
        });
        continue;
      }
      const isPageChunked = fileType === 'pdf' || (typeof chunks[0]?.startPage === 'number');
      const totalPages = Number(file.pagesCount || (hasPages ? file.pages.length : Math.max(0, ...chunks.map((c) => c.endPage || c.startPage || 0))));
      const outline = isPageChunked
        ? this.buildOutline('', 'pdf', { bookmarks: file.bookmarks || file.outline, totalPages }).slice(0, 15)
        : this.buildOutline(file.text, fileType).slice(0, 15);
      const overlapsAny = (cand, chosen) => chosen.some((x) => {
        if (typeof cand.startPage === 'number' && typeof x.chunk.startPage === 'number') {
          const cEnd = typeof cand.endPage === 'number' ? cand.endPage : cand.startPage;
          const xEnd = typeof x.chunk.endPage === 'number' ? x.chunk.endPage : x.chunk.startPage;
          return cand.startPage <= xEnd && cEnd >= x.chunk.startPage;
        }
        return cand.startLine <= x.chunk.endLine && cand.endLine >= x.chunk.startLine;
      });
      const selected = [];
      if (normQuery) {
        const idx = this.bm25Build(chunks);
        const hits = this.bm25Search(idx, normQuery, chunks.length);
        for (const h of hits) {
          const c = chunks[h.chunkIndex];
          if (!c || overlapsAny(c, selected)) continue;
          selected.push({ chunk: c, score: h.score });
          if (selected.length >= maxChunksPerFile) break;
        }
      }
      if (selected.length === 0) {
        for (let i = 0; i < chunks.length && selected.length < maxChunksPerFile; i++) {
          const c = chunks[i];
          if (!overlapsAny(c, selected)) {
            selected.push({ chunk: c, score: maxChunksPerFile - selected.length });
          }
        }
      }
      fileStates.push({ name: file.name, outline, selected });
    }

    const render = (includeOutline = true, maxImagesCount = imagesList.length) => {
      const parts = fileStates.length > 0 ? [GROUNDING] : [];
      const includedChunks = [];
      for (const fsState of fileStates) {
        const sec = [`### ${fsState.name}`];
        if (includeOutline && fsState.outline.length > 0) {
          sec.push('Outline:');
          for (const o of fsState.outline) {
            sec.push(typeof o.page === 'number' ? `- p${o.page}: ${o.title}` : `- L${o.line}: ${o.title}`);
          }
        }
        for (const item of fsState.selected) {
          sec.push(`[${fsState.name}:${item.chunk.ref}]\n${item.chunk.text}`);
          includedChunks.push({ file: fsState.name, ref: item.chunk.ref });
        }
        parts.push(sec.join('\n\n'));
      }
      if (maxImagesCount > 0 && imagesList.length > 0) {
        parts.push(this.formatImagesSection(imagesList.slice(0, maxImagesCount)));
      }
      if (skipped.length > 0) {
        const unSec = ['## Files not readable', ...skipped.map((s) => `- ${s.file}: ${s.reason}`)];
        parts.push(unSec.join('\n'));
      }
      const markdown = parts.join('\n\n');
      return { markdown, tokens: this.estimateTokens(markdown), includedChunks };
    };

    let truncated = false;
    let maxImagesCount = imagesList.length;
    let current = render(true, maxImagesCount);

    // 1. Truncate or drop Images section BEFORE dropping text excerpts
    while (current.tokens > tokenBudget && maxImagesCount > 0) {
      maxImagesCount--;
      truncated = true;
      current = render(true, maxImagesCount);
    }

    // 2. Drop lowest-scoring chunks until within tokenBudget
    while (current.tokens > tokenBudget) {
      let lowestFile = null;
      let lowestIdx = -1;
      let lowestScore = Infinity;
      for (const fsState of fileStates) {
        for (let i = 0; i < fsState.selected.length; i++) {
          if (fsState.selected[i].score < lowestScore) {
            lowestScore = fsState.selected[i].score;
            lowestFile = fsState;
            lowestIdx = i;
          }
        }
      }
      if (!lowestFile || lowestIdx === -1) break;
      lowestFile.selected.splice(lowestIdx, 1);
      truncated = true;
      current = render(true, maxImagesCount);
    }

    // 3. Shorten outlines if still over budget
    while (current.tokens > tokenBudget) {
      let shortened = false;
      for (const fsState of fileStates) {
        if (fsState.outline.length > 0) {
          fsState.outline.pop();
          shortened = true;
          truncated = true;
          break;
        }
      }
      if (!shortened) break;
      current = render(true, maxImagesCount);
    }

    // 3. Hard character cap guarantee if even minimum headers exceed tokenBudget
    if (current.tokens > tokenBudget) {
      const maxChars = Math.max(0, tokenBudget * this.CHARS_PER_TOKEN);
      current.markdown = current.markdown.slice(0, maxChars);
      current.tokens = this.estimateTokens(current.markdown);
      truncated = true;
    }

    return {
      markdown: current.markdown,
      tokens: current.tokens,
      includedChunks: current.includedChunks,
      skipped,
      truncated
    };
  },

  composeInjectionText({ content = '', includeSummary = false, resourcePack = '', resourceDigest = '', resourcesDetected = [], imageNotes = {} } = {}) {
    const base = content || '';
    const cleanedDetected = this.cleanAttachmentList(Array.isArray(resourcesDetected) ? resourcesDetected : []);
    const images = cleanedDetected
      .filter((r) => r && (r.type === 'image' || r.kind === 'image') && r.hash)
      .map((r) => ({
        name: r.name || 'image',
        note: r.note || (imageNotes && imageNotes[r.hash]) || ''
      }));

    if (!includeSummary) {
      if (images.length === 0) return base;
      return `${base}\n\n---\n\n${this.formatImagesSection(images)}`;
    }

    const body = (resourceDigest && String(resourceDigest).trim())
      || (resourcePack && String(resourcePack).trim())
      || 'Resource summary is not available on this device.';

    const unreadable = cleanedDetected.filter((r) => r && r.readable === false && r.type !== 'image' && r.kind !== 'image');
    let section = `\n\n---\n\n## RESOURCES\n\n${body}`;
    if (images.length > 0 && !body.includes('## Images')) {
      section += `\n\n${this.formatImagesSection(images)}`;
    }
    if (unreadable.length > 0 && !body.includes('## Files not readable')) {
      section += `\n\nUnreadable files (contents not available):\n${unreadable.map((r) => `- ${r.name || 'unknown'}`).join('\n')}`;
    }
    return base + section;
  },

  isRealFileName(name, size, inVault = false) {
    if (typeof name !== 'string') return false;
    const trimmed = name.trim();
    if (!trimmed) return false;
    if (/#file_|file-service:\/\/|sediment:\/\/|asset_pointer/i.test(trimmed)) return false;
    const base = trimmed.split(/[\\/]/).pop().trim();
    if (!base) return false;
    if (/^(?:[0-9a-f]{6,}#)?file[-_][0-9a-f]{8,}/i.test(trimmed) || /^(?:[0-9a-f]{6,}#)?file[-_][0-9a-f]{8,}/i.test(base)) {
      return false;
    }
    if (/^[0-9a-f-]{16,}$/i.test(trimmed) || /^[0-9a-f-]{16,}$/i.test(base)) {
      return false;
    }
    const lowerBase = base.toLowerCase();
    const isSpecialNoExt = lowerBase === 'makefile' || lowerBase === 'dockerfile';
    const hasValidExt = /^.+\.[a-z0-9]{1,8}$/i.test(base);
    if (!hasValidExt && !isSpecialNoExt && !inVault) {
      return false;
    }
    return true;
  },

  cleanAttachmentList(list, vaultHits = null) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const hitSet = vaultHits instanceof Set
      ? vaultHits
      : (Array.isArray(vaultHits) ? new Set(vaultHits) : null);

    const checkInVault = (item) => {
      if (!item) return false;
      if (item.inVault === true || item.savedOnDevice === true) return true;
      if (hitSet) {
        if (item.hash && hitSet.has(item.hash)) return true;
        const lower = typeof item.name === 'string' ? item.name.trim().toLowerCase() : '';
        if (lower && hitSet.has(lower)) return true;
      }
      return false;
    };

    const scoreItem = (item, inV) => {
      let s = 0;
      if (item.hash) s += 4;
      if (Number(item.size) > 0) s += 2;
      if (inV || item.readable) s += 1;
      return s;
    };

    const kept = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const inV = checkInVault(raw);
      if (!this.isRealFileName(raw.name, raw.size, inV)) continue;
      const cleanName = raw.name.trim();
      const lower = cleanName.toLowerCase();
      const sz = Number(raw.size) > 0 ? Number(raw.size) : 0;
      const candidate = { ...raw, name: cleanName };
      const candScore = scoreItem(candidate, inV);

      const matchIdx = kept.findIndex((entry) => {
        if (entry._lower !== lower) return false;
        if (entry._sz === sz) return true;
        if (entry._sz === 0 || sz === 0) return true;
        return false;
      });

      if (matchIdx === -1) {
        kept.push({ item: candidate, _lower: lower, _sz: sz, _score: candScore });
      } else {
        const prev = kept[matchIdx];
        const primary = candScore > prev._score ? candidate : prev.item;
        const secondary = candScore > prev._score ? prev.item : candidate;
        const merged = {
          ...secondary,
          ...primary,
          size: Number(primary.size) > 0 ? Number(primary.size) : (Number(secondary.size) > 0 ? Number(secondary.size) : (primary.size || 0)),
          ...(primary.hash || secondary.hash ? { hash: primary.hash || secondary.hash } : {}),
          ...(primary.readable || secondary.readable ? { readable: !!(primary.readable || secondary.readable) } : {})
        };
        const mergedSz = Number(merged.size) > 0 ? Number(merged.size) : 0;
        const mergedScore = scoreItem(merged, checkInVault(merged));
        kept[matchIdx] = { item: merged, _lower: lower, _sz: mergedSz, _score: mergedScore };
      }
    }

    return kept.map((k) => k.item);
  },

  matchesSupportedSitePatterns(patterns, url) {
    if (!Array.isArray(patterns) || patterns.length === 0 || !url || typeof url !== 'string') {
      return false;
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return false;
    }
    const urlScheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    const urlHost = (parsed.hostname || '').toLowerCase();
    if (!urlHost) return false;
    const urlPathAndQuery = (parsed.pathname || '/') + (parsed.search || '');

    for (const pat of patterns) {
      if (typeof pat !== 'string') continue;
      const m = pat.match(/^(\*|https?|ftp):\/\/(\*|\*\.[^/*]+|[^/*]+)(\/.*)$/i);
      if (!m) continue;
      const patScheme = m[1].toLowerCase();
      const patHost = m[2].toLowerCase();
      const patPath = m[3];

      if (patScheme === '*') {
        if (urlScheme !== 'http' && urlScheme !== 'https') continue;
      } else if (urlScheme !== patScheme) {
        continue;
      }

      if (patHost === '*') {
        // any host allowed
      } else if (patHost.startsWith('*.')) {
        const domain = patHost.slice(2);
        if (urlHost !== domain && !urlHost.endsWith('.' + domain)) continue;
      } else if (urlHost !== patHost) {
        continue;
      }

      const pathRegexStr = '^' + patPath.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$';
      if (new RegExp(pathRegexStr).test(urlPathAndQuery)) {
        return true;
      }
    }
    return false;
  }
};

if (typeof window !== 'undefined') window.CapsuleResourceTools = CapsuleResourceTools;
if (typeof self !== 'undefined') self.CapsuleResourceTools = CapsuleResourceTools;
if (typeof module !== 'undefined' && module.exports) module.exports = CapsuleResourceTools;
