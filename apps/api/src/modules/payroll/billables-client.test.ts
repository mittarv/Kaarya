import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BillablesClient, createBillablesGrant } from "./billables-client.js";

beforeEach(() => vi.stubEnv("BILLABLES_API_ORIGIN", "https://billables.example.test"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("links an entity, verifies it, reads a deletion and revokes the same credential", async () => {
  const entity = randomUUID();
  const organization = { id: randomUUID(), org_name: "Fixture" };
  const credentials = { clientId: randomUUID(), apiKey: "a".repeat(43) };
  const permissions = ["reimbursements.read"];
  const authorizationUrl = "https://example.org/consent#link=fixture";
  const position = "9007199254740993";
  const changes = [{ id: randomUUID(), deleted: true, updatedAt: new Date().toISOString() }];
  const http = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ authorizationUrl }))
    .mockResolvedValueOnce(
      Response.json({ organization, partnerOrganizationId: entity, credentials, permissions }),
    )
    .mockResolvedValueOnce(Response.json({ organization, partnerOrgId: entity, permissions }))
    .mockResolvedValueOnce(Response.json({ changes, nextCursor: position, hasMore: false }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", http);
  const client = new BillablesClient("partner-fixture");
  const { state, verifier, challenge } = createBillablesGrant();
  expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  expect(await client.authorize(entity, "Fixture", state, challenge)).toBe(authorizationUrl);
  const linked = await client.exchange(entity, "c".repeat(43), verifier);
  expect(await client.claims(linked.credentials, "0")).toEqual({
    changes,
    nextCursor: position,
    hasMore: false,
  });
  await client.revoke(linked.credentials);
  for (const [, options] of http.mock.calls.slice(2)) {
    expect(options.headers).toMatchObject({
      Authorization: `Bearer ${credentials.apiKey}`,
      "X-Billables-Client-Id": credentials.clientId,
    });
  }
});

it("rejects a Billables organization mismatch", async () => {
  const entity = randomUUID();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        organization: { id: randomUUID(), org_name: "Another company" },
        partnerOrgId: entity,
        permissions: ["reimbursements.read"],
      }),
    ),
  );
  await expect(
    new BillablesClient("partner-fixture").verify(
      { clientId: randomUUID(), apiKey: "a".repeat(43) },
      entity,
      randomUUID(),
    ),
  ).rejects.toThrow("mismatch");
});

it("keeps verifying the connection when a project has a null name", async () => {
  const org = { id: randomUUID(), org_name: "Fixture" };
  const partnerOrgId = randomUUID();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        organization: org,
        partnerOrgId,
        permissions: ["reimbursements.read"],
        projects: [{ id: randomUUID(), name: null, permissions: ["reimbursements.read"] }],
      }),
    ),
  );
  await expect(
    new BillablesClient("").verify(
      { clientId: randomUUID(), apiKey: "a".repeat(43) },
      partnerOrgId,
      org.id,
    ),
  ).resolves.toMatchObject({ organization: org, projects: null });
});

it("files a claim with the verified actor, upload IDs, and stable retry key", async () => {
  const auth = { clientId: randomUUID(), apiKey: "a".repeat(43) };
  const actor = "employee@example.test";
  const uploadId = randomUUID();
  const key = randomUUID();
  const id = randomUUID();
  const response = { id, status: "Pending", internalField: "ignore" };
  const http = vi.fn().mockImplementation(async () => Response.json(response));
  vi.stubGlobal("fetch", http);
  const client = new BillablesClient("partner-fixture");
  const input = { body: { projectId: randomUUID(), uploadIds: [uploadId] }, idempotencyKey: key };
  const schema = z.object({ id: z.uuid(), status: z.string() });
  expect(await client.reimbursements(auth, actor, "claims", schema, input)).toEqual({
    id,
    status: "Pending",
  });
  await client.reimbursements(auth, actor, "claims", schema, input);
  expect(http).toHaveBeenCalledTimes(2);
  for (const [url, options] of http.mock.calls) {
    expect(url).toBe("https://billables.example.test/integrations/reimbursements/claims");
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + auth.apiKey,
        "X-Billables-Client-Id": auth.clientId,
        "X-Billables-User-Email": actor,
        "Idempotency-Key": key,
      },
      body: JSON.stringify(input.body),
    });
  }
});
