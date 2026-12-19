import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('modal leaves the application root untouched and keeps keyboard focus contained', async () => {
  const modal = await read('../src/components/ModalFrame.jsx');
  const swipe = await read('../src/app/useAreaSwipe.js');

  // Root inert traverses every descendant and recalculates focusability; on a
  // fully loaded long conversation that was a 125 ms main-thread task.
  assert.doesNotMatch(modal, /appRoot\.inert\s*=/);
  assert.doesNotMatch(modal, /getElementById\(['"]root['"]\)|(?:set|remove)Attribute\(['"]aria-hidden['"]/);
  assert.match(modal, /document\.body\.style\.overflow = previousOverflow/);
  assert.match(modal, /previousFocus\?.isConnected\) previousFocus\.focus\(\)/);
  assert.match(modal, /document\.addEventListener\('focusin', handleFocusIn\)/);
  assert.match(modal, /document\.removeEventListener\('focusin', handleFocusIn\)/);
  assert.match(modal, /role="dialog" aria-modal="true"/);
  assert.match(modal, /tabIndex=\{-1\}/);

  // The background is no longer inert, so the area-swipe guard also checks the
  // modal layer instead of relying only on #root.inert.
  assert.match(swipe, /document\.querySelector\('\.dialog-layer'\)/);
});
