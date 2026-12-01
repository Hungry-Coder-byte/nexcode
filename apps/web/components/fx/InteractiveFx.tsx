'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Site-wide, attribute-driven interaction effects so server components can opt in without
 * becoming client components:
 *
 * - `data-reveal`     fades/slides the element in the first time it scrolls into view
 *                     (stagger with `style={{ '--reveal-delay': ms }}`).
 * - `data-spotlight`  exposes the pointer position as `--mx` / `--my` for cursor-follow glows.
 * - `data-tilt`       (with `data-spotlight`) gives the element a subtle 3D tilt toward the pointer.
 *
 * Also sets `data-scrolled` on <html> once the page is scrolled, for the header's compact state.
 */
export function InteractiveFx() {
  const pathname = usePathname();

  useEffect(() => {
    document.documentElement.classList.add('fx-live');
  }, []);

  // Scroll reveal — re-scan on every client-side navigation.
  useEffect(() => {
    const els = Array.from(
      document.querySelectorAll<HTMLElement>('[data-reveal]:not(.is-revealed)'),
    );
    if (!('IntersectionObserver' in window)) {
      for (const el of els) el.classList.add('is-revealed');
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed');
            io.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.06 },
    );
    for (const el of els) io.observe(el);
    return () => io.disconnect();
  }, [pathname]);

  // Pointer spotlight + tilt, and the header's scrolled state.
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let current: HTMLElement | null = null;
    let frame = 0;
    let pending: PointerEvent | null = null;

    const reset = (el: HTMLElement) => {
      if (el.hasAttribute('data-tilt')) el.style.transform = '';
      el.removeAttribute('data-pointer');
    };

    const apply = () => {
      frame = 0;
      const e = pending;
      if (!e) return;
      const target =
        e.target instanceof Element ? e.target.closest<HTMLElement>('[data-spotlight]') : null;
      if (current && current !== target) reset(current);
      current = target;
      if (!target) return;
      const r = target.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      target.style.setProperty('--mx', `${x.toFixed(1)}px`);
      target.style.setProperty('--my', `${y.toFixed(1)}px`);
      target.setAttribute('data-pointer', '');
      if (!reduce && target.hasAttribute('data-tilt')) {
        const rx = (y / r.height - 0.5) * -5;
        const ry = (x / r.width - 0.5) * 5;
        target.style.transform = `perspective(1000px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      pending = e;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onLeave = () => {
      if (current) reset(current);
      current = null;
    };
    const onScroll = () => {
      document.documentElement.toggleAttribute('data-scrolled', window.scrollY > 8);
    };

    onScroll();
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  return null;
}
