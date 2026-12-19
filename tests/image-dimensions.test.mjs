import test from 'node:test';
import assert from 'node:assert/strict';
import { imageDimensions } from '../src/core/images/dimensions.js';

const fixtures = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGNUUFBgYGBgYgADAASqAGThstxZAAAAAElFTkSuQmCC',
  jpeg: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDx+iiigD//2Q==',
  gif: 'R0lGODdhAgACAIEAACAgIAAAAAAAAAAAACwAAAAAAgACAAAIBgABCAQQEAA7',
  webp: 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAUAmJaQAA3AA/vsXQAA=',
};
const bytesOf = (base64) => Uint8Array.from(atob(base64), (value) => value.charCodeAt(0));

function jpegWithOrientation(orientation, width, height) {
  const tiff = [
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00,
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00,
    orientation & 0xff, (orientation >> 8) & 0xff, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const app1Length = payload.length + 2;
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  return Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe1, (app1Length >> 8) & 0xff, app1Length & 0xff, ...payload,
    ...sof, 0xff, 0xd9,
  ]);
}

test('reads dimensions from real PNG, JPEG, GIF and WebP headers', () => {
  for (const [mime, base64] of Object.entries(fixtures)) {
    assert.deepEqual(imageDimensions(bytesOf(base64), `image/${mime}`), { width: 2, height: 2, orientation: 1 }, mime);
  }
});

test('JPEG dimensions follow EXIF orientation so they match the decoded display size', () => {
  const rotated = imageDimensions(jpegWithOrientation(6, 4000, 3000), 'image/jpeg');
  assert.deepEqual(rotated, { width: 3000, height: 4000, orientation: 6 });
  const upright = imageDimensions(jpegWithOrientation(1, 4000, 3000), 'image/jpeg');
  assert.deepEqual(upright, { width: 4000, height: 3000, orientation: 1 });
});

test('truncated or unknown containers return null instead of guessing', () => {
  assert.equal(imageDimensions(bytesOf(fixtures.png).subarray(0, 12), 'image/png'), null);
  assert.equal(imageDimensions(bytesOf(fixtures.jpeg).subarray(0, 4), 'image/jpeg'), null);
  assert.equal(imageDimensions(new Uint8Array([1, 2, 3]), 'image/jpeg'), null);
  assert.equal(imageDimensions(null, 'image/png'), null);
});
