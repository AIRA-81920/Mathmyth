// 压缩放在 Worker 里：解码、降采样、JPEG 编码都不占主线程，等待期间界面还能动。
// 目标尺寸由主线程按字节头算好；能带上 resizeWidth/resizeHeight 就让浏览器在解码
// 阶段直接缩放（resizeQuality: high 保住文字笔画），否则解码后再用画布缩到目标尺寸。
self.onmessage = async ({ data }) => {
  const { blob, width, height, quality, resize } = data ?? {};
  let bitmap, canvas;
  try {
    if (!(blob instanceof Blob)) throw new Error('invalid_blob');
    const options = { imageOrientation: 'from-image' };
    if (resize && width > 0 && height > 0) {
      options.resizeWidth = width;
      options.resizeHeight = height;
      options.resizeQuality = 'high';
    }
    try { bitmap = await createImageBitmap(blob, options); }
    catch { bitmap = await createImageBitmap(blob); }
    if (!bitmap?.width || !bitmap?.height) throw new Error('invalid_bitmap');
    const targetWidth = resize && width > 0 ? width : bitmap.width;
    const targetHeight = resize && height > 0 ? height : bitmap.height;
    canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas_unavailable');
    // 选项被旧 WebView 忽略时 bitmap 仍是原尺寸；这里统一按目标尺寸绘制，结果不变。
    context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    const out = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    if (!out || !out.size) throw new Error('encode_failed');
    self.postMessage({ blob: out });
  } catch (error) {
    self.postMessage({ error: error?.name || 'compress_failed' });
  } finally {
    bitmap?.close?.();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
};
