import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleCheck,
  Info,
} from "lucide-react";
import Button from "./Button";

export type PolicyAckItem = {
  id: string;
  title: string;
  category: string;
  versionLabel: string | null;
  scopeLabel: string;
  body: string | null;
  hasFile: boolean;
  externalUrl: string | null;
  publishedAt: string | null;
  versionId: string;
};

export type PolicyAckActor = {
  name: string;
  role: string;
  entityName: string;
};

const formatDate = (value: string | null | undefined) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

const formatDateTime = (value: string | null | undefined) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};

const metaLine = (item: Pick<PolicyAckItem, "category" | "versionLabel" | "scopeLabel">) => {
  const parts = [item.category];
  if (item.versionLabel) parts.push(`v${item.versionLabel}`);
  if (item.scopeLabel) parts.push(item.scopeLabel);
  return parts.join(" · ");
};

export function PolicyAckReviewView({
  policy,
  queue,
  reviewedCount,
  totalCount,
  acknowledging,
  onBack,
  onAcknowledge,
  onPreviewDownload,
  onOpenLink,
}: {
  policy: PolicyAckItem;
  queue: PolicyAckItem[];
  reviewedCount: number;
  totalCount: number;
  acknowledging: boolean;
  onBack: () => void;
  onAcknowledge: () => void | Promise<void>;
  onPreviewDownload: () => void;
  onOpenLink: () => void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const progress = totalCount > 0 ? Math.min(100, Math.round((reviewedCount / totalCount) * 100)) : 0;
  const published = formatDate(policy.publishedAt);

  return (
    <div className="policy-ack-flow">
      <nav className="policy-ack-breadcrumb" aria-label="Breadcrumb">
        <span>Entity Policies</span>
        <ChevronRight size={14} aria-hidden />
        <span>Policies</span>
        <ChevronRight size={14} aria-hidden />
        <span className="is-current">{policy.title}</span>
      </nav>

      <div className="policy-ack-toolbar">
        <button type="button" className="policy-ack-back" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden />
          Back to policies
        </button>
        <span className="policy-ack-chip is-due">Acknowledgement due</span>
      </div>

      <header className="policy-ack-hero">
        <h1>{policy.title}</h1>
        <p className="policy-ack-meta">
          <span>
            {policy.category}
            {policy.versionLabel ? ` · v${policy.versionLabel}` : ""}
          </span>
          {published ? <span>Published {published}</span> : null}
        </p>
      </header>

      <div className="policy-ack-layout">
        <article className="policy-ack-card policy-ack-document">
          <div className="policy-ack-card-head">
            <h2>Policy document</h2>
            <p>Read the complete policy before confirming acknowledgement.</p>
          </div>

          <div className="policy-ack-body-block">
            {policy.body?.trim() ? (
              <pre className="policy-ack-body-text">{policy.body}</pre>
            ) : (
              <p className="policy-ack-muted">
                {policy.hasFile || policy.externalUrl
                  ? "Open the file or link below to read this policy."
                  : "No body text for the current version."}
              </p>
            )}
          </div>

          <section className="policy-ack-section">
            <h3>Purpose</h3>
            <p>
              This policy provides a clear reference for employees and supports consistent workplace
              practices across the organization.
            </p>
          </section>
          <section className="policy-ack-section">
            <h3>Scope</h3>
            <p>
              This policy applies to employees and teams covered by the organization’s HR policies
              and entity requirements.
            </p>
          </section>
          <section className="policy-ack-section">
            <h3>Employee responsibilities</h3>
            <p>
              Employees are expected to read this policy, follow its requirements, and seek
              clarification when a situation is unclear.
            </p>
          </section>

          <div className="policy-ack-confirm">
            <label className="policy-ack-check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <span>I confirm that I have read and understood this policy</span>
            </label>
            <div className="policy-ack-confirm-actions">
              <div className="policy-ack-confirm-secondary">
                {policy.hasFile ? (
                  <Button type="button" variant="ghost" onClick={onPreviewDownload}>
                    Preview / download
                  </Button>
                ) : null}
                {policy.externalUrl ? (
                  <Button type="button" variant="ghost" onClick={onOpenLink}>
                    Open link
                  </Button>
                ) : null}
              </div>
              <Button
                type="button"
                disabled={!confirmed || acknowledging}
                onClick={() => void onAcknowledge()}
              >
                {acknowledging ? "Recording…" : "Acknowledge policy"}
              </Button>
            </div>
          </div>
        </article>

        <aside className="policy-ack-aside">
          <div className="policy-ack-card policy-ack-progress">
            <div className="policy-ack-card-head">
              <h2>Review progress</h2>
              <p>
                {reviewedCount} of {totalCount} policies reviewed
              </p>
            </div>
            <div
              className="policy-ack-progress-track"
              role="progressbar"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Policy review progress"
            >
              <div className="policy-ack-progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <ul className="policy-ack-queue">
              {queue.map((item) => {
                const isCurrent = item.id === policy.id;
                return (
                  <li key={item.id} className={isCurrent ? "is-current" : undefined}>
                    <span className="policy-ack-queue-label">
                      {isCurrent ? (
                        <CheckCircle2 size={18} aria-hidden />
                      ) : (
                        <Circle size={18} aria-hidden />
                      )}
                      {item.title}
                    </span>
                    <span className="policy-ack-queue-state">{isCurrent ? "Current" : "Next"}</span>
                  </li>
                );
              })}
            </ul>
            <p className="policy-ack-hint">
              You must read the policy before confirming acknowledgement.
            </p>
          </div>

          <div className="policy-ack-audit-note">
            <Info size={16} aria-hidden />
            <span>
              Your acknowledgement will be recorded with your name, role, entity, and timestamp.
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}

export function PolicyAckCompleteView({
  policy,
  acknowledgedAt,
  remaining,
  actor,
  onBack,
  onReviewNext,
}: {
  policy: PolicyAckItem;
  acknowledgedAt: string;
  remaining: PolicyAckItem[];
  actor: PolicyAckActor;
  onBack: () => void;
  onReviewNext: (policyId: string) => void;
}) {
  const recorded = formatDateTime(acknowledgedAt);
  const remainingCount = remaining.length;
  const next = remaining[0] ?? null;

  return (
    <div className="policy-ack-flow">
      <nav className="policy-ack-breadcrumb" aria-label="Breadcrumb">
        <span>Entity Policies</span>
        <ChevronRight size={14} aria-hidden />
        <span>Policies</span>
        <ChevronRight size={14} aria-hidden />
        <span className="is-current">{policy.title}</span>
      </nav>

      <div className="policy-ack-success" role="status">
        <CircleCheck size={20} aria-hidden />
        <div>
          <strong>Policy acknowledged successfully</strong>
          {recorded ? (
            <span>Your acknowledgement was recorded on {recorded}.</span>
          ) : (
            <span>Your acknowledgement was recorded.</span>
          )}
        </div>
      </div>

      <header className="policy-ack-hero">
        <h1>Acknowledgement complete</h1>
        <p className="policy-ack-lede">
          {remainingCount === 0
            ? "You’re all caught up — no policies remain for you to review."
            : remainingCount === 1
              ? "One policy remains for you to review."
              : `${remainingCount} policies remain for you to review.`}
        </p>
      </header>

      <div className="policy-ack-complete-grid">
        <section className="policy-ack-card">
          <div className="policy-ack-card-head">
            <h2>Your policy status</h2>
            <p>Current acknowledgement status for this entity.</p>
          </div>
          <ul className="policy-ack-status-list">
            <li>
              <div>
                <strong>{policy.title}</strong>
                <span className="policy-ack-muted">{metaLine(policy)}</span>
                <span className="policy-ack-chip is-done">Acknowledged</span>
              </div>
              {recorded ? <time className="policy-ack-timestamp">{recorded}</time> : null}
            </li>
            {remaining.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>{item.title}</strong>
                  <span className="policy-ack-muted">{metaLine(item)}</span>
                  <span className="policy-ack-chip is-due">Acknowledgement due</span>
                </div>
                <Button type="button" onClick={() => onReviewNext(item.id)}>
                  Review policy
                </Button>
              </li>
            ))}
          </ul>
        </section>

        <section className="policy-ack-card policy-ack-record">
          <div className="policy-ack-record-head">
            <h2>Acknowledgement record</h2>
            <p>Recorded for this entity</p>
          </div>
          <div className="policy-ack-record-body">
            <div className="policy-ack-record-mark">
              <span className="policy-ack-record-icon" aria-hidden>
                <CircleCheck size={28} />
              </span>
              <strong>Recorded for this entity</strong>
            </div>
            <dl className="policy-ack-record-rows">
              <div>
                <dt>Acknowledged by</dt>
                <dd>{actor.name}</dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{actor.role}</dd>
              </div>
              <div>
                <dt>Entity</dt>
                <dd>{actor.entityName}</dd>
              </div>
              <div>
                <dt>Policy version</dt>
                <dd>{policy.versionLabel ? `v${policy.versionLabel}` : "—"}</dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>
                  {policy.scopeLabel === "Organization" || policy.scopeLabel === "Organisation"
                    ? "Organization policy"
                    : `${policy.scopeLabel} policy`}
                </dd>
              </div>
            </dl>
          </div>
        </section>
      </div>

      <section className="policy-ack-next">
        <div>
          <h2>Keep your policy status up to date</h2>
          <p>
            {next
              ? "Review the remaining policy to stay compliant with organization requirements."
              : "You’re compliant with the policies that currently require acknowledgement."}
          </p>
        </div>
        <div className="policy-ack-next-actions">
          <Button type="button" variant="ghost" onClick={onBack}>
            Back to all policies
          </Button>
          {next ? (
            <Button type="button" onClick={() => onReviewNext(next.id)}>
              Review next policy
            </Button>
          ) : null}
        </div>
      </section>

      <p className="policy-ack-footer-note">
        Policy acknowledgements are retained in the audit history.
      </p>
    </div>
  );
}
