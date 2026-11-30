import { ClipboardCopy, FolderOpen, Loader2, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { McpServerConfig } from '@nexcode/core';
import type { ModelInfo, PermissionMode, ProviderId } from '@nexcode/shared';
import { guard, setState, startUpdate, updateSettings, useStore } from '@/lib/store';
import { DEFAULT_SHORTCUTS, SHORTCUT_LABELS } from '@/lib/shortcuts';
import { ProviderCard } from './ProviderSetup';
import { Button } from './ui/button';
import { Dialog, DialogContent } from './ui/dialog';
import { Input, Label, Textarea } from './ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

function Section({
  title,
  children,
  hint,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint && <p className="mb-2 text-xs text-[var(--fg-muted)]">{hint}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

function DefaultModel() {
  const settings = useStore((s) => s.settings);
  const providers = useStore((s) => s.providers).filter((p) => p.status === 'available');
  const [pid, setPid] = useState<ProviderId | ''>(settings?.defaultProvider ?? '');
  const [models, setModels] = useState<ModelInfo[] | undefined>();
  const [mid, setMid] = useState(settings?.defaultModel ?? '');
  useEffect(() => {
    if (!pid) return;
    setModels(undefined);
    void window.nexcode.providers.listModels(pid).then(setModels, () => setModels([]));
  }, [pid]);
  return (
    <Section
      title="Default model"
      hint="Used for new sessions. Each session can switch models from the composer."
    >
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="dm-provider">Provider</Label>
          <select
            id="dm-provider"
            className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2"
            value={pid}
            onChange={(e) => setPid(e.target.value as ProviderId)}
          >
            <option value="" disabled>
              Choose…
            </option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="dm-model">Model</Label>
          <select
            id="dm-model"
            className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2"
            value={mid}
            onChange={(e) => setMid(e.target.value)}
            disabled={!models}
          >
            {!models && <option>Loading…</option>}
            {models?.length === 0 && <option value="">No models (check the key)</option>}
            {models?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
          </select>
        </div>
      </div>
      <Button
        size="sm"
        className="mt-2"
        disabled={!pid || !mid}
        onClick={() =>
          void updateSettings({ defaultProvider: pid as ProviderId, defaultModel: mid }).then(() =>
            toast.success('Default model saved.'),
          )
        }
      >
        Save default
      </Button>
    </Section>
  );
}

function RulesEditor() {
  const global = useStore((s) => s.globalSettings);
  const settings = useStore((s) => s.settings);
  const [allow, setAllow] = useState((global.permissions?.allow ?? []).join('\n'));
  const [deny, setDeny] = useState((global.permissions?.deny ?? []).join('\n'));
  const [extra, setExtra] = useState((global.permissions?.additionalDirectories ?? []).join('\n'));
  const lines = (s: string): string[] =>
    s
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  return (
    <>
      <Section
        title="Default permission mode"
        hint="Applies to new sessions. Dangerous commands always ask, in every mode."
      >
        <select
          aria-label="Default permission mode"
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2"
          value={settings?.permissions.mode ?? 'ask'}
          onChange={(e) =>
            void updateSettings({
              permissions: { ...global.permissions, mode: e.target.value as PermissionMode },
            })
          }
        >
          <option value="plan">Plan — read-only, propose a plan first</option>
          <option value="ask">Ask — approve edits and commands</option>
          <option value="auto-edit">Auto-edit — edit files freely, ask for commands</option>
          <option value="full-auto">Full auto — run everything</option>
        </select>
      </Section>
      <Section
        title="Rules (global)"
        hint="One rule per line: tool or tool(pattern), e.g. shell(npm test), shell(git status*), write_file(src/**), web_fetch(*.example.com). Project rules live in .nexcode/settings.json."
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rules-allow">Always allow</Label>
            <Textarea
              id="rules-allow"
              rows={6}
              className="font-mono text-xs"
              value={allow}
              onChange={(e) => setAllow(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="rules-deny">Always deny</Label>
            <Textarea
              id="rules-deny"
              rows={6}
              className="font-mono text-xs"
              value={deny}
              onChange={(e) => setDeny(e.target.value)}
            />
          </div>
        </div>
        <div className="mt-2">
          <Label htmlFor="rules-dirs">
            Extra directories the agent may access (absolute paths)
          </Label>
          <Textarea
            id="rules-dirs"
            rows={2}
            className="font-mono text-xs"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          className="mt-2"
          onClick={() =>
            void updateSettings({
              permissions: {
                ...global.permissions,
                allow: lines(allow),
                deny: lines(deny),
                additionalDirectories: lines(extra),
              },
            }).then(() => toast.success('Rules saved. They apply to sessions started from now on.'))
          }
        >
          Save rules
        </Button>
      </Section>
    </>
  );
}

type DraftServer = {
  name: string;
  type: 'stdio' | 'http';
  command: string;
  args: string;
  env: string;
  url: string;
  headers: string;
  enabled: boolean;
};

function toDraft(name: string, c: McpServerConfig): DraftServer {
  return {
    name,
    type: c.type,
    command: c.type === 'stdio' ? c.command : '',
    args: c.type === 'stdio' ? c.args.join(' ') : '',
    env:
      c.type === 'stdio'
        ? Object.entries(c.env)
            .map(([k, v]) => `${k}=${v}`)
            .join('\n')
        : '',
    url: c.type === 'http' ? c.url : '',
    headers:
      c.type === 'http'
        ? Object.entries(c.headers)
            .map(([k, v]) => `${k}: ${v}`)
            .join('\n')
        : '',
    enabled: c.enabled,
  };
}

function fromDraft(d: DraftServer): McpServerConfig {
  const kv = (s: string, sep: string): Record<string, string> =>
    Object.fromEntries(
      s
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const i = l.indexOf(sep);
          return [l.slice(0, i).trim(), l.slice(i + sep.length).trim()];
        }),
    );
  return d.type === 'stdio'
    ? {
        type: 'stdio',
        command: d.command.trim(),
        args:
          d.args
            .match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)
            ?.map((a) => a.replace(/^["']|["']$/g, '')) ?? [],
        env: kv(d.env, '='),
        enabled: d.enabled,
      }
    : { type: 'http', url: d.url.trim(), headers: kv(d.headers, ':'), enabled: d.enabled };
}

function McpEditor() {
  const global = useStore((s) => s.globalSettings);
  const servers = (global.mcpServers ?? {}) as Record<string, McpServerConfig>;
  const [draft, setDraft] = useState<DraftServer | undefined>();
  const [original, setOriginal] = useState<string | undefined>();
  const [testing, setTesting] = useState(false);
  const save = async (next: Record<string, McpServerConfig>): Promise<void> =>
    updateSettings({ mcpServers: next });
  const test = async (name: string, c: McpServerConfig): Promise<void> => {
    setTesting(true);
    const r = await guard(window.nexcode.mcp.test(name, c));
    setTesting(false);
    if (!r) return;
    if (r.ok)
      toast.success(
        `${name}: connected — ${String(r.tools.length)} tool(s): ${r.tools.join(', ') || 'none'}`,
      );
    else toast.error(`${name}: ${r.error}`);
  };
  return (
    <Section
      title="MCP servers"
      hint="Tools from MCP servers go through the same permission checks as built-in tools. Changes apply to new sessions."
    >
      <ul className="mb-3 space-y-1.5">
        {Object.entries(servers).map(([name, c]) => (
          <li
            key={name}
            className="flex items-center gap-2 rounded-md border border-[var(--border)] px-2.5 py-1.5 text-sm"
          >
            <Plug size={13} />
            <span className="font-medium">{name}</span>
            <span className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
              {c.type === 'stdio' ? `${c.command} ${c.args.join(' ')}` : c.url}
            </span>
            {!c.enabled && <span className="text-[10px] text-[var(--fg-muted)]">disabled</span>}
            <div className="ml-auto flex gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={testing}
                onClick={() => void test(name, c)}
              >
                Test
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraft(toDraft(name, c));
                  setOriginal(name);
                }}
              >
                Edit
              </Button>
              <Button
                size="iconSm"
                variant="ghost"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  void save(
                    Object.fromEntries(Object.entries(servers).filter(([n]) => n !== name)),
                  );
                }}
              >
                <Trash2 size={13} />
              </Button>
            </div>
          </li>
        ))}
        {Object.keys(servers).length === 0 && (
          <li className="text-xs text-[var(--fg-muted)]">No MCP servers configured.</li>
        )}
      </ul>
      {!draft ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setDraft({
              name: '',
              type: 'stdio',
              command: '',
              args: '',
              env: '',
              url: '',
              headers: '',
              enabled: true,
            });
            setOriginal(undefined);
          }}
        >
          <Plus size={13} /> Add server
        </Button>
      ) : (
        <div className="space-y-2 rounded-lg border border-[var(--border)] p-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="mcp-name">Name</Label>
              <Input
                id="mcp-name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="mcp-type">Transport</Label>
              <select
                id="mcp-type"
                className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2"
                value={draft.type}
                onChange={(e) => setDraft({ ...draft, type: e.target.value as 'stdio' | 'http' })}
              >
                <option value="stdio">stdio (local command)</option>
                <option value="http">Streamable HTTP</option>
              </select>
            </div>
          </div>
          {draft.type === 'stdio' ? (
            <>
              <div>
                <Label htmlFor="mcp-cmd">Command</Label>
                <Input
                  id="mcp-cmd"
                  className="font-mono"
                  placeholder="npx"
                  value={draft.command}
                  onChange={(e) => setDraft({ ...draft, command: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="mcp-args">Arguments</Label>
                <Input
                  id="mcp-args"
                  className="font-mono"
                  placeholder="-y @modelcontextprotocol/server-filesystem /path"
                  value={draft.args}
                  onChange={(e) => setDraft({ ...draft, args: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="mcp-env">Environment (KEY=value per line)</Label>
                <Textarea
                  id="mcp-env"
                  rows={2}
                  className="font-mono text-xs"
                  value={draft.env}
                  onChange={(e) => setDraft({ ...draft, env: e.target.value })}
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <Label htmlFor="mcp-url">URL</Label>
                <Input
                  id="mcp-url"
                  className="font-mono"
                  placeholder="https://example.com/mcp"
                  value={draft.url}
                  onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="mcp-headers">Headers (Name: value per line)</Label>
                <Textarea
                  id="mcp-headers"
                  rows={2}
                  className="font-mono text-xs"
                  value={draft.headers}
                  onChange={(e) => setDraft({ ...draft, headers: e.target.value })}
                />
              </div>
            </>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />{' '}
            Enabled
          </label>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={
                testing ||
                !draft.name.trim() ||
                (draft.type === 'stdio' ? !draft.command.trim() : !draft.url.trim())
              }
              onClick={() => void test(draft.name.trim(), fromDraft(draft))}
            >
              {testing && <Loader2 size={12} className="animate-spin" />} Test connection
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                !draft.name.trim() ||
                (draft.type === 'stdio' ? !draft.command.trim() : !draft.url.trim())
              }
              onClick={() => {
                const next = Object.fromEntries(
                  Object.entries(servers).filter(
                    ([n]) => !original || original === draft.name.trim() || n !== original,
                  ),
                );
                next[draft.name.trim()] = fromDraft(draft);
                void save(next).then(() => setDraft(undefined));
              }}
            >
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}

function Shortcuts() {
  const global = useStore((s) => s.globalSettings);
  const current = { ...DEFAULT_SHORTCUTS, ...(global.shortcuts ?? {}) };
  const [values, setValues] = useState<Record<string, string>>(current);
  return (
    <Section
      title="Keyboard shortcuts"
      hint="Use mod for ⌘ on macOS / Ctrl elsewhere, e.g. mod+shift+n. Escape always stops the running agent."
    >
      <div className="space-y-1.5">
        {Object.keys(DEFAULT_SHORTCUTS).map((action) => (
          <div key={action} className="flex items-center gap-3">
            <label htmlFor={`sc-${action}`} className="w-52 text-sm">
              {SHORTCUT_LABELS[action]}
            </label>
            <Input
              id={`sc-${action}`}
              className="h-7 w-48 font-mono text-xs"
              value={values[action] ?? ''}
              onChange={(e) => setValues({ ...values, [action]: e.target.value.toLowerCase() })}
            />
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          onClick={() =>
            void updateSettings({ shortcuts: values }).then(() => toast.success('Shortcuts saved.'))
          }
        >
          Save shortcuts
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setValues(DEFAULT_SHORTCUTS);
            void updateSettings({ shortcuts: {} });
          }}
        >
          Reset to defaults
        </Button>
      </div>
    </Section>
  );
}

function DataAndAbout() {
  const info = useStore((s) => s.info);
  const update = useStore((s) => s.update);
  if (!info) return null;
  const Path = ({ label, value }: { label: string; value: string }) => (
    <div className="flex items-center gap-2 py-1 text-sm">
      <span className="w-40 shrink-0 text-[var(--fg-muted)]">{label}</span>
      <code className="min-w-0 flex-1 truncate text-xs" title={value}>
        {value}
      </code>
      <Button
        size="iconSm"
        variant="ghost"
        aria-label={`Open ${label}`}
        onClick={() => void guard(window.nexcode.app.openPath(value))}
      >
        <FolderOpen size={13} />
      </Button>
    </div>
  );
  return (
    <>
      <Section title="Data location">
        <Path label="Sessions & settings" value={info.dataDir} />
        <Path label="App data" value={info.userData} />
        <Path label="Logs" value={info.logsDir} />
      </Section>
      <Section title="Privacy">
        <p className="text-sm">
          Telemetry: <strong>off</strong>. Nexcode sends no usage data anywhere. Your code and
          prompts go only to the provider you select; API keys are kept in the OS keychain.
        </p>
      </Section>
      <Section title="Diagnostics">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void guard(window.nexcode.app.copyDiagnostics()).then(() =>
              toast.success('Diagnostics copied to the clipboard (no API keys included).'),
            )
          }
        >
          <ClipboardCopy size={13} /> Copy diagnostics
        </Button>
      </Section>
      <Section title="About & updates">
        <p className="text-sm">
          Nexcode {info.version} · Electron {info.electron} · {info.platform} {info.arch}
        </p>
        <div className="mt-2 flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={update.state === 'checking' || update.state === 'downloading'}
            onClick={() =>
              void window.nexcode.app.checkForUpdates().then((u) => setState({ update: u }))
            }
          >
            <RefreshCw size={13} /> Check for updates
          </Button>
          {update.state === 'available' && (
            <Button size="sm" onClick={startUpdate}>
              Update to {update.version}
            </Button>
          )}
          {update.state === 'downloaded' && (
            <Button size="sm" onClick={startUpdate}>
              Restart to update to {update.version}
            </Button>
          )}
          <span className="text-xs text-[var(--fg-muted)]">
            {update.state === 'checking' && 'Checking…'}
            {update.state === 'available' &&
              `Version ${update.version} is available. Nexcode restarts after the download.`}
            {update.state === 'downloading' && `Downloading… ${String(update.percent)}%`}
            {update.state === 'not-available' && 'You are on the latest version.'}
            {update.state === 'error' && `Update error: ${update.message}`}
            {update.state === 'disabled' && update.reason}
          </span>
        </div>
      </Section>
    </>
  );
}

export function SettingsDialog() {
  const open = useStore((s) => s.settingsOpen);
  const tab = useStore((s) => s.settingsTab);
  const providers = useStore((s) => s.providers);
  const settings = useStore((s) => s.settings);
  return (
    <Dialog open={open} onOpenChange={(o) => setState({ settingsOpen: o })}>
      <DialogContent title="Settings" className="w-[min(94vw,860px)]">
        <Tabs
          value={tab}
          onValueChange={(t) => setState({ settingsTab: t })}
          className="flex min-h-[60vh] flex-col"
        >
          <TabsList className="-mx-1 mb-4 flex-wrap">
            <TabsTrigger value="providers">Providers & keys</TabsTrigger>
            <TabsTrigger value="general">Model & theme</TabsTrigger>
            <TabsTrigger value="permissions">Permissions</TabsTrigger>
            <TabsTrigger value="mcp">MCP servers</TabsTrigger>
            <TabsTrigger value="shortcuts">Shortcuts</TabsTrigger>
            <TabsTrigger value="data">Data & about</TabsTrigger>
          </TabsList>
          <TabsContent value="providers" className="space-y-3">
            {providers.map((p) => (
              <ProviderCard key={p.id} p={p} />
            ))}
          </TabsContent>
          <TabsContent value="general">
            <DefaultModel />
            <Section title="Theme">
              <div role="radiogroup" aria-label="Theme" className="flex gap-2">
                {(['system', 'light', 'dark'] as const).map((t) => (
                  <Button
                    key={t}
                    role="radio"
                    aria-checked={settings?.theme === t}
                    size="sm"
                    variant={settings?.theme === t ? 'default' : 'outline'}
                    onClick={() => void updateSettings({ theme: t })}
                  >
                    {t[0]?.toUpperCase()}
                    {t.slice(1)}
                  </Button>
                ))}
              </div>
            </Section>
          </TabsContent>
          <TabsContent value="permissions">
            <RulesEditor />
          </TabsContent>
          <TabsContent value="mcp">
            <McpEditor />
          </TabsContent>
          <TabsContent value="shortcuts">
            <Shortcuts />
          </TabsContent>
          <TabsContent value="data">
            <DataAndAbout />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
