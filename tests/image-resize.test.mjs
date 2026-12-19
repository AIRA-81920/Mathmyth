import test from 'node:test';
import assert from 'node:assert/strict';
import { dataUrlToBytes, readImageFile } from '../src/core/images/input.js';
import { MAX_IMAGE_SIDE, COMPRESS_QUALITY, LOSSLESS_KEEP_MAX_BYTES, compressImage } from '../src/core/images/resize.js';

// 真实 2x2 图片夹具（与 image-input.test.mjs 相同，测试无外部依赖）。
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGNUUFBgYGBgYgADAASqAGThstxZAAAAAElFTkSuQmCC'), (value) => value.charCodeAt(0));
const jpeg = Uint8Array.from(atob('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDx+iiigD//2Q=='), (value) => value.charCodeAt(0));

// 一张"声明上很大"的图片：字节头是合法 PNG，IHDR 里写入指定尺寸，长度远超触发压缩的
// 体量。解码交给下面注入的假 createImageBitmap，因此不需要真实的大图。
// 尺寸必须和假解码器返回的一致：压缩器现在先读字节头决定目标尺寸，不再先解大图。
function pngWithSize(width, height, size = 3_000_000) {
  const bytes = new Uint8Array(Math.max(size, 33));
  bytes.set(png.subarray(0, 33), 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
function oversizedPng(width = 4000, height = 3000, size = 3_000_000) {
  return pngWithSize(width, height, size);
}

async function withFakeEncoder({ width, height, drawn = [], quality = [], decoded = [] }, run) {
  const originals = { createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  globalThis.createImageBitmap = async (source, options) => {
    if (options) decoded.push(options);
    return { width, height, close() { this.closed = true; } };
  };
  globalThis.OffscreenCanvas = class {
    constructor(canvasWidth, canvasHeight) { this.width = canvasWidth; this.height = canvasHeight; }
    getContext() { return { drawImage: (bitmap, x, y, w, h) => { drawn.push([w, h]); } }; }
    convertToBlob(options) { quality.push(options.quality); return Promise.resolve(new Blob([jpeg], { type: 'image/jpeg' })); }
  };
  try { return await run(); }
  finally {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
}

test('an oversized photo is downscaled to the long side limit and stored as real JPEG bytes', async () => {
  const drawn = [], quality = [], decoded = [];
  await withFakeEncoder({ width: 4000, height: 3000, drawn, quality, decoded }, async () => {
    const result = await readImageFile(new File([oversizedPng()], '题目.png', { type: 'image/png' }));
    assert.deepEqual(drawn, [[MAX_IMAGE_SIDE, Math.round(3000 * MAX_IMAGE_SIDE / 4000)]], '按长边等比缩放到上限');
    assert.deepEqual(quality, [COMPRESS_QUALITY]);
    // 缩放交给解码器完成（只在解码阶段读一遍大图，不再让 canvas 回缩）。
    assert.equal(decoded[0].resizeWidth, MAX_IMAGE_SIDE);
    assert.equal(decoded[0].resizeHeight, Math.round(3000 * MAX_IMAGE_SIDE / 4000));
    assert.equal(decoded[0].resizeQuality, 'high');
    // 真的是 JPEG 字节，而不只是改了声明的 MIME。
    assert.equal(result.mime, 'image/jpeg');
    assert.equal(result.name, '题目.jpg');
    assert.deepEqual(result.bytes, jpeg);
    assert.equal(result.dataUrl.startsWith('data:image/jpeg;base64,'), true);
    assert.deepEqual(dataUrlToBytes(result.dataUrl), jpeg);
  });
});

test('a portrait photo uses the long side too; large lossless images are re-encoded while small ones stay lossless', async () => {
  const drawn = [];
  await withFakeEncoder({ width: 900, height: 2400, drawn }, async () => {
    await readImageFile(new File([pngWithSize(900, 2400)], '竖图.png', { type: 'image/png' }));
    assert.deepEqual(drawn, [[Math.round(900 * MAX_IMAGE_SIDE / 2400), MAX_IMAGE_SIDE]]);
  });
  const small = [];
  await withFakeEncoder({ width: 100, height: 80, drawn: small }, async () => {
    // D1：PNG 长边达标但体积超过阈值仍要换编码（保持原分辨率，只换编码）；
    // 体积已经很小的小无损图则原样保留，不为省一点字节再压一遍。
    const converted = await readImageFile(new File([pngWithSize(100, 80, LOSSLESS_KEEP_MAX_BYTES + 1)], '小题.png', { type: 'image/png' }));
    assert.deepEqual(small, [[100, 80]], 'PNG 保持原分辨率、只换编码');
    assert.equal(converted.mime, 'image/jpeg');
    assert.equal(converted.name, '小题.jpg');
    const keptPng = await readImageFile(new File([pngWithSize(100, 80, 4096)], '小图.png', { type: 'image/png' }));
    assert.equal(keptPng.mime, 'image/png');
    assert.equal(keptPng.name, '小图.png');
    assert.deepEqual(small, [[100, 80]], '小无损图不重编码');
    const kept = await readImageFile(new File([jpeg], '小照.jpg', { type: 'image/jpeg' }));
    assert.deepEqual(small, [[100, 80]], 'JPEG 长边达标时不再重编码');
    assert.equal(kept.mime, 'image/jpeg');
    assert.deepEqual(kept.bytes, jpeg);
  });
});

test('a small lossless PNG is kept lossless without decoding it', async () => {
  const previous = globalThis.createImageBitmap;
  globalThis.createImageBitmap = () => { assert.fail('must not decode a small lossless image that is already valid'); };
  try {
    const original = pngWithSize(100, 80, 64 * 1024);
    const result = await readImageFile(new File([original], '公式.png', { type: 'image/png' }));
    assert.equal(result.mime, 'image/png');
    assert.equal(result.name, '公式.png');
    assert.deepEqual(result.bytes, original);
  } finally {
    if (previous === undefined) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = previous;
  }
});

test('without a decoding API the original bytes survive untouched, so旧 WebView 与单测都安全', async () => {
  assert.equal(typeof globalThis.createImageBitmap, 'undefined', '本用例依赖 Node 没有该 API');
  const original = oversizedPng(4000, 3000, 200_000);
  const result = await readImageFile(new File([original], '原图.png', { type: 'image/png' }));
  assert.equal(result.mime, 'image/png');
  assert.equal(result.name, '原图.png');
  assert.deepEqual(result.bytes, original);
  assert.deepEqual(dataUrlToBytes(result.dataUrl), original);
});

test('a JPEG within the limit is skipped from the header without ever decoding it', async () => {
  const previous = globalThis.createImageBitmap;
  globalThis.createImageBitmap = () => { assert.fail('must not decode an image that needs no compression'); };
  try {
    const result = await readImageFile(new File([jpeg], '小照.jpg', { type: 'image/jpeg' }));
    assert.equal(result.mime, 'image/jpeg');
    assert.deepEqual(result.bytes, jpeg);
  } finally {
    if (previous === undefined) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = previous;
  }
});

test('compression runs in a worker so the main thread never decodes or scales the image', async () => {
  const originals = Object.fromEntries(['Worker', 'OffscreenCanvas', 'createImageBitmap'].map((name) => [name, globalThis[name]]));
  const output = new Blob([jpeg], { type: 'image/jpeg' });
  let worker;
  globalThis.Worker = class {
    constructor(url, options) {
      assert.ok(url.pathname.endsWith('compress.worker.js'));
      assert.equal(options.type, 'module');
      worker = this;
    }
    postMessage(data) {
      assert.equal(data.width, 100);
      assert.equal(data.height, 80);
      assert.equal(data.quality, COMPRESS_QUALITY);
      assert.equal(data.resize, false);
      queueMicrotask(() => this.onmessage({ data: { blob: output } }));
    }
    terminate() { this.terminated = true; }
  };
  globalThis.OffscreenCanvas = class {};
  globalThis.createImageBitmap = () => { assert.fail('main thread must not decode when a worker is available'); };
  try {
    const bytes = pngWithSize(100, 80, LOSSLESS_KEEP_MAX_BYTES + 1);
    const result = await readImageFile(new File([bytes], '小题.png', { type: 'image/png' }));
    assert.equal(result.mime, 'image/jpeg');
    assert.equal(result.name, '小题.jpg');
    assert.deepEqual(result.bytes, jpeg);
    assert.equal(worker.terminated, true);
    assert.deepEqual(dataUrlToBytes(result.dataUrl), jpeg);
  } finally {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
});

test('cancelling a worker compression terminates the worker and rejects with AbortError', async () => {
  const originals = Object.fromEntries(['Worker', 'OffscreenCanvas', 'createImageBitmap'].map((name) => [name, globalThis[name]]));
  let worker;
  globalThis.Worker = class {
    constructor() { worker = this; }
    postMessage() {}
    terminate() { this.terminated = true; }
  };
  globalThis.OffscreenCanvas = class {};
  globalThis.createImageBitmap = () => { assert.fail('must not decode on the main thread'); };
  try {
    const bytes = pngWithSize(100, 80, LOSSLESS_KEEP_MAX_BYTES + 1);
    const controller = new AbortController();
    const pending = compressImage(new File([bytes], '小题.png', { type: 'image/png' }), {
      mime: 'image/png', bytes, signal: controller.signal,
    });
    assert.ok(worker, 'worker is created before the first await resolves');
    controller.abort();
    await assert.rejects(pending, (error) => error.name === 'AbortError');
    assert.equal(worker.terminated, true);
  } finally {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
});

test('a failing worker falls back to the main-thread encoder without blocking the image', async () => {
  const originals = Object.fromEntries(['Worker', 'OffscreenCanvas', 'createImageBitmap'].map((name) => [name, globalThis[name]]));
  globalThis.Worker = class {
    postMessage() { queueMicrotask(() => this.onmessage({ data: { error: 'compress_failed' } })); }
    terminate() { this.terminated = true; }
  };
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() { return { drawImage() {} }; }
    convertToBlob() { return Promise.resolve(new Blob([jpeg], { type: 'image/jpeg' })); }
  };
  globalThis.createImageBitmap = async () => ({ width: 100, height: 80, close() {} });
  try {
    const bytes = pngWithSize(100, 80, LOSSLESS_KEEP_MAX_BYTES + 1);
    const result = await readImageFile(new File([bytes], '小题.png', { type: 'image/png' }));
    assert.equal(result.mime, 'image/jpeg');
    assert.equal(result.name, '小题.jpg');
    assert.deepEqual(result.bytes, jpeg);
  } finally {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
    }
  }
});
