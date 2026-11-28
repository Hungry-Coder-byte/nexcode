import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { pageMetadata } from '@/lib/metadata';

export const metadata = pageMetadata({
  title: 'Terms of Service',
  description:
    'Terms for using the Nexcode desktop app, CLI and website. Nexcode is local software provided as is; your model provider’s terms apply to their service.',
  path: '/terms',
});

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms cover the Nexcode desktop app, the <code>nexcode</code> command-line tool
        (together, “the software”) and this website. By using them you agree to these terms.
      </p>

      <h2>The software</h2>
      <p>
        Nexcode is open-source software released under the MIT License, which governs your rights to
        use, copy, modify and distribute it. The software runs on your own computer. There is no
        Nexcode account or subscription, and no Nexcode service between you and the model provider
        you choose.
      </p>

      <h2>Third-party providers</h2>
      <p>
        Nexcode connects to AI model providers that you select and configure — for example
        Anthropic, OpenAI, Google, or any OpenAI-compatible service. Your use of those services is
        governed by your agreement with each provider, including their terms of service,
        acceptable-use policies, privacy policies and pricing. You are responsible for obtaining
        your own API keys and for any charges your usage incurs. The same applies to MCP servers and
        websites the agent accesses on your behalf.
      </p>

      <h2>Your responsibility for agent actions</h2>
      <p>
        Nexcode can read and modify files and run commands on your computer. What it may do without
        asking depends on the permission mode and rules you configure (see{' '}
        <Link href="/docs/permissions">Permissions</Link>). AI models can make mistakes: review
        proposed changes and commands, keep your work under version control, and use the more
        permissive modes only where you accept the risk. Per-turn undo restores files the agent
        edited through its file tools, but cannot reverse every side effect of a command.
      </p>

      <h2>Acceptable use</h2>
      <p>
        Don’t use the software to break the law, to violate a provider’s policies, or to access
        systems or data you’re not authorized to access.
      </p>

      <h2>No warranty</h2>
      <p>
        The software is provided “as is”, without warranty of any kind, express or implied,
        including the warranties of merchantability, fitness for a particular purpose and
        non-infringement, as stated in the MIT License. To the maximum extent permitted by law, the
        authors and contributors are not liable for any claim, damages or other liability arising
        from the software or its use — including data loss, unintended changes to files, or charges
        from third-party providers.
      </p>

      <h2>This website</h2>
      <p>
        The website provides information, documentation and downloads. Release downloads are served
        from GitHub Releases. We may change or discontinue the website at any time.
      </p>

      <h2>Trademarks</h2>
      <p>
        Names of model providers and their products are trademarks of their respective owners and
        are used only to describe compatibility. Their use does not imply endorsement.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms. The current version is always published on this page with its
        “last updated” date. See also the <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </LegalPage>
  );
}
