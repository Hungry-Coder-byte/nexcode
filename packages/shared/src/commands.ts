/** A user-defined slash command: a Markdown prompt template. */
export interface CustomCommand {
  /** Command name without the slash, from the file name (`review.md` → `review`). */
  name: string;
  description: string;
  source: 'project' | 'global';
  path: string;
  /** Prompt template; `$ARGUMENTS` is replaced by what follows the command. */
  template: string;
}

/** Splits optional `---` frontmatter (only `description:` is read) from the template. */
export function parseCommandFile(text: string): { description?: string; template: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { template: text.trim() };
  const description = /^description:\s*(.+)$/m
    .exec(m[1] ?? '')?.[1]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  return { ...(description ? { description } : {}), template: text.slice(m[0].length).trim() };
}

/** The prompt for `/name args`: `$ARGUMENTS` replaced, or the arguments appended. */
export function expandCommand(cmd: CustomCommand, args: string): string {
  const a = args.trim();
  if (cmd.template.includes('$ARGUMENTS')) return cmd.template.replaceAll('$ARGUMENTS', a);
  return a ? `${cmd.template}\n\n${a}` : cmd.template;
}

/** Parses "/name rest" into its parts, or undefined when the text is not a slash command. */
export function parseSlash(text: string): { name: string; args: string } | undefined {
  const m = /^\/([a-z0-9][a-z0-9_-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return m ? { name: (m[1] ?? '').toLowerCase(), args: m[2] ?? '' } : undefined;
}
