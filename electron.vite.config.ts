import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig({
  main: {
    build: {
      outDir: "dist-electron/main",
      emptyOutDir: true,
      rollupOptions: {
        external: [/^(?!@(main|shared|preload|renderer)\/)[a-z@]/i],
        input: {
          index: resolve(__dirname, "src/main/index.ts"),
          "sidecar/index": resolve(__dirname, "src/sidecar/index.js"),
          "sidecar/isolation-shim": resolve(
            __dirname,
            "src/sidecar/isolation-shim.js",
          ),
          "sidecar/provider-models": resolve(
            __dirname,
            "src/sidecar/provider-models.js",
          ),
          "sidecar/provider-auth-status": resolve(
            __dirname,
            "src/sidecar/provider-auth-status.js",
          ),
          "market-worker/index": resolve(
            __dirname,
            "src/market-worker/index.js",
          ),
          "project-inspector-electron-smoke": resolve(
            __dirname,
            "src/main/ipc/project-inspector-electron-smoke.ts",
          ),
        },
        plugins: [
          {
            name: "copy-sidecar-prompt-overrides",
            generateBundle() {
              this.emitFile({
                type: "asset",
                fileName: "sidecar/prompt-overrides.json",
                source: readFileSync(
                  resolve(__dirname, "src/sidecar/prompt-overrides.json"),
                ),
              });
            },
          },
        ],
      },
    },
    resolve: {
      alias: {
        "@main": resolve(__dirname, "src/main"),
        "@shared": resolve(__dirname, "src/shared"),
      },
    },
  },
  preload: {
    build: {
      outDir: "dist-electron/preload",
      emptyOutDir: true,
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/preload/index.ts"),
          "project-inspector-electron-smoke": resolve(
            __dirname,
            "src/preload/project-inspector-electron-smoke.ts",
          ),
          "web-preview": resolve(__dirname, "src/preload/web-preview.ts"),
        },
      },
    },
    resolve: {
      alias: {
        "@preload": resolve(__dirname, "src/preload"),
        "@shared": resolve(__dirname, "src/shared"),
      },
    },
  },
  renderer: {
    root: "src/renderer",
    build: {
      outDir: resolve(__dirname, "dist/renderer"),
      emptyOutDir: true,
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/renderer/index.html"),
        },
      },
    },
    plugins: [react()],
    resolve: {
      alias: {
        "@renderer": resolve(__dirname, "src/renderer"),
        "@shared": resolve(__dirname, "src/shared"),
      },
    },
  },
});
