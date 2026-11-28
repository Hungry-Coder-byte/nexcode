import type { NexcodeApi } from '../src/shared/ipc.js';

declare global {
  interface Window {
    nexcode: NexcodeApi;
  }
}

export {};
