import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  addUsage,
  EMPTY_USAGE,
  MessageSchema,
  messageText,
  newId,
  SessionSchema,
  type Message,
  type ProviderId,
  type Session,
  type Usage,
} from '@nexcode/shared';
import { z } from 'zod';

const IndexSchema = z.object({ version: z.literal(1), sessions: z.array(SessionSchema) });
const LineSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), message: MessageSchema }),
]);

async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${String(process.pid)}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/** Serializes async operations (one writer per store). */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export const NEW_SESSION_TITLE = 'New session';

function deriveTitle(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (!line) return NEW_SESSION_TITLE;
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

/** A user turn starts with a user message that is not a tool-result carrier. */
export function isTurnStart(m: Message): boolean {
  return m.role === 'user' && !m.content.some((p) => p.type === 'tool_result');
}

/**
 * Stores sessions as JSONL (one message per line) under `<dataDir>/sessions`, plus an index for
 * fast listing and per-session checkpoint snapshots for undo.
 */
export class SessionStore {
  readonly dir: string;
  private readonly indexFile: string;
  private readonly mutex = new Mutex();
  private cache: Session[] | undefined;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'sessions');
    this.indexFile = path.join(this.dir, 'index.json');
  }

  private file(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid session id: ${id}`);
    return path.join(this.dir, `${id}.jsonl`);
  }

  checkpointDir(id: string): string {
    this.file(id);
    return path.join(this.dir, `${id}.checkpoints`);
  }

  private async readIndex(): Promise<Session[]> {
    if (this.cache) return this.cache;
    try {
      const parsed = IndexSchema.safeParse(JSON.parse(await readFile(this.indexFile, 'utf8')));
      this.cache = parsed.success ? parsed.data.sessions : [];
    } catch {
      this.cache = [];
    }
    return this.cache;
  }

  private async writeIndex(sessions: Session[]): Promise<void> {
    this.cache = sessions;
    await writeAtomic(this.indexFile, JSON.stringify({ version: 1, sessions }, null, 1));
  }

  async create(input: {
    cwd: string;
    providerId: ProviderId;
    modelId: string;
    title?: string;
    worktree?: Session['worktree'];
  }): Promise<Session> {
    return this.mutex.run(async () => {
      const now = new Date().toISOString();
      const session: Session = {
        id: newId('ses').replace(/-/g, ''),
        title: input.title ?? NEW_SESSION_TITLE,
        cwd: input.cwd,
        providerId: input.providerId,
        modelId: input.modelId,
        createdAt: now,
        updatedAt: now,
        messageCount: 0,
        usage: { ...EMPTY_USAGE },
        ...(input.worktree ? { worktree: input.worktree } : {}),
      };
      await mkdir(this.dir, { recursive: true });
      await writeFile(this.file(session.id), '', { flag: 'wx' });
      await this.writeIndex([session, ...(await this.readIndex())]);
      return session;
    });
  }

  async list(filter: { cwd?: string; query?: string } = {}): Promise<Session[]> {
    const all = await this.readIndex();
    const q = filter.query?.toLowerCase();
    return all
      .filter((s) => (filter.cwd ? s.cwd === filter.cwd : true))
      .filter((s) => (q ? s.title.toLowerCase().includes(q) : true))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(id: string): Promise<Session | undefined> {
    return (await this.readIndex()).find((s) => s.id === id);
  }

  async load(id: string): Promise<{ session: Session; messages: Message[] }> {
    const session = await this.get(id);
    if (!session) throw new Error(`Session not found: ${id}`);
    return { session, messages: await this.readMessages(id) };
  }

  async readMessages(id: string): Promise<Message[]> {
    let raw: string;
    try {
      raw = await readFile(this.file(id), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const out: Message[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const parsed = LineSchema.safeParse(JSON.parse(line));
        if (parsed.success) out.push(parsed.data.message);
      } catch {
        // A partially written trailing line (crash mid-append) is skipped.
      }
    }
    return out;
  }

  private async patch(id: string, fn: (s: Session) => Session): Promise<Session> {
    const sessions = await this.readIndex();
    const idx = sessions.findIndex((s) => s.id === id);
    const current = sessions[idx];
    if (idx === -1 || !current) throw new Error(`Session not found: ${id}`);
    const next = fn({ ...current });
    const copy = [...sessions];
    copy[idx] = next;
    await this.writeIndex(copy);
    return next;
  }

  async appendMessages(id: string, messages: Message[]): Promise<Session> {
    if (messages.length === 0) {
      const s = await this.get(id);
      if (!s) throw new Error(`Session not found: ${id}`);
      return s;
    }
    return this.mutex.run(async () => {
      await appendFile(
        this.file(id),
        messages.map((message) => JSON.stringify({ type: 'message', message })).join('\n') + '\n',
      );
      return this.patch(id, (s) => {
        let usage: Usage = s.usage ?? { ...EMPTY_USAGE };
        for (const m of messages) if (m.usage) usage = addUsage(usage, m.usage);
        const firstUser = messages.find(isTurnStart);
        return {
          ...s,
          usage,
          messageCount: s.messageCount + messages.length,
          updatedAt: new Date().toISOString(),
          title:
            s.title === NEW_SESSION_TITLE && firstUser
              ? deriveTitle(messageText(firstUser))
              : s.title,
        };
      });
    });
  }

  async update(
    id: string,
    patch: Partial<Pick<Session, 'title' | 'providerId' | 'modelId'>>,
  ): Promise<Session> {
    return this.mutex.run(() =>
      this.patch(id, (s) => ({ ...s, ...patch, updatedAt: new Date().toISOString() })),
    );
  }

  rename(id: string, title: string): Promise<Session> {
    const t = title.trim();
    if (!t) throw new Error('Title cannot be empty.');
    return this.update(id, { title: t.slice(0, 200) });
  }

  async delete(id: string): Promise<void> {
    await this.mutex.run(async () => {
      await rm(this.file(id), { force: true });
      await rm(this.checkpointDir(id), { recursive: true, force: true });
      await this.writeIndex((await this.readIndex()).filter((s) => s.id !== id));
    });
  }

  /** Replaces the stored messages (used by undo and compaction). */
  async replaceMessages(id: string, messages: Message[]): Promise<Session> {
    return this.mutex.run(async () => {
      await writeAtomic(
        this.file(id),
        messages.map((message) => JSON.stringify({ type: 'message', message })).join('\n') +
          (messages.length ? '\n' : ''),
      );
      return this.patch(id, (s) => ({
        ...s,
        messageCount: messages.length,
        updatedAt: new Date().toISOString(),
      }));
    });
  }

  async exportMarkdown(id: string): Promise<string> {
    const { session, messages } = await this.load(id);
    const lines = [
      `# ${session.title}`,
      '',
      `- Workspace: \`${session.cwd}\``,
      `- Model: ${session.providerId} / ${session.modelId}`,
      `- Created: ${session.createdAt}`,
      session.usage
        ? `- Tokens: ${String(session.usage.inputTokens)} in / ${String(session.usage.outputTokens)} out (${String(session.usage.cacheReadTokens)} cached)`
        : '',
      '',
    ];
    for (const m of messages) {
      if (m.role === 'tool') {
        for (const p of m.content) {
          if (p.type !== 'tool_result') continue;
          lines.push(
            `<details><summary>Result: ${p.toolName}${p.isError ? ' (error)' : ''}</summary>`,
            '',
            '```',
            p.content.replace(/```/g, '`​``'),
            '```',
            '',
            '</details>',
            '',
          );
        }
        continue;
      }
      lines.push(
        m.isSummary
          ? '## Summary of earlier conversation'
          : m.role === 'user'
            ? '## User'
            : '## Assistant',
        '',
      );
      for (const p of m.content) {
        if (p.type === 'text' && p.attachment) lines.push(`_[attached ${p.attachment}]_`, '');
        else if (p.type === 'text') lines.push(p.text, '');
        else if (p.type === 'image') lines.push('_[image attached]_', '');
        else if (p.type === 'tool_call')
          lines.push(
            `**Tool call:** \`${p.name}\``,
            '',
            '```json',
            JSON.stringify(p.input, null, 2),
            '```',
            '',
          );
      }
    }
    return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
  }
}

