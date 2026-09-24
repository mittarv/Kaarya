/**
 * HTTP smoke for HRMS-44 payroll APIs.
 * Usage: TOKEN=... ORG_ID=... pnpm exec tsx scripts/smoke-payroll-api.ts
 */
const base = process.env.API_BASE ?? "http://127.0.0.1:4000";
const token = process.env.TOKEN;
const orgId = process.env.ORG_ID;

if (!token || !orgId) {
  console.error("Set TOKEN and ORG_ID env vars.");
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  "X-Organization-Id": orgId,
  "Content-Type": "application/json",
  Accept: "application/json",
};

type Result = { step: string; ok: boolean; status: number; detail?: string };

const results: Result[] = [];

const call = async (step: string, path: string, init?: RequestInit) => {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...headers, ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  const ok = res.ok;
  const message =
    typeof body === "object" && body && "message" in body
      ? String((body as { message: unknown }).message)
      : text.slice(0, 200);
  results.push({ step, ok, status: res.status, detail: ok ? undefined : message });
  return { res, body, ok };
};

const main = async () => {
  const stamp = Date.now();
  const componentName = `Smoke Basic ${stamp}`;

  await call("GET /workspace", "/api/org/workspace");
  await call("GET /salary-components", "/api/org/payroll/salary-components");
  await call("GET /salary-templates", "/api/org/payroll/salary-templates");
  await call("GET /compensations", "/api/org/payroll/compensations?status=current");
  await call("GET /me/compensation", "/api/org/me/compensation");

  const created = await call("POST /salary-components", "/api/org/payroll/salary-components", {
    method: "POST",
    body: JSON.stringify({
      name: componentName,
      componentType: "earning",
      calculationMethod: "percent_of_ctc",
      defaultPercent: 100,
      taxable: true,
      sortOrder: 1,
    }),
  });

  const componentId =
    created.ok &&
    typeof created.body === "object" &&
    created.body &&
    "data" in created.body &&
    (created.body as { data?: { id?: string } }).data?.id;

  if (componentId) {
    await call(
      "PATCH component inactive",
      `/api/org/payroll/salary-components/${componentId}/status`,
      { method: "PATCH", body: JSON.stringify({ status: "inactive" }) },
    );
    await call(
      "PATCH component active",
      `/api/org/payroll/salary-components/${componentId}/status`,
      { method: "PATCH", body: JSON.stringify({ status: "active" }) },
    );

    const templateName = `Smoke Template ${stamp}`;
    const tpl = await call("POST /salary-templates", "/api/org/payroll/salary-templates", {
      method: "POST",
      body: JSON.stringify({
        name: templateName,
        currency: "INR",
        lines: [
          {
            componentId,
            calculationMethod: "percent_of_ctc",
            percent: 100,
            sortOrder: 1,
          },
        ],
      }),
    });
    const templateId =
      tpl.ok &&
      typeof tpl.body === "object" &&
      tpl.body &&
      "data" in tpl.body &&
      (tpl.body as { data?: { id?: string } }).data?.id;

    if (templateId) {
      await call(
        "POST activate template",
        `/api/org/payroll/salary-templates/${templateId}/activate`,
        {
          method: "POST",
          body: JSON.stringify({ sampleCtc: 100000 }),
        },
      );
      await call(
        "PATCH template inactive",
        `/api/org/payroll/salary-templates/${templateId}/status`,
        { method: "PATCH", body: JSON.stringify({ status: "inactive" }) },
      );
    }
  }

  console.log("\nHRMS-44 payroll API smoke\n");
  for (const row of results) {
    const mark = row.ok ? "PASS" : "FAIL";
    console.log(`${mark}  ${row.status}  ${row.step}${row.detail ? ` — ${row.detail}` : ""}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
