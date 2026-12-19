import { memo, useEffect, useRef, useState } from 'react';
import { Check, Copy, ScanText } from 'lucide-react';
import MathMarkdown from './MathMarkdown.jsx';
import { copyPlainText } from '../core/ui/clipboard.js';

function UserOcrCard({ text, onNotify }) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef(0);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  async function copy() {
    const ok = await copyPlainText(text);
    if (!ok) {
      onNotify?.('复制失败，请手动选择识别稿');
      return;
    }
    setCopied(true);
    onNotify?.('识别稿已复制（LaTeX 源码）');
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section className="message-ocr-card" aria-label="识别稿">
      <div className="message-ocr-head">
        <span className="message-ocr-kicker"><ScanText size={14} strokeWidth={1.7} aria-hidden="true" />识别稿</span>
        <span className="message-ocr-tag">自动识别</span>
        <span className="message-ocr-spacer" />
        <button className="message-ocr-copy" type="button" aria-label="复制识别稿（含 LaTeX 源码）" title="复制识别稿（含 LaTeX 源码）" onClick={copy}>
          {copied ? <Check size={13} strokeWidth={2} aria-hidden="true" /> : <Copy size={13} strokeWidth={1.7} aria-hidden="true" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <div className="message-ocr-body"><MathMarkdown>{text}</MathMarkdown></div>
    </section>
  );
}

export default memo(UserOcrCard);
