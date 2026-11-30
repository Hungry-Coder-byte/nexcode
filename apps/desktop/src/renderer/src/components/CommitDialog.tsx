import { GitBranch, GitCommitHorizontal, Loader2, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { ChangedFile, GitState } from '../../../shared/ipc';
import { guard, type SessionState } from '@/lib/store';
import { errorText } from '@/lib/utils';
import { Button } from './ui/button';
import { Dialog, DialogContent } from './ui/dialog';
import { Input, Label, Textarea } from './ui/input';

/**
 * Commit bar under the Diff panel's file list: shows the branch and opens a dialog to commit the
 * files this session changed, with a message drafted by the session's model.
 */
export function CommitBar({
  s,
  files,
  onCommitted,
}: {
  s: SessionState;
  files: ChangedFile[];
  onCommitted: () => void;
}) {
  const [git, setGit] = useState<GitState | undefined>();
  const [open, setOpen] = useState(false);
  const refresh = useCallback(async () => {
    setGit(await guard(window.nexcode.git.state(s.id)));
  }, [s.id]);
  useEffect(() => {
    void refresh();
  }, [refresh, files, s.running]);

  if (!git?.repo) return null;
  const count = git.changed.length;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] px-2 py-1.5 text-xs">
      <span
        className="flex min-w-0 items-center gap-1 text-[var(--fg-muted)]"
        title="Current branch"
      >
        <GitBranch size={12} className="shrink-0" />
        <span className="truncate font-mono">{git.branch ?? 'detached HEAD'}</span>
      </span>
      <Button
        size="sm"
        variant="outline"
        className="ml-auto"
        disabled={count === 0 || s.running}
        title={
          s.running
            ? 'Wait for the agent to finish'
            : count === 0
              ? 'Nothing to commit: the session’s changes are already committed or reverted'
              : 'Commit the files this session changed'
        }
        onClick={() => setOpen(true)}
      >
        <GitCommitHorizontal size={13} /> Commit{count ? ` ${String(count)}` : ''}
      </Button>
      {open && (
        <CommitDialog
          s={s}
          git={git}
          files={files}
          onClose={() => setOpen(false)}
          onCommitted={() => {
            setOpen(false);
            void refresh();
            onCommitted();
          }}
        />
      )}
    </div>
  );
}

function CommitDialog({
  s,
  git,
  files,
  onClose,
  onCommitted,
}: {
  s: SessionState;
  git: GitState;
  files: ChangedFile[];
  onClose: () => void;
  onCommitted: () => void;
}) {
  const committable = files.filter((f) => git.changed.includes(f.absPath));
  const [selected, setSelected] = useState(() => new Set(committable.map((f) => f.absPath)));
  const [message, setMessage] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [newBranch, setNewBranch] = useState(false);
  const [branch, setBranch] = useState(git.suggestedBranch);
  const [busy, setBusy] = useState(false);

  const draft = useCallback(async () => {
    setDrafting(true);
    try {
      setMessage(await window.nexcode.git.draftMessage(s.id, [...selected]));
    } catch (err) {
      toast.error(`Couldn’t draft a message: ${errorText(err)}`);
    } finally {
      setDrafting(false);
    }
  }, [s.id, selected]);
  // Draft once when the dialog opens; "Redraft" re-runs it for the current selection.
  const [drafted, setDrafted] = useState(false);
  useEffect(() => {
    if (drafted) return;
    setDrafted(true);
    void draft();
  }, [drafted, draft]);

  const commit = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await window.nexcode.git.commit(s.id, {
        absPaths: [...selected],
        message,
        branch: newBranch ? branch.trim() : undefined,
      });
      toast.success(`Committed ${r.hash}${r.branch ? ` on ${r.branch}` : ''}`);
      onCommitted();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (p: string): void =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Commit changes"
        description={`Only the files this session changed are listed. Current branch: ${git.branch ?? 'detached HEAD'}.`}
      >
        <fieldset className="mb-3">
          <legend className="mb-1 text-xs font-medium text-[var(--fg-muted)]">
            Files ({String(selected.size)} of {String(committable.length)})
          </legend>
          <ul className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-[var(--border)] p-1.5">
            {committable.map((f) => (
              <li key={f.absPath}>
                <label className="flex cursor-default items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-[var(--bg-muted)]">
                  <input
                    type="checkbox"
                    checked={selected.has(f.absPath)}
                    onChange={() => toggle(f.absPath)}
                  />
                  <span className="truncate font-mono">{f.path}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <div className="mb-1 flex items-center justify-between">
          <Label htmlFor="commit-message" className="mb-0">
            Message
          </Label>
          <Button
            size="sm"
            variant="ghost"
            disabled={drafting || selected.size === 0}
            onClick={() => void draft()}
            title={`Draft a message from the diff with ${s.model.id}`}
          >
            {drafting ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            {drafting ? 'Drafting…' : 'Redraft'}
          </Button>
        </div>
        <Textarea
          id="commit-message"
          rows={6}
          value={message}
          placeholder={drafting ? `Drafting a message with ${s.model.id}…` : 'Describe the change'}
          onChange={(e) => setMessage(e.target.value)}
          className="font-mono text-xs"
        />
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={newBranch}
            onChange={(e) => setNewBranch(e.target.checked)}
          />
          Commit on a new branch
        </label>
        {newBranch && (
          <Input
            aria-label="Branch name"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            className="mt-1.5 font-mono text-xs"
          />
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy ||
              drafting ||
              !message.trim() ||
              selected.size === 0 ||
              (newBranch && !branch.trim())
            }
            onClick={() => void commit()}
          >
            {busy ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <GitCommitHorizontal size={13} />
            )}
            Commit {String(selected.size)} {selected.size === 1 ? 'file' : 'files'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
