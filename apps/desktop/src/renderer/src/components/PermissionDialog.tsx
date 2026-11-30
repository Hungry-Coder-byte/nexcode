import { ShieldAlert, ShieldQuestion } from 'lucide-react';
import { respondPermission, useStore } from '@/lib/store';
import { Button } from './ui/button';
import { Dialog, DialogContent } from './ui/dialog';
import { DiffView } from './Chat';

function preview(toolName: string, input: Record<string, unknown>): React.ReactNode {
  const str = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  if (toolName === 'run_checks' && Array.isArray(input.commands))
    return (
      <pre className="whitespace-pre-wrap rounded-md bg-[var(--bg-subtle)] p-2 font-mono text-xs">
        {input.commands.map((c) => `$ ${str(c)}`).join('\n')}
      </pre>
    );
  if (toolName === 'shell')
    return (
      <pre className="whitespace-pre-wrap rounded-md bg-[var(--bg-subtle)] p-2 font-mono text-xs">
        $ {str(input.command)}
      </pre>
    );
  if (toolName === 'edit_file') {
    const diff = [
      `--- ${str(input.path)}`,
      `+++ ${str(input.path)}`,
      ...str(input.old_string)
        .split('\n')
        .map((l) => `-${l}`),
      ...str(input.new_string)
        .split('\n')
        .map((l) => `+${l}`),
    ].join('\n');
    return <DiffView diff={diff} max={60} />;
  }
  if (toolName === 'write_file')
    return (
      <div>
        <div className="mb-1 font-mono text-xs">{str(input.path)}</div>
        <pre className="max-h-60 overflow-auto rounded-md bg-[var(--bg-subtle)] p-2 font-mono text-[11px]">
          {str(input.content).slice(0, 4000)}
        </pre>
      </div>
    );
  return (
    <pre className="max-h-60 overflow-auto rounded-md bg-[var(--bg-subtle)] p-2 font-mono text-[11px]">
      {JSON.stringify(input, null, 2)}
    </pre>
  );
}

/** Shows the oldest pending permission request (queue across all sessions). */
export function PermissionDialog() {
  const prompt = useStore((s) => s.permissions[0]);
  const session = useStore((s) => s.sessions.find((x) => x.id === prompt?.sessionId));
  if (!prompt) return null;
  const dangerous = Boolean(prompt.dangerous);
  return (
    <Dialog open onOpenChange={(open) => !open && void respondPermission(prompt.requestId, 'deny')}>
      <DialogContent
        title={dangerous ? 'Potentially dangerous command' : 'Allow this action?'}
        description={session ? `Session: ${session.title}` : undefined}
        hideClose
        className="w-[min(92vw,640px)]"
      >
        <div className="space-y-3">
          <div
            className={`flex items-start gap-2 rounded-md p-2 text-sm ${dangerous ? 'bg-red-500/10 text-red-700 dark:text-red-300' : 'bg-amber-500/10'}`}
          >
            {dangerous ? (
              <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            ) : (
              <ShieldQuestion size={16} className="mt-0.5 shrink-0" />
            )}
            <div>
              <div className="font-medium">{prompt.description}</div>
              {dangerous && (
                <div className="text-xs">
                  This command {prompt.dangerous}. It always requires approval.
                </div>
              )}
            </div>
          </div>
          {preview(prompt.toolName, prompt.input)}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button
              variant="ghost"
              onClick={() => void respondPermission(prompt.requestId, 'deny')}
            >
              Deny
            </Button>
            {!dangerous && (
              <Button
                variant="outline"
                title={`Adds the rule ${prompt.suggestedRule} to .nexcode/settings.json`}
                onClick={() => void respondPermission(prompt.requestId, 'allow_always')}
              >
                Always allow <code className="text-[11px]">{prompt.suggestedRule}</code>
              </Button>
            )}
            <Button
              autoFocus
              variant={dangerous ? 'destructive' : 'default'}
              onClick={() => void respondPermission(prompt.requestId, 'allow_once')}
            >
              Allow once
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
