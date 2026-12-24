import { useEffect, useState } from "react";
import billablesLogo from "../../assets/billables.jpg";
import { api, ApiError } from "../../lib/api";
import { MAX_TABLE_PAGE_SIZE, slicePage } from "../../lib/pagination-utils";
import TablePagination from "../../ui/TablePagination";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

export type ReimbursementSetup = {
  source: "in_house" | "external";
  provider: string;
  apiUrl: string;
  apiToken: string;
};

export async function beginBillablesConsent(entityId: string) {
  const { action, fields } = await api<{ action: string; fields: Record<string, string> }>(
    `/api/platform/billables/${entityId}/connect`,
    { method: "POST" },
  );
  const form = document.createElement("form");
  form.method = "POST";
  form.action = action;
  for (const [name, value] of Object.entries(fields)) {
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = name;
    field.value = value;
    form.append(field);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}

type Props = {
  connectAfterCreate?: boolean;
  onConnectAfterCreateChange?: (selected: boolean) => void;
  entityId?: string;
  connected?: boolean;
  onDisconnected?: () => void;
  value: ReimbursementSetup;
  onChange: (value: ReimbursementSetup) => void;
  onClose: () => void;
  /** Shown when external is selected — open-source provider contract. */
  formatDocsHref?: string;
};

const isValidHttpsUrl = (raw: string) => {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
};

export default function ReimbursementSetupModal({
  entityId,
  connectAfterCreate = false,
  onConnectAfterCreateChange,
  connected = false,
  onDisconnected,
  value: initialValue,
  onChange,
  onClose,
  formatDocsHref = "https://github.com/mittarv/hrms/blob/dev/docs/integrations/external-reimbursements.md",
}: Props) {
  const [value, setValue] = useState(initialValue);
  const [provider, setProvider] = useState(
    connected || connectAfterCreate ? "billables" : value.source,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [canReset, setCanReset] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [projects, setProjects] = useState<{ id: string; name?: string }[] | null>();
  const [projectError, setProjectError] = useState<"retry" | "reconnect" | null>(null);
  const [projectRefresh, setProjectRefresh] = useState(0);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectPage, setProjectPage] = useState(1);
  const projectQuery = projectSearch.trim().toLowerCase();
  const projectResults = slicePage(
    (projects ?? []).filter((project) =>
      (project.name || project.id).toLowerCase().includes(projectQuery),
    ),
    projectPage,
    MAX_TABLE_PAGE_SIZE,
  );

  useEffect(() => {
    if (!connected || !entityId || provider !== "billables") return;
    let active = true;
    setProjects(undefined);
    setProjectError(null);
    void api<{ projects: { id: string; name?: string }[] | null }>(
      `/api/platform/billables/${encodeURIComponent(entityId)}/projects`,
    ).then(
      (result) => {
        if (active) setProjects(result.projects);
      },
      (error: unknown) => {
        if (active)
          setProjectError(
            error instanceof ApiError && error.code === "billables_projects_reconnect"
              ? "reconnect"
              : "retry",
          );
      },
    );
    return () => {
      active = false;
    };
  }, [connected, entityId, provider, projectRefresh]);

  async function connect(reset = false) {
    if (!entityId || busy) return;
    setBusy(true);
    setError("");
    try {
      const path = `/api/platform/billables/${entityId}`;
      if (connected) {
        await api(path + "/disconnect", {
          method: "POST",
          ...(reset ? { body: JSON.stringify({ confirmLocalReset: true }) } : {}),
        });
        onDisconnected?.();
        onClose();
      } else {
        await beginBillablesConsent(entityId);
      }
    } catch (err) {
      const needsReset = err instanceof ApiError && err.code === "billables_local_reset_required";
      setCanReset(needsReset || reset);
      if (!reset) setConfirmReset(false);
      setError(err instanceof Error ? err.message : "Could not update Billables.");
    } finally {
      setBusy(false);
    }
  }
  const [attempted, setAttempted] = useState(false);
  const update = (patch: Partial<ReimbursementSetup>) => setValue({ ...value, ...patch });

  const externalInvalid =
    value.source === "external" &&
    (!value.provider.trim() || !isValidHttpsUrl(value.apiUrl.trim()));

  const finish = () => {
    setAttempted(true);
    if (provider === "external" && externalInvalid) return;
    onConnectAfterCreateChange?.(provider === "billables");
    if (provider !== "billables") onChange(value);
    onClose();
  };

  return (
    <AdminModal
      title="Set up Reimbursements"
      subtitle="Choose where this entity will manage and receive employee reimbursement claims."
      onClose={onClose}
      size="md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className="admin-btn-primary"
            disabled={busy || (provider === "billables" && !connected && Boolean(entityId))}
            onClick={finish}
          >
            Done
          </Button>
        </>
      }
    >
      <div
        className="reimbursement-setup-options"
        role="radiogroup"
        aria-label="Reimbursement source"
      >
        <button
          type="button"
          role="radio"
          disabled={connected || busy}
          aria-checked={provider === "in_house"}
          className={`reimbursement-setup-option${provider === "in_house" ? " is-selected" : ""}`}
          onClick={() => {
            setProvider("in_house");
            update({ source: "in_house" });
          }}
        >
          <span className="reimbursement-setup-option-title">Default</span>
          <span className="reimbursement-setup-option-copy">
            Employees submit claims in Kaarya; your team reviews them here.
          </span>
        </button>
        <button
          type="button"
          role="radio"
          disabled={busy}
          aria-checked={provider === "billables"}
          className={`reimbursement-setup-option${provider === "billables" ? " is-selected" : ""}`}
          onClick={() => setProvider("billables")}
        >
          <img src={billablesLogo} alt="" width="36" height="36" />
          <span className="reimbursement-setup-option-title">Billables</span>
          <span className="reimbursement-setup-option-copy">
            File in Billables and view claims in Kaarya.
          </span>
        </button>
        {value.source === "external" && (
          <button
            type="button"
            role="radio"
            aria-checked={provider === "external"}
            className={`reimbursement-setup-option${provider === "external" ? " is-selected" : ""}`}
            onClick={() => setProvider("external")}
          >
            <span className="reimbursement-setup-option-title">External provider</span>
            <span className="reimbursement-setup-option-copy">
              Claims come from your provider; employees view synced claims in Kaarya (read-only).
            </span>
          </button>
        )}
      </div>

      {provider === "billables" ? (
        <div className="reimbursement-setup-fields">
          <p>
            {connected
              ? "Billables is connected. Disconnect to return to Default and remove synced copies from Kaarya."
              : entityId
                ? "Connecting enables reimbursements for this entity."
                : "After you create this entity, Kaarya will open Billables for authorization."}
          </p>
          {connected && (
            <section aria-label="Connected Billables projects">
              <h3>Connected projects</h3>
              {projectError ? (
                <div role="alert">
                  <p>
                    {projectError === "reconnect"
                      ? "Billables rejected this connection. Disconnect and reconnect Billables to restore access."
                      : "Couldn’t load connected projects from Billables."}
                  </p>
                  {projectError === "retry" && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setProjectRefresh((value) => value + 1)}
                    >
                      Retry
                    </Button>
                  )}
                </div>
              ) : projects === undefined ? (
                <p role="status">Loading connected projects…</p>
              ) : projects === null ? (
                <p>Billables did not report a project list for this connection.</p>
              ) : projects.length ? (
                <>
                  <label className="admin-field">
                    <span>Search connected projects</span>
                    <input
                      type="search"
                      value={projectSearch}
                      onChange={(event) => {
                        setProjectSearch(event.target.value);
                        setProjectPage(1);
                      }}
                    />
                  </label>
                  {projectResults.items.length ? (
                    <ul className="billables-connected-projects">
                      {projectResults.items.map((project) => (
                        <li key={project.id}>{project.name || project.id}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>No connected projects match your search.</p>
                  )}
                  <TablePagination
                    page={projectResults.bounds.safePage}
                    pageSize={MAX_TABLE_PAGE_SIZE}
                    totalItems={projectResults.bounds.totalCount}
                    onPageChange={setProjectPage}
                    itemLabel="projects"
                  />
                </>
              ) : (
                <p>No projects have reimbursement access.</p>
              )}
            </section>
          )}
          {!connected && (
            <p>
              Before connecting, make sure you have a Billables account and access to a Billables
              organization with at least one project.
            </p>
          )}
          {entityId && (
            <Button type="button" disabled={busy} onClick={() => void connect()}>
              {connected ? "Disconnect" : "Connect"}
            </Button>
          )}
          {error && (
            <div className="billables-connection-alert" role="alert">
              <strong>
                {connected ? "Couldn’t disconnect Billables" : "Couldn’t connect to Billables"}
              </strong>
              <p>{error}</p>
              {canReset && (
                <>
                  <p>
                    Resetting removes this entity’s synced copies from Kaarya. If access is still
                    active in Billables, remove it there before reconnecting.
                  </p>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={confirmReset}
                      onChange={(event) => setConfirmReset(event.target.checked)}
                    />
                    I want to reset this connection in Kaarya.
                  </label>
                  <Button
                    type="button"
                    disabled={busy || !confirmReset}
                    onClick={() => void connect(true)}
                  >
                    Reset connection
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      ) : provider === "external" ? (
        <div className="reimbursement-setup-fields">
          <label
            className={`admin-field${attempted && !value.provider.trim() ? " is-invalid" : ""}`}
          >
            <span>Provider name</span>
            <input
              value={value.provider}
              onChange={(event) => update({ provider: event.target.value })}
              placeholder="e.g. Acme Expenses"
              autoComplete="off"
            />
            {attempted && !value.provider.trim() ? (
              <small className="field-error">Provider name is required.</small>
            ) : null}
          </label>
          <label
            className={`admin-field${attempted && !isValidHttpsUrl(value.apiUrl.trim()) ? " is-invalid" : ""}`}
          >
            <span>Claims API URL</span>
            <input
              type="url"
              value={value.apiUrl}
              onChange={(event) => update({ apiUrl: event.target.value })}
              placeholder="https://provider.example/api/claims"
              autoComplete="off"
            />
            {attempted && !isValidHttpsUrl(value.apiUrl.trim()) ? (
              <small className="field-error">Enter a valid HTTPS URL without credentials.</small>
            ) : null}
          </label>
          <label className="admin-field">
            <span>
              Bearer token <span className="reimbursement-setup-optional">Optional</span>
            </span>
            <input
              type="password"
              autoComplete="new-password"
              value={value.apiToken}
              onChange={(event) => update({ apiToken: event.target.value })}
            />
          </label>
          <p className="reimbursement-setup-help">
            The API must return the documented JSON contract (match employees by{" "}
            <code>employeeEmail</code>). Kaarya encrypts the token at rest.{" "}
            <a href={formatDocsHref} target="_blank" rel="noreferrer">
              Open supported format
            </a>
          </p>
        </div>
      ) : (
        <p className="reimbursement-setup-help">
          Employees will submit claims in Kaarya and your team will review them here.
        </p>
      )}
    </AdminModal>
  );
}
