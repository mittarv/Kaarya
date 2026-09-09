import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

const port = Number(process.env.WEB_PORT ?? 3000);
const apiPort = Number(process.env.API_PORT ?? 4000);
const superadminPort = Number(process.env.SUPERADMIN_PORT ?? 3001);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: true,
    port,
    strictPort: true,
    allowedHosts: [".ngrok-free.app", ".ngrok.io", ".ngrok.app"],
    proxy: {
      "/god": {
        target: `http://127.0.0.1:${superadminPort}`,
        changeOrigin: true,
        // `/god` is a prefix match; do not steal `/god-mode` from the web SPA.
        bypass(req) {
          if (req.url?.startsWith("/god-mode")) return req.url;
        },
      },
      "/api": { target: `http://localhost:${apiPort}`, changeOrigin: true },
      "/uploads": { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },
});
