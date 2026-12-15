// DEV ONLY: source/dev/ must be removed before building a store release.
(async function () {
  const out = document.getElementById('out');
  const lines = [];
  const log = (ok, msg) => {
    lines.push(`${ok ? 'PASS' : 'FAIL'}: ${msg}`);
    out.textContent = lines.join('\n');
  };

  try {
    await CapsuleVault.open();
    log(true, 'open() in chrome-extension: origin');

    const text1MB = 'Line of test data for vault.\n'.repeat(40000);
    const blob = new Blob([text1MB], { type: 'text/plain' });
    const hash = await CapsuleResourceTools.sha256Hex(await blob.arrayBuffer());

    const inserted = await CapsuleVault.putResource({
      hash, name: 'test-1mb.txt', type: 'text', mime: 'text/plain',
      size: blob.size, blob, readable: true, addedAt: Date.now()
    });
    log(inserted === true, `putResource() inserted=${inserted} size=${blob.size}`);

    const deduped = await CapsuleVault.putResource({
      hash, name: 'test-1mb.txt', type: 'text', mime: 'text/plain',
      size: blob.size, blob, readable: true, addedAt: Date.now()
    });
    log(deduped === false, `putResource() dedupe no-op=${deduped}`);

    const foundMeta = await CapsuleVault.findByNameSize('test-1mb.txt', blob.size);
    log(foundMeta && foundMeta.hash === hash && !('blob' in foundMeta), 'findByNameSize() returns record without blob');
    const notFound = await CapsuleVault.findByNameSize('missing.txt', 123);
    log(notFound === null, 'findByNameSize() returns null for missing file');

    const got = await CapsuleVault.getResource(hash);
    log(got && got.hash === hash && got.blob && got.blob.size === blob.size && !got.text, 'getResource() returns blob without text field');

    const chunks = CapsuleResourceTools.splitIntoChunks(text1MB, { fileType: 'text' });
    await CapsuleVault.putChunks(hash, chunks);
    const gotChunks = await CapsuleVault.getChunks(hash);
    log(gotChunks.length === chunks.length, `putChunks/getChunks count=${gotChunks.length}`);

    await CapsuleVault.linkCapsule('test-cap-1', [hash]);
    const links = await CapsuleVault.getLinks('test-cap-1');
    log(links.length === 1 && links[0] === hash, 'linkCapsule/getLinks');

    const stBefore = await CapsuleVault.stats();
    log(stBefore.resources >= 1 && stBefore.chunks >= chunks.length && stBefore.totalBytes >= blob.size, `stats() before delete: ${JSON.stringify(stBefore)}`);

    const siteText = 'Extracted PDF text from chat.\n'.repeat(100);
    const siteBlob = new Blob([siteText], { type: 'text/plain' });
    const siteHash = await CapsuleResourceTools.sha256Hex(await siteBlob.arrayBuffer());
    await CapsuleVault.putResource({
      hash: siteHash, name: 'chat-doc.pdf', type: 'text', origType: 'pdf', mime: 'text/plain',
      size: siteBlob.size, blob: siteBlob, readable: true, tokens: CapsuleResourceTools.estimateTokens(siteText), addedAt: Date.now()
    });
    const siteMeta = await CapsuleVault.findByNameSize('chat-doc.pdf', siteBlob.size);
    log(siteMeta && siteMeta.origType === 'pdf' && siteMeta.type === 'text' && siteMeta.readable === true, 'siteText path stores origType=pdf and readable=true');
    await CapsuleVault.deleteResource(siteHash);

    const listed = await CapsuleVault.listResources();
    log(Array.isArray(listed) && listed.some((r) => r.hash === hash && !r.blob && !r.text), `listResources() returned ${listed.length} metadata entries without blobs`);

    await CapsuleVault.deleteResource(hash);
    const hasAfter = await CapsuleVault.hasResource(hash);
    const chunksAfter = await CapsuleVault.getChunks(hash);
    log(!hasAfter && chunksAfter.length === 0, 'deleteResource() removed resource and chunks');

    await CapsuleVault.putResource({
      hash: siteHash, name: 'clear-all-test.txt', type: 'text', mime: 'text/plain',
      size: siteBlob.size, blob: siteBlob, readable: true, addedAt: Date.now()
    });
    await CapsuleVault.clearAll();
    const stCleared = await CapsuleVault.stats();
    const linksCleared = await CapsuleVault.getLinks('test-cap-1');
    log(stCleared.resources === 0 && stCleared.chunks === 0 && linksCleared.length === 0, 'clearAll() emptied resources, chunks, digests, and links');
  } catch (err) {
    log(false, err?.message || String(err));
  }
})();
