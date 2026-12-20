import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src/web", import.meta.url)) },
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    // The server checks that a change comes from the page's own origin, so the proxy keeps the browser's Host.
    proxy: { "/api/": { target: `http://127.0.0.1:${process.env.PORT ?? 3001}`, changeOrigin: false } },
  },
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
  },
});
