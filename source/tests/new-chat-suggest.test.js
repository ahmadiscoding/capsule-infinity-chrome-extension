'use strict';

const assert = require('assert');
const NS = require('../content-scripts/new-chat-suggest.js');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

const NOW = 1700000000000;
const WIN = NS.SUGGEST_LIMITS.WINDOW_MS;

runTest('empty list returns null', () => {
  assert.strictEqual(NS.pickSuggestion({ capsules: [], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' }), null);
});

runTest('window edges: exact boundary included, 1ms past excluded', () => {
  const atEdge = { id: 'cap-edge', title: 'Edge', createdAt: NOW - WIN, sourceUrl: 'https://claude.ai/chat/1' };
  const pastEdge = { id: 'cap-past', title: 'Past', createdAt: NOW - WIN - 1, sourceUrl: 'https://claude.ai/chat/2' };
  const hit = NS.pickSuggestion({ capsules: [atEdge], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' });
  assert.strictEqual(hit && hit.id, 'cap-edge');
  const miss = NS.pickSuggestion({ capsules: [pastEdge], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' });
  assert.strictEqual(miss, null);
});

runTest('used and dismissed capsules are excluded', () => {
  const c1 = { id: 'c1', title: 'One', createdAt: NOW - 1000, sourceUrl: 'https://claude.ai/chat/1' };
  const c2 = { id: 'c2', title: 'Two', createdAt: NOW - 2000, sourceUrl: 'https://claude.ai/chat/2' };
  const c3 = { id: 'c3', title: 'Three', createdAt: NOW - 3000, sourceUrl: 'https://claude.ai/chat/3' };
  const res = NS.pickSuggestion({
    capsules: [c1, c2, c3],
    state: { c1: { state: 'used', at: NOW - 500 }, c2: { state: 'dismissed', at: NOW - 400 } },
    now: NOW,
    currentUrl: 'https://chatgpt.com/'
  });
  assert.strictEqual(res && res.id, 'c3');
});

runTest('same-chat sourceUrl is excluded using normalized origin+pathname', () => {
  const same = { id: 'same', title: 'Same', createdAt: NOW - 1000, sourceUrl: 'https://chatgpt.com/?model=gpt-4#top' };
  const other = { id: 'other', title: 'Other', createdAt: NOW - 2000, sourceUrl: 'https://chatgpt.com/c/abc' };
  const res = NS.pickSuggestion({ capsules: [same, other], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' });
  assert.strictEqual(res && res.id, 'other');
});

runTest('capsule without resources returns fileCount=0, hasPack=false, packTokens=0 and no content', () => {
  const c = { id: 'plain', title: 'Plain Chat', content: 'SECRET_CONTENT', createdAt: NOW - 5000, platform: 'claude', sourceUrl: 'https://claude.ai/chat/9' };
  const res = NS.pickSuggestion({ capsules: [c], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' });
  assert.deepStrictEqual(Object.keys(res).sort(), ['createdAt', 'fileCount', 'hasPack', 'id', 'packTokens', 'platform', 'title']);
  assert.strictEqual(res.fileCount, 0);
  assert.strictEqual(res.hasPack, false);
  assert.strictEqual(res.packTokens, 0);
  assert.strictEqual('content' in res, false);
});

runTest('newest capsule wins and metadata reflects resourceIds/packTokens', () => {
  const older = { id: 'old', title: 'Older', createdAt: NOW - 50000, sourceUrl: 'https://claude.ai/chat/1' };
  const newer = {
    id: 'new',
    title: 'Newer',
    createdAt: NOW - 10000,
    platform: 'chatgpt',
    sourceUrl: 'https://chatgpt.com/c/99',
    resourceIds: ['h1', 'h2'],
    resourcePack: 'A'.repeat(400)
  };
  const res = NS.pickSuggestion({ capsules: [older, newer], state: {}, now: NOW, currentUrl: 'https://claude.ai/new' });
  assert.strictEqual(res.id, 'new');
  assert.strictEqual(res.fileCount, 2);
  assert.strictEqual(res.hasPack, true);
  assert.strictEqual(res.packTokens, 100);
});

runTest('title cleaning strips wrappers/prefixes and caps at 28 chars with ellipsis', () => {
  const dirty = '==================\n[CAPSULE INFINITY SYSTEM CONTEXT]\nThe text below is an exported snapshot.\n==================\n\nYou said: Build a super long distributed cache invalidation strategy for microservices';
  const cleaned = NS.cleanChipTitle(dirty);
  assert.ok(cleaned.length <= 28, `Expected <=28 chars, got ${cleaned.length}: "${cleaned}"`);
  assert.ok(cleaned.endsWith('\u2026'), `Expected ellipsis at end: "${cleaned}"`);
  assert.ok(!cleaned.includes('CAPSULE INFINITY'), 'Wrapper should be stripped');
  assert.ok(!/^You said/i.test(cleaned), 'Speaker prefix should be stripped');
});

runTest('pickSuggestion filters junk asset pointers from resourcesDetected fileCount', () => {
  const cap = {
    id: 'cap-junk',
    title: 'Lab 04 Review',
    createdAt: NOW - 1000,
    sourceUrl: 'https://chatgpt.com/c/abc',
    resourceIds: ['hash-lab04'],
    resourcesDetected: [
      { name: 'lab04.pdf', type: 'pdf', size: 120000, hash: 'hash-lab04', readable: true },
      { name: 'ae709fa3da5fc02#file_00000000d3e48208aa5a2e759985abcd', type: 'image', size: 0, readable: false },
      { name: '1fd6e2e3b8d76ff#file_0000000012345678abcdef', type: 'image', size: 0, readable: false }
    ]
  };
  const sug = NS.pickSuggestion({ capsules: [cap], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' });
  assert.ok(sug);
  assert.strictEqual(sug.fileCount, 1);
});

runTest('pickSuggestion counts real linked images and ignores junk pointers', () => {
  const cap = {
    id: 'cap-img',
    title: 'UI Bug Screenshot',
    createdAt: NOW - 1000,
    sourceUrl: 'https://claude.ai/chat/123',
    resourceIds: ['img_hash_1'],
    resourcesDetected: [
      { name: 'bug.png', type: 'image', size: 24576, hash: 'img_hash_1', readable: false },
      { name: '1fd6e2e3b8d76ff#file_0000000012345678abcdef', type: 'image', size: 0, readable: false }
    ]
  };
  const sug = NS.pickSuggestion({ capsules: [cap], state: {}, now: NOW, currentUrl: 'https://chatgpt.com/' });
  assert.ok(sug);
  assert.strictEqual(sug.fileCount, 1);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
