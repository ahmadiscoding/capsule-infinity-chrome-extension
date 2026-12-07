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

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
