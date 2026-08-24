import type { AuthContext } from "../lib/context.js";

declare global {
  namespace Express {
    interface Request {
      /** Populated by the authentication middleware; absent on public routes. */
      auth?: AuthContext;
    }
  }
}
