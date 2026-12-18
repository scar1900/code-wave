import type { CodeWaveApi } from "@shared/contracts/ipc";

declare global {
  interface Window {
    codeWave: CodeWaveApi;
    codeWavePlatform: NodeJS.Platform;
  }
}

export {};
