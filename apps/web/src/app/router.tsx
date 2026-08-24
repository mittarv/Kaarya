import { createBrowserRouter } from "react-router";
import { StatusPage } from "./status-page.js";

/**
 * Organizations are addressed by path (/:orgSlug/...) rather than by subdomain,
 * so a self-hosted install needs one domain and one TLS certificate.
 */
export const router = createBrowserRouter([
  { path: "/", element: <StatusPage /> },
  { path: "/:orgSlug", element: <StatusPage /> },
]);
