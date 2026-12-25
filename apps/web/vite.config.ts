import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";

const port = Number(process.env.WEB_PORT ?? 3000);
const apiPort = Number(process.env.API_PORT ?? 4000);
const superadminPort = Number(process.env.SUPERADMIN_PORT ?? 3001);

/** Ensure `/superadmin` (no slash) reaches the superadmin base `/superadmin/`. */
const redirectGodBase = (): Plugin => ({
  name: "redirect-superadmin-base",
  enforce: "pre",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const raw = req.url || "/";
      const pathname = raw.split("?")[0] || "/";
      if (pathname === "/superadmin" || pathname === "/god" || pathname === "/god/") {
        const query = raw.includes("?") ? raw.slice(raw.indexOf("?")) : "";
        res.statusCode = 302;
        res.setHeader("Location", `/superadmin/${query}`);
        res.end();
        return;
      }
      if (pathname === "/god-mode" || pathname.startsWith("/god/")) {
        const rest = pathname.replace(/^\/god(-mode)?/, "") || "/";
        const query = raw.includes("?") ? raw.slice(raw.indexOf("?")) : "";
        res.statusCode = 302;
        res.setHeader("Location", `/superadmin${rest === "/" ? "/" : rest}${query}`);
        res.end();
        return;
      }
      next();
    });
  },
});

export default defineConfig({
  plugins: [redirectGodBase(), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: true,
    port,
    strictPort: true,
    allowedHosts: [".ngrok-free.app", ".ngrok-free.dev", ".ngrok.io", ".ngrok.app"],
    proxy: {
      "/superadmin": {
        target: `http://127.0.0.1:${superadminPort}`,
        changeOrigin: false,
        // Without this, live reload sockets go unhandled and crash the dev server.
        ws: true,
      },
      "/god": {
        target: `http://127.0.0.1:${superadminPort}`,
        changeOrigin: false,
        bypass(req) {
          if (req.url?.startsWith("/god-mode")) return req.url;
        },
      },
      "/api": { target: `http://localhost:${apiPort}`, changeOrigin: true },
      "/uploads": { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },
});
