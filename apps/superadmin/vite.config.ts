import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import { webAppRedirectUrl } from "./src/lib/dev-web-redirect.js";

const port = Number(process.env.SUPERADMIN_PORT ?? 3001);
const apiPort = Number(process.env.API_PORT ?? 4000);
const apiTarget = process.env.API_TARGET ?? `http://localhost:${apiPort}`;
const webPort = Number(process.env.WEB_PORT ?? 3000);

/** Send org-style paths (e.g. /test-01) to the web app instead of Vite's /superadmin base error. */
const redirectOrgPathsToWeb = (): Plugin => ({
  name: "redirect-org-paths-to-web",
  enforce: "pre",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const raw = req.url || "/";
      const pathname = raw.split("?")[0] || "/";
      if (
        pathname === "/" ||
        pathname.startsWith("/superadmin") ||
        pathname.startsWith("/god") ||
        pathname.startsWith("/api") ||
        pathname.startsWith("/uploads") ||
        pathname.startsWith("/@") ||
        pathname.startsWith("/node_modules") ||
        pathname.startsWith("/src") ||
        pathname.startsWith("/brand") ||
        pathname.includes(".")
      ) {
        // Vite base is `/superadmin/`; bare `/superadmin` must redirect.
        if (pathname === "/" || pathname === "/superadmin") {
          const query = raw.includes("?") ? raw.slice(raw.indexOf("?")) : "";
          res.statusCode = 302;
          res.setHeader("Location", `/superadmin/${query}`);
          res.end();
          return;
        }
        if (pathname === "/god" || pathname.startsWith("/god/")) {
          const rest = pathname.replace(/^\/god/, "") || "/";
          const query = raw.includes("?") ? raw.slice(raw.indexOf("?")) : "";
          res.statusCode = 302;
          res.setHeader("Location", `/superadmin${rest === "/" ? "/" : rest}${query}`);
          res.end();
          return;
        }
        next();
        return;
      }

      const query = raw.includes("?") ? raw.slice(raw.indexOf("?")) : "";
      const forwardedHost = (
        Array.isArray(req.headers["x-forwarded-host"])
          ? req.headers["x-forwarded-host"][0]
          : req.headers["x-forwarded-host"]
      )
        ?.split(",")[0]
        ?.trim();
      const hostHeader = forwardedHost || req.headers.host;
      res.statusCode = 302;
      res.setHeader(
        "Location",
        webAppRedirectUrl({
          hostHeader,
          forwardedProto: Array.isArray(req.headers["x-forwarded-proto"])
            ? req.headers["x-forwarded-proto"][0]
            : req.headers["x-forwarded-proto"],
          webPort,
          pathname,
          query,
        }),
      );
      res.end();
    });
  },
});

export default defineConfig({
  base: "/superadmin/",
  plugins: [redirectOrgPathsToWeb(), react(), tailwindcss()],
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
      "/api": { target: apiTarget, changeOrigin: true, secure: false },
      "/uploads": { target: apiTarget, changeOrigin: true, secure: false },
    },
  },
});
