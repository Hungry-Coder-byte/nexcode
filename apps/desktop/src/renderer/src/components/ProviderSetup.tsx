import { CheckCircle2, ExternalLink, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { ModelInfo } from '@nexcode/shared';
import type { ProviderState } from '../../../shared/ipc';
import { guard, refreshProviders, refreshSettings } from '@/lib/store';
import { cn, errorText } from '@/lib/utils';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input, Label } from './ui/input';

/** One provider's configuration card: key entry (validated live), base URL, Ollama detection. */
export function ProviderCard({ p, onConfigured }: { p: ProviderState; onConfigured?: () => void }) {
  const [key, setKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(p.baseUrl ?? p.defaultBaseUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [ollama, setOllama] = useState<{ running: boolean; models: ModelInfo[] } | undefined>();
  const disabled = p.status !== 'available';

  useEffect(() => {
    if (p.id === 'ollama') void window.nexcode.providers.detectOllama().then(setOllama);
  }, [p.id, p.baseUrl]);

  const saveKey = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      if (p.requiresBaseUrl || p.id === 'ollama') {
        const r = await window.nexcode.providers.setBaseUrl(p.id, baseUrl.trim() || null);
        if (!r.ok && !key) throw new Error(r.error ?? 'Could not reach the server.');
      }
      if (key.trim()) {
        const r = await window.nexcode.providers.setKey(p.id, key.trim());
        if (!r.ok) throw new Error(r.error ?? 'The key was rejected.');
      } else if (p.requiresBaseUrl) {
        const r = await window.nexcode.providers.validate(p.id);
        if (!r.ok) throw new Error(r.error ?? 'Validation failed.');
      }
      setKey('');
      toast.success(`${p.displayName} connected.`);
      await Promise.all([refreshProviders(), refreshSettings()]);
      if (p.id === 'ollama') setOllama(await window.nexcode.providers.detectOllama());
      onConfigured?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const configured =
    p.id === 'ollama'
      ? Boolean(ollama?.running)
      : p.requiresApiKey
        ? p.keyStored
        : p.requiresBaseUrl
          ? Boolean(p.baseUrl)
          : true;

  return (
    <div
      className={cn('rounded-lg border border-[var(--border)] p-3', disabled && 'opacity-60')}
      aria-disabled={disabled}
    >
      <div className="flex items-center gap-2">
        <span className="font-medium">{p.displayName}</span>
        {disabled && <Badge>Coming soon</Badge>}
        {!disabled && configured && (
          <Badge tone="green">
            <CheckCircle2 size={10} className="mr-1" /> Ready
          </Badge>
        )}
        {p.local && !disabled && <Badge tone="brand">Local</Badge>}
        {p.apiKeyUrl && !disabled && (
          <button
            type="button"
            className="ml-auto flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:underline"
            onClick={() => void window.nexcode.app.openExternal(p.apiKeyUrl ?? '')}
          >
            Get a key <ExternalLink size={11} />
          </button>
        )}
      </div>
      <p className="mt-0.5 text-xs text-[var(--fg-muted)]">{p.description}</p>
      {!disabled && (
        <div className="mt-2 space-y-2">
          {p.id === 'ollama' && (
            <p className="text-xs">
              {ollama === undefined ? (
                <span className="text-[var(--fg-muted)]">Checking for Ollama…</span>
              ) : ollama.running ? (
                <span className="text-emerald-600 dark:text-emerald-400">
                  Detected — {String(ollama.models.length)} local model
                  {ollama.models.length === 1 ? '' : 's'}
                  {ollama.models.length
                    ? `: ${ollama.models
                        .slice(0, 6)
                        .map((m) => m.id)
                        .join(', ')}${ollama.models.length > 6 ? '…' : ''}`
                    : ' (run "ollama pull <model>")'}
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">
                  Not running. Start it with “ollama serve” or the Ollama app.
                </span>
              )}
            </p>
          )}
          {(p.requiresBaseUrl || p.id === 'ollama') && (
            <div>
              <Label htmlFor={`${p.id}-url`}>Base URL</Label>
              <Input
                id={`${p.id}-url`}
                value={baseUrl}
                placeholder={
                  p.id === 'ollama' ? 'http://localhost:11434' : 'http://localhost:1234/v1'
                }
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>
          )}
          {(p.requiresApiKey || p.id === 'openai-compatible') && (
            <div>
              <Label htmlFor={`${p.id}-key`}>
                API key{' '}
                {p.keyStored && (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    · stored in keychain
                  </span>
                )}
                {!p.requiresApiKey && ' (optional)'}
              </Label>
              <div className="flex gap-2">
                <Input
                  id={`${p.id}-key`}
                  type="password"
                  autoComplete="off"
                  value={key}
                  placeholder={
                    p.keyStored ? '•••••••• (enter a new key to replace)' : 'Paste your API key'
                  }
                  onChange={(e) => setKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveKey();
                  }}
                />
                {p.keyStored && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${p.displayName} key`}
                    onClick={() =>
                      void guard(window.nexcode.providers.deleteKey(p.id)).then(async () => {
                        toast.success('Key removed from keychain.');
                        await refreshProviders();
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            </div>
          )}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <Button
            size="sm"
            onClick={() => void saveKey()}
            disabled={busy || (p.requiresApiKey && !key.trim() && !p.keyStored)}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
            {p.id === 'ollama'
              ? 'Check connection'
              : p.requiresApiKey
                ? 'Save & validate'
                : 'Connect'}
          </Button>
        </div>
      )}
    </div>
  );
}

export function isConfigured(p: ProviderState): boolean {
  if (p.status !== 'available') return false;
  if (p.requiresApiKey) return p.keyStored;
  if (p.requiresBaseUrl) return Boolean(p.baseUrl);
  return true;
}
