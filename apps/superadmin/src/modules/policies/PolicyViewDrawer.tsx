import { useEffect } from "react";
import Button from "../../ui/Button";
import { IconX, IconFileText, IconArrowUpRight } from "../admin/icons";

export type HandbookVersion = {
  id: string;
  versionLabel: string;
  status: string;
  effectiveOn: string | null;
  requiresAcknowledgement: boolean;
  body: string | null;
  externalUrl: string | null;
  fileName: string | null;
  mimeType?: string | null;
  hasFile: boolean;
  hasLink: boolean;
};

export type HandbookPolicy = {
  id: string;
  title: string;
  category: string;
  status: string;
  currentVersion: HandbookVersion | null;
  versions?: HandbookVersion[];
  attachedEntityCount: number;
  acknowledgement?: {
    required: boolean;
    totalEmployees: number;
    acknowledgedEmployees: number;
    pendingEmployees: number;
    percentage: number;
    assignedEntityCount: number;
  };
};

export type PolicyViewDrawerProps = {
  policy: HandbookPolicy;
  onClose: () => void;
  onPublishNewVersion: () => void;
  onPreviewDocument: (policy: HandbookPolicy, version: HandbookVersion) => void;
};

export default function PolicyViewDrawer({
  policy,
  onClose,
  onPublishNewVersion,
  onPreviewDocument,
}: PolicyViewDrawerProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const currentVersion = policy.currentVersion;
  const isMandatory =
    policy.acknowledgement?.required ?? currentVersion?.requiresAcknowledgement ?? false;
  const ack = policy.acknowledgement ?? {
    required: isMandatory,
    totalEmployees: 0,
    acknowledgedEmployees: 0,
    pendingEmployees: 0,
    percentage: 0,
    assignedEntityCount: policy.attachedEntityCount,
  };

  const assignedCount = ack.assignedEntityCount ?? policy.attachedEntityCount ?? 0;
  const versionLabel = currentVersion?.versionLabel ? `v${currentVersion.versionLabel}` : "v1.0";
  const versionStatus =
    currentVersion?.status === "published" ? "Published" : (currentVersion?.status ?? "Published");

  return (
    <div
      className="policies-drawer-root"
      role="dialog"
      aria-modal="true"
      aria-labelledby="policy-drawer-title"
    >
      <div className="policies-drawer-backdrop" onClick={onClose} aria-hidden />

      <aside className="policies-drawer-panel">
        {/* Drawer Header */}
        <div className="policies-drawer-head">
          <div className="policies-drawer-head-main">
            <div className="policies-drawer-title-block">
              <h2 id="policy-drawer-title" className="policies-drawer-title">
                {policy.title}
              </h2>
              <p className="policies-drawer-subtitle">{policy.category || "General"}</p>
            </div>
            <button
              type="button"
              className="policies-drawer-close"
              onClick={onClose}
              aria-label="Close drawer"
            >
              <IconX width={20} height={20} aria-hidden />
            </button>
          </div>

          {/* Badges Row */}
          <div className="policies-drawer-badges">
            <span className="policies-badge is-published">
              <span className="policies-badge-dot" />
              <span>{versionStatus}</span>
            </span>

            <span className="policies-badge is-version">
              <span className="policies-badge-dot" />
              <span>{versionLabel}</span>
            </span>

            <span className={`policies-badge ${isMandatory ? "is-mandatory" : "is-optional"}`}>
              <span className="policies-badge-dot" />
              <span>{isMandatory ? "Mandatory" : "Optional"}</span>
            </span>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="policies-drawer-body">
          {/* Acknowledgement Card */}
          <div className="policies-card policies-ack-card">
            <div className="policies-ack-header">
              <h3 className="policies-card-title">Acknowledgement</h3>
              <span className="policies-ack-count">
                {ack.acknowledgedEmployees} of {ack.totalEmployees} acknowledged
              </span>
            </div>

            <div className="policies-progress-track">
              <div
                className="policies-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, ack.percentage))}%` }}
              />
            </div>

            <p className="policies-ack-hint">
              {ack.percentage}% acknowledgement across {assignedCount} entit
              {assignedCount === 1 ? "y" : "ies"}
            </p>
          </div>

          {/* Policy details Card */}
          <div className="policies-card policies-details-card">
            <h3 className="policies-card-title">Policy details</h3>
            <dl className="policies-details-list">
              <div className="policies-details-row">
                <dt>Category</dt>
                <dd>{policy.category || "—"}</dd>
              </div>
              <div className="policies-details-row">
                <dt>Version</dt>
                <dd>{versionLabel}</dd>
              </div>
              <div className="policies-details-row">
                <dt>Applicability</dt>
                <dd>{isMandatory ? "Mandatory" : "Optional"}</dd>
              </div>
              <div className="policies-details-row">
                <dt>Assigned To</dt>
                <dd>
                  {assignedCount} entit{assignedCount === 1 ? "y" : "ies"}
                </dd>
              </div>
            </dl>
          </div>

          {/* Document Content / Links */}
          {(currentVersion?.fileName ||
            currentVersion?.hasFile ||
            currentVersion?.externalUrl ||
            currentVersion?.body) && (
            <div className="policies-card policies-content-card">
              <h3 className="policies-card-title">Document & Content</h3>

              {currentVersion?.hasFile || currentVersion?.fileName ? (
                <div className="policies-file-row">
                  <div className="policies-file-info">
                    <IconFileText width={18} height={18} aria-hidden />
                    <span className="policies-file-name">
                      {currentVersion.fileName || "Policy Document"}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => onPreviewDocument(policy, currentVersion)}
                  >
                    Preview / Download
                  </Button>
                </div>
              ) : null}

              {currentVersion?.externalUrl ? (
                <div className="policies-link-row">
                  <a
                    href={currentVersion.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="policies-ext-link"
                  >
                    <span>Open linked document</span>
                    <IconArrowUpRight width={14} height={14} aria-hidden />
                  </a>
                </div>
              ) : null}

              {currentVersion?.body ? (
                <div className="policies-body-preview">
                  <pre>{currentVersion.body}</pre>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="policies-drawer-footer">
          <button type="button" className="policies-btn-cancel" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="policies-btn-publish" onClick={onPublishNewVersion}>
            Publish New Version
          </button>
        </div>
      </aside>
    </div>
  );
}
