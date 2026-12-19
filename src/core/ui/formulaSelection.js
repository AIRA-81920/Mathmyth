import { copyPlainText } from './clipboard.js';

const FORMULA_SELECTOR = '.math-markdown .katex';
const SELECTED_CLASS = 'is-formula-selected';
const DISPLAY_ATTR = 'data-formula-display';
const INSTALL_KEY = '__mathmythFormulaSelection';
const MENU_DELAY_MS = 140;
const COPY_FEEDBACK_MS = 650;

let composerInsert = null;

export function registerFormulaComposer(insert) {
  if (typeof insert !== 'function') return () => {};
  composerInsert = insert;
  return () => { if (composerInsert === insert) composerInsert = null; };
}

const COPY_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const SEARCH_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';

function elementOf(node) {
  if (!node) return null;
  return node.nodeType === 1 ? node : node.parentElement;
}

function closestFormula(node) {
  const element = elementOf(node);
  return element?.closest?.(FORMULA_SELECTOR) ?? null;
}

function formulaList(range) {
  if (!range) return [];
  const start = closestFormula(range.startContainer);
  const end = closestFormula(range.endContainer);
  if (start && start === end) return [start];

  const common = elementOf(range.commonAncestorContainer);
  if (!common) return [];
  const owner = common.closest?.(FORMULA_SELECTOR);
  if (owner) return [owner];

  const result = [];
  for (const formula of common.querySelectorAll(FORMULA_SELECTOR)) {
    if (range.intersectsNode(formula)) result.push(formula);
  }
  return result;
}

function annotationText(formula) {
  const text = formula.querySelector('.katex-mathml annotation[encoding="application/x-tex"]')?.textContent;
  return text == null ? null : text.trim();
}

function isDisplayFormula(formula) {
  return formula.getAttribute(DISPLAY_ATTR) === 'true' || Boolean(formula.closest('.katex-display'));
}

function setDisplayMarkers(formulas) {
  for (const formula of formulas) {
    formula.setAttribute(DISPLAY_ATTR, formula.closest('.katex-display') ? 'true' : 'false');
  }
}

function clearDisplayMarkers(formulas) {
  for (const formula of formulas) formula.removeAttribute(DISPLAY_ATTR);
}

function singleFormulaSource(fragment, formula) {
  const source = annotationText(formula);
  if (source === null) return null;
  const rest = fragment.cloneNode(true);
  rest.querySelector('.katex')?.remove();
  return rest.textContent.trim() ? null : source;
}

// Read a selection into the exact payload used by both native copy and the
// floating menu. A formula-only selection stays bare TeX; mixed prose keeps
// Markdown delimiters so it can be pasted back as Markdown.
function snapshotSelection(range) {
  if (!range || !formulaList(range).length) return null;

  const copyRange = range.cloneRange();
  const start = closestFormula(copyRange.startContainer);
  if (start) copyRange.setStartBefore(start);
  const end = closestFormula(copyRange.endContainer);
  if (end) copyRange.setEndAfter(end);

  const targets = formulaList(copyRange);
  if (!targets.length) return null;
  setDisplayMarkers(targets);
  let fragment;
  try {
    fragment = copyRange.cloneContents();
  } catch {
    return null;
  } finally {
    clearDisplayMarkers(targets);
  }

  const clonedFormulas = [...fragment.querySelectorAll('.katex')];
  if (clonedFormulas.length === 1) {
    const source = singleFormulaSource(fragment, clonedFormulas[0]);
    if (source !== null) {
      return {
        kind: 'single', copyText: source, source,
        display: isDisplayFormula(clonedFormulas[0]),
        anchor: targets[0],
      };
    }
  }

  for (const formula of clonedFormulas) {
    const source = annotationText(formula);
    if (source === null) continue;
    const display = isDisplayFormula(formula);
    const delimiter = display ? '$$' : '$';
    formula.replaceWith(fragment.ownerDocument.createTextNode(delimiter + source + delimiter));
  }

  const text = fragment.textContent ?? '';
  if (!text) return null;
  return { kind: 'mixed', copyText: text, anchor: targets[0] };
}

function copySelection(event) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount || !event.clipboardData) return;
  const snapshot = snapshotSelection(selection.getRangeAt(0));
  if (!snapshot) return;
  event.clipboardData.setData('text/plain', snapshot.copyText);
  event.preventDefault();
}

