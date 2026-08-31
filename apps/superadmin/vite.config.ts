import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

const port = Number(process.env.SUPERADMIN_PORT ?? 3001);
const apiPort = Number(process.env.API_PORT ?? 4000);

export default defineConfig({
  base: "/god/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    proxy: {
      "/api": { target: `http://localhost:${apiPort}`, changeOrigin: true },
      "/uploads": { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },
});
