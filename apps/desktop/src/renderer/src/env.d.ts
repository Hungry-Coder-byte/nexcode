import type { NexcodeApi } from '../../shared/ipc';

declare global {
  interface Window {
    nexcode: NexcodeApi;
  }
}

export {};