interface CheckpointManifest {
  turnId: string;
  createdAt: string;
  files: Record<string, { existed: boolean; blob?: string }>;
}

/** Snapshots files before the agent changes them so any turn can be undone. */
export class CheckpointManager {
  private readonly manifests = new Map<string, CheckpointManifest>();
  private readonly mutex = new Mutex();

  constructor(private readonly dir: string) {}

  private manifestFile(turnId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(turnId)) throw new Error(`Invalid turn id: ${turnId}`);
    return path.join(this.dir, `${turnId}.json`);
  }

  private async manifest(turnId: string): Promise<CheckpointManifest> {
    const cached = this.manifests.get(turnId);
    if (cached) return cached;
    let m: CheckpointManifest;
    try {
      m = JSON.parse(await readFile(this.manifestFile(turnId), 'utf8')) as CheckpointManifest;
    } catch {
      m = { turnId, createdAt: new Date().toISOString(), files: {} };
    }
    this.manifests.set(turnId, m);
    return m;
  }

  /** Records the pre-change state of `absPath` for `turnId` (first snapshot per turn wins). */
  snapshot(turnId: string, absPath: string): Promise<void> {
    return this.mutex.run(async () => {
      const m = await this.manifest(turnId);
      if (m.files[absPath]) return;
      let entry: { existed: boolean; blob?: string };
      try {
        const info = await stat(absPath);
        if (!info.isFile()) return;
        const data = await readFile(absPath);
        const hash = createHash('sha256').update(data).digest('hex');
        const blobFile = path.join(this.dir, 'blobs', hash);
        await stat(blobFile).catch(() => writeAtomic(blobFile, data));
        entry = { existed: true, blob: hash };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        entry = { existed: false };
      }
      m.files[absPath] = entry;
      await writeAtomic(this.manifestFile(turnId), JSON.stringify(m));
    });
  }

  async filesChanged(turnId: string): Promise<string[]> {
    return Object.keys((await this.manifest(turnId)).files);
  }

  /**
   * Returns the state of `absPath` before the earliest of `turnIds` changed it, or undefined if
   * none of those turns touched it.
   */
  async baseline(
    turnIds: string[],
    absPath: string,
  ): Promise<{ existed: boolean; content?: Buffer } | undefined> {
    for (const t of turnIds) {
      const entry = (await this.manifest(t)).files[absPath];
      if (!entry) continue;
      if (!entry.existed || !entry.blob) return { existed: false };
      return { existed: true, content: await readFile(path.join(this.dir, 'blobs', entry.blob)) };
    }
    return undefined;
  }

  /** Restores a single file to its baseline across `turnIds` (per-file revert). */
  async restoreFile(turnIds: string[], absPath: string): Promise<boolean> {
    const base = await this.baseline(turnIds, absPath);
    if (!base) return false;
    await this.mutex.run(async () => {
      if (base.existed && base.content) {
        await mkdir(path.dirname(absPath), { recursive: true });
        await writeFile(absPath, base.content);
      } else {
        await unlink(absPath).catch((err: unknown) => {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        });
      }
    });
    return true;
  }

  /**
   * Restores every file changed in `turnIds` (ordered oldest first) to its state before the
   * first of those turns touched it. Returns the restored paths.
   */
  restore(turnIds: string[]): Promise<string[]> {
    return this.mutex.run(async () => {
      const earliest = new Map<string, { existed: boolean; blob?: string }>();
      for (const t of turnIds) {
        const m = await this.manifest(t);
        for (const [file, entry] of Object.entries(m.files)) {
          if (!earliest.has(file)) earliest.set(file, entry);
        }
      }
      for (const [file, entry] of earliest) {
        if (entry.existed && entry.blob) {
          const data = await readFile(path.join(this.dir, 'blobs', entry.blob));
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, data);
        } else {
          await unlink(file).catch((err: unknown) => {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
          });
        }
      }
      for (const t of turnIds) {
        this.manifests.delete(t);
        await rm(this.manifestFile(t), { force: true });
      }
      return [...earliest.keys()];
    });
  }
}
