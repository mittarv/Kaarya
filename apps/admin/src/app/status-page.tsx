import { apiFetch } from "@hrms/services";
import type { HealthResponse } from "@hrms/types";
import { useQuery } from "@tanstack/react-query";

/**
 * Placeholder landing page for the scaffold. It calls the API so a fresh clone
 * immediately shows whether the whole chain (web, API, MySQL) is wired up.
 * Replaced by the organization dashboard in phase 3.
 */
export function StatusPage() {
  const { data, error, isPending } = useQuery({
    queryKey: ["health", "ready"],
    queryFn: () => apiFetch<HealthResponse>("/health/ready"),
  });

  const apiState = isPending ? "checking…" : error ? "unreachable" : (data?.status ?? "unknown");
  const dbState = isPending ? "checking…" : (data?.database ?? "unreachable");

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 p-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">HRMS Admin</h1>
        <p className="mt-1 text-sm text-slate-500">Instance administration</p>
      </div>

      <dl className="divide-y divide-slate-200 rounded-card border border-slate-200">
        <StatusRow label="Web app" value="running" ok />
        <StatusRow label="API" value={apiState} ok={!error && !isPending} />
        <StatusRow label="Database" value={dbState} ok={dbState === "reachable"} />
      </dl>
    </main>
  );
}

function StatusRow({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between p-4">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd
        className={ok ? "text-sm font-medium text-emerald-600" : "text-sm font-medium text-red-600"}
      >
        {value}
      </dd>
    </div>
  );
}
