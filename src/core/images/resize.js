// 入库前的图片压缩：长边降采样至 ≤2048px，并重新编码为真实 JPEG（q0.9）。
//
// 设计要点：
// 1. 只在具备 createImageBitmap / OffscreenCanvas / Worker 的环境下生效。Node 单测与
//    过旧的 WebView 缺少这些 API 时返回 null，调用方保持原图原格式（宁可不压缩，
//    也不能阻断用户上传）。
// 2. 长边已经 ≤2048px 的 JPEG 跳过重编码，避免无谓的二次有损转换；PNG/WebP 这类
//    无损格式若尺寸达标但体积超过 500KB 仍重编码为 JPEG（同等画面的无损照片常常是
//    JPEG 的十倍体积）。已经 ≤500KB 的小无损图保持原样：截图/公式小图保住无损
//    清晰度，也省掉一次无意义的整图解码。
// 3. 动图（GIF）跳过，避免只保留首帧而丢掉动画。
// 4. 压缩产出的是真实 JPEG 字节，绝不只是改写声明的 MIME——下游 engine 会
//    用字节头校验 MIME（inferImageMime），声明与内容必须一致。
// 5. 先读字节头拿尺寸：不需要压缩的图连解码都不做；要压缩的图把目标尺寸交给
//    createImageBitmap 在解码阶段直接缩放，整个过程放进 Worker，等待期间主线程不卡。
import { imageDimensions } from './dimensions.js';

export const MAX_IMAGE_SIDE = 2048;
export const COMPRESS_QUALITY = 0.9;
// 小体积无损图直接保留原格式：不为省一点点字节把文字/公式再压一遍。
export const LOSSLESS_KEEP_MAX_BYTES = 500 * 1024;
const SKIP_MIME = new Set(['image/gif']);
const LOSSLESS_MIME = new Set(['image/png', 'image/webp']);

function checkAbort(signal) {
  if (signal?.aborted) throw Object.assign(new Error('已取消压缩图片。'), { name: 'AbortError' });
}

function targetSize(width, height, maxSide) {
  const longest = Math.max(width, height);
  if (!longest) return null;
  if (longest <= maxSide) return { width, height, resized: false };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

// 返回 null 表示“无需压缩”；否则返回目标尺寸。JPEG 已达标就不碰；PNG/WebP 若
// 尺寸达标但体积超过阈值才换编码，小图保留无损（见设计要点 2）。
function compressionTarget(mime, width, height, maxSide, byteLength) {
  const target = targetSize(width, height, maxSide);
  if (!target) return null;
  if (!target.resized && !LOSSLESS_MIME.has(mime)) return null;
  if (!target.resized && Number.isFinite(byteLength) && byteLength <= LOSSLESS_KEEP_MAX_BYTES) return null;
  return target;
}

// 把位图按目标尺寸编码成 JPEG Blob；优先 OffscreenCanvas，回退到普通 canvas。
async function encodeJpeg(bitmap, width, height, quality) {
  if (typeof globalThis.OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  if (typeof globalThis.document?.createElement !== 'function') return null;
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });
}

// 在短命 Worker 里解码 → 缩放 → 编码。失败返回 null；取消则抛出 AbortError。
// 旧 WebView 缺 Worker/OffscreenCanvas 时直接返回 null，交给主线程路径。
function encodeInWorker(blob, target, quality, signal) {
  if (typeof globalThis.Worker !== 'function' || typeof globalThis.OffscreenCanvas !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    let worker;
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener('abort', abort);
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
        worker.terminate();
      }
    };
    const finish = (value, error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error); else resolve(value);
    };
    const abort = () => finish(null, Object.assign(new Error('已取消压缩图片。'), { name: 'AbortError' }));
    try {
      worker = new Worker(new URL('./compress.worker.js', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    worker.onmessage = ({ data }) => {
      if (data?.blob instanceof Blob && data.blob.type === 'image/jpeg' && data.blob.size) finish(data.blob);
      else finish(null, new Error('compress_worker_failed'));
    };
    worker.onerror = () => finish(null, new Error('compress_worker_unavailable'));
    worker.onmessageerror = () => finish(null, new Error('compress_worker_unavailable'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try {
      worker.postMessage({ blob, width: target.width, height: target.height, quality, resize: target.resized });
    } catch (error) {
      finish(null, error);
    }
  });
}

// 主线程兜底（旧 WebView / Worker 启动失败时用）。同样尽量把缩放交给解码器。
async function encodeOnMainThread(blob, target, quality, signal) {
  if (typeof globalThis.createImageBitmap !== 'function') return null;
  let bitmap;
  try {
    const options = { imageOrientation: 'from-image' };
    if (target.resized) {
      options.resizeWidth = target.width;
      options.resizeHeight = target.height;
      options.resizeQuality = 'high';
    }
    try { bitmap = await globalThis.createImageBitmap(blob, options); }
    catch { bitmap = await globalThis.createImageBitmap(blob); }
  } catch {
    return null;
  }
  try {
    checkAbort(signal);
    const out = await encodeJpeg(bitmap, target.width, target.height, quality);
    checkAbort(signal);
    return out?.size ? out : null;
  } catch (error) {
    checkAbort(signal);
    return null;
  } finally {
    bitmap?.close?.();
  }
}

// 返回 { blob, mime } 或 null。null 表示"无需或无法压缩，请保持原图"。
export async function compressImage(file, {
  signal, mime, bytes, maxSide = MAX_IMAGE_SIDE, quality = COMPRESS_QUALITY,
} = {}) {
  if (mime && SKIP_MIME.has(mime)) return null;
  checkAbort(signal);
  const canDecode = typeof globalThis.createImageBitmap === 'function';
  const canWorker = typeof globalThis.Worker === 'function' && typeof globalThis.OffscreenCanvas === 'function';
  if (!canDecode && !canWorker) return null;
  const source = file instanceof Blob
    ? file
    : (bytes instanceof Uint8Array ? new Blob([bytes], { type: mime || 'application/octet-stream' }) : null);
  if (!source) return null;

  const dimensions = bytes instanceof Uint8Array ? imageDimensions(bytes, mime) : null;
  const byteLength = bytes instanceof Uint8Array ? bytes.length : undefined;
  if (dimensions) {
    const target = compressionTarget(mime, dimensions.width, dimensions.height, maxSide, byteLength);
    // 不需要压缩：不解码、不编码，原图原样保留（最常见的 JPEG ≤2048 走这里）。
    if (!target) return null;
    if (canWorker) {
      try {
        const blob = await encodeInWorker(source, target, quality, signal);
        if (blob) return { blob, mime: 'image/jpeg' };
      } catch (error) {
        checkAbort(signal);
        // Worker 不可用或编码失败：继续走主线程兜底；取消则上面已抛出。
      }
    }
    const blob = await encodeOnMainThread(source, target, quality, signal);
    return blob ? { blob, mime: 'image/jpeg' } : null;
  }

  // 尺寸没读出来（畸形容器/未知格式）：退回老路径，先解码再判断。
  checkAbort(signal);
  if (!canDecode) return null;
  let bitmap;
  try { bitmap = await globalThis.createImageBitmap(source); }
  catch { return null; }
  try {
    const width = bitmap.width || 0, height = bitmap.height || 0;
    const target = compressionTarget(mime, width, height, maxSide, byteLength);
    if (!target) return null;
    const blob = await encodeJpeg(bitmap, target.width, target.height, quality);
    checkAbort(signal);
    return blob?.size ? { blob, mime: 'image/jpeg' } : null;
  } catch (error) {
    checkAbort(signal);
    return null;
  } finally {
    bitmap.close?.();
  }
}
