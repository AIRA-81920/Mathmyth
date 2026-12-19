import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('formula selection stays a single installed controller with one source-based copy path', async () => {
  const main = await read('../src/main.jsx');
  const selection = await read('../src/core/ui/formulaSelection.js');
  const ask = await read('../src/pages/Ask.jsx');
  const css = await read('../src/styles/formula-selection.css');

  assert.match(main, /import '\.\/styles\/formula-selection\.css'/);
  assert.match(main, /const stopFormulaSelection = installFormulaSelection\(\);/);
  assert.match(main, /stopFormulaSelection\?\.\(\)/);

  assert.match(selection, /document\.addEventListener\('selectionchange', onSelectionChange\)/);
  assert.match(selection, /document\.addEventListener\('copy', copySelection\)/);
  assert.match(selection, /annotation\[encoding="application\/x-tex"\]/);
  assert.match(selection, /event\.clipboardData\.setData\('text\/plain', snapshot\.copyText\)/);
  assert.match(selection, /const delimiter = display \? '\$\$' : '\$'/);

  // The floating menu has the two actions, one source-based copy button, and
  // a registered (not DOM-imitation) bridge into the real composer.
  assert.match(selection, /className = 'formula-selection-menu'/);
  assert.match(selection, /data-formula-action="copy"/);
  assert.match(selection, /data-formula-action="ask"/);
  assert.match(selection, /export function registerFormulaComposer/);
  assert.match(selection, /composerInsert\(insertText\)/);
  assert.match(ask, /import \{ registerFormulaComposer \} from '\.\.\/core\/ui\/formulaSelection\.js'/);
  assert.match(ask, /return registerFormulaComposer\(\(text\) => \{/);
  assert.match(ask, /setChatDraft\(currentId, next\)/);

  assert.match(css, /\.math-markdown \.katex \{[\s\S]*user-select: all/);
  assert.match(css, /\.math-markdown \.katex\.is-formula-selected/);
  assert.match(css, /::selection[\s\S]*background-color: transparent/);
  assert.match(css, /\.formula-selection-menu \{/);
  assert.match(css, /\.formula-selection-action \{/);
});
