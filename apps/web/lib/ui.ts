/** Typography classes shared by MDX docs, release notes and legal pages. */
export const PROSE = [
  'prose prose-slate max-w-none dark:prose-invert',
  'prose-headings:scroll-mt-24 prose-headings:font-semibold',
  'prose-a:text-indigo-700 prose-a:underline-offset-2 dark:prose-a:text-indigo-300',
  'prose-code:rounded prose-code:bg-slate-100 prose-code:px-1 prose-code:py-0.5 prose-code:font-normal dark:prose-code:bg-slate-800',
  'prose-code:before:content-none prose-code:after:content-none',
  'prose-pre:border prose-pre:border-slate-200 prose-pre:bg-slate-50 prose-pre:text-slate-800',
  'dark:prose-pre:border-slate-800 dark:prose-pre:bg-slate-900 dark:prose-pre:text-slate-100',
].join(' ');

export const CONTAINER = 'mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8';

export const BUTTON_PRIMARY =
  'btn-shine inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-xl hover:shadow-indigo-500/40 focus-visible:outline-offset-2';

export const BUTTON_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 transition hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-slate-50 dark:hover:border-indigo-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800';
