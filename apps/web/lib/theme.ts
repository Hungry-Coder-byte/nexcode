export const THEME_STORAGE_KEY = 'nexcode-theme';

/** Inline, render-blocking script that applies the saved theme before first paint (no flash). */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');var d=t==='dark'||(t!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d)}catch(e){}})();`;

/**
 * Inline, render-blocking script that opts the page into entrance animations before first paint
 * (so revealed-on-scroll content never flashes). Skipped when the visitor prefers reduced motion.
 */
export const FX_INIT_SCRIPT = `(function(){try{if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('fx')}catch(e){}})();`;
