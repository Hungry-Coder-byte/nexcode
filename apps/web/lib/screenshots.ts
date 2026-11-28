import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export interface Screenshot {
  /** Public URL path, e.g. /screenshots/chat.png */
  src: string;
  alt: string;
  width: number;
  height: number;
}

interface ManifestEntry {
  file: string;
  alt: string;
}

/** Reads width/height from a PNG's IHDR chunk; undefined when the file is not a valid PNG. */
export function pngSize(buf: Uint8Array): { width: number; height: number } | undefined {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 24 || sig.some((b, i) => buf[i] !== b)) return undefined;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (String.fromCharCode(...buf.slice(12, 16)) !== 'IHDR') return undefined;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

function parseManifest(raw: unknown): ManifestEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (e): e is ManifestEntry =>
      !!e &&
      typeof e === 'object' &&
      typeof (e as ManifestEntry).file === 'string' &&
      typeof (e as ManifestEntry).alt === 'string',
  );
}

/** "permission-prompt.png" → "Nexcode desktop app: permission prompt" */
export function altFromFileName(file: string): string {
  const words = file
    .replace(/\.png$/i, '')
    .replace(/^\d+[-_ ]*/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return words ? `Nexcode desktop app: ${words}` : 'Nexcode desktop app';
}

/**
 * Lists the real screenshots in `public/screenshots`. Order and alt text come from the optional
 * `manifest.json` (`[{ "file": "chat.png", "alt": "…" }]`); PNGs not in the manifest follow in
 * file-name order. Missing directory or files simply yield fewer (or zero) screenshots.
 */
export async function loadScreenshots(
  dir: string = path.join(process.cwd(), 'public', 'screenshots'),
): Promise<Screenshot[]> {
  let files: string[];
  try {
    files = (await readdir(/* turbopackIgnore: true */ dir))
      .filter((f) => /\.png$/i.test(f))
      .sort();
  } catch {
    return [];
  }
  let manifest: ManifestEntry[] = [];
  try {
    manifest = parseManifest(
      JSON.parse(
        await readFile(/* turbopackIgnore: true */ path.join(dir, 'manifest.json'), 'utf8'),
      ),
    );
  } catch {
    manifest = [];
  }
  const ordered: ManifestEntry[] = [
    ...manifest.filter((m) => files.includes(m.file)),
    ...files
      .filter((f) => !manifest.some((m) => m.file === f))
      .map((f) => ({ file: f, alt: altFromFileName(f) })),
  ];
  const out: Screenshot[] = [];
  for (const entry of ordered) {
    const size = pngSize(await readFile(/* turbopackIgnore: true */ path.join(dir, entry.file)));
    if (!size) continue;
    out.push({
      src: `/screenshots/${encodeURIComponent(entry.file)}`,
      alt: entry.alt.trim() || altFromFileName(entry.file),
      ...size,
    });
  }
  return out;
}
