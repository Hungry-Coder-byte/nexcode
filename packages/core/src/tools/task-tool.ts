import { z } from 'zod';
import { defineTool, ToolError } from './types.js';

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Hands a self-contained job to a sub-agent with its own context; returns its final report. */
export const taskTool = defineTool({
  name: 'task',
  description: `Delegate a self-contained task to a sub-agent that has its own context window and the same tools, then get its final report back. Use it to keep this conversation focused on long jobs: e.g. "find every place that reads the config and summarize how", "write tests for src/money.ts and make them pass".
- The sub-agent cannot see this conversation: give it a complete prompt with the goal, relevant paths and what to report back.
- mode "research" (default) is read-only and fast; call task several times in one response to research in parallel.
- mode "general" can edit files and run commands (the user's permission rules still apply). Don't run general tasks that touch the same files at the same time.
- Its report is not shown to the user; summarize what matters in your reply.`,
  kind: 'meta',
  schema: z.object({
    description: z
      .string()
      .max(80)
      .optional()
      .describe('A short title for the task (3-6 words), shown to the user.'),
    prompt: z.string().min(1).describe('Complete instructions for the sub-agent.'),
    mode: z
      .enum(['research', 'general'])
      .optional()
      .describe('"research" (read-only, default) or "general" (can edit and run commands).'),
  }),
  describe: (i) => `Sub-agent: ${i.description?.trim() || oneLine(i.prompt, 60)}`,
  async execute(input, ctx) {
    if (!ctx.subAgent) throw new ToolError('Sub-agents are not available here.');
    const report = await ctx.subAgent(
      { prompt: input.prompt, mode: input.mode ?? 'research' },
      ctx.signal,
      (line) => ctx.onOutput?.(`${line}\n`),
    );
    return { content: report.trim() || 'The sub-agent finished without a report.' };
  },
});
