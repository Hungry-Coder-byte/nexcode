import {
  ChevronDown,
  ChevronRight,
  Download,
  FolderPlus,
  MoreHorizontal,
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
  guard,
  newSession,
  openSession,
  refreshProjects,
  renameSession,
  setState,
  useStore,
} from '@/lib/store';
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
            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 pr-7 text-left text-[13px] hover:bg-[var(--bg-muted)]',
            active && 'bg-[var(--bg-muted)] font-medium',
          )}
          aria-current={active ? 'page' : undefined}
        >
          {running && (
            <span
              className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500"
              aria-label="Running"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{s.title}</span>
          <span className="shrink-0 text-[10px] text-[var(--fg-muted)] group-hover:hidden">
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
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-red-600" onSelect={() => setConfirm(true)}>
              <Trash2 size={13} /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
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

export function Sidebar() {
  const projects = useStore((s) => s.projects);
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const states = useStore((s) => s.states);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const byProject = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      if (q && !s.title.toLowerCase().includes(q)) continue;
      map.set(s.cwd, [...(map.get(s.cwd) ?? []), s]);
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
    <nav
      aria-label="Projects and sessions"
      className="flex h-full w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-subtle)]"
    >
      <div className="titlebar-drag flex h-11 shrink-0 items-center gap-2 pl-20 pr-2">
        <img src={logo} alt="" className="h-5 w-5" />
        <span className="text-sm font-semibold">Nexcode</span>
        <Button
          variant="ghost"
          size="iconSm"
          className="ml-auto"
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
            className="absolute right-4 top-1/2 -translate-y-1/2 text-[var(--fg-muted)]"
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
                  className="flex min-w-0 flex-1 items-center gap-1 py-1 text-xs font-semibold text-[var(--fg-muted)]"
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
                  aria-label={`New session in ${p.name}`}
                  title="New session"
                  onClick={() => void newSession(p.path)}
                >
                  <Plus size={13} />
                </Button>
              </div>
              {!isCollapsed && (
                <ul>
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
          className="w-full justify-start"
          onClick={() => setState({ settingsOpen: true })}
        >
          <Settings size={14} /> Settings
        </Button>
      </div>
    </nav>
  );
}
