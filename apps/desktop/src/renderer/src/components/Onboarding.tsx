import { FolderOpen, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ModelInfo, ProviderId } from '@nexcode/shared';
import logo from '../logo.svg';
import { guard, newSession, refreshProjects, updateSettings, useStore } from '@/lib/store';
import { isConfigured, ProviderCard } from './ProviderSetup';
import { Button } from './ui/button';
import { Label } from './ui/input';

type Step = 'providers' | 'model' | 'project';

/** First-run flow: connect providers → choose default model → open a project folder. */
export function Onboarding() {
  const providers = useStore((s) => s.providers);
  const [step, setStep] = useState<Step>('providers');
  const [providerId, setProviderId] = useState<ProviderId | ''>('');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelId, setModelId] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [ollamaRunning, setOllamaRunning] = useState(false);

  useEffect(() => {
    void window.nexcode.providers.detectOllama().then((r) => setOllamaRunning(r.running));
  }, []);

  const ready = useMemo(
    () => providers.filter((p) => (p.id === 'ollama' ? ollamaRunning : isConfigured(p))),
    [providers, ollamaRunning],
  );

  useEffect(() => {
    if (!providerId) return;
    setLoadingModels(true);
    setModels([]);
    void guard(window.nexcode.providers.listModels(providerId), 'Could not list models').then(
      (m) => {
        setModels(m ?? []);
        const p = providers.find((x) => x.id === providerId);
        setModelId(m?.find((x) => x.id === p?.defaultModel)?.id ?? m?.[0]?.id ?? '');
        setLoadingModels(false);
      },
    );
  }, [providerId, providers]);

  return (
    <div className="flex h-full flex-col">
      <div className="titlebar-drag h-10 shrink-0" />
      <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-6 pb-10">
        <div className="mb-6 flex items-center gap-3">
          <img src={logo} alt="" className="h-10 w-10" />
          <div>
            <h1 className="text-xl font-semibold">Welcome to Nexcode</h1>
            <p className="text-sm text-[var(--fg-muted)]">
              Keys are stored in your OS keychain. Your code is only sent to the provider you
              choose.
            </p>
          </div>
        </div>
        <ol className="mb-5 flex gap-4 text-xs" aria-label="Setup steps">
          {(['providers', 'model', 'project'] as Step[]).map((s, i) => (
            <li
              key={s}
              className={
                step === s
                  ? 'font-semibold text-[var(--color-brand-600)] dark:text-indigo-300'
                  : 'text-[var(--fg-muted)]'
              }
            >
              {String(i + 1)}.{' '}
              {s === 'providers'
                ? 'Connect a provider'
                : s === 'model'
                  ? 'Default model'
                  : 'Open a project'}
            </li>
          ))}
        </ol>

        {step === 'providers' && (
          <section aria-label="Providers" className="space-y-3">
            {providers.map((p) => (
              <ProviderCard
                key={p.id}
                p={p}
                onConfigured={() => p.id === 'ollama' && setOllamaRunning(true)}
              />
            ))}
            <div className="sticky bottom-0 flex justify-end bg-[var(--bg)] py-3">
              <Button
                disabled={ready.length === 0}
                onClick={() => {
                  setProviderId(ready[0]?.id ?? '');
                  setStep('model');
                }}
              >
                Continue
              </Button>
            </div>
          </section>
        )}

        {step === 'model' && (
          <section aria-label="Default model" className="space-y-4">
            <div>
              <Label htmlFor="ob-provider">Provider</Label>
              <select
                id="ob-provider"
                className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2"
                value={providerId}
                onChange={(e) => setProviderId(e.target.value as ProviderId)}
              >
                {ready.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="ob-model">Model</Label>
              {loadingModels ? (
                <p className="flex items-center gap-2 text-sm text-[var(--fg-muted)]">
                  <Loader2 size={14} className="animate-spin" /> Loading models…
                </p>
              ) : (
                <select
                  id="ob-model"
                  className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName ? `${m.displayName} (${m.id})` : m.id} ·{' '}
                      {String(Math.round(m.contextWindow / 1000))}k
                    </option>
                  ))}
                </select>
              )}
              {!loadingModels && models.length === 0 && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  No models available for this provider.
                </p>
              )}
            </div>
            <div className="flex justify-between">
              <Button variant="ghost" onClick={() => setStep('providers')}>
                Back
              </Button>
              <Button
                disabled={!providerId || !modelId}
                onClick={() =>
                  void updateSettings({
                    defaultProvider: providerId as ProviderId,
                    defaultModel: modelId,
                  }).then(() => setStep('project'))
                }
              >
                Continue
              </Button>
            </div>
          </section>
        )}

        {step === 'project' && (
          <section aria-label="Project" className="space-y-4">
            <p className="text-sm text-[var(--fg-muted)]">
              Pick the folder Nexcode should work in. The agent can only read and change files
              inside it.
            </p>
            <Button
              size="lg"
              onClick={() =>
                void guard(window.nexcode.projects.pick()).then(async (p) => {
                  if (!p) return;
                  await refreshProjects();
                  await newSession(p.path, providerId as ProviderId, modelId);
                })
              }
            >
              <FolderOpen size={16} /> Choose project folder
            </Button>
          </section>
        )}
      </div>
    </div>
  );
}
