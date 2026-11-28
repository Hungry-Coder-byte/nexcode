import {
  editFileTool,
  globTool,
  grepTool,
  listDirTool,
  readFileTool,
  writeFileTool,
} from './fs-tools.js';
import {
  shellKillTool,
  shellOutputTool,
  shellTool,
  todoWriteTool,
  webFetchTool,
} from './other-tools.js';
import type { AnyTool } from './types.js';

export * from './types.js';
export * from './process-manager.js';
export * from './fs-tools.js';
export * from './other-tools.js';

export function builtinTools(): AnyTool[] {
  return [
    readFileTool,
    writeFileTool,
    editFileTool,
    listDirTool,
    globTool,
    grepTool,
    shellTool,
    shellOutputTool,
    shellKillTool,
    webFetchTool,
    todoWriteTool,
  ];
}
