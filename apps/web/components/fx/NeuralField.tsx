'use client';

import { useEffect, useRef } from 'react';

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

interface Pulse {
  a: number;
  b: number;
  t: number;
  speed: number;
}

const LINK = 140;
const POINTER_RADIUS = 190;

/**
 * A decorative "neural network" backdrop: drifting nodes, links between neighbours, signal pulses
 * travelling along the links, and a field that lights up and gently pulls toward the cursor.
 * Pauses when off-screen or in a background tab; draws a single still frame for reduced motion.
 */
export function NeuralField({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0;
    let h = 0;
    let nodes: Node[] = [];
    let pulses: Pulse[] = [];
    let raf = 0;
    let last = 0;
    let onScreen = true;
    const pointer = { x: -1e4, y: -1e4, inside: false };

    const palette = () =>
      document.documentElement.classList.contains('dark')
        ? { line: '129,140,248', dot: '165,180,252', hot: '103,232,249', lineAlpha: 0.32 }
        : { line: '99,102,241', dot: '79,70,229', hot: '8,145,178', lineAlpha: 0.22 };

    const seed = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(120, Math.max(28, (w * h) / 10500)));
      nodes = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.28,
        vy: (Math.random() - 0.5) * 0.28,
        r: Math.random() * 1.3 + 0.7,
      }));
      pulses = [];
    };

    const frame = (dt: number) => {
      const c = palette();
      ctx.clearRect(0, 0, w, h);

      for (const n of nodes) {
        if (!reduce) {
          n.x += n.vx * dt;
          n.y += n.vy * dt;
          if (pointer.inside) {
            const dx = pointer.x - n.x;
            const dy = pointer.y - n.y;
            const d = Math.hypot(dx, dy);
            if (d < POINTER_RADIUS && d > 1) {
              const f = (1 - d / POINTER_RADIUS) * 0.012 * dt;
              n.x += dx * f;
              n.y += dy * f;
            }
          }
          if (n.x < -20) n.x = w + 20;
          else if (n.x > w + 20) n.x = -20;
          if (n.y < -20) n.y = h + 20;
          else if (n.y > h + 20) n.y = -20;
        }
      }

      // Links between neighbours, brighter near the cursor.
      ctx.lineWidth = 1;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (!a) continue;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          if (!b) continue;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d > LINK) continue;
          let alpha = (1 - d / LINK) * c.lineAlpha;
          let rgb = c.line;
          if (pointer.inside) {
            const pd = Math.hypot((a.x + b.x) / 2 - pointer.x, (a.y + b.y) / 2 - pointer.y);
            if (pd < POINTER_RADIUS) {
              alpha *= 1 + (1 - pd / POINTER_RADIUS) * 2.4;
              rgb = c.hot;
            }
          }
          ctx.strokeStyle = `rgba(${rgb},${Math.min(alpha, 0.9).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // Signal pulses travelling along links.
      if (!reduce) {
        if (pulses.length < 14 && Math.random() < 0.08 * dt) {
          const a = Math.floor(Math.random() * nodes.length);
          const na = nodes[a];
          let best = -1;
          let bestD = LINK;
          for (let j = 0; na && j < nodes.length; j++) {
            const nj = nodes[j];
            if (j === a || !nj) continue;
            const d = Math.hypot(na.x - nj.x, na.y - nj.y);
            if (d < bestD && Math.random() < 0.6) {
              best = j;
              bestD = d;
            }
          }
          if (best >= 0) pulses.push({ a, b: best, t: 0, speed: 0.012 + Math.random() * 0.012 });
        }
        pulses = pulses.filter((p) => {
          p.t += p.speed * dt;
          const a = nodes[p.a];
          const b = nodes[p.b];
          if (!a || !b || p.t >= 1 || Math.hypot(a.x - b.x, a.y - b.y) > LINK * 1.1) return false;
          const x = a.x + (b.x - a.x) * p.t;
          const y = a.y + (b.y - a.y) * p.t;
          const g = ctx.createRadialGradient(x, y, 0, x, y, 7);
          g.addColorStop(0, `rgba(${c.hot},0.95)`);
          g.addColorStop(1, `rgba(${c.hot},0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, 7, 0, Math.PI * 2);
          ctx.fill();
          return true;
        });
      }

      for (const n of nodes) {
        let r = n.r;
        let rgb = c.dot;
        let alpha = 0.7;
        if (pointer.inside) {
          const pd = Math.hypot(n.x - pointer.x, n.y - pointer.y);
          if (pd < POINTER_RADIUS) {
            const k = 1 - pd / POINTER_RADIUS;
            r += k * 1.6;
            alpha = 0.7 + k * 0.3;
            rgb = c.hot;
          }
        }
        ctx.fillStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = (now: number) => {
      const dt = last ? Math.min((now - last) / 16.67, 3) : 1;
      last = now;
      frame(dt);
      raf = requestAnimationFrame(loop);
    };

    const start = () => {
      if (reduce || raf || !onScreen || document.hidden) return;
      last = 0;
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };

    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.inside = pointer.x >= 0 && pointer.y >= 0 && pointer.x <= w && pointer.y <= h;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    seed();
    frame(1);
    start();

    const ro = new ResizeObserver(() => {
      seed();
      frame(1);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      onScreen = !!entry?.isIntersecting;
      if (onScreen) start();
      else stop();
    });
    io.observe(canvas);
    const mo = new MutationObserver(() => {
      if (!raf) frame(0);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className={className} />;
}
