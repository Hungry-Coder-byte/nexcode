import Link from 'next/link';
import { providerSummaries, type ProviderSummary } from '@nexcode/providers';
import { CopyCommand } from '@/components/CopyCommand';
import { Icon, type IconName } from '@/components/Icons';
import { pageMetadata } from '@/lib/metadata';
import { loadScreenshots } from '@/lib/screenshots';
import { CLI_INSTALL_COMMAND, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE } from '@/lib/site';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CONTAINER } from '@/lib/ui';

export const metadata = pageMetadata({
  title: `${SITE_NAME} — ${SITE_TAGLINE}`,
  description: SITE_DESCRIPTION,
  path: '/',
});

const FEATURES: { icon: IconName; title: string; body: string; href: string }[] = [
  {
    icon: 'layers',
    title: 'Every major model provider',
    body: 'Anthropic, OpenAI, Google Gemini, a local Ollama, or any OpenAI-compatible server such as LM Studio, vLLM, OpenRouter or Groq. Switch models mid-session with /model and /provider.',
    href: '/docs/providers',
  },
  {
    icon: 'shield',
    title: 'Permissions you control',
    body: 'Choose ask, auto-edit or full-auto. Allow and deny rules such as shell(npm test) or write_file(src/**) fine-tune it, and dangerous commands always ask first.',
    href: '/docs/permissions',
  },
  {
    icon: 'undo',
    title: 'Per-turn undo',
    body: 'Before the agent writes or edits a file, Nexcode snapshots it. /undo rolls back a turn — the conversation and every file the agent changed with its file tools.',
    href: '/docs/quickstart#undo-a-turn',
  },
  {
    icon: 'plug',
    title: 'MCP servers',
    body: 'Connect Model Context Protocol servers over stdio or streamable HTTP. Their tools join the built-in ones and go through the same permission checks.',
    href: '/docs/mcp',
  },
  {
    icon: 'history',
    title: 'Sessions that persist',
    body: 'Every conversation is saved locally. Resume with /resume or nexcode -r <id>, and export any session as Markdown.',
    href: '/docs/cli#sessions',
  },
  {
    icon: 'terminal',
    title: 'Desktop app and CLI',
    body: 'A desktop app for macOS, Windows and Linux, and the nexcode CLI with an interactive TUI and a one-shot -p mode for scripts and CI — on the same agent engine.',
    href: '/docs/cli',
  },
  {
    icon: 'file',
    title: 'NEXCODE.md project instructions',
    body: 'Put build commands, conventions and gotchas in NEXCODE.md at your repository root. Nexcode reads it at the start of every session.',
    href: '/docs/nexcode-md',
  },
];

const PRIVACY: { icon: IconName; title: string; body: string }[] = [
  {
    icon: 'key',
    title: 'Keys stay in your OS keychain',
    body: 'API keys are stored in macOS Keychain, Windows Credential Manager or the Linux Secret Service — never in settings files or logs.',
  },
  {
    icon: 'lock',
    title: 'Code goes only to the provider you pick',
    body: 'Nexcode runs on your machine and has no backend of its own. Prompts and file contents are sent only to the model provider you selected.',
  },
  {
    icon: 'eyeOff',
    title: 'Telemetry off by default',
    body: 'The telemetry setting defaults to false and Nexcode ships no telemetry endpoint. There are no accounts to create.',
  },
  {
    icon: 'wifiOff',
    title: 'Works offline with Ollama',
    body: 'Run open models locally with Ollama and nothing leaves your computer — no network connection needed.',
  },
];

const FAQ: { q: string; a: string }[] = [
  {
    q: 'Do I need a Nexcode account?',
    a: 'No. Nexcode is a local app with no accounts and no sign-in. You bring an API key for the provider you want to use, or run models locally with Ollama.',
  },
  {
    q: 'What does it cost?',
    a: 'Nexcode itself is free to download. Usage of hosted models is billed by the provider you choose under your own account; local models through Ollama cost nothing beyond your hardware.',
  },
  {
    q: 'Which models can I use?',
    a: 'Any model your provider lists — Nexcode reads the live model list from each provider’s API (Ollama: the models you have pulled). Tool calling works natively where the model supports it; for local models without native tool support Nexcode uses a text-based tool protocol.',
  },
  {
    q: 'Can the agent run commands without asking?',
    a: 'Only if you let it. In the default ask mode every edit and command needs your approval. auto-edit lets it edit files freely but still asks before running commands, and full-auto runs everything — except commands detected as dangerous (such as rm -rf, sudo or git push --force), which always ask.',
  },
  {
    q: 'What happens if I don’t like a change?',
    a: 'Use /undo and pick a turn. Nexcode restores every file the agent wrote or edited from that turn onwards from its checkpoints, and removes those turns from the conversation. Side effects of shell commands (for example installed packages) are not reverted.',
  },
  {
    q: 'Where are my API keys and sessions stored?',
    a: 'Keys live only in your operating system’s keychain. Sessions are stored as JSON Lines files under ~/.nexcode/sessions on your machine.',
  },
  {
    q: 'Does it work on Linux?',
    a: 'Yes — as an AppImage or a .deb package, and through the CLI. Storing keys requires a Secret Service provider such as GNOME Keyring or KWallet.',
  },
];

