import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Expand } from 'lucide-react';

export function createMessageImageList(message) {
  const images = (message.attachments ?? []).filter((attachment) => attachment.kind === 'image' && attachment.dataUrl);
  if (message.image?.dataUrl && !images.some((image) => image.id === message.image.id || (!image.id && image.dataUrl === message.image.dataUrl))) {
    images.push({ ...message.image, kind: 'image' });
  }
  return images;
}

function MessageImageStrip({ message, onOpen }) {
  const images = useMemo(() => createMessageImageList(message), [message]);
  const stripRef = useRef(null);
  const wrapRef = useRef(null);

  const paint = useCallback(() => {
    const strip = stripRef.current, wrap = wrapRef.current;
    if (!strip || !wrap) return;
    const hasOverflow = strip.scrollWidth > strip.clientWidth + 1;
    wrap.classList.toggle('has-overflow', hasOverflow);
    wrap.classList.toggle('has-start', strip.scrollLeft > 2);
    wrap.classList.toggle('at-end', strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2);
  }, []);

  useEffect(() => {
    paint();
    const strip = stripRef.current;
    if (!strip) return;
    strip.addEventListener('scroll', paint, { passive: true });
    let observer;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(paint);
      observer.observe(strip);
    }
    return () => {
      strip.removeEventListener('scroll', paint);
      observer?.disconnect();
    };
  }, [paint, images.length]);

  // 桌面鼠标也能拖动这一排图；只有真正拖动过，才吞掉随后的 click，避免误开原图。
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || matchMedia('(hover: none)').matches) return;
    let drag = null, suppressClick = false;
    const down = (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      drag = { x: event.clientX, left: strip.scrollLeft, moved: false };
    };
    const move = (event) => {
      if (!drag) return;
      const dx = event.clientX - drag.x;
      if (Math.abs(dx) < 5) return;
      drag.moved = true;
      suppressClick = true;
      strip.classList.add('is-dragging');
      strip.scrollLeft = drag.left - dx;
      event.preventDefault();
    };
    const end = () => {
      if (!drag) return;
      if (drag.moved) setTimeout(() => { suppressClick = false; }, 0);
      drag = null;
      strip.classList.remove('is-dragging');
    };
    const click = (event) => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    };
    strip.addEventListener('pointerdown', down);
    strip.addEventListener('pointermove', move);
    strip.addEventListener('pointerup', end);
    strip.addEventListener('pointercancel', end);
    strip.addEventListener('pointerleave', end);
    strip.addEventListener('click', click, true);
    return () => {
      strip.removeEventListener('pointerdown', down);
      strip.removeEventListener('pointermove', move);
      strip.removeEventListener('pointerup', end);
      strip.removeEventListener('pointercancel', end);
      strip.removeEventListener('pointerleave', end);
      strip.removeEventListener('click', click, true);
    };
  }, [images.length]);

  if (!images.length) return null;
  return (
    <div ref={wrapRef} className="message-media-strip-wrap">
      <div ref={stripRef} className="message-media-strip" aria-label="题目图片">
        {images.map((image, index) => (
          <button key={image.id ?? index} className="message-media-tile" type="button"
            aria-label={`查看第 ${index + 1} 张题目图片`} onClick={() => onOpen(images, index)}>
            <img className="message-media-photo" src={image.dataUrl} alt={image.name || '题目图片'}
              loading="lazy" decoding="async" draggable={false} />
            <span className="message-media-zoom" aria-hidden="true"><Expand size={11} strokeWidth={2} /></span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default memo(MessageImageStrip, (previous, next) => (
  previous.message === next.message && previous.onOpen === next.onOpen
));
