import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';

/**
 * Sanitization schema: GitHub's default allow-list (used by rehype-sanitize), minus images
 * (release notes link out instead of hot-linking arbitrary hosts) and with headings demoted so
 * release notes never produce an `<h1>` inside the page.
 */
const schema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((t) => t !== 'img' && t !== 'picture'),
};

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, schema)
  .use(rehypeStringify);

/** Renders untrusted Markdown (e.g. GitHub release notes) to sanitized HTML. */
export async function renderMarkdown(markdown: string): Promise<string> {
  if (!markdown.trim()) return '';
  const html = String(await processor.process(markdown));
  return html
    .replace(/<(\/?)h([1-5])(\s|>)/g, (_m, slash: string, level: string, rest: string) => {
      return `<${slash}h${String(Math.min(Number(level) + 2, 6))}${rest}`;
    })
    .replace(/<a href="(https?:[^"]*)"/g, '<a rel="nofollow noopener noreferrer" href="$1"');
}