function createMenu() {
  const menu = document.createElement('div');
  menu.className = 'formula-selection-menu';
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', '公式操作');
  menu.innerHTML = `
    <button type="button" class="formula-selection-action" data-formula-action="copy" role="menuitem" title="复制公式的 LaTeX 源码">
      <span class="formula-selection-action-icon" aria-hidden="true">${COPY_ICON}</span>
      <span class="formula-selection-action-label">复制</span>
    </button>
    <button type="button" class="formula-selection-action" data-formula-action="ask" role="menuitem" title="把这段公式带入输入框">
      <span class="formula-selection-action-icon" aria-hidden="true">${SEARCH_ICON}</span>
      <span class="formula-selection-action-label">有问题…</span>
    </button>
  `;
  return menu;
}

export function installFormulaSelection() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
  if (typeof globalThis[INSTALL_KEY] === 'function') return globalThis[INSTALL_KEY];

  let frame = 0;
  let selected = new Set();
  let menuTimer = 0;
  let feedbackTimer = 0;
  let pointerGuard = false;
  let locking = false;
  let currentSnapshot = null;
  let menuShown = false;
  let menu = null;
  let copyButton = null;
  let copyIcon = null;
  let copyLabel = null;
  let askButton = null;

  const resetCopyButton = () => {
    if (!copyButton) return;
    copyIcon.innerHTML = COPY_ICON;
    copyLabel.textContent = '复制';
    copyButton.removeAttribute('aria-busy');
  };

  const clearHighlight = () => {
    for (const formula of selected) formula.classList.remove(SELECTED_CLASS);
    selected = new Set();
  };

  const paint = () => {
    frame = 0;
    const selection = window.getSelection();
    const next = new Set(selection && !selection.isCollapsed && selection.rangeCount
      ? formulaList(selection.getRangeAt(0))
      : []);

    for (const formula of selected) {
      if (!next.has(formula)) formula.classList.remove(SELECTED_CLASS);
    }
    for (const formula of next) formula.classList.add(SELECTED_CLASS);
    selected = next;
  };

  const schedulePaint = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };

  const hideMenu = (force = false) => {
    if (menuShown && !force && locking) return;
    if (menuTimer) { clearTimeout(menuTimer); menuTimer = 0; }
    if (feedbackTimer) { clearTimeout(feedbackTimer); feedbackTimer = 0; }
    if (menu) {
      menu.hidden = true;
      menu.style.visibility = '';
    }
    menuShown = false;
    currentSnapshot = null;
    locking = false;
    resetCopyButton();
  };

  const showMenu = (snapshot) => {
    if (!menu || !snapshot || snapshot.kind !== 'single') return;
    if (!snapshot.anchor?.isConnected) return;
    resetCopyButton();
    locking = false;
    currentSnapshot = snapshot;
    askButton.hidden = typeof composerInsert !== 'function';

    menu.style.visibility = 'hidden';
    menu.hidden = false;
    const anchor = snapshot.anchor.getBoundingClientRect();
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    if (!width || !height) { hideMenu(true); return; }

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const margin = 8;
    const gap = 8;
    let top = anchor.top - height - gap;
    if (top < margin) top = anchor.bottom + gap;
    if (top + height > viewportHeight - margin) top = Math.max(margin, viewportHeight - height - margin);
    let left = anchor.left + (anchor.width - width) / 2;
    left = Math.min(Math.max(margin, left), Math.max(margin, viewportWidth - width - margin));

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.visibility = 'visible';
    menuShown = true;
  };

  const refreshMenu = () => {
    menuTimer = 0;
    if (menuShown || pointerGuard || locking) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const snapshot = snapshotSelection(selection.getRangeAt(0));
    if (!snapshot || snapshot.kind !== 'single') return;
    showMenu(snapshot);
  };

  const copyCurrent = async () => {
    if (!currentSnapshot || locking) return;
    locking = true;
    const snapshot = currentSnapshot;
    copyButton?.setAttribute('aria-busy', 'true');
    const copied = await copyPlainText(snapshot.copyText);
    if (!menuShown || currentSnapshot !== snapshot) { locking = false; return; }
    if (!copied) {
      copyLabel.textContent = '复制失败';
      feedbackTimer = setTimeout(() => {
        feedbackTimer = 0;
        locking = false;
        resetCopyButton();
      }, 900);
      return;
    }
    copyIcon.innerHTML = CHECK_ICON;
    copyLabel.textContent = '已复制';
    feedbackTimer = setTimeout(() => {
      feedbackTimer = 0;
      locking = false;
      hideMenu(true);
      dropUnchangedSelection(snapshot);
    }, COPY_FEEDBACK_MS);
  };

  const dropUnchangedSelection = (snapshot) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const current = snapshotSelection(selection.getRangeAt(0));
    if (current?.kind === 'single' && current.anchor === snapshot.anchor) selection.removeAllRanges();
  };

  const askCurrent = () => {
    if (!currentSnapshot || typeof composerInsert !== 'function' || locking) return;
    const snapshot = currentSnapshot;
    const insertText = snapshot.display
      ? `$$\n${snapshot.source}\n$$\n`
      : `$${snapshot.source}$ `;
    locking = true;
    const accepted = composerInsert(insertText);
    if (accepted === false) { locking = false; return; }
    hideMenu(true);
    window.getSelection()?.removeAllRanges();
  };

  const onSelectionChange = () => {
    schedulePaint();
    if (pointerGuard || locking) return;
    hideMenu();
    menuTimer = setTimeout(refreshMenu, MENU_DELAY_MS);
  };

  const onMenuPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerGuard = true;
    // Mouse clicks keep the selection alive while the menu is open. Touch
    // taps are allowed to use the normal click path (WebViews can suppress
    // click after a canceled pointerdown); the cached menu context and the
    // guard above keep the action alive if the selection collapses.
    if (event.pointerType === 'mouse') event.preventDefault();
  };

  const releasePointer = () => {
    if (!pointerGuard) return;
    setTimeout(() => { pointerGuard = false; }, 0);
  };

  const onMenuClick = (event) => {
    const action = event.target.closest?.('[data-formula-action]')?.dataset.formulaAction;
    if (!action) return;
    if (action === 'copy') copyCurrent();
    if (action === 'ask') askCurrent();
  };

  const dismissOutside = (event) => {
    if (!menuShown || locking || pointerGuard) return;
    if (menu?.contains(event.target)) return;
    hideMenu();
  };

  const dismissOnViewportChange = () => {
    if (locking || pointerGuard) return;
    hideMenu();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && menuShown && !locking) hideMenu();
  };

  menu = createMenu();
  document.body.append(menu);
  copyButton = menu.querySelector('[data-formula-action="copy"]');
  copyIcon = copyButton?.querySelector('.formula-selection-action-icon');
  copyLabel = copyButton?.querySelector('.formula-selection-action-label');
  askButton = menu.querySelector('[data-formula-action="ask"]');

  menu.addEventListener('pointerdown', onMenuPointerDown);
  menu.addEventListener('click', onMenuClick);
  window.addEventListener('pointerup', releasePointer, true);
  window.addEventListener('pointercancel', releasePointer, true);
  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener('copy', copySelection);
  document.addEventListener('pointerdown', dismissOutside, true);
  window.addEventListener('scroll', dismissOnViewportChange, true);
  window.addEventListener('resize', dismissOnViewportChange);
  window.addEventListener('blur', dismissOnViewportChange);
  window.addEventListener('keydown', onKeyDown);

  const cleanup = () => {
    document.removeEventListener('selectionchange', onSelectionChange);
    document.removeEventListener('copy', copySelection);
    document.removeEventListener('pointerdown', dismissOutside, true);
    window.removeEventListener('pointerup', releasePointer, true);
    window.removeEventListener('pointercancel', releasePointer, true);
    window.removeEventListener('scroll', dismissOnViewportChange, true);
    window.removeEventListener('resize', dismissOnViewportChange);
    window.removeEventListener('blur', dismissOnViewportChange);
    window.removeEventListener('keydown', onKeyDown);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    hideMenu(true);
    menu?.remove();
    menu = null;
    clearHighlight();
    delete globalThis[INSTALL_KEY];
  };

  globalThis[INSTALL_KEY] = cleanup;
  return cleanup;
}
