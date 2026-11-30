import {
  ChevronDown,
  ChevronRight,
  Download,
  FolderX,
  GitBranch,
  GitBranchPlus,
  GitMerge,
  FolderPlus,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { Session } from '@nexcode/shared';
import logo from '../logo.svg';
import {
  deleteSession,
  getState,
  guard,
  mergeWorktree,
  newSession,
  openSession,
  refreshProjects,
  removeWorktree,
  renameSession,
  setState,
  toggleSidebar,
  useStore,
} from '@/lib/store';
import { DEFAULT_SHORTCUTS } from '@/lib/shortcuts';
import { cn, relativeTime } from '@/lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogContent } from './ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown';
import { Input } from './ui/input';

function SessionRow({ s, active, running }: { s: Session; active: boolean; running: boolean }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(s.title);
  const [confirm, setConfirm] = useState(false);
  const [removeWt, setRemoveWt] = useState(false);
  return (
    <li className="group relative">
      {editing ? (
        <form
          className="px-1 py-0.5"
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(false);
            if (title.trim() && title !== s.title) void renameSession(s.id, title.trim());
          }}
        >
          <Input
            autoFocus
            aria-label="Session title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => setEditing(false)}
            className="h-7"
          />
        </form>
      ) : (
        <button
          type="button"
          onClick={() => void openSession(s.id)}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 pr-7 text-left text-[13px] text-[var(--fg)]/85 transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--fg)]',
            active && 'bg-[var(--bg-muted)] font-medium text-[var(--fg)]',
          )}
          aria-current={active ? 'page' : undefined}
        >
          {running && (
            <span
              className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500"
              aria-label="Running"
            />
          )}
          {s.worktree && (
            <GitBranch
              size={12}
              className="shrink-0 text-sky-600 dark:text-sky-400"
              aria-label={`Worktree on branch ${s.worktree.branch}`}
            >
              <title>{`Worktree on ${s.worktree.branch}`}</title>
            </GitBranch>
          )}
          <span className="min-w-0 flex-1 truncate">{s.title}</span>
          <span className="shrink-0 text-[10px] tabular-nums text-[var(--fg-muted)] group-hover:hidden">
            {relativeTime(s.updatedAt)}
          </span>
        </button>
      )}
      {!editing && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`Actions for ${s.title}`}
              className="absolute right-1 top-1/2 hidden -translate-y-1/2 rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg)] group-hover:block focus-visible:block data-[state=open]:block"
            >
              <MoreHorizontal size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil size={13} /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void guard(window.nexcode.sessions.exportMarkdown(s.id)).then(
                  (p) => p && toast.success(`Exported to ${p}`),
                )
              }
            >
              <Download size={13} /> Export as Markdown
            </DropdownMenuItem>
            {s.worktree && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void mergeWorktree(s.id)}>
                  <GitMerge size={13} /> Merge {s.worktree.branch} into project
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setRemoveWt(true)}>
                  <FolderX size={13} /> Remove worktree…
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-red-600" onSelect={() => setConfirm(true)}>
              <Trash2 size={13} /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {s.worktree && removeWt && (
        <RemoveWorktreeDialog s={s} branch={s.worktree.branch} onClose={() => setRemoveWt(false)} />
      )}
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent
          title="Delete session?"
          description={`“${s.title}” and its undo checkpoints will be permanently deleted. Project files are not touched.`}
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirm(false);
                void deleteSession(s.id);
              }}
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}

