import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import ModalFrame from './ModalFrame.jsx';

export default function MessageImageViewer({ images, index = 0, onClose }) {
  const list = images ?? [];
  const [current, setCurrent] = useState(index);
  const closeRef = useRef(null);
  const gesture = useRef(null);

  useEffect(() => {
    setCurrent(Math.max(0, Math.min(index, Math.max(0, list.length - 1))));
  }, [images, index, list.length]);

  useEffect(() => {
    if (!list.length) return;
    const onKeyDown = (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : -1;
      setCurrent((value) => (value + step + list.length) % list.length);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [images, list.length]);

  if (!list.length) return null;
  const image = list[current] ?? list[0];
  const total = list.length;
  const move = (step) => setCurrent((value) => (value + step + total) % total);
  const startGesture = (event) => {
    if (event.pointerType !== 'touch' || event.target.closest('button')) return;
    gesture.current = { x: event.clientX, y: event.clientY };
  };
  const endGesture = (event) => {
    const start = gesture.current;
    gesture.current = null;
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.3) move(dx < 0 ? 1 : -1);
  };

  return <ModalFrame open titleId="image-viewer-title" descriptionId="image-viewer-description"
    className="message-image-viewer-dialog" layerClassName="message-image-viewer-layer" onClose={onClose} initialFocusRef={closeRef}>
    <header className="message-image-viewer-head">
      <div>
        <h2 id="image-viewer-title">题目原图</h2>
        <p id="image-viewer-description" className="message-image-viewer-hint">
          {total > 1 ? `${current + 1} / ${total} · 左右滑动切换` : '点空白处或按 Esc 关闭'}
        </p>
      </div>
      <button ref={closeRef} type="button" className="message-image-viewer-close" aria-label="关闭原图" onClick={onClose}><X size={20} /></button>
    </header>
    <div className="message-image-viewer-stage" onPointerDown={startGesture} onPointerUp={endGesture} onPointerCancel={() => { gesture.current = null; }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <img src={image.dataUrl} alt={image.name || '题目原图'} draggable={false} />
      {total > 1 && <button type="button" className="message-image-viewer-arrow is-prev" aria-label="上一张题目图片" onClick={() => move(-1)}><ChevronLeft size={24} /></button>}
      {total > 1 && <button type="button" className="message-image-viewer-arrow is-next" aria-label="下一张题目图片" onClick={() => move(1)}><ChevronRight size={24} /></button>}
    </div>
  </ModalFrame>;
}
