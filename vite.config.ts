/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Tauri expects a fixed port in dev and relative asset paths in build.
  clearScreen: false,
  base: "./",
  server: {
    port: 5199,
    strictPort: true,
    watch: {
      // Never watch Rust build output - DLLs there can be locked by
      // cargo/Tauri (EBUSY on Windows). Only frontend sources matter.
      ignored: [
        "**/src-tauri/**",
        "**/target/**",
        "**/.git/**",
        "**/node_modules/**",
        "**/test-fixtures/**",
        "**/dist/**",
      ],
    },
  },
  build: {
    target: "es2021",
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    globals: true,
    css: false,
  },
});
