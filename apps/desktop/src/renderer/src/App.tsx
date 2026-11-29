import { FolderOpen } from 'lucide-react';
import { useEffect } from 'react';
import { Toaster } from 'sonner';
import { Chat } from './components/Chat';
import { Onboarding } from './components/Onboarding';
import { PermissionDialog } from './components/PermissionDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar, SidebarToggle } from './components/Sidebar';
import { Button } from './components/ui/button';
import logo from './logo.svg';
import {
  getState,
  guard,
  init,
  newSession,
  refreshProjects,
  setState,
  stop,
  subscribeToMain,
  toggleSidebar,
  useStore,
} from './lib/store';
import { DEFAULT_SHORTCUTS, matches } from './lib/shortcuts';
import { RightPanel } from './panels/RightPanel';

function useTheme(): 'light' | 'dark' {
  const theme = useStore((s) => s.settings?.theme ?? 'system');
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = (): void => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      const root = document.documentElement;
      if (root.classList.contains('dark') === dark) return;
      // Switch themes instantly: without this, every transition-colors element fades.
      root.classList.add('theme-switching');
      root.classList.toggle('dark', dark);
      root.getBoundingClientRect(); // flush styles before transitions come back
      requestAnimationFrame(() => root.classList.remove('theme-switching'));
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  return theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    ? 'dark'
    : 'light';
}

function useShortcuts(): void {
  const custom = useStore((s) => s.settings?.shortcuts);
  useEffect(() => {
    const map = { ...DEFAULT_SHORTCUTS, ...(custom ?? {}) };
    const onKey = (e: KeyboardEvent): void => {
      const st = getState();
      if (
        e.key === 'Escape' &&
        st.activeId &&
        st.states[st.activeId]?.running &&
        st.permissions.length === 0 &&
        !st.settingsOpen
      ) {
        stop(st.activeId);
        return;
      }
      const action = Object.entries(map).find(([, accel]) => matches(e, accel))?.[0];
      if (!action) return;
      e.preventDefault();
      if (action === 'newSession' && st.activeProject) void newSession(st.activeProject);
      if (action === 'openProject')
        void guard(window.nexcode.projects.pick()).then(async (p) => {
          if (p) {
            await refreshProjects();
            await newSession(p.path);
          }
        });
      if (action === 'openSettings') setState({ settingsOpen: true });
      if (action === 'toggleSidebar') toggleSidebar();
      if (action === 'toggleRightPanel') setState({ rightPanel: !st.rightPanel });
      if (action === 'focusComposer') window.dispatchEvent(new Event('nexcode:focus-composer'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [custom]);
}

function Empty() {
  const projects = useStore((s) => s.projects);
  return (
    <main className="flex flex-1 flex-col">
      <div className="titlebar-drag flex h-11 shrink-0 items-center border-b border-[var(--border)] px-3">
        <SidebarToggle />
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <img src={logo} alt="" className="mb-1 h-12 w-12 opacity-90" />
        <p className="text-base font-semibold tracking-tight">Start a session</p>
        <p className="max-w-sm text-sm leading-relaxed text-[var(--fg-muted)]">
          Pick a project in the sidebar and press + to start, or open another folder.
        </p>
        <div className="mt-2 flex gap-2">
          {projects[0] && (
            <Button onClick={() => void newSession(projects[0]?.path ?? '')}>
              New session in {projects[0].name}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              void guard(window.nexcode.projects.pick()).then(async (p) => {
                if (p) {
                  await refreshProjects();
                  await newSession(p.path);
                }
              })
            }
          >
            <FolderOpen size={14} /> Open folder
          </Button>
        </div>
      </div>
    </main>
  );
}

export function App() {
  const ready = useStore((s) => s.ready);
  const settings = useStore((s) => s.settings);
  const projects = useStore((s) => s.projects);
  const active = useStore((s) => (s.activeId ? s.states[s.activeId] : undefined));
  const rightPanel = useStore((s) => s.rightPanel);
  const theme = useTheme();
  useShortcuts();

  useEffect(() => {
    const off = subscribeToMain();
    void init();
    return off;
  }, []);

  const needsOnboarding = ready && (!settings?.defaultProvider || projects.length === 0);

  return (
    <div className="flex h-full">
      {!ready ? null : needsOnboarding ? (
        <div className="flex-1">
          <Onboarding />
        </div>
      ) : (
        <>
          <Sidebar />
          {active ? <Chat s={active} /> : <Empty />}
          {active && rightPanel && <RightPanel s={active} />}
        </>
      )}
      <PermissionDialog />
      <SettingsDialog />
      <Toaster theme={theme} position="bottom-right" richColors closeButton />
    </div>
  );
}
