import { useEffect, useRef } from 'react';

/**
 * GG cursor: an orange dot that follows the pointer exactly, plus a soft ring that trails it
 * and grows over links, buttons and other clickable things. Only runs for a fine pointer
 * (mouse or trackpad) without reduced motion. The native cursor stays for text fields.
 */
export function CustomCursor() {
  const dot = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!fine || calm) return;
    const root = document.documentElement;
    root.classList.add('gg-cursor');
    let x = -100, y = -100, rx = -100, ry = -100, frame = 0, seen = false;
    const clickable = 'a, button, [role="button"], summary, label[for], select, [data-cursor="hover"]';
    const textual = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]';
    const move = (event: PointerEvent) => {
      x = event.clientX; y = event.clientY;
      if (!seen) { seen = true; rx = x; ry = y; root.classList.add('gg-cursor-live'); }
      const target = event.target instanceof Element ? event.target : null;
      const hot = !!target?.closest(clickable);
      const typing = !!target?.closest(textual);
      ring.current?.classList.toggle('is-hot', hot);
      root.classList.toggle('gg-cursor-typing', typing);
      if (dot.current) dot.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    };
    const down = () => ring.current?.classList.add('is-down');
    const up = () => ring.current?.classList.remove('is-down');
    const leave = () => root.classList.remove('gg-cursor-live');
    const enter = () => { if (seen) root.classList.add('gg-cursor-live'); };
    const tick = () => {
      rx += (x - rx) * 0.18; ry += (y - ry) * 0.18;
      if (ring.current) ring.current.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    document.addEventListener('pointerleave', leave);
    document.addEventListener('pointerenter', enter);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      document.removeEventListener('pointerleave', leave);
      document.removeEventListener('pointerenter', enter);
      root.classList.remove('gg-cursor', 'gg-cursor-live', 'gg-cursor-typing');
    };
  }, []);

  return (
    <>
      <div ref={ring} className="gg-cursor-ring" aria-hidden="true" />
      <div ref={dot} className="gg-cursor-dot" aria-hidden="true" />
    </>
  );
}
