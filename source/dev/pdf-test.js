// DEV ONLY: source/dev/ must be removed before building a store release.
(async function () {
  const out = document.getElementById('out');
  const lines = [];
  const log = (ok, msg) => {
    lines.push(`${ok ? 'PASS' : 'FAIL'}: ${msg}`);
    out.textContent = lines.join('\n');
  };

  const sendMsg = (msg) => new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(resp || {});
    });
  });

  function escPdfStr(s) {
    return String(s || '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  function buildMultiPagePdf(pageTexts) {
    const numPages = pageTexts.length;
    // Obj 1: Catalog, Obj 2: Pages, Obj 3: Font
    // For page i (0-based): Page obj = 4 + i*2, Content obj = 5 + i*2
    const kidsRefs = [];
    for (let i = 0; i < numPages; i++) kidsRefs.push(`${4 + i * 2} 0 R`);

    const objs = [
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      `2 0 obj << /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${numPages} >> endobj`,
      '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
    ];

    for (let i = 0; i < numPages; i++) {
      const pageObjNum = 4 + i * 2;
      const contentObjNum = 5 + i * 2;
      const text = pageTexts[i] || '';
      const stream = text
        ? `BT /F1 12 Tf 72 720 Td (${escPdfStr(text)}) Tj ET`
        : '';
      objs.push(`${pageObjNum} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >> endobj`);
      objs.push(`${contentObjNum} 0 obj << /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`);
    }

    let pdfStr = '%PDF-1.4\n';
    const offsets = [0];
    for (const o of objs) {
      offsets.push(pdfStr.length);
      pdfStr += o + '\n';
    }
    const xrefOffset = pdfStr.length;
    pdfStr += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
      pdfStr += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }
    pdfStr += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    const bytes = new Uint8Array(pdfStr.length);
    for (let i = 0; i < pdfStr.length; i++) bytes[i] = pdfStr.charCodeAt(i);
    return bytes;
  }

  async function uploadBytes(name, bytes) {
    const uploadId = 'pdf_test_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    const sRes = await sendMsg({ type: 'RESOURCE_PUT_START', uploadId, meta: { name, mime: 'application/pdf', size: bytes.length } });
    if (sRes.error) throw new Error('PUT_START: ' + sRes.error);
    let bin = '';
    for (let j = 0; j < bytes.length; j += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(j, j + 8192));
    }
    const cRes = await sendMsg({ type: 'RESOURCE_PUT_CHUNK', uploadId, index: 0, base64: btoa(bin) });
    if (cRes.error) throw new Error('PUT_CHUNK: ' + cRes.error);
    const eRes = await sendMsg({ type: 'RESOURCE_PUT_END', uploadId });
    if (eRes.error) throw new Error('PUT_END: ' + eRes.error);
    return eRes;
  }

  async function waitForParse(hash, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const st = await sendMsg({ type: 'RESOURCE_PARSE_STATUS', hash });
      if (st && !st.error && ['ok', 'scanned', 'failed', 'cancelled'].includes(st.status)) {
        return st;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('Timed out waiting for PDF parse');
  }

  let hash1 = null;
  let hash2 = null;
  try {
    const marker = 'CAPSULE_PDF_MARKER_PAGE2';
    const pdf1Bytes = buildMultiPagePdf([
      'Page one introduction paragraph with enough readable text to avoid scanned classification.',
      `Page two contains the secret test token ${marker} along with supporting text sentences.`,
      'Page three conclusion paragraph summarizing the results cleanly for chunking checks.'
    ]);
    const pdf2Bytes = buildMultiPagePdf(['', '', '']);

    // 1. Upload & parse 3-page PDF with marker on page 2
    const up1 = await uploadBytes('dev-3page-test.pdf', pdf1Bytes);
    hash1 = up1.hash;
    await sendMsg({ type: 'RESOURCE_PARSE_PDF', hash: hash1 });
    const st1 = await waitForParse(hash1);

    log(st1.status === 'ok' && st1.readable === true && st1.pages === 3, `3-page PDF parsed: status=${st1.status} readable=${st1.readable} pages=${st1.pages} tokens=${st1.tokens}`);

    const chunks1 = await CapsuleVault.getChunks(hash1);
    const hasMarker = chunks1.some((c) => typeof c.text === 'string' && c.text.includes(marker) && c.startPage <= 2 && c.endPage >= 2);
    log(hasMarker, `page 2 chunk contains marker "${marker}" (chunks=${chunks1.length})`);

    const refsValid = chunks1.length > 0 && chunks1.every((c) => /^p\d+(?:-\d+)?$/.test(c.ref));
    const pack = await sendMsg({ type: 'RESOURCE_BUILD_PACK', hashes: [hash1], query: marker, tokenBudget: 1000 });
    const validRefSet = new Set(chunks1.map((c) => c.ref));
    const packRefsValid = !pack.error && Array.isArray(pack.includedChunks) && pack.includedChunks.length > 0 && pack.includedChunks.every((ic) => validRefSet.has(ic.ref));
    log(refsValid && packRefsValid, `chunk refs valid and RESOURCE_BUILD_PACK cites valid page ref (${(pack.includedChunks || []).map((x) => x.ref).join(', ')})`);

    // 2. Upload & parse empty 3-page PDF -> scanned
    const up2 = await uploadBytes('dev-empty-scanned.pdf', pdf2Bytes);
    hash2 = up2.hash;
    await sendMsg({ type: 'RESOURCE_PARSE_PDF', hash: hash2 });
    const st2 = await waitForParse(hash2);
    log(st2.status === 'scanned' && st2.readable === false && st2.pages === 3, `empty 3-page PDF ends scanned: status=${st2.status} readable=${st2.readable} pages=${st2.pages}`);

    // 3. Re-upload same PDF 1 -> deduped, does not re-parse
    const up1Again = await uploadBytes('dev-3page-test.pdf', pdf1Bytes);
    const parseAgain = await sendMsg({ type: 'RESOURCE_PARSE_PDF', hash: up1Again.hash });
    log(up1Again.hash === hash1 && up1Again.deduped === true && up1Again.parseStatus === 'ok' && parseAgain.alreadyParsed === true, `re-uploading same PDF does not re-parse (deduped=${up1Again.deduped}, alreadyParsed=${parseAgain.alreadyParsed})`);
  } catch (err) {
    log(false, err?.message || String(err));
  } finally {
    if (hash1) await sendMsg({ type: 'RESOURCE_DELETE', hash: hash1 }).catch(() => {});
    if (hash2) await sendMsg({ type: 'RESOURCE_DELETE', hash: hash2 }).catch(() => {});
  }
})();
