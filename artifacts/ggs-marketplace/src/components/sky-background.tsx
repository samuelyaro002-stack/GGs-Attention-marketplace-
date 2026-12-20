import { useEffect, useRef, useState } from 'react';
import '../sky.css';

/**
 * Animated sky behind the app pages.
 *  - Dark theme: night sky. Stars turn slowly around a pole, a moon floats, clouds drift, shooting stars now and then.
 *  - Light theme: sunset. Warm sun glow, golden dust rising, clouds drifting.
 * Depth comes from layers that move at different speeds with the pointer and with scroll.
 * Everything is decoration (aria-hidden), pauses when the tab is hidden, and stays still for reduced motion.
 */

function useIsDark() {
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains('dark'));
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

type Star = { a: number; r: number; z: number; tw: number; ts: number; size: number };
type Mote = { x: number; y: number; z: number; ph: number; sp: number; size: number };
type Streak = { x: number; y: number; vx: number; vy: number; born: number; life: number };

const rand = (min: number, max: number) => min + Math.random() * (max - min);

export function SkyBackground() {
  const dark = useIsDark();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Pointer and scroll parallax, written to CSS variables so layers move by their own depth factor.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(pointer: fine)');
    let tx = 0, ty = 0, cx = 0, cy = 0, sy = 0, raf = 0, running = false;
    const loop = () => {
      cx += (tx - cx) * 0.06;
      cy += (ty - cy) * 0.06;
      root.style.setProperty('--sky-px', cx.toFixed(3));
      root.style.setProperty('--sky-py', cy.toFixed(3));
      root.style.setProperty('--sky-sy', sy.toFixed(1));
      if (Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001) raf = requestAnimationFrame(loop);
      else running = false;
    };
    const kick = () => { if (!running) { running = true; raf = requestAnimationFrame(loop); } };
    const onMove = (e: PointerEvent) => {
      if (reduce.matches || !fine.matches) return;
      tx = (e.clientX / window.innerWidth - 0.5) * 2;
      ty = (e.clientY / window.innerHeight - 0.5) * 2;
      kick();
    };
    const onScroll = () => { if (reduce.matches || window.innerWidth < 900) return; sy = Math.min(window.scrollY, 2400); kick(); };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Canvas: stars at night, golden dust at sunset.
  useEffect(() => {
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, lastDraw = 0, angle = 0, nextStreak = 0, stopped = false, scrolling = false, scrollTimer = 0;
    let stars: Star[] = [];
    let motes: Mote[] = [];
    const streaks: Streak[] = [];

    const build = () => {
      const small = window.innerWidth < 760;
      dpr = Math.min(window.devicePixelRatio || 1, small ? 1.25 : 1.75);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const density = saveData ? 0.5 : 1;
      if (dark) {
        const count = Math.round((small ? 120 : 380) * density);
        const reach = Math.hypot(w, h) * 1.05;
        stars = Array.from({ length: count }, () => ({
          a: rand(0, Math.PI * 2), r: Math.sqrt(Math.random()) * reach, z: rand(0.25, 1),
          tw: rand(0, Math.PI * 2), ts: rand(0.6, 2.2), size: rand(0.7, 2.1),
        }));
      } else {
        const count = Math.round((small ? 16 : 48) * density);
        motes = Array.from({ length: count }, () => ({
          x: Math.random() * w, y: Math.random() * h, z: rand(0.25, 1), ph: rand(0, Math.PI * 2),
          sp: rand(6, 16), size: rand(1.2, 3.6),
        }));
      }
    };

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000 || 0, 0.05);
      last = now;
      const px = parseFloat(root.style.getPropertyValue('--sky-px')) || 0;
      const py = parseFloat(root.style.getPropertyValue('--sky-py')) || 0;
      const sy = parseFloat(root.style.getPropertyValue('--sky-sy')) || 0;
      ctx.clearRect(0, 0, w, h);
      if (dark) {
        angle += dt * 0.0045; // one full turn takes roughly 23 minutes
        const pole = { x: w * 0.8, y: -h * 0.12 };
        const cos = Math.cos(angle), sin = Math.sin(angle);
        for (const s of stars) {
          const bx = Math.cos(s.a) * s.r, by = Math.sin(s.a) * s.r;
          const x = pole.x + bx * cos - by * sin - px * 26 * s.z;
          const y = pole.y + bx * sin + by * cos - py * 16 * s.z - sy * 0.05 * s.z;
          if (x < -4 || x > w + 4 || y < -4 || y > h + 4) continue;
          const fade = Math.min(1, Math.max(0, 1 - (y / h) * 0.55)); // thinner near the glowing horizon
          const twinkle = 0.65 + 0.35 * Math.sin(now / 1000 * s.ts + s.tw);
          ctx.globalAlpha = Math.max(0, s.z * twinkle * fade);
          ctx.fillStyle = s.size > 1.3 ? '#ffe9d2' : '#dfe6ff';
          ctx.beginPath();
          ctx.arc(x, y, s.size * (0.6 + s.z * 0.6), 0, Math.PI * 2);
          ctx.fill();
        }
        // Shooting stars, only while animating.
        if (!reduce.matches) {
          if (now > nextStreak) {
            nextStreak = now + rand(9000, 18000);
            streaks.push({ x: rand(w * 0.1, w * 0.8), y: rand(0, h * 0.35), vx: rand(520, 760), vy: rand(220, 320), born: now, life: rand(700, 1000) });
          }
          for (let i = streaks.length - 1; i >= 0; i--) {
            const s = streaks[i];
            const t = (now - s.born) / s.life;
            if (t >= 1) { streaks.splice(i, 1); continue; }
            const hx = s.x + s.vx * (t * s.life / 1000), hy = s.y + s.vy * (t * s.life / 1000);
            const grad = ctx.createLinearGradient(hx, hy, hx - s.vx * 0.16, hy - s.vy * 0.16);
            grad.addColorStop(0, `rgba(255,236,214,${0.9 * (1 - t)})`);
            grad.addColorStop(1, 'rgba(255,236,214,0)');
            ctx.globalAlpha = 1;
            ctx.strokeStyle = grad; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - s.vx * 0.16, hy - s.vy * 0.16); ctx.stroke();
          }
        }
      } else {
        for (const m of motes) {
          if (!reduce.matches) {
            m.y -= m.sp * m.z * dt;
            m.x += Math.sin(now / 2400 + m.ph) * 8 * m.z * dt;
            if (m.y < -10) { m.y = h + 10; m.x = Math.random() * w; }
          }
          const x = m.x - px * 22 * m.z, y = m.y - py * 14 * m.z - sy * 0.04 * m.z;
          const glow = m.size * (2.4 + m.z * 2);
          const alpha = (0.28 + 0.3 * m.z) * (0.7 + 0.3 * Math.sin(now / 1300 + m.ph));
          const g = ctx.createRadialGradient(x, y, 0, x, y, glow);
          g.addColorStop(0, `rgba(255,248,226,${alpha})`);
          g.addColorStop(0.35, `rgba(255,196,120,${alpha * 0.55})`);
          g.addColorStop(1, 'rgba(255,170,100,0)');
          ctx.globalAlpha = 1;
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, glow, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    // About 30 frames a second is plenty for slow stars, and phones skip drawing while a finger is scrolling.
    const frame = (now: number) => {
      if (stopped) return;
      raf = requestAnimationFrame(frame);
      if (now - lastDraw < 32) return;
      if (scrolling && window.innerWidth < 900) return;
      lastDraw = now;
      draw(now);
    };
    const onScrollActivity = () => {
      scrolling = true;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => { scrolling = false; }, 160);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      nextStreak = last + rand(4000, 9000);
      if (reduce.matches) draw(last);
      else raf = requestAnimationFrame(frame);
    };
    const onVisibility = () => {
      if (document.hidden) cancelAnimationFrame(raf);
      else start();
    };
    let resizeTimer = 0;
    const onResize = () => { window.clearTimeout(resizeTimer); resizeTimer = window.setTimeout(() => { build(); start(); }, 150); };

    build();
    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScrollActivity, { passive: true });
    reduce.addEventListener?.('change', start);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(resizeTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScrollActivity);
      window.clearTimeout(scrollTimer);
      reduce.removeEventListener?.('change', start);
    };
  }, [dark]);

  return (
    <div ref={rootRef} className="sky" data-sky={dark ? 'night' : 'sunset'} aria-hidden="true">
      <div className="sky-gradient" />
      <div className="sky-orb"><i /></div>
      <canvas ref={canvasRef} className="sky-canvas" />
      <div className="sky-clouds sky-clouds-far"><i /></div>
      <div className="sky-clouds sky-clouds-mid"><i /></div>
      <div className="sky-clouds sky-clouds-near"><i /></div>
      <div className="sky-horizon" />
    </div>
  );
}
