import { useEffect, useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { FilingRecord, FilingRequirement, LegalEntity, StatutoryScheme } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

type Pane = "entities" | "schemes" | "filings";

type EntityForm = {
  name: string;
  country: string;
  currency: string;
  status: "active" | "inactive";
};

type SchemeForm = {
  legalEntityId: string;
  name: string;
  schemeType: string;
  employeeRate: string;
  employerRate: string;
  wageCeiling: string;
  minWage: string;
  status: "active" | "inactive";
  versionLabel: string;
  effectiveFrom: string;
};

type FilingForm = {
  schemeId: string;
  frequency: string;
  dueDay: string;
};

const emptyEntity: EntityForm = {
  name: "",
  country: "IN",
  currency: "INR",
  status: "active",
};

const todayIso = () => new Date().toISOString().slice(0, 10);

const emptyScheme = (): SchemeForm => ({
  legalEntityId: "",
  name: "",
  schemeType: "contribution",
  employeeRate: "12",
  employerRate: "12",
  wageCeiling: "",
  minWage: "",
  status: "active",
  versionLabel: "1.0",
  effectiveFrom: todayIso(),
});

const emptyFiling: FilingForm = {
  schemeId: "",
  frequency: "monthly",
  dueDay: "7",
};

const SCHEME_TYPE_OPTIONS = [
  { value: "contribution", label: "Contribution" },
  { value: "threshold_contribution", label: "Threshold contribution" },
  { value: "withholding_tax", label: "Withholding tax" },
  { value: "filing_only", label: "Filing only" },
];

export default function OrgCompliancePage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canEntities = permissions.includes("legal_entity.manage");
  const canSchemes = permissions.includes("statutory_scheme.manage");
  const canRates = permissions.includes("statutory_rate.manage");
  const canFilingReq = permissions.includes("filing_requirement.manage");
  const canFilingTrack = permissions.includes("filing_status.track");

  const panes: Array<{ id: Pane; label: string; visible: boolean }> = [
    { id: "entities", label: "Legal entities", visible: canEntities || canSchemes },
    { id: "schemes", label: "Schemes", visible: canSchemes || canRates || canFilingReq },
    { id: "filings", label: "Filing status", visible: canFilingTrack || canFilingReq },
  ];
  const visiblePanes = panes.filter((row) => row.visible);
  const [pane, setPane] = useState<Pane>(visiblePanes[0]?.id ?? "entities");

  const [entities, setEntities] = useState<LegalEntity[] | null>(null);
  const [schemes, setSchemes] = useState<StatutoryScheme[] | null>(null);
  const [records, setRecords] = useState<FilingRecord[] | null>(null);
  const [requirements, setRequirements] = useState<FilingRequirement[] | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [filingStatus, setFilingStatus] = useState("all");

  const [entityModal, setEntityModal] = useState<"create" | LegalEntity | null>(null);
  const [entityForm, setEntityForm] = useState<EntityForm>(emptyEntity);
  const [schemeModal, setSchemeModal] = useState(false);
  const [schemeForm, setSchemeForm] = useState<SchemeForm>(emptyScheme);
  const [versionScheme, setVersionScheme] = useState<StatutoryScheme | null>(null);
  const [versionForm, setVersionForm] = useState({
    versionLabel: "",
    effectiveFrom: todayIso(),
    employeeRate: "",
    employerRate: "",
    wageCeiling: "",
  });
  const [filingModal, setFilingModal] = useState(false);
  const [filingForm, setFilingForm] = useState<FilingForm>(emptyFiling);
  const [saving, setSaving] = useState(false);
  const loadRequestId = useRef(0);

  const loadEntities = async () => {
    const params = new URLSearchParams({ status: statusFilter });
    if (search.trim()) params.set("search", search.trim());
    const res = await api<{ success: true; data: LegalEntity[] }>(
      `/api/org/legal-entities?${params}`,
    );
    setEntities(res.data);
  };

  const loadSchemes = async () => {
    const params = new URLSearchParams({ status: statusFilter });
    if (search.trim()) params.set("search", search.trim());
    const res = await api<{ success: true; data: StatutoryScheme[] }>(
      `/api/org/statutory-schemes?${params}`,
    );
    setSchemes(res.data);
  };

  const loadFilings = async () => {
    if (canFilingTrack) {
      const params = new URLSearchParams();
      if (filingStatus !== "all") params.set("status", filingStatus);
      const res = await api<{ success: true; data: FilingRecord[] }>(
        `/api/org/filings/records?${params}`,
      );
      setRecords(res.data);
    }
    if (canFilingReq) {
      const res = await api<{ success: true; data: FilingRequirement[] }>(
        "/api/org/filings/requirements",
      );
      setRequirements(res.data);
    }
  };

  const load = async () => {
    const requestId = ++loadRequestId.current;
    try {
      if (pane === "entities") await loadEntities();
      if (pane === "schemes") await loadSchemes();
      if (pane === "filings") await loadFilings();
    } catch (err) {
      if (requestId !== loadRequestId.current) return;
      showError(err instanceof ApiError ? err.message : "Could not load compliance data.");
      if (pane === "entities") setEntities([]);
      if (pane === "schemes") setSchemes([]);
      if (pane === "filings") {
        setRecords([]);
        setRequirements([]);
      }
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, statusFilter, filingStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (pane === "entities" || pane === "schemes") void load();
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const saveEntity = async () => {
    setSaving(true);
    try {
      if (entityModal === "create") {
        await api("/api/org/legal-entities", {
          method: "POST",
          body: JSON.stringify(entityForm),
        });
        showSuccess("Legal entity created.");
      } else if (entityModal) {
        await api(`/api/org/legal-entities/${entityModal.id}`, {
          method: "PATCH",
          body: JSON.stringify(entityForm),
        });
        showSuccess("Legal entity updated.");
      }
      setEntityModal(null);
      await loadEntities();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save legal entity.");
    } finally {
      setSaving(false);
    }
  };

  const saveScheme = async () => {
    setSaving(true);
    try {
      const calculationRule = {
        employeeRate: schemeForm.employeeRate ? Number(schemeForm.employeeRate) : null,
        employerRate: schemeForm.employerRate ? Number(schemeForm.employerRate) : null,
        wageCeiling: schemeForm.wageCeiling ? Number(schemeForm.wageCeiling) : null,
      };
      const eligibilityRule = {
        minWage: schemeForm.minWage ? Number(schemeForm.minWage) : null,
      };
      await api("/api/org/statutory-schemes", {
        method: "POST",
        body: JSON.stringify({
          legalEntityId: schemeForm.legalEntityId,
          name: schemeForm.name,
          schemeType: schemeForm.schemeType,
          calculationRule,
          eligibilityRule,
          status: schemeForm.status,
          version:
            schemeForm.schemeType === "filing_only"
              ? undefined
              : {
                  versionLabel: schemeForm.versionLabel,
                  effectiveFrom: schemeForm.effectiveFrom,
                  calculationConfig: calculationRule,
                },
        }),
      });
      showSuccess("Statutory scheme created.");
      setSchemeModal(false);
      setSchemeForm(emptyScheme());
      await loadSchemes();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save scheme.");
    } finally {
      setSaving(false);
    }
  };

  const saveVersion = async () => {
    if (!versionScheme) return;
    setSaving(true);
    try {
      await api(`/api/org/statutory-schemes/${versionScheme.id}/versions`, {
        method: "POST",
        body: JSON.stringify({
          versionLabel: versionForm.versionLabel,
          effectiveFrom: versionForm.effectiveFrom,
          calculationConfig: {
            employeeRate: versionForm.employeeRate ? Number(versionForm.employeeRate) : null,
            employerRate: versionForm.employerRate ? Number(versionForm.employerRate) : null,
            wageCeiling: versionForm.wageCeiling ? Number(versionForm.wageCeiling) : null,
          },
        }),
      });
      showSuccess("Scheme version created.");
      setVersionScheme(null);
      await loadSchemes();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not create version.");
    } finally {
      setSaving(false);
    }
  };

  const saveFilingReq = async () => {
    setSaving(true);
    try {
      await api("/api/org/filings/requirements", {
        method: "POST",
        body: JSON.stringify(filingForm),
      });
      showSuccess("Filing requirement created.");
      setFilingModal(false);
      setFilingForm(emptyFiling);
      await loadFilings();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save filing requirement.");
    } finally {
      setSaving(false);
    }
  };

  const markFiled = async (row: FilingRecord) => {
    try {
      await api(`/api/org/filings/records/${row.id}/mark-filed`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Filing marked as filed.");
      await loadFilings();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not update filing.");
    }
  };

  if (!visiblePanes.length) {
    return <p className="muted">You do not have permission to view compliance settings.</p>;
  }

  return (
    <div className="stack-lg">
      <div className="page-header-row">
        <div>
          <h1>Compliance &amp; Statutory</h1>
          <p className="muted">
            Configure legal entities, statutory schemes, rates, and filing status.
          </p>
        </div>
      </div>

      <div className="structure-tabs" role="tablist">
        {visiblePanes.map((row) => (
          <button
            key={row.id}
            type="button"
            role="tab"
            className={pane === row.id ? "is-active" : undefined}
            aria-selected={pane === row.id}
            onClick={() => setPane(row.id)}
          >
            {row.label}
          </button>
        ))}
      </div>

      {pane !== "filings" ? (
        <div className="toolbar-row">
          <label className="search-field">
            <Search size={16} aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search…"
            />
          </label>
          <Select
            value={statusFilter}
            onChange={(next) => setStatusFilter(next as typeof statusFilter)}
            options={[
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
              { value: "all", label: "All" },
            ]}
          />
          {pane === "entities" && canEntities ? (
            <Button
              type="button"
              onClick={() => {
                setEntityForm(emptyEntity);
                setEntityModal("create");
              }}
            >
              <Plus size={16} /> Add legal entity
            </Button>
          ) : null}
          {pane === "schemes" && canSchemes ? (
            <Button
              type="button"
              onClick={() => {
                setSchemeForm(emptyScheme());
                setSchemeModal(true);
                void loadEntities().catch(() => undefined);
              }}
            >
              <Plus size={16} /> Add scheme
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="toolbar-row">
          <Select
            value={filingStatus}
            onChange={setFilingStatus}
            options={[
              { value: "all", label: "All statuses" },
              { value: "pending", label: "Pending" },
              { value: "overdue", label: "Overdue" },
              { value: "filed", label: "Filed" },
              { value: "revised", label: "Revised" },
            ]}
          />
          {canFilingReq ? (
            <Button
              type="button"
              onClick={() => {
                setFilingForm(emptyFiling);
                setFilingModal(true);
                void loadSchemes().catch(() => undefined);
              }}
            >
              <Plus size={16} /> Add filing requirement
            </Button>
          ) : null}
        </div>
      )}

      {pane === "entities" ? (
        entities === null ? (
          <LoadingMark label="Loading legal entities…" />
        ) : entities.length === 0 ? (
          <p className="muted">No legal entities yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Country</th>
                  <th>Currency</th>
                  <th>Status</th>
                  <th>Schemes</th>
                  {canEntities ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {entities.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.country}</td>
                    <td>{row.currency}</td>
                    <td>{row.status}</td>
                    <td>{row.schemeCount ?? "—"}</td>
                    {canEntities ? (
                      <td>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setEntityForm({
                              name: row.name,
                              country: row.country,
                              currency: row.currency,
                              status: row.status as "active" | "inactive",
                            });
                            setEntityModal(row);
                          }}
                        >
                          Edit
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {pane === "schemes" ? (
        schemes === null ? (
          <LoadingMark label="Loading schemes…" />
        ) : schemes.length === 0 ? (
          <p className="muted">No statutory schemes yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Legal entity</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Versions</th>
                  {canRates ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {schemes.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.legalEntity?.name ?? "—"}</td>
                    <td>{row.schemeType}</td>
                    <td>{row.status}</td>
                    <td>{row.versions?.length ?? 0}</td>
                    {canRates ? (
                      <td>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            const latest = row.versions?.[0];
                            const cfg = latest?.calculationConfig ?? row.calculationRule;
                            setVersionScheme(row);
                            setVersionForm({
                              versionLabel: "",
                              effectiveFrom: todayIso(),
                              employeeRate: String(cfg?.employeeRate ?? ""),
                              employerRate: String(cfg?.employerRate ?? ""),
                              wageCeiling: String(cfg?.wageCeiling ?? ""),
                            });
                          }}
                        >
                          Add version
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {pane === "filings" ? (
        <>
          {canFilingReq && requirements && requirements.length > 0 ? (
            <div className="stack">
              <h2>Filing requirements</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Scheme</th>
                      <th>Frequency</th>
                      <th>Due day</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requirements.map((row) => (
                      <tr key={row.id}>
                        <td>{row.scheme?.name ?? row.schemeId}</td>
                        <td>{row.frequency}</td>
                        <td>{row.dueDay}</td>
                        <td>{row.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          {canFilingTrack ? (
            records === null ? (
              <LoadingMark label="Loading filings…" />
            ) : records.length === 0 ? (
              <p className="muted">
                No filing records yet. Add a filing requirement to generate periods.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Entity</th>
                      <th>Scheme</th>
                      <th>Period</th>
                      <th>Due</th>
                      <th>Status</th>
                      <th>Filed by</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((row) => (
                      <tr key={row.id}>
                        <td>{row.legalEntityName ?? "—"}</td>
                        <td>{row.schemeName ?? "—"}</td>
                        <td>
                          {row.periodStart} → {row.periodEnd}
                        </td>
                        <td>{row.dueDate}</td>
                        <td>{row.status}</td>
                        <td>{row.filedBy?.name ?? "—"}</td>
                        <td>
                          {row.status === "pending" || row.status === "overdue" ? (
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => void markFiled(row)}
                            >
                              Mark filed
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
        </>
      ) : null}

      {entityModal ? (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-panel" role="dialog" aria-modal>
            <div className="modal-header">
              <h2>{entityModal === "create" ? "Add legal entity" : "Edit legal entity"}</h2>
              <button type="button" className="icon-btn" onClick={() => setEntityModal(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="stack form-stack">
              <label>
                <FieldLabel>Name</FieldLabel>
                <input
                  value={entityForm.name}
                  onChange={(e) => setEntityForm((f) => ({ ...f, name: e.target.value }))}
                />
              </label>
              <div className="grid-2">
                <label>
                  <FieldLabel>Country (ISO)</FieldLabel>
                  <input
                    value={entityForm.country}
                    maxLength={2}
                    onChange={(e) =>
                      setEntityForm((f) => ({ ...f, country: e.target.value.toUpperCase() }))
                    }
                  />
                </label>
                <label>
                  <FieldLabel>Currency (ISO)</FieldLabel>
                  <input
                    value={entityForm.currency}
                    maxLength={3}
                    onChange={(e) =>
                      setEntityForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))
                    }
                  />
                </label>
              </div>
              <label>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={entityForm.status}
                  onChange={(next) =>
                    setEntityForm((f) => ({ ...f, status: next as "active" | "inactive" }))
                  }
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                />
              </label>
            </div>
            <div className="modal-actions">
              <Button type="button" variant="ghost" onClick={() => setEntityModal(null)}>
                Cancel
              </Button>
              <Button type="button" disabled={saving} onClick={() => void saveEntity()}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {schemeModal ? (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-panel" role="dialog" aria-modal>
            <div className="modal-header">
              <h2>Add statutory scheme</h2>
              <button type="button" className="icon-btn" onClick={() => setSchemeModal(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="stack form-stack">
              <label>
                <FieldLabel>Legal entity</FieldLabel>
                <Select
                  value={schemeForm.legalEntityId}
                  onChange={(next) => setSchemeForm((f) => ({ ...f, legalEntityId: next }))}
                  placeholder="Select entity"
                  options={(entities || []).map((row) => ({ value: row.id, label: row.name }))}
                />
              </label>
              <label>
                <FieldLabel>Name</FieldLabel>
                <input
                  value={schemeForm.name}
                  onChange={(e) => setSchemeForm((f) => ({ ...f, name: e.target.value }))}
                />
              </label>
              <label>
                <FieldLabel>Scheme type</FieldLabel>
                <Select
                  value={schemeForm.schemeType}
                  onChange={(next) => setSchemeForm((f) => ({ ...f, schemeType: next }))}
                  options={SCHEME_TYPE_OPTIONS}
                />
              </label>
              {schemeForm.schemeType !== "filing_only" ? (
                <>
                  <div className="grid-2">
                    <label>
                      <FieldLabel>Employee rate %</FieldLabel>
                      <input
                        value={schemeForm.employeeRate}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, employeeRate: e.target.value }))
                        }
                      />
                    </label>
                    <label>
                      <FieldLabel>Employer rate %</FieldLabel>
                      <input
                        value={schemeForm.employerRate}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, employerRate: e.target.value }))
                        }
                      />
                    </label>
                  </div>
                  <div className="grid-2">
                    <label>
                      <FieldLabel>Wage ceiling</FieldLabel>
                      <input
                        value={schemeForm.wageCeiling}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, wageCeiling: e.target.value }))
                        }
                      />
                    </label>
                    <label>
                      <FieldLabel>Min wage (eligibility)</FieldLabel>
                      <input
                        value={schemeForm.minWage}
                        onChange={(e) => setSchemeForm((f) => ({ ...f, minWage: e.target.value }))}
                      />
                    </label>
                  </div>
                  <div className="grid-2">
                    <label>
                      <FieldLabel>Version label</FieldLabel>
                      <input
                        value={schemeForm.versionLabel}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, versionLabel: e.target.value }))
                        }
                      />
                    </label>
                    <label>
                      <FieldLabel>Effective from</FieldLabel>
                      <input
                        type="date"
                        value={schemeForm.effectiveFrom}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, effectiveFrom: e.target.value }))
                        }
                      />
                    </label>
                  </div>
                </>
              ) : null}
            </div>
            <div className="modal-actions">
              <Button type="button" variant="ghost" onClick={() => setSchemeModal(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={saving} onClick={() => void saveScheme()}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {versionScheme ? (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-panel" role="dialog" aria-modal>
            <div className="modal-header">
              <h2>New rate version — {versionScheme.name}</h2>
              <button type="button" className="icon-btn" onClick={() => setVersionScheme(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="stack form-stack">
              <label>
                <FieldLabel>Version label</FieldLabel>
                <input
                  value={versionForm.versionLabel}
                  onChange={(e) => setVersionForm((f) => ({ ...f, versionLabel: e.target.value }))}
                />
              </label>
              <label>
                <FieldLabel>Effective from</FieldLabel>
                <input
                  type="date"
                  value={versionForm.effectiveFrom}
                  onChange={(e) => setVersionForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
                />
              </label>
              <div className="grid-2">
                <label>
                  <FieldLabel>Employee rate %</FieldLabel>
                  <input
                    value={versionForm.employeeRate}
                    onChange={(e) =>
                      setVersionForm((f) => ({ ...f, employeeRate: e.target.value }))
                    }
                  />
                </label>
                <label>
                  <FieldLabel>Employer rate %</FieldLabel>
                  <input
                    value={versionForm.employerRate}
                    onChange={(e) =>
                      setVersionForm((f) => ({ ...f, employerRate: e.target.value }))
                    }
                  />
                </label>
              </div>
            </div>
            <div className="modal-actions">
              <Button type="button" variant="ghost" onClick={() => setVersionScheme(null)}>
                Cancel
              </Button>
              <Button type="button" disabled={saving} onClick={() => void saveVersion()}>
                {saving ? "Saving…" : "Create version"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {filingModal ? (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-panel" role="dialog" aria-modal>
            <div className="modal-header">
              <h2>Add filing requirement</h2>
              <button type="button" className="icon-btn" onClick={() => setFilingModal(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="stack form-stack">
              <label>
                <FieldLabel>Scheme</FieldLabel>
                <Select
                  value={filingForm.schemeId}
                  onChange={(next) => setFilingForm((f) => ({ ...f, schemeId: next }))}
                  placeholder="Select scheme"
                  options={(schemes || []).map((row) => ({ value: row.id, label: row.name }))}
                />
              </label>
              <div className="grid-2">
                <label>
                  <FieldLabel>Frequency</FieldLabel>
                  <Select
                    value={filingForm.frequency}
                    onChange={(next) => setFilingForm((f) => ({ ...f, frequency: next }))}
                    options={[
                      { value: "monthly", label: "Monthly" },
                      { value: "quarterly", label: "Quarterly" },
                      { value: "annual", label: "Annual" },
                    ]}
                  />
                </label>
                <label>
                  <FieldLabel>Due day (1–28 or last)</FieldLabel>
                  <input
                    value={filingForm.dueDay}
                    onChange={(e) => setFilingForm((f) => ({ ...f, dueDay: e.target.value }))}
                  />
                </label>
              </div>
            </div>
            <div className="modal-actions">
              <Button type="button" variant="ghost" onClick={() => setFilingModal(false)}>
                Cancel
              </Button>
              <Button type="button" disabled={saving} onClick={() => void saveFilingReq()}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
