// 这里的“选图只预览、发送才压缩”是产品链路的一部分：选图立刻回显，裁切后只压选区，
// 不要在别处提前压。sendMessage 在发送那一拍调用本模块，但把它放进后台任务，
// 解码/编码不再出现在用户的发送等待里。
//
// 上传与入库分离（产品决定）：
// - 模型请求读 dataUrl（appStore buildModelMessages）。这里必须保持原图 dataUrl，
//   上传给模型的图不降分辨率、不二次有损。
// - 本地数据库读 bytes。这里写入压缩副本，以控制本地存储。
// 失败/无需压缩时保持原附件，绝不阻断发送。

import { compressImage } from './resize.js';

function jpegName(name) {
  const base = String(name ?? '').replace(/\.[^./\\]+$/, '');
  return `${base || '图片'}.jpg`;
}

export async function compressPendingAttachments(items, { compress = compressImage, onProgress } = {}) {
  const pending = items.filter((item) => item?.pendingCompress).length;
  const done = [];
  let processed = 0;
  for (const item of items) {
    const { pendingCompress, ...rest } = item;
    if (!pendingCompress) { done.push(item); continue; }
    processed += 1;
    try { onProgress?.(processed, pending); } catch { /* 进度回调不能影响发送 */ }
    let encoded = null;
    try {
      encoded = await compress(new File([item.bytes], item.name, { type: item.mime }), {
        mime: item.mime,
        bytes: item.bytes,
      });
    } catch {
      encoded = null;
    }
    if (!encoded?.blob?.size) { done.push(rest); continue; }
    try {
      const bytes = new Uint8Array(await encoded.blob.arrayBuffer());
      const mime = encoded.mime || 'image/jpeg';
      const name = mime === 'image/jpeg' ? jpegName(item.name) : item.name;
      // 只替换入库副本：dataUrl 保持原图，上传给模型的仍是无损原图。
      done.push({ ...rest, bytes, mime, name });
    } catch {
      done.push(rest);
    }
  }
  return done;
}
