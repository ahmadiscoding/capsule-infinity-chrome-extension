const assert = require('assert');
const RT = require('../lib/resource-tools.js');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

(async () => {
  await runTest('normalizeQuery is deterministic and order-insensitive', () => {
    const q1 = RT.normalizeQuery('The Quick Brown Fox and the fox!');
    const q2 = RT.normalizeQuery('fox brown quick');
    assert.strictEqual(q1, 'brown fox quick');
    assert.strictEqual(q1, q2);
  });

  await runTest('chunk boundaries never lose or duplicate content (zero overlap) and cover all lines (with overlap)', () => {
    const lines = Array.from({ length: 120 }, (_, i) => `Line ${i + 1}: sample content value=${i * 7}`);
    const text = lines.join('\n');
    const disjoint = RT.splitIntoChunks(text, { maxChars: 300, overlapChars: 0, fileType: 'text' });
    assert.strictEqual(disjoint.map((c) => c.text).join('\n'), text);

    const overlapped = RT.splitIntoChunks(text, { maxChars: 300, overlapChars: 80, fileType: 'text' });
    const covered = new Set();
    for (const c of overlapped) {
      for (let ln = c.startLine; ln <= c.endLine; ln++) covered.add(ln);
    }
    assert.strictEqual(covered.size, lines.length);
  });

  await runTest('BM25 ranks relevant chunk first and excludes zero-score chunks', () => {
    const chunks = [
      { index: 0, text: 'alpha beta gamma delta' },
      { index: 1, text: 'indexeddb storage vault quota indexeddb' },
      { index: 2, text: 'unrelated cooking recipe pasta' }
    ];
    const idx = RT.bm25Build(chunks);
    const hits = RT.bm25Search(idx, RT.normalizeQuery('indexeddb vault'), 5);
    assert.strictEqual(hits.length, 1);
    assert.strictEqual(hits[0].chunkIndex, 1);
  });

  await runTest('buildLayer1Pack enforces tokenBudget and valid citations on 50 KB document', () => {
    const bigLines = Array.from({ length: 1000 }, (_, i) => `Section ${i}: The authentication token rotation policy requires key=${i}.`);
    const doc50k = bigLines.join('\n');
    assert.ok(doc50k.length > 50000);
    const allChunks = RT.splitIntoChunks(doc50k, { fileType: 'text' });
    const validRefs = new Set(allChunks.map((c) => c.ref));

    for (const budget of [200, 500, 2000]) {
      const pack = RT.buildLayer1Pack({
        files: [{ name: 'policy.txt', type: 'text', hash: 'abc', readable: true, text: doc50k }],
        query: 'authentication token rotation',
        tokenBudget: budget
      });
      assert.ok(pack.tokens <= budget, `Expected tokens ${pack.tokens} <= ${budget}`);
      assert.strictEqual(RT.estimateTokens(pack.markdown), pack.tokens);
      for (const ic of pack.includedChunks) {
        assert.ok(validRefs.has(ic.ref), `Invalid ref ${ic.ref}`);
      }
    }
  });

  await runTest('unreadable files appear only in Files not readable and are not summarized', () => {
    const pack = RT.buildLayer1Pack({
      files: [
        { name: 'secret.pdf', type: 'pdf', hash: 'h1', readable: false, reason: 'Contents unavailable' },
        { name: 'notes.md', type: 'markdown', hash: 'h2', readable: true, text: '# Title\nHello world' }
      ],
      query: 'secret',
      tokenBudget: 1000
    });
    assert.strictEqual(pack.skipped.length, 1);
    assert.strictEqual(pack.skipped[0].file, 'secret.pdf');
    assert.ok(pack.markdown.includes('## Files not readable'));
    assert.ok(!pack.includedChunks.some((c) => c.file === 'secret.pdf'));
  });

  await runTest('sha256Hex matches known digest for abc', async () => {
    const hex = await RT.sha256Hex('abc');
    assert.strictEqual(hex, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  await runTest('buildLayer1Pack skips overlapping chunks', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: keyword alpha beta gamma delta`);
    const doc = lines.join('\n');
    const pack = RT.buildLayer1Pack({
      files: [{ name: 'overlap.txt', type: 'text', hash: 'ov1', readable: true, text: doc }],
      query: 'keyword alpha',
      tokenBudget: 2000,
      maxChunksPerFile: 6
    });
    const ranges = pack.includedChunks.map((c) => {
      const m = c.ref.match(/^L(\d+)-(\d+)$/);
      return [Number(m[1]), Number(m[2])];
    });
    for (let i = 0; i < ranges.length; i++) {
      for (let j = i + 1; j < ranges.length; j++) {
        const overlaps = ranges[i][0] <= ranges[j][1] && ranges[i][1] >= ranges[j][0];
        assert.strictEqual(overlaps, false, `Chunks ${ranges[i]} and ${ranges[j]} overlap`);
      }
    }
  });

  await runTest('composeInjectionText handles all flag combinations', () => {
    const base = 'Base chat context';
    assert.strictEqual(RT.composeInjectionText({ content: base, includeSummary: false, resourcePack: 'PACK' }), base);
    const withDigest = RT.composeInjectionText({ content: base, includeSummary: true, resourceDigest: 'DIGEST', resourcePack: 'PACK' });
    assert.ok(withDigest.includes('## RESOURCES') && withDigest.includes('DIGEST') && !withDigest.includes('PACK'));
    const withPack = RT.composeInjectionText({ content: base, includeSummary: true, resourcePack: 'PACK' });
    assert.ok(withPack.includes('## RESOURCES') && withPack.includes('PACK'));
    const missingLocal = RT.composeInjectionText({ content: base, includeSummary: true, resourcesDetected: [{ name: 'a.pdf', readable: false }] });
    assert.ok(missingLocal.includes('not available on this device') && missingLocal.includes('a.pdf'));
  });

  await runTest('classifyFile handles broadened extensions, Makefile/Dockerfile, and unknown', () => {
    assert.strictEqual(RT.classifyFile('notebook.ipynb'), 'text');
    assert.strictEqual(RT.classifyFile('README.mdx'), 'markdown');
    assert.strictEqual(RT.classifyFile('Makefile'), 'code');
    assert.strictEqual(RT.classifyFile('Dockerfile'), 'code');
    assert.strictEqual(RT.classifyFile('build.kts'), 'code');
    assert.strictEqual(RT.classifyFile('chip.vhdl'), 'code');
    assert.strictEqual(RT.classifyFile('CMakeLists.cmake'), 'code');
    assert.strictEqual(RT.classifyFile('doc.pdf'), 'pdf');
    assert.strictEqual(RT.classifyFile('pic.png'), 'image');
    assert.strictEqual(RT.classifyFile('data.xyz'), 'unknown');
    assert.strictEqual(RT.classifyFile('noext'), 'unknown');
  });

  await runTest('cleanSeedText strips uploaded docs, attached lines, symbol-only lines, and caps length', () => {
    const raw = [
      '===========',
      '[Uploaded Document: big.txt]',
      'secret document body line',
      '[file truncated: 100 of 5000 chars]',
      '[ATTACHED FILE foo.pdf]',
      'Fix the   auth-----bug in login',
      '---'
    ].join('\n');
    const cleaned = RT.cleanSeedText(raw, 200);
    assert.strictEqual(cleaned, 'Fix the auth bug in login');
  });

  await runTest('cleanSeedText strips injected capsule wrapper and RESOURCES section', () => {
    const injected = [
      '======================================================================',
      '[CAPSULE INFINITY SYSTEM CONTEXT]',
      'The text below is an exported snapshot of a historical AI conversation.',
      '======================================================================',
      '',
      '**ACTIVE CAPSULE CONTEXT**',
      '\u2022 **Status**: In Progress',
      '\u2022 **User Intent**: Build auth',
      '',
      '---',
      '',
      '## RESOURCES',
      '',
      'Use only the excerpts below. Cite as [file:ref].'
    ].join('\n');
    assert.strictEqual(RT.cleanSeedText(injected, 200), '');

    const withQuestion = injected + '\n\nHow do I rotate the JWT secret in Supabase?';
    assert.strictEqual(RT.cleanSeedText(withQuestion, 200), 'How do I rotate the JWT secret in Supabase?');
  });

  await runTest('CAPSULE_LIMITS defines PDF limits while preserving MAX_FILE_BYTES', () => {
    assert.strictEqual(RT.CAPSULE_LIMITS.MAX_FILE_BYTES, 10 * 1024 * 1024);
    assert.strictEqual(RT.CAPSULE_LIMITS.MAX_PDF_BYTES, 100 * 1024 * 1024);
    assert.strictEqual(RT.CAPSULE_LIMITS.PDF_AUTO_CAPTURE_MAX_BYTES, 25 * 1024 * 1024);
    assert.strictEqual(RT.CAPSULE_LIMITS.PDF_AUTO_PARSE_MAX_BYTES, 25 * 1024 * 1024);
    assert.strictEqual(RT.CAPSULE_LIMITS.PDF_MAX_PAGES, 1500);
    assert.strictEqual(RT.CAPSULE_LIMITS.PDF_MAX_CHARS, 5000000);
    assert.strictEqual(RT.classifyFile('report.PDF'), 'pdf');
    assert.strictEqual(RT.classifyFile('blob', 'application/pdf'), 'pdf');
  });

  await runTest('splitPagesIntoChunks merges short pages, splits long pages, and preserves all text', () => {
    const pages = [
      { page: 1, text: 'Short page one content.' },
      { page: 2, text: 'Short page two content.' },
      { page: 3, text: 'Long page three ' + 'word '.repeat(500) },
      { page: 4, text: 'Page four after long page.' }
    ];
    const chunks = RT.splitPagesIntoChunks(pages, { maxChars: 2000 });
    assert.strictEqual(chunks[0].ref, 'p1-2');
    assert.strictEqual(chunks[0].startPage, 1);
    assert.strictEqual(chunks[0].endPage, 2);
    assert.ok(chunks[0].text.includes('Short page one content.') && chunks[0].text.includes('Short page two content.'));
    const p3Chunks = chunks.filter((c) => c.startPage === 3 && c.endPage === 3);
    assert.ok(p3Chunks.length >= 2, 'Long page 3 should split into multiple chunks');
    assert.ok(p3Chunks.every((c) => c.ref === 'p3'), 'Split page parts keep ref p3');
    assert.strictEqual(p3Chunks.map((c) => c.text).join(''), pages[2].text, 'No text lost when splitting long page');
    const last = chunks[chunks.length - 1];
    assert.strictEqual(last.ref, 'p4');
    assert.strictEqual(last.text, pages[3].text);
  });

  await runTest('isScannedLike detects <30 chars/page over >=3 pages', () => {
    assert.strictEqual(RT.isScannedLike([{ page: 1, text: '' }, { page: 2, text: 'hi' }]), false);
    assert.strictEqual(RT.isScannedLike([{ page: 1, text: '   ' }, { page: 2, text: 'p2' }, { page: 3, text: '' }]), true);
    assert.strictEqual(RT.isScannedLike([
      { page: 1, text: 'This page has plenty of extracted readable text content.' },
      { page: 2, text: 'Second page also has readable text content for testing.' },
      { page: 3, text: 'Third page brings average well over thirty characters.' }
    ]), false);
  });

  await runTest('buildLayer1Pack handles 40-page PDF within tokenBudget with valid non-overlapping page refs', () => {
    const pages = [];
    for (let i = 1; i <= 40; i++) {
      const marker = i === 17 ? 'quantum cryptography benchmark result ' : 'standard report paragraph ';
      pages.push({ page: i, text: `Page ${i} header.\n${marker.repeat(45)}` });
    }
    const pdfChunks = RT.splitPagesIntoChunks(pages, { maxChars: 2000 });
    const validRefs = new Set(pdfChunks.map((c) => c.ref));
    const pack = RT.buildLayer1Pack({
      files: [{ name: 'paper.pdf', type: 'pdf', readable: true, chunks: pdfChunks, pagesCount: 40 }],
      query: 'quantum cryptography benchmark',
      tokenBudget: 800
    });
    assert.ok(pack.tokens <= 800, `Expected <=800 tokens, got ${pack.tokens}`);
    assert.ok(pack.includedChunks.length > 0, 'Should include at least one chunk');
    assert.ok(pack.markdown.includes('[paper.pdf:p17]'), 'Should cite matching page p17');
    for (const ic of pack.includedChunks) {
      assert.ok(validRefs.has(ic.ref), `Invalid ref ${ic.ref}`);
    }
    // Verify no overlapping page ranges in included chunks
    const includedRanges = pack.includedChunks.map((ic) => pdfChunks.find((c) => c.ref === ic.ref));
    for (let a = 0; a < includedRanges.length; a++) {
      for (let b = a + 1; b < includedRanges.length; b++) {
        const overlaps = includedRanges[a].startPage <= includedRanges[b].endPage && includedRanges[a].endPage >= includedRanges[b].startPage;
        assert.strictEqual(overlaps, false, 'Page ranges must not overlap');
      }
    }
    const outlineFallback = RT.buildOutline('', 'pdf', { totalPages: 40 });
    assert.strictEqual(outlineFallback.length, 4);
    assert.strictEqual(outlineFallback[0].title, 'Pages 1-10');
    const outlineBm = RT.buildOutline('', 'pdf', { bookmarks: [{ title: 'Intro', page: 1, level: 1 }, { title: 'Results', page: 17, level: 2 }], totalPages: 40 });
    assert.strictEqual(outlineBm.length, 2);
    assert.strictEqual(outlineBm[1].ref, 'p17');
  });

  await runTest('matchesSupportedSitePatterns matches supported AI URLs and rejects spoofed/other schemes', () => {
    const patterns = [
      'https://chatgpt.com/*',
      'https://claude.ai/*',
      'https://gemini.google.com/*',
      'https://chat.deepseek.com/*',
      'https://copilot.microsoft.com/*',
      'https://perplexity.ai/*',
      'https://poe.com/*',
      'https://www.phind.com/*',
      'https://you.com/*',
      'https://kagi.com/*'
    ];
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://chatgpt.com/'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://chatgpt.com/c/abc'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://claude.ai/new'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://claude.ai/chat/abc'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://gemini.google.com/app'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://gemini.google.com/app/abc'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://chat.deepseek.com/'), true);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://example.com/'), false);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'https://chatgpt.com.evil.com/'), false);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'chrome://extensions'), false);
    assert.strictEqual(RT.matchesSupportedSitePatterns(patterns, 'http://chatgpt.com/'), false);
  });

  await runTest('isRealFileName and cleanAttachmentList filter junk pointers and dedupe real files', () => {
    assert.strictEqual(RT.isRealFileName('ae709fa3da5fc02#file_00000000d3e48208aa5a2e759985abcd', 0, false), false);
    assert.strictEqual(RT.isRealFileName('1fd6e2e3b8d76ff#file_0000000012345678abcdef', 1024, false), false);
    assert.strictEqual(RT.isRealFileName('sediment://file_0000000012345678', 0, false), false);
    assert.strictEqual(RT.isRealFileName('file-service://file-abcdef1234567890', 0, false), false);
    assert.strictEqual(RT.isRealFileName('image_asset_pointer', 0, false), false);
    assert.strictEqual(RT.isRealFileName('550e8400-e29b-41d4-a716-446655440000', 0, false), false);
    assert.strictEqual(RT.isRealFileName('lab04.pdf', 0, false), true);
    assert.strictEqual(RT.isRealFileName('Matplotlib.ipynb', 1200, false), true);
    assert.strictEqual(RT.isRealFileName('riscv1.asm', 500, false), true);
    assert.strictEqual(RT.isRealFileName('New Text Document(2).txt', 100, false), true);
    assert.strictEqual(RT.isRealFileName('Makefile', 250, false), true);
    assert.strictEqual(RT.isRealFileName('Dockerfile', 300, false), true);
    assert.strictEqual(RT.isRealFileName('abc', 100, false), false);
    assert.strictEqual(RT.isRealFileName('abc', 100, true), true);

    const dirtyList = [
      { name: 'ae709fa3da5fc02#file_00000000d3e48208aa5a2e759985abcd', type: 'image', size: 0, readable: false },
      { name: 'lab04.pdf', type: 'pdf', size: 0, readable: false },
      { name: 'LAB04.pdf', type: 'pdf', size: 84210, hash: 'hash_lab04', readable: true },
      { name: '1fd6e2e3b8d76ff#file_0000000012345678abcdef', type: 'image', size: 0 },
      { name: 'abc', type: 'text', size: 12 },
      { name: 'notes_no_ext', type: 'text', size: 42, hash: 'vault_hash_1' }
    ];
    const cleaned = RT.cleanAttachmentList(dirtyList, new Set(['vault_hash_1', 'hash_lab04']));
    assert.strictEqual(cleaned.length, 2);
    assert.strictEqual(cleaned[0].name.toLowerCase(), 'lab04.pdf');
    assert.strictEqual(cleaned[0].size, 84210);
    assert.strictEqual(cleaned[0].hash, 'hash_lab04');
    assert.strictEqual(cleaned[0].readable, true);
    assert.strictEqual(cleaned[1].name, 'notes_no_ext');
  });

  await runTest('resource-capture echo guard ignores untrusted synthetic events', () => {
    const RC = require('../content-scripts/resource-capture.js');
    assert.strictEqual(typeof RC.shouldAcceptCaptureEvent, 'function');
    assert.strictEqual(RC.shouldAcceptCaptureEvent({ isTrusted: false }), false);
    assert.strictEqual(RC.shouldAcceptCaptureEvent({ isTrusted: true }), true);
    assert.strictEqual(RC.shouldAcceptCaptureEvent(null), false);
    assert.strictEqual(RC.shouldAcceptCaptureEvent(undefined), false);
  });

  await runTest('image classification checks magic bytes, rejects fake extensions and SVG, enforces limits and note cap', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01]);
    const jpgBytes = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
    const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    const fakePngText = new TextEncoder().encode('hello this is plain text disguised as png');

    assert.strictEqual(RT.classifyWithBytes('photo.png', 'image/png', pngBytes), 'image');
    assert.strictEqual(RT.classifyWithBytes('photo.jpg', 'image/jpeg', jpgBytes), 'image');
    assert.strictEqual(RT.classifyWithBytes('anim.gif', 'image/gif', gifBytes), 'image');
    assert.strictEqual(RT.classifyWithBytes('pic.webp', 'image/webp', webpBytes), 'image');
    assert.strictEqual(RT.classifyWithBytes('pasted', '', pngBytes), 'image');

    assert.strictEqual(RT.classifyWithBytes('fake.png', 'image/png', fakePngText), 'unsupported');
    assert.strictEqual(RT.classifyFile('vector.svg', 'image/svg+xml'), 'unsupported');
    assert.strictEqual(RT.classifyWithBytes('vector.svg', 'image/svg+xml', fakePngText), 'unsupported');
    assert.strictEqual(RT.CAPSULE_LIMITS.MAX_IMAGE_BYTES, 10 * 1024 * 1024);

    // SHA-256 dedupe: same filename "image.png" with different bytes -> different hashes
    const h1 = await RT.sha256Hex(pngBytes.buffer);
    const pngBytes2 = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x02]);
    const h2 = await RT.sha256Hex(pngBytes2.buffer);
    const h1Again = await RT.sha256Hex(pngBytes.buffer);
    assert.notStrictEqual(h1, h2);
    assert.strictEqual(h1, h1Again);

    // Note trimming & 500-char cap
    const longNote = '  ' + 'x'.repeat(620) + '  ';
    const normalized = RT.normalizeResourceNote(longNote);
    assert.strictEqual(normalized.length, 500);
  });

  await runTest('buildLayer1Pack and composeInjectionText handle images, notes, budget priority, and Context-only mode', () => {
    // 1) Pack with only images (with and without note)
    const imgOnly = RT.buildLayer1Pack({
      files: [
        { name: 'screen1.png', type: 'image', kind: 'image', note: 'Login modal error' },
        { name: 'screen2.jpg', type: 'image', kind: 'image', note: '' }
      ],
      tokenBudget: 2000
    });
    assert.ok(imgOnly.markdown.includes('## Images'));
    assert.ok(imgOnly.markdown.includes('screen1.png: "Login modal error" (image file, not readable as text; attach it to share it)'));
    assert.ok(imgOnly.markdown.includes('screen2.jpg (image file, not readable as text; attach it to share it)'));
    assert.ok(!imgOnly.markdown.includes('Files not readable'));

    // 2) Mixed + budget priority: Images section dropped before text excerpts
    const bigText = Array.from({ length: 10 }, (_, i) => `Line ${i + 1}: core algorithm explanation alpha beta.`).join('\n');
    const mixed = RT.buildLayer1Pack({
      files: [
        { name: 'algo.txt', type: 'text', readable: true, text: bigText },
        { name: 'diagram.png', type: 'image', kind: 'image', note: 'Architecture diagram' }
      ],
      query: 'algorithm',
      tokenBudget: 170
    });
    assert.ok(mixed.tokens <= 170, `Expected <= 170 tokens, got ${mixed.tokens}`);
    assert.ok(!mixed.markdown.includes('## Images'), 'Images section should be dropped first to fit budget');
    assert.ok(mixed.includedChunks.length >= 1, 'Text excerpts should be kept when Images section is dropped');

    // 3) Long note is capped at 500 chars
    const longPack = RT.buildLayer1Pack({
      files: [{ name: 'pic.webp', type: 'image', kind: 'image', note: 'z'.repeat(700) }],
      tokenBudget: 2000
    });
    assert.ok(longPack.markdown.includes(`"${'z'.repeat(500)}"`));
    assert.ok(!longPack.markdown.includes('z'.repeat(501)));

    // 4) Context-only mode includes Images ONLY when linked images exist
    const ctxNoImg = RT.composeInjectionText({
      content: 'Base summary',
      includeSummary: false,
      resourcesDetected: [{ name: 'notes.txt', type: 'text', hash: 'h1', readable: true }]
    });
    assert.strictEqual(ctxNoImg, 'Base summary');

    const ctxWithImg = RT.composeInjectionText({
      content: 'Base summary',
      includeSummary: false,
      resourcesDetected: [{ name: 'bug.png', type: 'image', hash: 'img1' }],
      imageNotes: { img1: 'Red error banner' }
    });
    assert.ok(ctxWithImg.includes('## Images'));
    assert.ok(ctxWithImg.includes('bug.png: "Red error banner" (image file, not readable as text; attach it to share it)'));
  });

  await runTest('cleanAttachmentList drops junk image pointers while keeping real user image uploads', () => {
    const list = [
      { name: 'ae709fa3da5fc02#file_00000000d3e48208aa5a2e759985abcd', type: 'image', size: 0, readable: false },
      { name: 'file-service://file-abc123def456', type: 'image', size: 0, readable: false },
      { name: 'ui-screenshot.png', type: 'image', size: 48200, hash: 'img_hash_1', readable: false },
      { name: 'UI-Screenshot.png', type: 'image', size: 0, readable: false }
    ];
    const cleaned = RT.cleanAttachmentList(list, new Set(['img_hash_1']));
    assert.strictEqual(cleaned.length, 1);
    assert.strictEqual(cleaned[0].name, 'ui-screenshot.png');
    assert.strictEqual(cleaned[0].hash, 'img_hash_1');
    assert.strictEqual(cleaned[0].size, 48200);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
