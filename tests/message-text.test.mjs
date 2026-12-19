import test from 'node:test';
import assert from 'node:assert/strict';
import { composeMessageText, messageText } from '../src/core/chat/messageText.js';

test('OCR and the typed text stay independently inspectable and compose in one stable order', () => {
  assert.equal(composeMessageText('求 $x$。', '这步为什么？'), '求 $x$。\n\n这步为什么？');
  assert.equal(composeMessageText('', '这步为什么？'), '这步为什么？');
  assert.equal(composeMessageText(undefined, '这步为什么？'), '这步为什么？');
  assert.equal(composeMessageText('只有识别稿', ''), '只有识别稿');
  assert.equal(composeMessageText(null, null), '');
  assert.equal(messageText({ ocrText: '识别稿', content: '用户正文' }), '识别稿\n\n用户正文');
  assert.equal(messageText({ content: '旧消息里的识别稿\n\n用户正文' }), '旧消息里的识别稿\n\n用户正文');
});
