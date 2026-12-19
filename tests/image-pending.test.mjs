import test from 'node:test';
import assert from 'node:assert/strict';
import { compressPendingAttachments } from '../src/core/images/pending.js';

const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGNUUFBgYGBgYgADAASqAGThstxZAAAAAElFTkSuQmCC'), (value) => value.charCodeAt(0));
const jpeg = Uint8Array.from(atob('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDx+iiigD//2Q=='), (value) => value.charCodeAt(0));

test('deferred compression keeps the original upload dataUrl and only replaces the stored copy', async () => {
  const progress = [];
  const calls = [];
  const item = { id: 'a', kind: 'image', name: '题目.png', mime: 'image/png', bytes: png,
    dataUrl: 'data:image/png;base64,AAAA', sourceUri: 'content://a', pendingCompress: true };
  const crop = { id: 'b', kind: 'image', name: '裁切.png', mime: 'image/png', bytes: png,
    dataUrl: 'data:image/png;base64,BBBB' };
  const [first, second] = await compressPendingAttachments([item, crop], {
    onProgress: (index, total) => progress.push([index, total]),
    compress: async (file, options) => {
      calls.push({ name: file.name, mime: options.mime, bytes: options.bytes });
      return { blob: new Blob([jpeg], { type: 'image/jpeg' }), mime: 'image/jpeg' };
    },
  });
  assert.deepEqual(progress, [[1, 1]]);
  assert.equal(calls[0].name, '题目.png');
  assert.equal(calls[0].mime, 'image/png');
  assert.deepEqual(calls[0].bytes, png);
  assert.equal(first.pendingCompress, undefined);
  assert.equal(first.mime, 'image/jpeg');
  assert.equal(first.name, '题目.jpg');
  assert.deepEqual(first.bytes, jpeg);
  assert.equal(first.dataUrl, item.dataUrl, '模型请求读 dataUrl，必须仍是原图');
  assert.equal(first.sourceUri, 'content://a');
  // 已裁切/已压过的附件原样通过，不重复压缩。
  assert.equal(second, crop);
});

test('a failed compression keeps the original attachment and never blocks the send', async () => {
  const item = { id: 'a', kind: 'image', name: '题目.png', mime: 'image/png', bytes: png,
    dataUrl: 'data:image/png;base64,AAAA', pendingCompress: true };
  const [result] = await compressPendingAttachments([item], {
    compress: async () => null,
  });
  assert.equal(result.pendingCompress, undefined);
  assert.equal(result.mime, 'image/png');
  assert.equal(result.name, '题目.png');
  assert.deepEqual(result.bytes, png);
  assert.equal(result.dataUrl, item.dataUrl);
});
