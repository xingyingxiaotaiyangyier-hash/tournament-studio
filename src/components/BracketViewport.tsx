import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** View-only scaling: cards and their existing lines share one transform. */
export function BracketViewport({ children, label, scrollable = false }: { children: ReactNode; label: string; scrollable?: boolean }) {
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1, available: 1 });
  const [manual, setManual] = useState<number | null>(scrollable ? 1 : null);
  const drag = useRef<{ id: number; x: number; left: number } | null>(null);
  const fit = Math.min(1, Math.max(.1, size.available / size.width));
  const scale = manual ?? fit;
  const stopDrag = () => {
    const view = viewport.current, pointer = drag.current;
    drag.current = null;
    view?.classList.remove('is-panning');
    if (pointer && view?.hasPointerCapture(pointer.id)) view.releasePointerCapture(pointer.id);
  };
  useLayoutEffect(() => {
    const measure = () => {
      const box = content.current!, view = viewport.current!;
      const next = { width: box.offsetWidth, height: box.offsetHeight, available: Math.max(1, view.clientWidth - 32) };
      setSize(old => old.width === next.width && old.height === next.height && old.available === next.available ? old : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(content.current!); observer.observe(viewport.current!); measure();
    window.addEventListener('blur', stopDrag);
    return () => { observer.disconnect(); window.removeEventListener('blur', stopDrag); stopDrag(); };
  }, []);
  useLayoutEffect(() => {
    const view = viewport.current!;
    if (!scrollable || !window.matchMedia('(max-width: 900px)').matches) return;
    const frame = requestAnimationFrame(() => {
      const target = view.querySelector('.is-selected') ?? view.querySelector('.status-ready');
      if (!target) return;
      const node = target.getBoundingClientRect(), box = view.getBoundingClientRect();
      view.scrollBy(node.left - box.left - 16, node.top - box.top - 16);
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollable]);
  const scaleRef = useRef(scale);
  useLayoutEffect(() => { scaleRef.current = scale; }, [scale]);
  useLayoutEffect(() => {
    const view = viewport.current!;
    let pinch: { distance: number; zoom: number; x: number; y: number } | undefined;
    let frame = 0;
    const handle = (event: TouchEvent) => {
      const [a,b] = Array.from(event.touches);
      if (!a || !b) { pinch = undefined; return; }
      if (event.cancelable) event.preventDefault();
      const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
      const box = view.getBoundingClientRect();
      const x = (a.clientX + b.clientX) / 2 - box.left - 16;
      const y = (a.clientY + b.clientY) / 2 - box.top - 16;
      if (!pinch) {
        pinch = { distance, zoom: scaleRef.current, x: x + view.scrollLeft, y: y + view.scrollTop };
        return;
      }
      const start = pinch;
      const zoom = Math.max(.1, Math.min(2, start.zoom * distance / start.distance));
      setManual(zoom);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => view.scrollTo(start.x * zoom / start.zoom - x, start.y * zoom / start.zoom - y));
    };
    const events = ['touchstart','touchmove','touchend','touchcancel'] as const;
    for (const type of events) view.addEventListener(type, handle, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      for (const type of events) view.removeEventListener(type, handle);
    };
  }, []);
  const change = (value: number | null) => {
    stopDrag();
    setManual(value);
    if (viewport.current) viewport.current.scrollLeft = 0;
  };
  return <div className="bracket-navigation">
    <div className="bracket-zoom-toolbar" role="group" aria-label="赛程图缩放">
      <button className="secondary-button" disabled={scale <= .1} onClick={() => change(Math.max(.1, scale - .1))}>缩小</button>
      <output aria-label="当前缩放">{Math.round(scale * 100)}%</output>
      <button className="secondary-button" disabled={scale >= 2} onClick={() => change(Math.min(2, scale + .1))}>放大</button>
      <button className="secondary-button" onClick={() => change(1)}>恢复 100%</button>
      <button className="secondary-button" onClick={() => change(null)}>适配窗口</button>
      <span className="phone-only">单指滑动 · 双指缩放</span><span className="form-help">按住空白区域左右拖动</span>
    </div>
    <div ref={viewport} className="bracket-scroll bracket-viewport" role="region" aria-label={label} tabIndex={0}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0 || (event.target as Element).closest('article, button, input, a, select')) return;
        drag.current = { id: event.pointerId, x: event.clientX, left: event.currentTarget.scrollLeft };
        event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.classList.add('is-panning'); event.preventDefault();
      }}
      onPointerMove={event => { if (drag.current?.id === event.pointerId) { if (!(event.buttons & 1)) stopDrag(); else event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX; } }}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      onLostPointerCapture={stopDrag}>
      <div className="bracket-scaled-space" style={{ width: size.width * scale, height: size.height * scale }}>
        <div ref={content} className="bracket-scaled-content" style={{ transform: `scale(${scale})` }}>{children}</div>
      </div>
    </div>
  </div>;
}
