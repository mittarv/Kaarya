import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const port = Number(process.env.ADMIN_PORT ?? 3001);
const apiPort = Number(process.env.API_PORT ?? 4000);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port,
    // Without this Vite silently moves to the next free port, which breaks the
    // proxy target and the API's CORS origin list.
    strictPort: true,
    proxy: {
      "/api": { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },
});
