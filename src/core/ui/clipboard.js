// 复制给用户的是原始 Markdown/LaTeX 文本，不把已渲染的 KaTeX DOM 反推成 HTML。
export async function copyPlainText(value) {
  const text = String(value ?? '');
  if (!text) return false;
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* file://、权限受限或 WebView 拒绝现代剪贴板时，走传统兜底 */ }
  try {
    if (typeof document === 'undefined') return false;
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.top = '-1000px';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    helper.setSelectionRange(0, helper.value.length);
    const copied = document.execCommand('copy');
    helper.remove();
    return copied;
  } catch {
    return false;
  }
}