function ProviderCard({ p }: { p: ProviderSummary }) {
  const soon = p.status === 'coming_soon';
  return (
    <li
      className={`flex flex-col rounded-xl border p-5 ${
        soon
          ? 'border-dashed border-slate-300 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900/40'
          : 'border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-slate-900 dark:text-white">{p.displayName}</h3>
        {soon ? (
          <span className="shrink-0 rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            Coming soon
          </span>
        ) : p.local ? (
          <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
            Local
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200">
            Available
          </span>
        )}
      </div>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{p.description}</p>
      {!soon && (
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">
          {p.requiresApiKey
            ? 'API key required'
            : p.requiresBaseUrl
              ? 'Base URL required, API key optional'
              : 'No API key needed'}
          {p.defaultModel ? (
            <>
              {' · default model '}
              <code className="font-mono">{p.defaultModel}</code>
            </>
          ) : null}
        </p>
      )}
    </li>
  );
}

export default async function HomePage() {
  const providers = providerSummaries();
  const available = providers.filter((p) => p.status === 'available');
  const comingSoon = providers.filter((p) => p.status === 'coming_soon');
  const screenshots = await loadScreenshots();

  return (
    <>
      <section className="relative overflow-hidden border-b border-slate-200 dark:border-slate-800">
        <div
          aria-hidden="true"
          className="brand-gradient pointer-events-none absolute -top-40 left-1/2 h-[28rem] w-[56rem] -translate-x-1/2 rounded-full opacity-15 blur-3xl dark:opacity-25"
        />
        <div className={`${CONTAINER} relative py-20 sm:py-28`}>
          <div className="mx-auto max-w-3xl text-center">
            <h1 className="text-4xl font-bold tracking-tight text-balance sm:text-6xl">
              The AI coding agent for <span className="brand-gradient-text">every model</span> you
              use
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg text-pretty text-slate-600 dark:text-slate-300">
              Nexcode reads and edits your code, runs commands and verifies its work — with
              Anthropic, OpenAI, Google Gemini, a local Ollama or any OpenAI-compatible server. On
              your desktop or in your terminal.
            </p>
            <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/download" className={BUTTON_PRIMARY}>
                <Icon name="download" />
                Download Nexcode
              </Link>
              <Link href="/docs/quickstart" className={BUTTON_SECONDARY}>
                Read the quickstart
              </Link>
            </div>
            <div className="mx-auto mt-8 max-w-sm">
              <p className="mb-2 text-sm text-slate-600 dark:text-slate-400">
                Or install the CLI (Node.js 22.12+):
              </p>
              <CopyCommand command={CLI_INSTALL_COMMAND} />
            </div>
          </div>
        </div>
      </section>

      <section id="features" aria-labelledby="features-title" className="scroll-mt-16 py-20">
        <div className={CONTAINER}>
          <div className="max-w-2xl">
            <h2 id="features-title" className="text-3xl font-bold tracking-tight">
              Built for real work on real codebases
            </h2>
            <p className="mt-4 text-slate-600 dark:text-slate-400">
              One agent engine behind the desktop app and the CLI, with the controls you need to
              trust it with your repository.
            </p>
          </div>
          <ul className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <li
                key={f.title}
                className="relative rounded-xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700"
              >
                <span className="brand-gradient inline-flex h-10 w-10 items-center justify-center rounded-lg text-white">
                  <Icon name={f.icon} />
                </span>
                <h3 className="mt-4 font-semibold">
                  <Link href={f.href} className="after:absolute after:inset-0 after:rounded-xl">
                    {f.title}
                  </Link>
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{f.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {screenshots.length > 0 && (
        <section
          id="screenshots"
          aria-labelledby="screenshots-title"
          className="border-t border-slate-200 bg-slate-50 py-20 dark:border-slate-800 dark:bg-slate-900/40"
        >
          <div className={CONTAINER}>
            <h2 id="screenshots-title" className="text-3xl font-bold tracking-tight">
              See it in action
            </h2>
            <ul className="mt-10 grid gap-8 lg:grid-cols-2">
              {screenshots.map((s, i) => (
                <li key={s.src}>
                  <figure>
                    {/* Real screenshots captured from the desktop app; dimensions read from the PNG. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={s.src}
                      alt={s.alt}
                      width={s.width}
                      height={s.height}
                      loading={i < 2 ? 'eager' : 'lazy'}
                      decoding="async"
                      className="h-auto w-full rounded-xl border border-slate-200 shadow-lg dark:border-slate-800"
                    />
                    <figcaption className="mt-3 text-sm text-slate-600 dark:text-slate-400">
                      {s.alt}
                    </figcaption>
                  </figure>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section
        id="providers"
        aria-labelledby="providers-title"
        className="scroll-mt-16 border-t border-slate-200 py-20 dark:border-slate-800"
      >
        <div className={CONTAINER}>
          <div className="max-w-2xl">
            <h2 id="providers-title" className="text-3xl font-bold tracking-tight">
              Supported providers
            </h2>
            <p className="mt-4 text-slate-600 dark:text-slate-400">
              {available.length} providers are fully supported today, with live model lists,
              streaming and tool calling. {comingSoon.length} more are on the way.
            </p>
          </div>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {available.map((p) => (
              <ProviderCard key={p.id} p={p} />
            ))}
          </ul>
          {comingSoon.length > 0 && (
            <>
              <h3 className="mt-12 text-lg font-semibold">Coming soon</h3>
              <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {comingSoon.map((p) => (
                  <ProviderCard key={p.id} p={p} />
                ))}
              </ul>
            </>
          )}
          <p className="mt-8 text-sm">
            <Link
              href="/docs/providers"
              className="font-medium text-indigo-700 hover:underline dark:text-indigo-300"
            >
              Set up a provider →
            </Link>
          </p>
        </div>
      </section>

      <section
        id="privacy"
        aria-labelledby="privacy-title"
        className="scroll-mt-16 border-t border-slate-200 bg-slate-50 py-20 dark:border-slate-800 dark:bg-slate-900/40"
      >
        <div className={CONTAINER}>
          <div className="max-w-2xl">
            <h2 id="privacy-title" className="text-3xl font-bold tracking-tight">
              Private by design
            </h2>
            <p className="mt-4 text-slate-600 dark:text-slate-400">
              Nexcode is software you run, not a service you sign up for.
            </p>
          </div>
          <ul className="mt-10 grid gap-6 sm:grid-cols-2">
            {PRIVACY.map((p) => (
              <li key={p.title} className="flex gap-4">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200">
                  <Icon name={p.icon} />
                </span>
                <div>
                  <h3 className="font-semibold">{p.title}</h3>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{p.body}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-sm">
            <Link
              href="/privacy"
              className="font-medium text-indigo-700 hover:underline dark:text-indigo-300"
            >
              Read the privacy policy →
            </Link>
          </p>
        </div>
      </section>

      <section
        id="faq"
        aria-labelledby="faq-title"
        className="scroll-mt-16 border-t border-slate-200 py-20 dark:border-slate-800"
      >
        <div className={`${CONTAINER} max-w-3xl`}>
          <h2 id="faq-title" className="text-3xl font-bold tracking-tight">
            Frequently asked questions
          </h2>
          <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {FAQ.map((f) => (
              <details key={f.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-md font-medium [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span
                    aria-hidden="true"
                    className="text-slate-500 transition group-open:rotate-45 dark:text-slate-400"
                  >
                    +
                  </span>
                </summary>
                <p className="mt-3 text-slate-600 dark:text-slate-400">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="cta-title" className="px-4 pb-20 sm:px-6 lg:px-8">
        <div className="brand-gradient-strong mx-auto max-w-6xl rounded-2xl px-6 py-14 text-center text-white sm:px-12">
          <h2 id="cta-title" className="text-3xl font-bold tracking-tight text-balance">
            Bring your own model. Keep your code yours.
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-white">
            Download the desktop app or install the CLI and start your first session in minutes.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/download"
              className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
            >
              <Icon name="download" />
              Download
            </Link>
            <Link
              href="/docs/install"
              className="inline-flex items-center rounded-lg border border-white/70 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10"
            >
              Installation guide
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
