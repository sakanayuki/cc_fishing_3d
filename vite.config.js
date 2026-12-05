import { defineConfig } from "vite";

// base "./" makes every URL relative, so the build works at
// https://<user>.github.io/<repo>/ without knowing the repository name.
export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
  },
});
