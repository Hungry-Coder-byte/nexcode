import { z } from 'zod';
import { codeMapFor } from '../codemap.js';
import { defineTool } from './types.js';

/** Outline of the codebase (files and their declarations), ranked overall or for a query. */
export const codeMapTool = defineTool({
  name: 'code_map',
  description: `Get an outline of the codebase: the most relevant source files and their top-level declarations (functions, classes, types, exports) with line numbers. Use it first to orient yourself in an unfamiliar or large project, or to find where something lives, instead of many grep/read_file calls.
- Without a query, files are ranked by how widely their symbols are used across the project.
- With a query (e.g. "token refresh", "parseConfig"), files are ranked by matches in their path, symbol names and code.
- Then use read_file with offset at the listed line numbers.`,
  kind: 'read',
  schema: z.object({
    query: z.string().optional().describe('What you are looking for; omit for an overview.'),
    path: z
      .string()
      .optional()
      .describe('Limit to a folder, relative to the workspace root (e.g. "packages/api").'),
  }),
  describe: (i) =>
    i.query ? `Map code for "${i.query}"` : `Map the codebase${i.path ? ` in ${i.path}` : ''}`,
  ruleSubject: (i) => i.path ?? '.',
  async execute(input, ctx) {
    const map = codeMapFor(ctx.workspace.root);
    await map.ensure(ctx.signal);
    const body = map.render(input.query ?? '', 12_000, input.path ?? '');
    if (!body)
      return {
        content: input.query
          ? `No source files match "${input.query}". Try other words, or grep for exact text.`
          : 'No supported source files found (TS/JS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, Swift).',
      };
    const scope = input.path ? ` under ${input.path}` : '';
    const how = input.query
      ? `most relevant to "${input.query}"`
      : 'ranked by how widely they are used';
    return {
      content: `Code map${scope} (${String(map.size)} source files indexed; ${how}; "line: declaration"):\n${body}`,
    };
  },
});
