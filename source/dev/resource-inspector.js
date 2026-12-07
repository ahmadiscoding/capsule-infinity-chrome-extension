// DEV ONLY: source/dev/ must be removed before building a store release.
(function () {
  'use strict';

  let lastSummary = null;

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderTable(containerId, headers, rows) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!rows || rows.length === 0) {
      el.innerHTML = '<div class="empty">None</div>';
      return;
    }
    const thead = `<tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>`;
    const tbody = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
    el.innerHTML = `<table><thead>${thead}</thead><tbody>${tbody}</tbody></table>`;
  }

  async function readVaultSummary() {
    const db = await CapsuleVault.open();
    const tx = db.transaction(['resources', 'chunks', 'links'], 'readonly');
    const resources = await CapsuleVault._reqToPromise(tx.objectStore('resources').getAll());
    const links = await CapsuleVault._reqToPromise(tx.objectStore('links').getAll());
    const chunkCountByHash = new Map();
    await new Promise((resolve, reject) => {
      const req = tx.objectStore('chunks').openKeyCursor();
      req.onsuccess = (e) => {
        const cur = e.target.result;
        if (!cur) { resolve(); return; }
        const h = Array.isArray(cur.key) ? cur.key[0] : null;
        if (h) chunkCountByHash.set(h, (chunkCountByHash.get(h) || 0) + 1);
        cur.continue();
      };
      req.onerror = () => reject(req.error);
    });
    await CapsuleVault._txComplete(tx);

    return {
      vaultResources: (resources || []).map((r) => ({
        hashShort: String(r.hash || '').slice(0, 8),
        name: String(r.name || ''),
        type: String(r.type || ''),
        size: Number(r.size || 0),
        readable: !!r.readable,
        chunkCount: chunkCountByHash.get(r.hash) || 0
      })),
      vaultLinks: (links || []).map((l) => ({
        capsuleIdShort: String(l.capsuleId || '').slice(0, 8),
        hashesCount: Array.isArray(l.hashes) ? l.hashes.length : 0
      }))
    };
  }

  async function loadSummary() {
    const statusEl = document.getElementById('status');
    statusEl.textContent = 'Loading...';
    try {
      const vaultData = await readVaultSummary();
      const storage = await chrome.storage.local.get(['ciCapturedByUrl', 'capsules', 'ciDebug']);
      const capturedMap = (storage.ciCapturedByUrl && typeof storage.ciCapturedByUrl === 'object') ? storage.ciCapturedByUrl : {};
      const capturedByUrl = Object.entries(capturedMap).map(([url, list]) => ({
        url,
        count: Array.isArray(list) ? list.length : 0
      }));
      const capsules = (Array.isArray(storage.capsules) ? storage.capsules : []).map((c) => ({
        title: String(c.title || 'Untitled').slice(0, 30),
        includeSummary: !!c.includeSummary,
        linkFiles: !!c.linkFiles,
        idsCount: Array.isArray(c.resourceIds) ? c.resourceIds.length : 0,
        packLen: typeof c.resourcePack === 'string' ? c.resourcePack.length : 0,
        queryLen: typeof c.resourceQuery === 'string' ? c.resourceQuery.length : 0,
        detectedCount: Array.isArray(c.resourcesDetected) ? c.resourcesDetected.length : 0
      }));

      lastSummary = {
        generatedAt: new Date().toISOString(),
        ciDebug: storage.ciDebug === true,
        vaultResources: vaultData.vaultResources,
        vaultLinks: vaultData.vaultLinks,
        ciCapturedByUrl: capturedByUrl,
        capsules
      };

      renderTable(
        'secResources',
        ['Hash (8)', 'Name', 'Type', 'Size (B)', 'Readable', 'Chunks'],
        lastSummary.vaultResources.map((r) => [r.hashShort, r.name, r.type, r.size, r.readable, r.chunkCount])
      );
      renderTable(
        'secLinks',
        ['Capsule ID (8)', 'Hashes Count'],
        lastSummary.vaultLinks.map((l) => [l.capsuleIdShort, l.hashesCount])
      );
      renderTable(
        'secCaptured',
        ['URL', 'Files Count'],
        lastSummary.ciCapturedByUrl.map((u) => [u.url, u.count])
      );
      renderTable(
        'secCapsules',
        ['Title (<=30)', 'includeSummary', 'linkFiles', 'idsCount', 'packLen', 'queryLen', 'detectedCount'],
        lastSummary.capsules.map((c) => [c.title, c.includeSummary, c.linkFiles, c.idsCount, c.packLen, c.queryLen, c.detectedCount])
      );
      statusEl.textContent = `Loaded (${lastSummary.vaultResources.length} vault resources, ${lastSummary.capsules.length} capsules)`;
    } catch (err) {
      statusEl.textContent = `Error: ${err?.message || String(err)}`;
    }
  }

  document.getElementById('btnRefresh')?.addEventListener('click', loadSummary);
  document.getElementById('btnCopyJson')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('status');
    if (!lastSummary) await loadSummary();
    if (!lastSummary) return;
    const text = JSON.stringify(lastSummary, null, 2);
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    statusEl.textContent = 'Diagnostics JSON copied to clipboard.';
  });

  loadSummary();
})();
