import { createHash, randomBytes } from "node:crypto";
import { webOrigin } from "./billables-handoff.js";
import { z } from "zod";

const organization = z.object({ id: z.uuid(), org_name: z.string() });
const credentials = z.object({ clientId: z.uuid(), apiKey: z.string().regex(/^[\w-]{43}$/) });
export const linkedConnection = z.object({
  organization,
  partnerOrganizationId: z.string(),
  permissions: z.array(z.string()),
  credentials,
});
type Credentials = z.infer<typeof credentials>;
const cursor = z
  .string()
  .regex(/^\d{1,19}$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const claim = z.object({
  id: z.uuid(),
  deleted: z.literal(false),
  employeeEmail: z.string().nullable(),
  employeeName: z.string().nullable().optional(),
  title: z.string(),
  description: z.string().nullable(),
  expenseDate: z.iso.date(),
  amount: z.number(),
  currency: z.string(),
  category: z.string().nullable(),
  status: z.string(),
  projectApprovalStatus: z.string().nullable(),
  financeApprovalStatus: z.string().nullable(),
  payoutStatus: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const page = z.object({
  changes: z.array(
    z.discriminatedUnion("deleted", [
      claim,
      z.object({ id: z.uuid(), deleted: z.literal(true), updatedAt: z.string() }),
    ]),
  ),
  nextCursor: cursor,
  hasMore: z.boolean(),
});

export function createBillablesGrant() {
  const verifier = randomBytes(32).toString("base64url");
  return {
    state: randomBytes(32).toString("base64url"),
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
}

export class BillablesHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number = 0,
  ) {
    super(`Billables returned HTTP ${status}.`);
  }
}

export class BillablesClient {
  constructor(private readonly partnerSecret: string) {}

  private async request(
    path: string,
    method: "GET" | "POST",
    auth: string | Credentials,
    body?: object,
    actorHeaders: Record<string, string> = {},
  ) {
    const headers: Record<string, string> = { Accept: "application/json", ...actorHeaders };
    if (typeof auth === "string") {
      headers.Authorization = `Bearer ${auth}`;
    } else {
      headers.Authorization = `Bearer ${auth.apiKey}`;
      headers["X-Billables-Client-Id"] = auth.clientId;
    }
    if (body) headers["Content-Type"] = "application/json";
    const configuredOrigin = process.env.BILLABLES_API_ORIGIN?.trim();
    if (!configuredOrigin) throw new Error("Billables API origin is not configured.");
    const origin = webOrigin(configuredOrigin);
    const response = await fetch(`${origin}/integrations/${path}`, {
      method,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(35000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const retry = response.headers.get("Retry-After") ?? "";
      const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
      throw new BillablesHttpError(
        response.status,
        Number.isFinite(delay) ? Math.max(0, delay) : 0,
      );
    }
    return response;
  }

  async reimbursements<T extends z.ZodType>(
    auth: Credentials,
    email: string,
    path: string,
    result: T,
    input?: { body: object; idempotencyKey?: string },
  ): Promise<z.infer<T>> {
    const response = await this.request(
      "reimbursements/" + path,
      input ? "POST" : "GET",
      auth,
      input?.body,
      {
        "X-Billables-User-Email": email,
        ...(input?.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
      },
    );
    return result.parse(await response.json());
  }

  async authorize(
    organizationId: string,
    organizationName: string,
    state: string,
    codeChallenge: string,
  ) {
    const response = await this.request("authorize", "POST", this.partnerSecret, {
      organizationId,
      organizationName,
      state,
      codeChallenge,
    });
    return z
      .object({ authorizationUrl: z.url({ protocol: /^https$/ }) })
      .parse(await response.json()).authorizationUrl;
  }

  async exchange(organizationId: string, code: string, codeVerifier: string) {
    const response = await this.request("token", "POST", this.partnerSecret, {
      organizationId,
      code,
      codeVerifier,
    });
    const result = linkedConnection
      .extend({ partnerOrganizationId: z.literal(organizationId) })
      .parse(await response.json());
    if (!result.permissions.includes("reimbursements.read"))
      throw new Error("Reimbursement access was not granted.");
    await this.verify(result.credentials, organizationId, result.organization.id);
    return result;
  }

  async verify(auth: Credentials, organizationId: string, billablesOrganizationId: string) {
    const response = await this.request("connection", "GET", auth);
    const connection = z
      .object({
        organization,
        partnerOrgId: z.literal(organizationId),
        permissions: z.array(z.string()),
        scope: z.enum(["organization", "projects"]).optional(),
        projects: z
          .array(
            z.object({
              id: z.uuid(),
              name: z.string().optional(),
              permissions: z.array(z.string()),
            }),
          )
          .nullish()
          .catch(null),
      })
      .parse(await response.json());
    if (
      connection.organization.id !== billablesOrganizationId ||
      !connection.permissions.includes("reimbursements.read")
    ) {
      throw new Error("Billables organization or permission mismatch.");
    }
    return connection;
  }

  async claims(auth: Credentials, position: string, wait: 0 | 20 = 0) {
    const query = new URLSearchParams({ cursor: cursor.parse(position), wait: String(wait) });
    const response = await this.request(`reimbursements/claims?${query}`, "GET", auth);
    return page.parse(await response.json());
  }

  async revoke(auth: Credentials) {
    const response = await this.request("revoke", "POST", auth);
    if (response.status !== 204) throw new Error("Billables did not confirm disconnection.");
  }
}
