import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const port = Number(process.env.WEB_PORT ?? 3000);
const apiPort = Number(process.env.API_PORT ?? 4000);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port,
    // Without this Vite silently moves to the next free port, which here means
    // taking the admin app's port and breaking the proxy and CORS origins.
    strictPort: true,
    // Proxying in development keeps the browser same-origin, so cookies work
    // with no CORS configuration.
    proxy: {
      "/api": { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },
});
