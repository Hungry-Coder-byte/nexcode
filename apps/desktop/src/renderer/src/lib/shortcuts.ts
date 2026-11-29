export const DEFAULT_SHORTCUTS: Record<string, string> = {
  newSession: 'mod+n',
  openProject: 'mod+o',
  openSettings: 'mod+,',
  toggleSidebar: 'mod+b',
  toggleRightPanel: 'mod+shift+b',
  focusComposer: 'mod+l',
};

export const SHORTCUT_LABELS: Record<string, string> = {
  newSession: 'New session in current project',
  openProject: 'Open project folder',
  openSettings: 'Open settings',
  toggleSidebar: 'Toggle sidebar',
  toggleRightPanel: 'Toggle right panel',
  focusComposer: 'Focus the message box',
};

const isMac = navigator.userAgent.includes('Mac');

/** Matches a KeyboardEvent against an accelerator like "mod+shift+n". */
export function matches(e: KeyboardEvent, accel: string): boolean {
  const parts = accel
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const key = parts.at(-1);
  if (!key) return false;
  const want = new Set(parts.slice(0, -1));
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (want.has('mod') !== mod) return false;
  if (want.has('shift') !== e.shiftKey) return false;
  if (want.has('alt') !== e.altKey) return false;
  if (!isMac && want.has('ctrl') !== e.ctrlKey && !want.has('mod')) return false;
  return e.key.toLowerCase() === key || (key === ',' && e.key === ',');
}
