import { mkdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodeMap, extractSymbols, words } from './codemap.js';
import { tempDir, toolContext } from './test-helpers.js';
import { codeMapTool } from './tools/codemap-tool.js';

describe('extractSymbols', () => {
  it('finds TypeScript declarations with line numbers', () => {
    const src = [
      "import x from 'y';",
      'export async function loadUser(id: string): Promise<User> {',
      '  return db.get(id);',
      '}',
      'export class UserStore {',
      '  async save(user: User): Promise<void> {',
      '  }',
      '}',
      'export interface User { id: string }',
      'export type Id = string;',
      'export const MAX_USERS = 10;',
      'if (x) {',
    ].join('\n');
    expect(extractSymbols('a.ts', src).map((s) => [s.kind, s.name, s.line])).toEqual([
      ['function', 'loadUser', 2],
      ['class', 'UserStore', 5],
      ['method', 'save', 6],
      ['interface', 'User', 9],
      ['type', 'Id', 10],
      ['const', 'MAX_USERS', 11],
    ]);
    expect(extractSymbols('a.ts', src)[0]?.text).toBe(
      'export async function loadUser(id: string): Promise<User>',
    );
  });

  it('handles Python and Go, and ignores other files', () => {
    expect(
      extractSymbols(
        'm.py',
        'class Cart:\n    def total(self):\n        pass\ndef helper():\n',
      ).map((s) => s.name),
    ).toEqual(['Cart', 'total', 'helper']);
    expect(
      extractSymbols(
        'm.go',
        'type Cart struct{}\nfunc (c *Cart) Total() int {\nfunc New() *Cart {',
      ).map((s) => s.name),
    ).toEqual(['Cart', 'Total', 'New']);
    expect(extractSymbols('README.md', '# function x')).toEqual([]);
  });

  it('splits identifiers into words', () => {
    expect(words('getUserToken')).toEqual(['get', 'user', 'token']);
    expect(words('token refresh_handler')).toEqual(['token', 'refresh', 'handler']);
  });
});

describe('CodeMap', () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => {
    ({ dir, cleanup } = await tempDir('nexcode-map-'));
    await mkdir(path.join(dir, 'src', 'auth'), { recursive: true });
    await mkdir(path.join(dir, 'src', 'ui'), { recursive: true });
    await writeFile(
      path.join(dir, 'src', 'auth', 'tokens.ts'),
      'export function refreshToken(t: string) {\n}\nexport class TokenCache {\n  get(k: string) {\n  }\n}\n',
    );
    await writeFile(
      path.join(dir, 'src', 'ui', 'button.tsx'),
      "import { refreshToken } from '../auth/tokens';\nexport function Button() {\n  refreshToken('x');\n}\n",
    );
    await writeFile(
      path.join(dir, 'src', 'ui', 'menu.tsx'),
      "import { refreshToken, TokenCache } from '../auth/tokens';\nexport function Menu() {\n}\n",
    );
    await writeFile(path.join(dir, 'notes.md'), 'refreshToken docs');
  });
  afterEach(() => cleanup());

  it('ranks widely used files first and finds files for a query', async () => {
    const map = new CodeMap(dir);
    await map.ensure();
    expect(map.size).toBe(3);
    expect(map.rank()[0]?.path).toBe('src/auth/tokens.ts');
    expect(map.rank('menu')[0]?.path).toBe('src/ui/menu.tsx');
    // Stems match too ("tokens" path, "token" query).
    expect(map.rank('token')[0]?.path).toBe('src/auth/tokens.ts');
    expect(map.rank('nothing here')).toEqual([]);
    expect(
      map
        .rank('', 10, 'src/ui')
        .map((f) => f.path)
        .sort(),
    ).toEqual(['src/ui/button.tsx', 'src/ui/menu.tsx']);
    const text = map.render('refresh');
    expect(text.split('\n').slice(0, 2)).toEqual([
      'src/auth/tokens.ts',
      '  1: export function refreshToken(t: string)',
    ]);
  });

  it('picks up changed files on the next refresh', async () => {
    const map = new CodeMap(dir);
    await map.ensure();
    const file = path.join(dir, 'src', 'ui', 'menu.tsx');
    await writeFile(file, 'export function Sidebar() {\n}\n');
    const later = new Date(Date.now() + 10_000);
    await utimes(file, later, later);
    await map.ensure(undefined, 0);
    expect(map.rank('sidebar')[0]?.path).toBe('src/ui/menu.tsx');
  });

  it('is available to the model as the code_map tool', async () => {
    const ctx = await toolContext(dir);
    const res = await codeMapTool.execute({ query: 'token cache' }, ctx);
    expect(res.content).toContain('3 source files indexed');
    expect(res.content).toContain('src/auth/tokens.ts');
    expect(res.content).toContain('3: export class TokenCache');
    const none = await codeMapTool.execute({ query: 'zzzz' }, ctx);
    expect(none.content).toContain('No source files match');
  });
});
