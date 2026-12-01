import type { CSSProperties, ReactNode } from 'react';
import { NeuralField } from './NeuralField';

/** Stagger delay for `data-intro` / `data-reveal`, in ms. */
export function revealDelay(i: number, step = 80): CSSProperties {
  return { '--reveal-delay': i * step } as CSSProperties;
}

const STRENGTH = {
  /** Landing-style pages: download, 404. */
  bold: { field: 'opacity-70', aurora: 'opacity-15 dark:opacity-25', height: 'h-[32rem]' },
  /** Reading pages: docs, changelog, legal — the backdrop stays behind the title area. */
  subtle: { field: 'opacity-40', aurora: 'opacity-10 dark:opacity-15', height: 'h-[22rem]' },
};

/**
 * The shared page backdrop: masked grid, drifting aurora blobs, the neural-field canvas and a
 * cursor glow, layered behind the page content. Uses `overflow-clip` (not `hidden`) so sticky
 * children such as the docs sidebar keep working.
 */
export function PageShell({
  children,
  strength = 'subtle',
}: {
  children: ReactNode;
  strength?: keyof typeof STRENGTH;
}) {
  const s = STRENGTH[strength];
  return (
    <div data-spotlight className="relative overflow-clip">
      <div
        aria-hidden="true"
        className={`hero-grid pointer-events-none absolute inset-x-0 top-0 ${s.height}`}
      />
      <div
        aria-hidden="true"
        className={`aurora-a brand-gradient pointer-events-none absolute -top-56 left-[5%] h-[28rem] w-[28rem] rounded-full blur-3xl ${s.aurora}`}
      />
      <div
        aria-hidden="true"
        className={`aurora-b pointer-events-none absolute -top-40 right-0 h-[24rem] w-[24rem] rounded-full bg-violet-500 blur-3xl ${s.aurora}`}
      />
      <NeuralField
        className={`pointer-events-none absolute inset-x-0 top-0 w-full ${s.height} ${s.field} [mask-image:linear-gradient(to_bottom,#000_35%,transparent)]`}
      />
      <div aria-hidden="true" className="hero-cursor-glow pointer-events-none absolute inset-0" />
      <div className="relative">{children}</div>
    </div>
  );
}
