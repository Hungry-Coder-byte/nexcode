import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { BrowserWindow, nativeImage, protocol, session, shell } from 'electron';
import { createWorkspace, displayPath, resolveInWorkspace } from '@nexcode/core';
import type { PreviewFile } from '../shared/ipc.js';
import { fileKind } from '../shared/preview.js';
import { logger } from './logger.js';
import {
  isOpenable,
  isServable,
  PREVIEW_SCHEME,
  previewHeaders,
  previewMime,
} from './preview-policy.js';

const MAX_BYTES = 20 * 1024 * 1024;
const THUMB = { width: 1280, height: 800 };
const THUMB_PARTITION = 'nexcode-thumbnails'; // not "persist:", so nothing is stored

/** Must run before the app is ready. */
export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PREVIEW_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    },
  ]);
}

/** Previews of project files: thumbnails for the chat, and an isolated live page. */
export class Previews {
  /** Random host → project root, so a page can't name another folder. */
  private readonly roots = new Map<string, string>();
  private readonly thumbs = new Map<string, Promise<string | undefined>>();
  private queue: Promise<unknown> = Promise.resolve();

  /** Must run once the app is ready. */
  init(): void {
    session.defaultSession.protocol.handle(PREVIEW_SCHEME, (r) => this.serve(r, false));
    const thumbs = session.fromPartition(THUMB_PARTITION);
    thumbs.protocol.handle(PREVIEW_SCHEME, (r) => this.serve(r, true));
    thumbs.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    thumbs.on('will-download', (e) => e.preventDefault());
    // Belt and braces with the page policy: automatic thumbnails never touch the network.
    thumbs.webRequest.onBeforeRequest((d, cb) =>
      cb({ cancel: !/^(nexcode-preview|data|blob|devtools):/.test(d.url) }),
    );
  }

  private async serve(req: Request, offline: boolean): Promise<Response> {
    const refuse = (status: number): Response => new Response(null, { status });
    try {
      const url = new URL(req.url);
      const root = this.roots.get(url.hostname);
      if (req.method !== 'GET' || !root) return refuse(404);
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (rel === '' || rel.endsWith('/')) rel += 'index.html';
      const ws = await createWorkspace(root);
      const abs = await resolveInWorkspace(ws, rel);
      // Check the resolved path too, so a symlink can't reach a hidden file.
      if (!isServable(rel) || !isServable(displayPath(ws, abs))) return refuse(403);
      const info = await stat(abs);
      if (!info.isFile() || info.size > MAX_BYTES) return refuse(404);
      return new Response(new Uint8Array(await readFile(abs)), {
        headers: previewHeaders(abs, offline),
      });
    } catch {
      return refuse(404);
    }
  }

  private async locate(
    cwd: string,
    rel: string,
  ): Promise<{ abs: string; rel: string; size: number; mtimeMs: number }> {
    const ws = await createWorkspace(cwd);
    const abs = await resolveInWorkspace(ws, rel);
    const info = await stat(abs);
    if (!info.isFile()) throw new Error(`${rel} is not a file.`);
    return {
      abs,
      rel: displayPath(ws, abs).split('\\').join('/'),
      size: info.size,
      mtimeMs: info.mtimeMs,
    };
  }

  /** Existing files among `written`, plus visual ones in `mentioned` changed since `since`. */
  async files(
    cwd: string,
    input: { written: string[]; mentioned: string[]; since: number; until?: number | undefined },
  ): Promise<PreviewFile[]> {
    const out = new Map<string, PreviewFile>();
    const add = async (p: string, mentioned: boolean): Promise<void> => {
      const f = await this.locate(cwd, p).catch(() => undefined);
      if (!f || out.has(f.rel)) return;
      const kind = fileKind(f.rel);
      if (mentioned) {
        // Only things this turn produced: changed while it ran, and worth looking at.
        if (kind === 'code' || f.mtimeMs < input.since - 1_000) return;
        if (input.until !== undefined && f.mtimeMs > input.until + 5_000) return;
      }
      out.set(f.rel, { path: f.rel, kind, size: f.size, mtimeMs: f.mtimeMs });
    };
    for (const p of input.written) await add(p, false);
    for (const p of input.mentioned) await add(p, true);
    return [...out.values()];
  }

