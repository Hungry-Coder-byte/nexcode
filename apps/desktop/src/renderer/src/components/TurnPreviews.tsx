import {
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  RotateCw,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { PreviewFile } from '../../../shared/ipc';
import type { PreviewKind, TurnFiles } from '../../../shared/preview';
import { Markdown } from './Markdown';
import { Button } from './ui/button';
import { Dialog, DialogContent } from './ui/dialog';

const MAX_CARDS = 6;
const MAX_CHIPS = 8;

const ICONS: Record<PreviewKind, typeof Globe> = {
  html: Globe,
  image: ImageIcon,
  markdown: FileText,
  document: FileText,
  code: FileCode2,
};
const LABELS: Record<PreviewKind, string> = {
  html: 'Web page',
  image: 'Image',
  markdown: 'Document',
  document: 'PDF',
  code: 'Code',
};

const baseName = (p: string): string => p.split('/').pop() ?? p;
const message = (err: unknown): string =>
  err instanceof Error ? err.message.replace(/^.*Error: /, '') : 'Something went wrong';

/** True once the element has been near the viewport, so old turns cost nothing. */
function useSeen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const obs = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setSeen(true),
      { rootMargin: '300px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [ref, seen]);
  return seen;
}

/** Live page in an opaque-origin frame: no access to the app, its files or its bridge. */
function LivePage({ cwd, file, reload }: { cwd: string; file: PreviewFile; reload: number }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let on = true;
    window.nexcode.preview
      .url(cwd, file.path)
      .then((u) => on && setUrl(u))
      .catch((err: unknown) => on && setError(message(err)));
    return () => {
      on = false;
    };
  }, [cwd, file.path]);
  if (error) return <p className="p-4 text-sm text-[var(--fg-muted)]">{error}</p>;
  if (!url) return null;
  return (
    <iframe
      key={`${String(file.mtimeMs)}-${String(reload)}`}
      src={url}
      title={`Preview of ${file.path}`}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className="h-full w-full border-0 bg-white"
    />
  );
}

/** Image, Markdown or source, read when shown and again when the file changes. */
function StaticPreview({ cwd, file }: { cwd: string; file: PreviewFile }) {
  const [data, setData] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let on = true;
    const load =
      file.kind === 'image'
        ? window.nexcode.preview.image(cwd, file.path)
        : window.nexcode.files.read(cwd, file.path).then((f) => {
            if (f.binary) throw new Error('This file is binary or too large to preview.');
            return f.content;
          });
    load
      .then((d) => on && (setData(d), setError(undefined)))
      .catch((err: unknown) => on && setError(message(err)));
    return () => {
      on = false;
    };
  }, [cwd, file.path, file.kind, file.mtimeMs]);
  if (error) return <p className="p-4 text-sm text-[var(--fg-muted)]">{error}</p>;
  if (data === undefined) return null;
  if (file.kind === 'image')
    return (
      <div className="preview-checker flex h-full items-center justify-center overflow-auto p-4">
        <img src={data} alt={file.path} className="max-h-full max-w-full object-contain" />
      </div>
    );
  return (
    // Focusable so it can be scrolled with the keyboard.
    <div className="h-full overflow-auto p-4" tabIndex={0} role="region" aria-label={file.path}>
      {file.kind === 'markdown' ? (
        <Markdown text={data} />
      ) : (
        <pre className="whitespace-pre font-mono text-xs leading-relaxed">{data}</pre>
      )}
    </div>
  );
}

