'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import {
  detectPlatform,
  pickInstaller,
  type DetectedPlatform,
  type PlatformSignals,
} from '@/lib/platform';
import {
  archLabel,
  formatBytes,
  groupByOS,
  kindLabel,
  OS_LABEL,
  type Installer,
} from '@/lib/releases';

interface UADataLike {
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>;
}

function webglRenderer(): string | undefined {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl');
    if (!gl) return undefined;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const value: unknown = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : undefined;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

async function collectSignals(): Promise<PlatformSignals> {
  const nav = navigator as Navigator & { userAgentData?: UADataLike };
  const signals: PlatformSignals = {
    userAgent: nav.userAgent,
    // Deprecated, but still the only platform hint in Safari and Firefox.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    platform: nav.platform,
    uaDataPlatform: nav.userAgentData?.platform,
  };
  if (nav.userAgentData?.getHighEntropyValues) {
    try {
      const hints = await nav.userAgentData.getHighEntropyValues(['architecture', 'bitness']);
      signals.architecture = hints.architecture;
      signals.bitness = hints.bitness;
    } catch {
      // Hints can be refused; fall back to the user agent string.
    }
  }
  if (!signals.architecture && /mac/i.test(`${signals.platform ?? ''} ${nav.userAgent}`)) {
    signals.gpuRenderer = webglRenderer();
  }
  return signals;
}

function installerTitle(i: Installer): string {
  const arch = archLabel(i.os, i.arch);
  return `${OS_LABEL[i.os]}${arch ? ` · ${arch}` : ''}`;
}

export function DownloadPicker({
  installers,
  version,
}: {
  installers: Installer[];
  version: string;
}) {
  const [detected, setDetected] = useState<DetectedPlatform | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void collectSignals().then((s) => {
      if (!cancelled) setDetected(detectPlatform(s));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const recommended = detected ? pickInstaller(installers, detected) : undefined;
  const alternatives = recommended
    ? installers.filter((i) => i.os === recommended.os && i !== recommended && !i.portable)
    : [];
  const groups = groupByOS(installers);

  return (
    <div>
      <div
        className="glow-border rounded-2xl border border-transparent p-6 shadow-xl shadow-indigo-500/10 sm:p-8"
        aria-live="polite"
      >
        {recommended ? (
          <div data-testid="recommended-download">
            <p className="text-sm font-medium text-indigo-700 dark:text-indigo-300">
              Recommended for your computer
            </p>
            <h2 className="mt-1 text-2xl font-bold">
              {installerTitle(recommended)}{' '}
              <span className="text-base font-normal text-slate-600 dark:text-slate-400">
                {kindLabel(recommended)}
              </span>
            </h2>
            <a
              href={recommended.url}
              className="btn-shine mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-xl hover:shadow-indigo-500/40"
            >
              Download Nexcode {version}
              <span className="font-normal text-indigo-100">({formatBytes(recommended.size)})</span>
            </a>
            {alternatives.length > 0 && (
              <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
                Also for {OS_LABEL[recommended.os]}:{' '}
                {alternatives.map((a, idx) => (
                  <span key={a.url}>
                    {idx > 0 && ' · '}
                    <a
                      href={a.url}
                      className="font-medium text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300"
                    >
                      {archLabel(a.os, a.arch)} {kindLabel(a)}
                    </a>
                  </span>
                ))}
              </p>
            )}
          </div>
        ) : (
          <div>
            <h2 className="text-xl font-bold">Choose your platform</h2>
            <p className="mt-2 text-slate-600 dark:text-slate-400">
              {detected === undefined
                ? 'Pick the installer for your operating system below.'
                : detected.os === 'unknown'
                  ? 'Nexcode runs on macOS, Windows and Linux. Pick an installer below, or install the CLI.'
                  : `No ${OS_LABEL[detected.os]} build matches your computer in this release — see all builds below.`}
            </p>
          </div>
        )}
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {groups.map((g, gi) => (
          <section
            key={g.os}
            aria-labelledby={`os-${g.os}`}
            data-reveal
            data-spotlight
            style={{ '--reveal-delay': gi * 100 } as CSSProperties}
            className="spotlight-card rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 id={`os-${g.os}`} className="text-lg font-semibold">
              {OS_LABEL[g.os]}
            </h3>
            <ul className="mt-3 space-y-2">
              {g.installers.map((i) => {
                const isRec = recommended === i;
                return (
                  <li key={i.url}>
                    <a
                      href={i.url}
                      data-os={i.os}
                      data-arch={i.arch}
                      data-recommended={isRec ? 'true' : undefined}
                      className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm transition hover:-translate-y-0.5 hover:shadow-md hover:shadow-indigo-500/10 ${
                        isRec
                          ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500 dark:bg-indigo-950/50'
                          : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50 dark:border-slate-800 dark:hover:border-indigo-700 dark:hover:bg-slate-900'
                      }`}
                    >
                      <span>
                        <span className="block font-medium text-slate-900 dark:text-white">
                          {archLabel(i.os, i.arch) || OS_LABEL[i.os]}
                          {isRec && (
                            <span className="ml-2 rounded bg-indigo-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                              Recommended
                            </span>
                          )}
                        </span>
                        <span className="block text-slate-600 dark:text-slate-400">
                          {kindLabel(i)}
                        </span>
                      </span>
                      <span className="shrink-0 text-slate-600 tabular-nums dark:text-slate-400">
                        {formatBytes(i.size)}
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
