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
import { browserTool } from './browser-tool.js';
import { codeMapTool } from './codemap-tool.js';
import { taskTool } from './task-tool.js';
import type { AnyTool } from './types.js';

export * from './types.js';
export * from './process-manager.js';
export * from './fs-tools.js';
export * from './other-tools.js';
export * from './task-tool.js';
export * from './codemap-tool.js';
export * from './browser-tool.js';

export function builtinTools(): AnyTool[] {
  return [
    readFileTool,
    writeFileTool,
    editFileTool,
    listDirTool,
    globTool,
    grepTool,
    codeMapTool,
    shellTool,
    shellOutputTool,
    shellKillTool,
    webFetchTool,
    browserTool,
    todoWriteTool,
    taskTool,
  ];
}
