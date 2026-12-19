import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('drawer animation avoids whole-tree inert and per-frame layout reads', async () => {
  const app = await read('../src/app/App.jsx');
  const drawer = await read('../src/app/HistoryDrawer.jsx');
  const areaSwipe = await read('../src/app/useAreaSwipe.js');
  const historySwipe = await read('../src/core/ui/historySwipe.js');

  // On long chats, changing the whole main frame stalled Android WebView.
  assert.doesNotMatch(app, /mainRef\.current\.inert\s*=/);
  const mainFrame = app.match(/<div\b[^>]*ref=\{mainRef\}[^>]*>/)?.[0];
  assert.ok(mainFrame);
  assert.doesNotMatch(mainFrame, /\b(?:aria-hidden|inert)\b/);
  assert.match(app, /els\.layer !== layer/);
  assert.match(app, /if \(!els \|\| els\.layer !== layer/);

  assert.match(drawer, /function handleFocusIn\(event\)/);
  assert.match(drawer, /addEventListener\('focusin', handleFocusIn\)/);
  assert.match(drawer, /removeEventListener\('focusin', handleFocusIn\)/);
  assert.match(drawer, /\.message-menu-layer, \.dialog-layer, \.formula-selection-menu/);

  // Drawer width is cached for the life of one gesture instead of reading
  // clientWidth on every touchmove.
  assert.match(areaSwipe, /let gesture = null, settling = null, peekTimer = null, width = viewport\.clientWidth, drawerWidth = 0/);
  assert.match(areaSwipe, /if \(!drawerWidth\) drawerWidth = layer\.querySelector/);
  assert.doesNotMatch(areaSwipe, /function drawerWidth\(\)/);
  assert.doesNotMatch(areaSwipe, /classList\.toggle\('is-dragging'/);

  assert.match(historySwipe, /width: 0/);
  assert.match(historySwipe, /if \(!gesture\.width\) gesture\.width = drawerWidth\(\)/);
  assert.match(historySwipe, /gesture\.width \|\| drawerWidth\(\)/);
});

test('drawer close only intercepts touch focus on X and guards deferred focus restoration', async () => {
  const drawer = await read('../src/app/HistoryDrawer.jsx');

  // Step 2: only the native X button gets a narrow touch-compatibility mousedown
  // guard; no global pointerdown blocker and no close from the press handler.
  assert.match(drawer, /aria-label="关闭抽屉" onMouseDown=\{handleCloseMouseDown\}/);
  assert.match(drawer, /if \(!isTouchCompatibilityMouseDown\(event\.nativeEvent\)\) return/);
  assert.doesNotMatch(drawer, /<div className="drawer-scrim"[^>]*onMouseDown/);
  const handler = drawer.match(/function handleCloseMouseDown\(event\) \{([\s\S]*?)\n  \}/)?.[1] || '';
  assert.match(handler, /event\.preventDefault\(\)/);
  assert.doesNotMatch(handler, /setDrawerOpen/);

  // Conversation selection is navigation, not a plain close: the old-page focus
  // restore must already be disabled before the close is queued. Setting it only
  // when the pending action runs is too late.
  const selectStart = drawer.indexOf('const select =');
  const selection = drawer.slice(selectStart, selectStart + 700);
  assert.ok(selection.indexOf('restoreFocusRef.current = false') > -1);
  assert.ok(selection.indexOf('restoreFocusRef.current = false') < selection.indexOf('onCloseThenSwitch(select)'));

  // Close restoration is single-shot and racy-safe; unmounting the shell while
  // open must not steal focus, and a reopened drawer cancels the restore check.
  assert.match(drawer, /openRef\.current = open/);
  assert.match(drawer, /if \(openRef\.current\) return/);
  assert.match(drawer, /if \(!canRestoreFocus\(previous\)\) return/);
  assert.doesNotMatch(drawer, /onDeferredFocusRestore|initialFocusFrame|createFocusRestorer/);
});
