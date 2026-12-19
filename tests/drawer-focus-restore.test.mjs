import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRestoreFocus,
  hasVisibleModalOrMenu,
  isTouchCompatibilityMouseDown,
  isUsableFocusTarget,
} from '../src/core/ui/focusRestore.js';

function target(name, { style = {}, closest } = {}) {
  const node = {
    name,
    isConnected: true,
    disabled: false,
    hidden: false,
    focus() { this.focused = true; },
    closest(selector) {
      if (selector === '[inert]') return closest ?? null;
      return null;
    },
    _style: { display: 'block', visibility: 'visible', ...style },
  };
  return node;
}

function makeDoc({ overlays = [], open = false, drawer = null, active = null, body = null, root = null } = {}) {
  const doc = {
    body,
    documentElement: root,
    activeElement: active,
    overlays,
    querySelectorAll(selector) {
      return selector.includes('message-menu-layer') ? overlays : [];
    },
    querySelector(selector) {
      if (selector === '.drawer-layer.is-open') return open ? {} : null;
      if (selector === '.history-drawer') return drawer;
      return null;
    },
  };
  const view = {
    getComputedStyle(node) {
      return node._style;
    },
  };
  doc.defaultView = view;
  for (const node of [body, root, drawer, active, ...overlays]) {
    if (node) node.ownerDocument = doc;
  }
  return doc;
}

test('menu target must be connected, enabled, inert-free and visible before focusing', () => {
  const link = target('menu');
  const doc = makeDoc({ active: target('active') });
  link.ownerDocument = doc;
  assert.equal(isUsableFocusTarget(link), true);

  assert.equal(isUsableFocusTarget(null), false);
  assert.equal(isUsableFocusTarget({ isConnected: true }), false);
  assert.equal(isUsableFocusTarget({ ...link, isConnected: false }), false);
  assert.equal(isUsableFocusTarget({ ...link, disabled: true }), false);
  assert.equal(isUsableFocusTarget({ ...link, hidden: true }), false);
  assert.equal(isUsableFocusTarget({ ...link, closest: () => ({ inert: true }) }), false);
  assert.equal(isUsableFocusTarget({ ...link, _style: { display: 'none', visibility: 'hidden' } }), false);
});

test('body, document root and hidden overlays are not usable restore targets', () => {
  const body = target('BODY');
  body.focus = () => {};
  const root = target('HTML');
  const hiddenMenu = target('formula-selection-menu', { style: { display: 'none', visibility: 'visible' } });
  const visibleDialog = target('dialog-layer');
  const doc = makeDoc({ overlays: [hiddenMenu], body, root });
  doc.documentElement = root;
  root.ownerDocument = doc;
  body.ownerDocument = doc;

  assert.equal(isUsableFocusTarget(body), false);
  assert.equal(isUsableFocusTarget(root), false);
  assert.equal(hasVisibleModalOrMenu(doc), false);

  const openDoc = makeDoc({ overlays: [hiddenMenu, visibleDialog] });
  assert.equal(hasVisibleModalOrMenu(openDoc), true);
});

test('focus restoration is skipped when focus was already taken or the drawer reopened', () => {
  const menu = target('menu');
  const other = target('other');
  const drawer = target('drawer');
  drawer.contains = (node) => node === drawer.focusedChild;
  const doc = makeDoc({ active: menu, drawer, open: false });
  menu.ownerDocument = doc;
  drawer.ownerDocument = doc;

  // Already on the target: do not call focus again.
  assert.equal(canRestoreFocus(menu, doc), false);

  // Focus is still inside the closing drawer.
  drawer.focusedChild = target('drawer-new');
  doc.activeElement = drawer.focusedChild;
  assert.equal(canRestoreFocus(menu, doc), true);

  // Focus is on the page body after a touch close.
  doc.activeElement = doc.body = target('BODY');
  assert.equal(canRestoreFocus(menu, doc), true);

  // Focus has moved to a new target: never steal it back.
  doc.activeElement = other;
  assert.equal(canRestoreFocus(menu, doc), false);

  // The drawer was reopened before the queued restore ran.
  doc.activeElement = doc.body;
  doc.querySelector = (selector) => selector === '.drawer-layer.is-open' ? {} : selector === '.history-drawer' ? drawer : null;
  assert.equal(canRestoreFocus(menu, doc), false);
});

test('only a left, cancelable compatibility mousedown from a touch is intercepted', () => {
  assert.equal(isTouchCompatibilityMouseDown({
    button: 0, cancelable: true, sourceCapabilities: { firesTouchEvents: true },
  }), true);
  assert.equal(isTouchCompatibilityMouseDown({
    button: 0, cancelable: true, sourceCapabilities: { firesTouchEvents: false },
  }), false);
  assert.equal(isTouchCompatibilityMouseDown({ button: 0, cancelable: true }), false);
  assert.equal(isTouchCompatibilityMouseDown({
    button: 2, cancelable: true, sourceCapabilities: { firesTouchEvents: true },
  }), false);
  assert.equal(isTouchCompatibilityMouseDown({
    button: 0, cancelable: false, sourceCapabilities: { firesTouchEvents: true },
  }), false);
});
