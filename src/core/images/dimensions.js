// 只读字节头拿图片尺寸与 EXIF 方向，不碰解码器。
//
// 入库压缩需要先知道“长边是否超过上限、要不要重编码”：
// 1. 能在解码前就判定为“无需压缩”的图（如已是 JPEG 且长边达标、PDF 渲染页），
//    直接返回 null —— 不再为了看一眼尺寸把整张大图解码一遍。
// 2. 目标尺寸可以在 createImageBitmap 的 resizeWidth/resizeHeight 阶段直接算好，
//    让浏览器在解码同时完成降采样，避免先解出原尺寸再让 canvas 缩放。
//
// 任何字段缺失 / 截断 / 不认识的容器都返回 null，调用方回退到“解码后再判断”的旧路径。
// JPEG 的 EXIF Orientation 会换算成显示方向（5–8 互换宽高），与 createImageBitmap
// imageOrientation: 'from-image' 的结果保持一致。

const ascii = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));

function u16be(bytes, offset) {
  return bytes[offset] * 256 + bytes[offset + 1];
}
function u24le(bytes, offset) {
  return bytes[offset] + bytes[offset + 1] * 256 + bytes[offset + 2] * 65536;
}
function u32be(bytes, offset) {
  return bytes[offset] * 16777216 + bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
}
function u32le(bytes, offset) {
  return bytes[offset] + bytes[offset + 1] * 256 + bytes[offset + 2] * 65536 + bytes[offset + 3] * 16777216;
}

function pngDimensions(bytes) {
  if (bytes.length < 24) return null;
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return null;
  if (ascii(bytes, 12, 4) !== 'IHDR') return null;
  const width = u32be(bytes, 16), height = u32be(bytes, 20);
  return width && height ? { width, height, orientation: 1 } : null;
}

function gifDimensions(bytes) {
  if (bytes.length < 10) return null;
  const width = bytes[6] + bytes[7] * 256, height = bytes[8] + bytes[9] * 256;
  return width && height ? { width, height, orientation: 1 } : null;
}

// APP1 里的 EXIF：TIFF 头（II/MM）+ 42 + IFD0 偏移，IFD0 第一个条目里的 0x0112 即方向。
// 不是 EXIF（例如 XMP 的 APP1）或没写方向时返回 null，让调用方保留已有值。
function exifOrientation(bytes, start, end) {
  if (end - start < 14) return null;
  if (!(bytes[start] === 0x45 && bytes[start + 1] === 0x78 && bytes[start + 2] === 0x69 && bytes[start + 3] === 0x66
    && bytes[start + 4] === 0 && bytes[start + 5] === 0)) return null;
  const tiff = start + 6;
  const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
  const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
  if (!little && !big) return null;
  const u16 = (offset) => little ? bytes[offset] + bytes[offset + 1] * 256 : bytes[offset] * 256 + bytes[offset + 1];
  const u32 = (offset) => little ? u32le(bytes, offset) : u32be(bytes, offset);
  if (u16(tiff + 2) !== 42) return null;
  const directory = tiff + u32(tiff + 4);
  if (directory + 2 > end) return null;
  const count = u16(directory);
  for (let index = 0; index < count; index += 1) {
    const entry = directory + 2 + index * 12;
    if (entry + 12 > end) break;
    if (u16(entry) !== 0x0112) continue;
    // SHORT 的值直接放在 12 字节条目的值字段前两字节里。
    if (u16(entry + 2) !== 3 || u16(entry + 4) < 1) return null;
    const value = u16(entry + 8);
    return value >= 1 && value <= 8 ? value : null;
  }
  return null;
}

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  let orientation = 1;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1];
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = u16be(bytes, offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker === 0xe1) {
      const found = exifOrientation(bytes, offset + 4, offset + 2 + length);
      if (found) orientation = found;
    }
    if (SOF_MARKERS.has(marker)) {
      if (length < 7) return null;
      const height = u16be(bytes, offset + 5), width = u16be(bytes, offset + 7);
      if (!width || !height) return null;
      const swap = orientation >= 5;
      return { width: swap ? height : width, height: swap ? width : height, orientation };
    }
    offset += 2 + length;
  }
  return null;
}

function webpDimensions(bytes) {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourcc = ascii(bytes, offset, 4);
    const size = u32le(bytes, offset + 4);
    const data = offset + 8;
    if (data + size > bytes.length) break;
    if (fourcc === 'VP8X') {
      if (size < 10) return null;
      const width = u24le(bytes, data + 4) + 1, height = u24le(bytes, data + 7) + 1;
      return width && height ? { width, height, orientation: 1 } : null;
    }
    if (fourcc === 'VP8 ') {
      if (size < 10 || bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a) return null;
      const width = (bytes[data + 6] + bytes[data + 7] * 256) & 0x3fff;
      const height = (bytes[data + 8] + bytes[data + 9] * 256) & 0x3fff;
      return width && height ? { width, height, orientation: 1 } : null;
    }
    if (fourcc === 'VP8L') {
      if (size < 5 || bytes[data] !== 0x2f) return null;
      const bits = u32le(bytes, data + 1);
      const width = (bits & 0x3fff) + 1, height = ((bits >>> 14) & 0x3fff) + 1;
      return width && height ? { width, height, orientation: 1 } : null;
    }
    offset = data + size + (size & 1);
  }
  return null;
}

export function imageDimensions(bytes, mime) {
  if (!(bytes instanceof Uint8Array)) return null;
  try {
    if (mime === 'image/png') return pngDimensions(bytes);
    if (mime === 'image/jpeg') return jpegDimensions(bytes);
    if (mime === 'image/gif') return gifDimensions(bytes);
    if (mime === 'image/webp') return webpDimensions(bytes);
  } catch {
    // 截断/畸形容器一律当作“尺寸未知”，走解码后再判断的旧路径。
  }
  return null;
}
