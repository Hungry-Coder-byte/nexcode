/**
 * Docs navigation. Each entry maps a URL slug to an MDX file in `content/docs`. The sidebar,
 * prev/next links, static params and sitemap are all derived from this list.
 */

export interface DocPage {
  /** URL path segments below /docs ([] is /docs itself). */
  slug: string[];
  /** File in content/docs without extension. */
  file: string;
  title: string;
  description: string;
}

export interface DocSection {
  title: string;
  pages: DocPage[];
}

export const DOC_SECTIONS: DocSection[] = [
  {
    title: 'Getting started',
    pages: [
      {
        slug: [],
        file: 'index',
        title: 'Overview',
        description: 'What Nexcode is and where to start.',
      },
      {
        slug: ['install'],
        file: 'install',
        title: 'Install',
        description:
          'Install the Nexcode desktop app on macOS, Windows and Linux, or the nexcode CLI with npm.',
      },
      {
        slug: ['quickstart'],
        file: 'quickstart',
        title: 'Quickstart',
        description: 'Set up a provider and run your first Nexcode session.',
      },
      {
        slug: ['docker'],
        file: 'docker',
        title: 'Docker',
        description: 'Run the nexcode CLI in a container, or self-host the website image.',
      },
    ],
  },
  {
    title: 'Providers',
    pages: [
      {
        slug: ['providers'],
        file: 'providers',
        title: 'Providers overview',
        description: 'Supported model providers and how Nexcode stores their credentials.',
      },
      {
        slug: ['providers', 'anthropic'],
        file: 'providers-anthropic',
        title: 'Anthropic',
        description: 'Use Claude models through the Anthropic API.',
      },
      {
        slug: ['providers', 'openai'],
        file: 'providers-openai',
        title: 'OpenAI',
        description: 'Use GPT and o-series models through the OpenAI API.',
      },
      {
        slug: ['providers', 'gemini'],
        file: 'providers-gemini',
        title: 'Google Gemini',
        description: 'Use Gemini models through the Google AI (Gemini) API.',
      },
      {
        slug: ['providers', 'ollama'],
        file: 'providers-ollama',
        title: 'Ollama',
        description: 'Run open models locally and offline with Ollama.',
      },
      {
        slug: ['providers', 'openai-compatible'],
        file: 'providers-openai-compatible',
        title: 'OpenAI-compatible',
        description:
          'Connect LM Studio, vLLM, OpenRouter, Groq and other OpenAI-compatible servers.',
      },
    ],
  },
  {
    title: 'Using Nexcode',
    pages: [
      {
        slug: ['permissions'],
        file: 'permissions',
        title: 'Permissions',
        description: 'Permission modes, allow and deny rules, and dangerous-command detection.',
      },
      {
        slug: ['mcp'],
        file: 'mcp',
        title: 'MCP servers',
        description: 'Connect Model Context Protocol servers over stdio or streamable HTTP.',
      },
      {
        slug: ['nexcode-md'],
        file: 'nexcode-md',
        title: 'NEXCODE.md',
        description: 'Give Nexcode project-specific instructions with a NEXCODE.md file.',
      },
    ],
  },
  {
    title: 'Reference',
    pages: [
      {
        slug: ['cli'],
        file: 'cli',
        title: 'CLI reference',
        description: 'Every nexcode command, flag, slash command and keyboard shortcut.',
      },
      {
        slug: ['settings'],
        file: 'settings',
        title: 'Settings reference',
        description: 'All fields of ~/.nexcode/settings.json and .nexcode/settings.json.',
      },
      {
        slug: ['troubleshooting'],
        file: 'troubleshooting',
        title: 'Troubleshooting',
        description: 'Fix common problems: offline, Ollama, invalid keys, rate limits and more.',
      },
    ],
  },
];

export const DOC_PAGES: DocPage[] = DOC_SECTIONS.flatMap((s) => s.pages);

export function docHref(page: Pick<DocPage, 'slug'>): string {
  return page.slug.length ? `/docs/${page.slug.join('/')}` : '/docs';
}

export function findDoc(slug: string[] | undefined): DocPage | undefined {
  const key = (slug ?? []).join('/');
  return DOC_PAGES.find((p) => p.slug.join('/') === key);
}

export function neighbours(page: DocPage): { prev?: DocPage; next?: DocPage } {
  const i = DOC_PAGES.indexOf(page);
  const prev = i > 0 ? DOC_PAGES[i - 1] : undefined;
  const next = DOC_PAGES[i + 1];
  return { ...(prev ? { prev } : {}), ...(next ? { next } : {}) };
}