  private urlFor(root: string, rel: string): string {
    let host = [...this.roots].find(([, r]) => r === root)?.[0];
    if (!host) this.roots.set((host = randomUUID()), root);
    return `${PREVIEW_SCHEME}://${host}/${rel.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** Address of a live page, for a sandboxed frame. */
  async url(cwd: string, rel: string): Promise<string> {
    const f = await this.locate(cwd, rel);
    if (fileKind(f.rel) !== 'html' || !isServable(f.rel))
      throw new Error(`${rel} has no live preview.`);
    return this.urlFor(cwd, f.rel);
  }

  /** An image file as a data URL (SVG included: inside <img> its scripts don't run). */
  async image(cwd: string, rel: string): Promise<string> {
    const f = await this.locate(cwd, rel);
    if (fileKind(f.rel) !== 'image' || f.size > MAX_BYTES)
      throw new Error(`${rel} can't be shown.`);
    return `data:${previewMime(f.rel) ?? 'image/png'};base64,${(await readFile(f.abs)).toString('base64')}`;
  }

  /** Small picture of an HTML page or image; cached until the file changes. */
  async thumbnail(cwd: string, rel: string): Promise<string | undefined> {
    const f = await this.locate(cwd, rel);
    const key = `${f.abs}:${String(f.mtimeMs)}:${String(f.size)}`;
    const hit = this.thumbs.get(key);
    if (hit) return hit;
    const kind = fileKind(f.rel);
    const made =
      kind === 'image'
        ? this.imageThumb(cwd, f)
        : kind === 'html' && isServable(f.rel)
          ? this.pageThumb(this.urlFor(cwd, f.rel))
          : Promise.resolve(undefined);
    if (this.thumbs.size > 200) this.thumbs.clear();
    this.thumbs.set(key, made);
    return made;
  }

  private async imageThumb(
    cwd: string,
    f: { abs: string; rel: string; size: number },
  ): Promise<string | undefined> {
    if (f.size > MAX_BYTES) return undefined;
    const img = nativeImage.createFromPath(f.abs);
    // Formats nativeImage can't decode (svg, gif, webp, avif) are shown as they are.
    if (img.isEmpty()) return this.image(cwd, f.rel);
    return img.getSize().width > 640 ? img.resize({ width: 640 }).toDataURL() : img.toDataURL();
  }

  /** One page at a time, in a throwaway window without preload, network or permissions. */
  private pageThumb(url: string): Promise<string | undefined> {
    const job = this.queue.then(() => this.capture(url));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async capture(url: string): Promise<string | undefined> {
    const win = new BrowserWindow({
      ...THUMB,
      show: false,
      webPreferences: {
        partition: THUMB_PARTITION,
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        disableDialogs: true,
        autoplayPolicy: 'user-gesture-required',
      },
    });
    const wc = win.webContents;
    wc.setAudioMuted(true);
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    // A page stuck in a loop must not block later thumbnails.
    const deadline = new Promise<undefined>((r) => setTimeout(() => r(undefined), 8_000));
    const shot = (async () => {
      await wc.loadURL(url);
      await new Promise((r) => setTimeout(r, 900)); // entrance animations
      const img = await wc.capturePage();
      return img.isEmpty() ? undefined : img.resize({ width: 640 }).toDataURL();
    })();
    try {
      return await Promise.race([shot, deadline]);
    } catch (err) {
      logger.warn('thumbnail failed', err);
      return undefined;
    } finally {
      shot.catch(() => undefined);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  async open(cwd: string, rel: string): Promise<void> {
    const f = await this.locate(cwd, rel);
    if (!isOpenable(f.rel))
      throw new Error(`${rel} can't be opened from here; use Show in folder.`);
    const problem = await shell.openPath(f.abs);
    if (problem) throw new Error(problem);
  }

  async reveal(cwd: string, rel: string): Promise<void> {
    shell.showItemInFolder((await this.locate(cwd, rel)).abs);
  }
}
