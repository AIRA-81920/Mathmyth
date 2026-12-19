import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('switching into a conversation lands at its latest ask without auto-revealing older turns', async () => {
  const scroll = await read('../src/app/useQuestionScroll.js');
  const window = await read('../src/app/useMessageWindow.js');

  // The refresh effect runs before the initial positioning rAF. Recording the
  // not-yet-positioned scrollTop as the restored position made the new session
  // open at 0, which then triggered the top sentinel to reveal older turns.
  assert.match(scroll, /if \(anchor\.current\?\.currentId === currentId\) positions\.set\(currentId, flow\.scrollTop\);/);

  // The sentinel observer must wait until the initial position has landed;
  // observing at scrollTop 0 misreads the mount as "user scrolled to the top".
  assert.match(window, /Math\.abs\(flow\.scrollTop\) < 1 && attempts < 6/);
  assert.match(window, /frame = requestAnimationFrame\(arm\)/);
});
