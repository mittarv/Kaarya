import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { api } from "../lib/api";
import { formatCompOffDays } from "../lib/comp-off";
import type { CompOffSummary } from "../lib/types";
import CompOffRequestModal from "./CompOffRequestModal";

const formatDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Leave page card: comp-off balance at a glance, with a shortcut to request more. */
export default function CompOffSummaryCard({ canRequest }: { canRequest: boolean }) {
  const [summary, setSummary] = useState<CompOffSummary | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const load = useCallback(() => {
    void api<{ success: true; data: CompOffSummary }>("/api/org/leave/comp-off/summary")
      .then((body) => setSummary(body.data))
      .catch(() => setSummary({ enabled: false }));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="att-card-box">
      <div className="la-comp-off-card-head">
        <h3>Comp off</h3>
      </div>
      {summary?.enabled ? (
        <>
          <p className="la-comp-off-card-value">
            <strong>{formatCompOffDays(summary.available)}</strong> available
          </p>
          <p className="la-comp-off-card-note">
            {Number(summary.pendingRequested) > 0
              ? `${formatCompOffDays(summary.pendingRequested)} waiting for approval. `
              : ""}
            {summary.nextExpiry ? `Next expiry ${formatDay(summary.nextExpiry)}. ` : ""}
            Worked on a weekend or holiday? Request comp off, then apply for{" "}
            {summary.leaveType.name} leave to use it.
          </p>
        </>
      ) : (
        <p className="la-comp-off-card-note">
          Worked on a weekend or holiday? Request comp off and use it as leave once approved.
        </p>
      )}
      {canRequest ? (
        <div className="la-comp-off-card-action">
          <button
            type="button"
            className="la-btn-primary"
            disabled={!summary?.enabled}
            onClick={() => setModalOpen(true)}
          >
            <Plus size={16} strokeWidth={2.4} aria-hidden />
            <span>Request comp off</span>
          </button>
        </div>
      ) : null}
      {summary && !summary.enabled ? (
        <p className="la-comp-off-card-note la-comp-off-card-hint">
          Comp off isn't set up for your organization yet. Ask HR to turn it on for a leave type.
        </p>
      ) : null}
      {summary?.enabled ? (
        <CompOffRequestModal
          open={modalOpen}
          validityDays={summary.leaveType.validityDays}
          leaveTypeName={summary.leaveType.name}
          onClose={() => setModalOpen(false)}
          onSubmitted={load}
        />
      ) : null}
    </div>
  );
}
