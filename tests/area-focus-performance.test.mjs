import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('inactive area pages inert only their focusables instead of the whole text tree', async () => {
  const app = await read('../src/app/App.jsx');
  const hook = await read('../src/app/useFocusableInert.js');
  const ask = await read('../src/pages/Ask.jsx');

  assert.doesNotMatch(app, /node\.inert = id !== activeArea/);
  assert.match(app, /useFocusableInert\(pageRef, !active\)/);
  assert.match(app, /aria-hidden=\{!active \|\| undefined\}/);

  // Removing the focusable container (a whole user message article) is much
  // cheaper than inerting its content; React owns this attribute so it cannot
  // be overwritten while the page is inactive.
  assert.match(ask, /tabIndex=\{message\.role === 'user' && active \? 0 : undefined\}/);

  assert.match(hook, /node\.matches\(FOCUSABLE\)/);
  assert.match(hook, /node\.closest\('\[inert\]'\)/);
  assert.match(hook, /new MutationObserver/);
  assert.match(hook, /record\.addedNodes/);
});