function RemoveWorktreeDialog({
  s,
  branch,
  onClose,
}: {
  s: Session;
  branch: string;
  onClose: () => void;
}) {
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [force, setForce] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Remove worktree?"
        description={`Deletes the worktree folder for “${s.title}” and the session. Merge or push ${branch} first if you want to keep its work.`}
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={deleteBranch}
            onChange={(e) => setDeleteBranch(e.target.checked)}
          />
          Also delete the branch <code className="text-xs">{branch}</code>
        </label>
        <label className="mt-1.5 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
          Discard uncommitted changes in the worktree
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() =>
              void removeWorktree(s.id, { force, deleteBranch }).then((ok) => ok && onClose())
            }
          >
            Remove worktree
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NewWorktreeDialog({ project, onClose }: { project: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const start = async (): Promise<void> => {
    setBusy(true);
    const id = await newSession(project, undefined, undefined, name.trim());
    setBusy(false);
    if (id) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="New session in a worktree"
        description="The session works in its own copy of the project on a new branch, so it doesn't touch your checkout or other sessions. Merge the branch back when you're happy with it."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void start();
          }}
        >
          <Input
            autoFocus
            aria-label="Worktree task name"
            placeholder="What is it for? e.g. add login form"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="mt-1.5 text-xs text-[var(--fg-muted)]">
            Branch: <code>nexcode/{name.trim() ? slug(name) : '…'}</code>
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              <GitBranchPlus size={13} /> {busy ? 'Creating…' : 'Create worktree'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const slug = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '') || 'changes';

const isMac = navigator.userAgent.includes('Mac');

function shortcutHint(): string {
  const accel =
    getState().settings?.shortcuts['toggleSidebar'] ?? DEFAULT_SHORTCUTS['toggleSidebar'] ?? '';
  return accel
    .split('+')
    .map((k) =>
      k === 'mod'
        ? isMac
          ? '⌘'
          : 'Ctrl+'
        : k === 'shift'
          ? isMac
            ? '⇧'
            : 'Shift+'
          : k.toUpperCase(),
    )
    .join('');
}

/** Shown in the main header while the sidebar is collapsed, so it can be brought back. */
export function SidebarToggle() {
  const collapsed = useStore((s) => s.settings?.sidebarCollapsed ?? false);
  if (!collapsed) return null;
  return (
    <Button
      variant="ghost"
      size="iconSm"
      className={cn('shrink-0 text-[var(--fg-muted)] hover:text-[var(--fg)]', isMac && 'ml-[60px]')}
      aria-label="Show sidebar"
      aria-expanded={false}
      title={`Show sidebar (${shortcutHint()})`}
      onClick={toggleSidebar}
    >
      <PanelLeftOpen size={15} />
    </Button>
  );
}

export function Sidebar() {
  const hidden = useStore((s) => s.settings?.sidebarCollapsed ?? false);
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const states = useStore((s) => s.states);
  const [query, setQuery] = useState('');
  const [worktreeFor, setWorktreeFor] = useState<string | undefined>();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const byProject = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (q && !s.title.toLowerCase().includes(q)) continue;
      // Worktree sessions are listed under the project they belong to.
      const key = s.worktree?.parent ?? s.cwd;
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return map;
  }, [sessions, query]);

  const allProjects = useMemo(() => {
    const known = new Set(projects.map((p) => p.path));
    const extra = [...byProject.keys()]
      .filter((c) => !known.has(c))
      .map((c) => ({ path: c, name: c.split(/[\\/]/).pop() ?? c, addedAt: '' }));
    return [...projects, ...extra];
  }, [projects, byProject]);

  return (
    <div
      className={cn(
        'h-full shrink-0 overflow-hidden border-[var(--border)] bg-[var(--bg-subtle)] transition-[width,visibility] duration-200 ease-out motion-reduce:transition-none',
        hidden ? 'invisible w-0 border-r-0' : 'w-64 border-r',
      )}
      data-collapsed={hidden}
      inert={hidden}
    >
      <nav aria-label="Projects and sessions" className="flex h-full w-64 flex-col">
        <div className="titlebar-drag flex h-11 shrink-0 items-center gap-2 pl-20 pr-2">
          <img src={logo} alt="" className="h-5 w-5" />
          <span className="text-sm font-semibold tracking-tight">Nexcode</span>
          <div className="ml-auto flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="iconSm"
              className="text-[var(--fg-muted)] hover:text-[var(--fg)]"
              aria-label="Open project folder"
              title="Open project folder"
              onClick={() =>
                void guard(window.nexcode.projects.pick()).then(async (p) => {
                  if (!p) return;
                  await refreshProjects();
                  await newSession(p.path);
                })
              }
            >
              <FolderPlus size={15} />
            </Button>
            <Button
              variant="ghost"
              size="iconSm"
              className="text-[var(--fg-muted)] hover:text-[var(--fg)]"
              aria-label="Hide sidebar"
              aria-expanded
              title={`Hide sidebar (${shortcutHint()})`}
              onClick={toggleSidebar}
            >
              <PanelLeftClose size={15} />
            </Button>
          </div>
        </div>
        <div className="relative px-2 pb-2">
          <Search
            size={13}
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--fg-muted)]"
          />
          <Input
            aria-label="Search sessions"
            placeholder="Search sessions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-7 pl-7"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-4 top-1/2 -translate-y-1/2 rounded text-[var(--fg-muted)] hover:text-[var(--fg)]"
              onClick={() => setQuery('')}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {allProjects.length === 0 && (
            <p className="px-2 py-4 text-xs text-[var(--fg-muted)]">
              Open a project folder to get started.
            </p>
          )}
          {allProjects.map((p) => {
            const list = byProject.get(p.path) ?? [];
            if (query && list.length === 0) return null;
            const isCollapsed = collapsed[p.path] ?? false;
            return (
              <div key={p.path} className="mb-2">
                <div className="group flex items-center gap-1 px-1">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1 rounded py-1 text-xs font-semibold text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
                    onClick={() => setCollapsed((c) => ({ ...c, [p.path]: !isCollapsed }))}
                    aria-expanded={!isCollapsed}
                    title={p.path}
                  >
                    {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                    <span className="truncate">{p.name}</span>
                  </button>
                  <Button
                    variant="ghost"
                    size="iconSm"
                    className="text-[var(--fg-muted)] hover:text-[var(--fg)]"
                    aria-label={`New session in ${p.name}`}
                    title="New session"
                    onClick={() => void newSession(p.path)}
                  >
                    <Plus size={13} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="iconSm"
                    className="text-[var(--fg-muted)] hover:text-[var(--fg)]"
                    aria-label={`New session in a worktree of ${p.name}`}
                    title="New session in a git worktree (its own branch and folder)"
                    onClick={() => setWorktreeFor(p.path)}
                  >
                    <GitBranchPlus size={13} />
                  </Button>
                </div>
                {!isCollapsed && (
                  <ul className="space-y-px">
                    {list.map((s) => (
                      <SessionRow
                        key={s.id}
                        s={s}
                        active={s.id === activeId}
                        running={states[s.id]?.running ?? false}
                      />
                    ))}
                    {list.length === 0 && (
                      <li className="px-3 py-1 text-xs text-[var(--fg-muted)]">No sessions yet</li>
                    )}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
        <div className="border-t border-[var(--border)] p-2">
          <Button
            variant="ghost"
            className="w-full justify-start font-normal text-[var(--fg-muted)] hover:text-[var(--fg)]"
            onClick={() => setState({ settingsOpen: true })}
          >
            <Settings size={14} /> Settings
          </Button>
        </div>
      </nav>
      {worktreeFor && (
        <NewWorktreeDialog project={worktreeFor} onClose={() => setWorktreeFor(undefined)} />
      )}
    </div>
  );
}