function PreviewDialog({
  cwd,
  file,
  onClose,
}: {
  cwd: string;
  file: PreviewFile;
  onClose: () => void;
}) {
  const [source, setSource] = useState(false);
  const [reload, setReload] = useState(0);
  const isPage = file.kind === 'html';
  const run = (p: Promise<void>): void => void p.catch((e: unknown) => toast.error(message(e)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={baseName(file.path)}
        description={file.path}
        className="w-[min(94vw,1200px)]"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {isPage && (
            <>
              <Button
                size="sm"
                variant={source ? 'ghost' : 'outline'}
                aria-pressed={!source}
                onClick={() => setSource(false)}
              >
                Preview
              </Button>
              <Button
                size="sm"
                variant={source ? 'outline' : 'ghost'}
                aria-pressed={source}
                onClick={() => setSource(true)}
              >
                Code
              </Button>
            </>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {isPage && !source && (
              <Button size="sm" variant="ghost" onClick={() => setReload((n) => n + 1)}>
                <RotateCw size={13} /> Reload
              </Button>
            )}
            {file.kind !== 'code' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => run(window.nexcode.preview.open(cwd, file.path))}
              >
                <ExternalLink size={13} /> {isPage ? 'Open in browser' : 'Open'}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => run(window.nexcode.preview.reveal(cwd, file.path))}
            >
              <FolderOpen size={13} /> Show in folder
            </Button>
          </div>
        </div>
        <div className="mt-3 h-[62vh] overflow-hidden rounded-lg border border-[var(--border)]">
          {isPage && !source ? (
            <LivePage cwd={cwd} file={file} reload={reload} />
          ) : (
            <StaticPreview cwd={cwd} file={isPage ? { ...file, kind: 'code' } : file} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Card({ cwd, file, onOpen }: { cwd: string; file: PreviewFile; onOpen: () => void }) {
  const [thumb, setThumb] = useState<string>();
  const [text, setText] = useState<string>();
  useEffect(() => {
    let on = true;
    if (file.kind === 'html' || file.kind === 'image')
      window.nexcode.preview
        .thumbnail(cwd, file.path)
        .then((t) => on && setThumb(t))
        .catch(() => undefined);
    else if (file.kind === 'markdown')
      window.nexcode.files
        .read(cwd, file.path)
        .then((f) => on && setText(f.content.slice(0, 600)))
        .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [cwd, file.path, file.kind, file.mtimeMs]);
  const Icon = ICONS[file.kind];
  return (
    <button
      type="button"
      onClick={onOpen}
      title={file.path}
      aria-label={`Preview ${file.path}`}
      className="group/card flex min-w-0 flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)] text-left transition-shadow hover:shadow-md"
    >
      <div className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden border-b border-[var(--border)] bg-[var(--bg-subtle)]">
        {thumb ? (
          <img
            src={thumb}
            alt=""
            className={
              file.kind === 'html'
                ? 'h-full w-full object-cover object-top'
                : 'h-full w-full object-contain'
            }
          />
        ) : text ? (
          <div className="h-full w-full overflow-hidden whitespace-pre-wrap p-2.5 text-[10px] leading-snug text-[var(--fg-muted)]">
            {text}
          </div>
        ) : (
          <Icon size={24} className="text-[var(--fg-muted)]" />
        )}
      </div>
      <div className="flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5">
        <Icon size={13} className="shrink-0 text-[var(--fg-muted)]" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{baseName(file.path)}</span>
        <span className="shrink-0 text-[10px] text-[var(--fg-muted)]">{LABELS[file.kind]}</span>
      </div>
    </button>
  );
}

/** Cards for the files a turn produced, under its last message. */
export const TurnPreviews = memo(function TurnPreviews({
  cwd,
  turn,
  version,
}: {
  cwd: string;
  turn: TurnFiles;
  /** Changes when project files do. */
  version: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  const [files, setFiles] = useState<PreviewFile[]>([]);
  const [openPath, setOpenPath] = useState<string>();
  const [all, setAll] = useState(false);
  // Compared by value: the turn object is rebuilt on every message.
  const { written, mentioned, since, until } = turn;
  const input = JSON.stringify({ written, mentioned, since, until });
  useEffect(() => {
    if (!seen) return;
    let on = true;
    window.nexcode.preview
      .files(cwd, JSON.parse(input) as Parameters<typeof window.nexcode.preview.files>[1])
      .then((f) => on && setFiles(f))
      .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [cwd, input, version, seen]);

  const cards = files.filter((f) => f.kind !== 'code');
  const chips = files.filter((f) => f.kind === 'code');
  const shownCards = all ? cards : cards.slice(0, MAX_CARDS);
  const shownChips = all ? chips : chips.slice(0, MAX_CHIPS);
  const hidden = files.length - shownCards.length - shownChips.length;
  const open = files.find((f) => f.path === openPath);
  return (
    <div ref={ref} className="@container">
      {files.length > 0 && (
        <section aria-label="Files from this response" className="space-y-2 py-2">
          {shownCards.length > 0 && (
            <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2 @2xl:grid-cols-3">
              {shownCards.map((f) => (
                <Card key={f.path} cwd={cwd} file={f} onOpen={() => setOpenPath(f.path)} />
              ))}
            </div>
          )}
          {shownChips.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {shownChips.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  title={f.path}
                  aria-label={`Preview ${f.path}`}
                  onClick={() => setOpenPath(f.path)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--border)] px-2 py-1 font-mono text-[11px] hover:bg-[var(--bg-muted)]"
                >
                  <FileCode2 size={12} className="shrink-0 text-[var(--fg-muted)]" />
                  <span className="truncate">{baseName(f.path)}</span>
                </button>
              ))}
            </div>
          )}
          {hidden > 0 && (
            <button
              type="button"
              className="text-xs text-[var(--fg-muted)] underline hover:text-[var(--fg)]"
              onClick={() => setAll(true)}
            >
              Show {String(hidden)} more
            </button>
          )}
        </section>
      )}
      {open && <PreviewDialog cwd={cwd} file={open} onClose={() => setOpenPath(undefined)} />}
    </div>
  );
});
