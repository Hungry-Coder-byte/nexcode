import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { pageMetadata } from '@/lib/metadata';
import { githubRepo, githubRepoUrl } from '@/lib/site';

export const metadata = pageMetadata({
  title: 'Privacy Policy',
  description:
    'How Nexcode handles your data: a local app with no accounts, keys in your OS keychain, code sent only to the provider you choose, and telemetry off by default.',
  path: '/privacy',
});

export default function PrivacyPage() {
  const repo = githubRepo();
  return (
    <LegalPage title="Privacy Policy">
      <p>
        Nexcode is a desktop app and command-line tool that runs on your own computer. There are no
        Nexcode accounts and no Nexcode servers that receive your code, prompts or API keys. This
        policy explains what the software does with your data and what this website collects.
      </p>

      <h2>Data that stays on your computer</h2>
      <ul>
        <li>
          <strong>API keys</strong> are stored only in your operating system’s credential store —
          macOS Keychain, Windows Credential Manager or the Linux Secret Service. They are never
          written to settings files or logs.
        </li>
        <li>
          <strong>Settings</strong> live in <code>~/.nexcode/settings.json</code> (global) and{' '}
          <code>.nexcode/settings.json</code> inside a project.
        </li>
        <li>
          <strong>Sessions</strong> (your conversations with the agent) are saved under{' '}
          <code>~/.nexcode/sessions</code>, together with snapshots of files the agent changed so
          that a turn can be undone. You can delete these files at any time.
        </li>
      </ul>

      <h2>Data sent to third parties you choose</h2>
      <ul>
        <li>
          <strong>Your model provider.</strong> To do its work, Nexcode sends your messages, the
          conversation history, and the file contents and command output the agent reads to the
          model provider you selected (for example Anthropic, OpenAI, Google, or the server behind
          an OpenAI-compatible base URL). That provider’s own privacy policy and terms govern how it
          handles the data. Nexcode does not send your code anywhere else.
        </li>
        <li>
          <strong>Local models.</strong> With Ollama, or an OpenAI-compatible server running on your
          machine, nothing leaves your computer.
        </li>
        <li>
          <strong>Web pages and MCP servers.</strong> When the agent uses the web fetch tool, it
          requests the URL from that website. MCP servers you configure receive the tool calls the
          agent makes to them. Both go through Nexcode’s permission checks.
        </li>
      </ul>

      <h2>Telemetry</h2>
      <p>
        Telemetry is off by default (<code>&quot;telemetry&quot;: false</code> in settings), and
        Nexcode ships no telemetry endpoint. We do not collect usage analytics, crash reports or
        identifiers from the app.
      </p>

      <h2>Downloads</h2>
      <p>
        Installers and release metadata are hosted on GitHub Releases, and the CLI is distributed
        through the npm registry. When you download from those services, their privacy policies
        apply.
      </p>

      <h2>This website</h2>
      <ul>
        <li>The site uses no cookies, analytics or advertising trackers.</li>
        <li>
          Your light/dark theme choice is stored in your browser’s local storage and never leaves
          your device.
        </li>
        <li>
          The download page detects your operating system and processor type in your browser to
          suggest an installer. This happens locally and is not sent anywhere.
        </li>
        <li>
          Documentation search runs entirely in your browser using a pre-built index served by this
          site.
        </li>
        <li>
          Release information is fetched from the GitHub API by our server, not by your browser.
        </li>
        <li>
          Like any website, the hosting provider may record standard request logs (such as IP
          address, user agent and the page requested) to operate and secure the service.
        </li>
      </ul>

      <h2>Changes</h2>
      <p>
        If this policy changes, the updated version will be published on this page with a new “last
        updated” date.
      </p>

      <h2>Contact</h2>
      <p>
        {repo ? (
          <>
            Questions about privacy? Open an issue in the{' '}
            <a href={`${githubRepoUrl(repo)}/issues`} rel="noopener">
              Nexcode GitHub repository
            </a>
            .
          </>
        ) : (
          <>Questions about privacy can be raised through the project’s issue tracker.</>
        )}{' '}
        See also the <Link href="/terms">Terms of Service</Link>.
      </p>
    </LegalPage>
  );
}
