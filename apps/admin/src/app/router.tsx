import { createBrowserRouter } from "react-router";
import { StatusPage } from "./status-page.js";

/**
 * God mode is instance-scoped, so there is no organization slug in these paths.
 * Served under /god-mode to match the route the API advertises as the admin URL.
 */
export const router = createBrowserRouter([{ path: "/", element: <StatusPage /> }]);
