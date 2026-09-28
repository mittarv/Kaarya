import { useEffect, useMemo, useRef, useState } from "react";
import { Building2, ChevronLeft, ChevronRight, Info, Pencil, Plus, Search, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { FilingRecord, FilingRequirement, LegalEntity, StatutoryScheme } from "../lib/types";
import CountrySelect from "../ui/CountrySelect";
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

const statusLabel = (str: string) => str.replace(/_/g, " ");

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

const ITEMS_PER_PAGE = 10;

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
    { id: "filings", label: "Filing Status", visible: canFilingTrack || canFilingReq },
  ];
  const visiblePanes = panes.filter((row) => row.visible);
  const [pane, setPane] = useState<Pane>(visiblePanes[0]?.id ?? "entities");

  const [entities, setEntities] = useState<LegalEntity[] | null>(null);
  const [schemes, setSchemes] = useState<StatutoryScheme[] | null>(null);
  const [records, setRecords] = useState<FilingRecord[] | null>(null);
  const [requirements, setRequirements] = useState<FilingRequirement[] | null>(null);

  // Loading states per pane to prevent premature "no data" flashes
  const [loadingPanes, setLoadingPanes] = useState<{
    entities: boolean;
    schemes: boolean;
    filings: boolean;
  }>({
    entities: true,
    schemes: false,
    filings: false,
  });

  // Search & Filter state
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [schemeTypeFilter, setSchemeTypeFilter] = useState("all");
  const [filingStatus, setFilingStatus] = useState("all");

  // Pagination state
  const [entityPage, setEntityPage] = useState(1);
  const [schemePage, setSchemePage] = useState(1);
  const [filingPage, setFilingPage] = useState(1);

  // Modals state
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
  const [entityOptions, setEntityOptions] = useState<LegalEntity[]>([]);
  const loadRequestId = useRef(0);

  const loadEntityOptions = async () => {
    try {
      const res = await api<{ success: true; data: LegalEntity[] }>(
        "/api/org/legal-entities/options",
      );
      setEntityOptions(res.data);
    } catch {
      // Fallback
    }
  };

  const loadEntities = async () => {
    setLoadingPanes((p) => ({ ...p, entities: true }));
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (search.trim()) params.set("search", search.trim());
      const res = await api<{ success: true; data: LegalEntity[] }>(
        `/api/org/legal-entities?${params}`,
      );
      setEntities(res.data);
    } finally {
      setLoadingPanes((p) => ({ ...p, entities: false }));
    }
  };

  const loadSchemes = async () => {
    setLoadingPanes((p) => ({ ...p, schemes: true }));
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (search.trim()) params.set("search", search.trim());
      const res = await api<{ success: true; data: StatutoryScheme[] }>(
        `/api/org/statutory-schemes?${params}`,
      );
      setSchemes(res.data);
    } finally {
      setLoadingPanes((p) => ({ ...p, schemes: false }));
    }
  };

  const loadFilings = async () => {
    setLoadingPanes((p) => ({ ...p, filings: true }));
    try {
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
    } finally {
      setLoadingPanes((p) => ({ ...p, filings: false }));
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

  // Re-fetch active pane when filter or tab changes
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

  // Filtered and paginated lists
  const filteredEntities = useMemo(() => {
    if (!entities) return [];
    if (!search.trim()) return entities;
    const q = search.trim().toLowerCase();
    return entities.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.country.toLowerCase().includes(q) ||
        e.currency.toLowerCase().includes(q),
    );
  }, [entities, search]);

  const totalEntityPages = Math.max(1, Math.ceil(filteredEntities.length / ITEMS_PER_PAGE));
  const paginatedEntities = useMemo(() => {
    const start = (entityPage - 1) * ITEMS_PER_PAGE;
    return filteredEntities.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredEntities, entityPage]);

  const filteredSchemes = useMemo(() => {
    if (!schemes) return [];
    let list = schemes;
    if (schemeTypeFilter !== "all") {
      list = list.filter((s) => s.schemeType === schemeTypeFilter);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.legalEntity?.name && s.legalEntity.name.toLowerCase().includes(q)) ||
          s.schemeType.toLowerCase().includes(q),
      );
    }
    return list;
  }, [schemes, schemeTypeFilter, search]);

  const totalSchemePages = Math.max(1, Math.ceil(filteredSchemes.length / ITEMS_PER_PAGE));
  const paginatedSchemes = useMemo(() => {
    const start = (schemePage - 1) * ITEMS_PER_PAGE;
    return filteredSchemes.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredSchemes, schemePage]);

  const filteredRecords = useMemo(() => {
    return records || [];
  }, [records]);

  const totalFilingPages = Math.max(1, Math.ceil(filteredRecords.length / ITEMS_PER_PAGE));
  const paginatedRecords = useMemo(() => {
    const start = (filingPage - 1) * ITEMS_PER_PAGE;
    return filteredRecords.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredRecords, filingPage]);

  // Reset pagination on search / filter / pane changes
  useEffect(() => {
    setEntityPage(1);
  }, [search, statusFilter]);

  useEffect(() => {
    setSchemePage(1);
  }, [search, statusFilter, schemeTypeFilter]);

  useEffect(() => {
    setFilingPage(1);
  }, [filingStatus]);

  // Page clamping when filtering or data shrinks
  useEffect(() => {
    if (entityPage > totalEntityPages) setEntityPage(totalEntityPages);
  }, [entityPage, totalEntityPages]);

  useEffect(() => {
    if (schemePage > totalSchemePages) setSchemePage(totalSchemePages);
  }, [schemePage, totalSchemePages]);

  useEffect(() => {
    if (filingPage > totalFilingPages) setFilingPage(totalFilingPages);
  }, [filingPage, totalFilingPages]);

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
    <div className="compl-page">
      <header className="compl-header">
        <h1 className="compl-title">Compliance &amp; Statutory</h1>
        <p className="compl-subtitle">
          Configure legal entities, statutory schemes, rates, and filing status.
        </p>
      </header>

      {/* Segmented Navigation Tabs */}
      <div className="compl-tabs" role="tablist">
        {visiblePanes.map((row) => (
          <button
            key={row.id}
            type="button"
            role="tab"
            className={`compl-tab${pane === row.id ? " is-active" : ""}`}
            aria-selected={pane === row.id}
            onClick={() => setPane(row.id)}
          >
            {row.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Legal Entities */}
      {pane === "entities" && (
        <section className="compl-card">
          <div className="compl-card-head">
            <div className="compl-card-title-group">
              <h2 className="compl-card-title">Legal Entities</h2>
              <p className="compl-card-subtitle">
                Manage legal entities where your organization operates.
              </p>
            </div>
            {canEntities && (
              <button
                type="button"
                className="compl-btn-primary"
                onClick={() => {
                  setEntityForm(emptyEntity);
                  setEntityModal("create");
                }}
              >
                <Plus size={16} /> Add Legal Entity
              </button>
            )}
          </div>

          <div className="compl-toolbar">
            <div className="compl-search-box">
              <Search className="compl-search-icon" size={16} />
              <input
                className="compl-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Legal Entities..."
              />
            </div>

            <div className="compl-filter-unit">
              <span className="compl-filter-label">Status</span>
              <Select
                value={statusFilter}
                onChange={(next) => setStatusFilter(next as typeof statusFilter)}
                options={[
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
                  { value: "all", label: "All" },
                ]}
              />
            </div>
          </div>

          {loadingPanes.entities || entities === null ? (
            <LoadingMark label="Loading legal entities…" />
          ) : filteredEntities.length === 0 ? (
            <div className="compl-empty-state">
              <h3>No legal entities found</h3>
              {search.trim() ? (
                <>
                  <p>No legal entities match your search query &ldquo;{search}&rdquo;.</p>
                  <button
                    type="button"
                    className="compl-btn-outline compl-mt-sm"
                    onClick={() => setSearch("")}
                  >
                    Clear search
                  </button>
                </>
              ) : statusFilter !== "all" ? (
                <>
                  <p>No legal entities with status &ldquo;{statusFilter}&rdquo;.</p>
                  <button
                    type="button"
                    className="compl-btn-outline compl-mt-sm"
                    onClick={() => setStatusFilter("all")}
                  >
                    Show all statuses
                  </button>
                </>
              ) : (
                <p>Add a legal entity to begin configuring statutory compliance rules.</p>
              )}
            </div>
          ) : (
            <>
              <div className="compl-table-wrap">
                <table className="compl-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Country</th>
                      <th>Currency</th>
                      <th>Status</th>
                      <th>Schemes</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedEntities.map((row) => (
                      <tr key={row.id}>
                        <td className="compl-cell-bold">{row.name}</td>
                        <td>{row.country}</td>
                        <td>{row.currency}</td>
                        <td>
                          <span
                            className={`compl-badge ${
                              row.status === "active" ? "is-active" : "is-inactive"
                            }`}
                          >
                            {row.status === "active" ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td>{row.schemeCount ?? "—"}</td>
                        <td>
                          {canEntities ? (
                            <button
                              type="button"
                              className="compl-action-edit"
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
                              <Pencil size={15} /> Edit
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar */}
              <div className="compl-pagination-bar">
                <span>
                  Showing{" "}
                  {filteredEntities.length === 0 ? 0 : (entityPage - 1) * ITEMS_PER_PAGE + 1}
                  {" - "}
                  {Math.min(entityPage * ITEMS_PER_PAGE, filteredEntities.length)} of{" "}
                  {filteredEntities.length} legal entities
                </span>
                <div className="compl-pagination-nav">
                  <button
                    type="button"
                    className="compl-page-btn"
                    disabled={entityPage <= 1}
                    onClick={() => setEntityPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {Array.from({ length: totalEntityPages }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`compl-page-btn${entityPage === p ? " is-active" : ""}`}
                      onClick={() => setEntityPage(p)}
                    >
                      {p}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="compl-page-btn"
                    disabled={entityPage >= totalEntityPages}
                    onClick={() => setEntityPage((p) => Math.min(totalEntityPages, p + 1))}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Tab 2: Schemes */}
      {pane === "schemes" && (
        <section className="compl-card">
          <div className="compl-card-head">
            <div className="compl-card-title-group">
              <h2 className="compl-card-title">Schemes</h2>
              <p className="compl-card-subtitle">
                Manage statutory schemes and their versions for each legal entity.
              </p>
            </div>
            {canSchemes && (
              <button
                type="button"
                className="compl-btn-primary"
                onClick={() => {
                  setSchemeForm(emptyScheme());
                  setSchemeModal(true);
                  void loadEntityOptions().catch(() => undefined);
                }}
              >
                <Plus size={16} /> Add Scheme
              </button>
            )}
          </div>

          <div className="compl-toolbar">
            <div className="compl-search-box">
              <Search className="compl-search-icon" size={16} />
              <input
                className="compl-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Schemes, legal entity, or type.."
              />
            </div>

            <div className="compl-filter-unit">
              <span className="compl-filter-label">Status</span>
              <Select
                value={statusFilter}
                onChange={(next) => setStatusFilter(next as typeof statusFilter)}
                options={[
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
                  { value: "all", label: "All" },
                ]}
              />
            </div>

            {/* Type dropdown with generous width so 'Threshold contribution' fits comfortably */}
            <div className="compl-filter-unit is-wide">
              <span className="compl-filter-label">Type</span>
              <Select
                value={schemeTypeFilter}
                onChange={setSchemeTypeFilter}
                options={[{ value: "all", label: "All" }, ...SCHEME_TYPE_OPTIONS]}
              />
            </div>
          </div>

          {loadingPanes.schemes || schemes === null ? (
            <LoadingMark label="Loading schemes…" />
          ) : filteredSchemes.length === 0 ? (
            <div className="compl-empty-state">
              <h3>No statutory schemes found</h3>
              {schemeTypeFilter !== "all" ? (
                <>
                  <p>
                    No schemes found matching type &ldquo;
                    {SCHEME_TYPE_OPTIONS.find((o) => o.value === schemeTypeFilter)?.label ||
                      schemeTypeFilter}
                    &rdquo;.
                  </p>
                  <button
                    type="button"
                    className="compl-btn-outline compl-mt-sm"
                    onClick={() => setSchemeTypeFilter("all")}
                  >
                    Show all scheme types
                  </button>
                </>
              ) : search.trim() ? (
                <>
                  <p>No schemes match your search query &ldquo;{search}&rdquo;.</p>
                  <button
                    type="button"
                    className="compl-btn-outline compl-mt-sm"
                    onClick={() => setSearch("")}
                  >
                    Clear search
                  </button>
                </>
              ) : (
                <p>Add a scheme to specify employee and employer contribution rules.</p>
              )}
            </div>
          ) : (
            <>
              <div className="compl-table-wrap">
                <table className="compl-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Legal Entity</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Versions</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedSchemes.map((row) => (
                      <tr key={row.id}>
                        <td className="compl-cell-bold">{row.name}</td>
                        <td>{row.legalEntity?.name ?? "—"}</td>
                        <td>
                          {SCHEME_TYPE_OPTIONS.find((o) => o.value === row.schemeType)?.label ??
                            statusLabel(row.schemeType)}
                        </td>
                        <td>
                          <span
                            className={`compl-badge ${
                              row.status === "active" ? "is-active" : "is-inactive"
                            }`}
                          >
                            {row.status === "active" ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td>{row.versions?.length ?? "—"}</td>
                        <td>
                          {canRates ? (
                            <button
                              type="button"
                              className="compl-btn-outline"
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
                              Add Version
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination Bar */}
              <div className="compl-pagination-bar">
                <span>
                  Showing {filteredSchemes.length === 0 ? 0 : (schemePage - 1) * ITEMS_PER_PAGE + 1}
                  {" - "}
                  {Math.min(schemePage * ITEMS_PER_PAGE, filteredSchemes.length)} of{" "}
                  {filteredSchemes.length} schemes
                </span>
                <div className="compl-pagination-nav">
                  <button
                    type="button"
                    className="compl-page-btn"
                    disabled={schemePage <= 1}
                    onClick={() => setSchemePage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {Array.from({ length: totalSchemePages }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`compl-page-btn${schemePage === p ? " is-active" : ""}`}
                      onClick={() => setSchemePage(p)}
                    >
                      {p}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="compl-page-btn"
                    disabled={schemePage >= totalSchemePages}
                    onClick={() => setSchemePage((p) => Math.min(totalSchemePages, p + 1))}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* Tab 3: Filing Status */}
      {pane === "filings" && (
        <section className="compl-card">
          <div className="compl-card-head">
            <div className="compl-card-title-group">
              <h2 className="compl-card-title">Filing Status &amp; Requirements</h2>
              <p className="compl-card-subtitle">
                Track recurring statutory filing status, deadlines, and requirements.
              </p>
            </div>
            {canFilingReq && (
              <button
                type="button"
                className="compl-btn-primary"
                onClick={() => {
                  setFilingForm(emptyFiling);
                  setFilingModal(true);
                  void loadSchemes().catch(() => undefined);
                }}
              >
                <Plus size={16} /> Add filing requirement
              </button>
            )}
          </div>

          <div className="compl-toolbar">
            <div className="compl-filter-unit">
              <span className="compl-filter-label">Status</span>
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
            </div>
          </div>

          {canFilingReq && requirements && requirements.length > 0 && (
            <div className="compl-requirements-section">
              <h3 className="compl-requirements-title">Filing Requirements</h3>
              <div className="compl-table-wrap">
                <table className="compl-table">
                  <thead>
                    <tr>
                      <th>Scheme</th>
                      <th>Frequency</th>
                      <th>Due Day</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requirements.map((row) => (
                      <tr key={row.id}>
                        <td className="compl-cell-bold">{row.scheme?.name ?? row.schemeId}</td>
                        <td className="compl-cell-cap">{row.frequency}</td>
                        <td>Day {row.dueDay}</td>
                        <td>
                          <span
                            className={`compl-badge ${
                              row.status === "active" ? "is-active" : "is-inactive"
                            }`}
                          >
                            {row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {canFilingTrack && (
            <>
              {loadingPanes.filings || records === null ? (
                <LoadingMark label="Loading filings…" />
              ) : filteredRecords.length === 0 ? (
                <div className="compl-empty-state">
                  <h3>No filing records yet</h3>
                  <p>Add a filing requirement to generate monthly or quarterly filing periods.</p>
                </div>
              ) : (
                <>
                  <div className="compl-table-wrap">
                    <table className="compl-table">
                      <thead>
                        <tr>
                          <th>Entity</th>
                          <th>Scheme</th>
                          <th>Period</th>
                          <th>Due Date</th>
                          <th>Status</th>
                          <th>Filed by</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedRecords.map((row) => (
                          <tr key={row.id}>
                            <td className="compl-cell-bold">{row.legalEntityName ?? "—"}</td>
                            <td>{row.schemeName ?? "—"}</td>
                            <td>
                              {row.periodStart} → {row.periodEnd}
                            </td>
                            <td>{row.dueDate}</td>
                            <td>
                              <span
                                className={`compl-badge ${
                                  row.status === "filed"
                                    ? "is-active"
                                    : row.status === "overdue"
                                      ? "is-inactive"
                                      : "is-pending"
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td>{row.filedBy?.name ?? "—"}</td>
                            <td>
                              {row.status === "pending" || row.status === "overdue" ? (
                                <button
                                  type="button"
                                  className="compl-btn-outline"
                                  onClick={() => void markFiled(row)}
                                >
                                  Mark filed
                                </button>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination Bar for Filing Status table (no endless scrolling!) */}
                  <div className="compl-pagination-bar">
                    <span>
                      Showing{" "}
                      {filteredRecords.length === 0 ? 0 : (filingPage - 1) * ITEMS_PER_PAGE + 1}
                      {" - "}
                      {Math.min(filingPage * ITEMS_PER_PAGE, filteredRecords.length)} of{" "}
                      {filteredRecords.length} filing records
                    </span>
                    <div className="compl-pagination-nav">
                      <button
                        type="button"
                        className="compl-page-btn"
                        disabled={filingPage <= 1}
                        onClick={() => setFilingPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      {Array.from({ length: totalFilingPages }, (_, i) => i + 1).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`compl-page-btn${filingPage === p ? " is-active" : ""}`}
                          onClick={() => setFilingPage(p)}
                        >
                          {p}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="compl-page-btn"
                        disabled={filingPage >= totalFilingPages}
                        onClick={() => setFilingPage((p) => Math.min(totalFilingPages, p + 1))}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {/* Modal: Add / Edit Legal Entity */}
      {entityModal && (
        <div className="compl-modal-overlay" role="presentation">
          <div className="compl-modal-card" role="dialog" aria-modal>
            <div className="compl-modal-head">
              <div>
                <h2 className="compl-modal-title">
                  {entityModal === "create" ? "Add legal entity" : "Edit legal entity"}
                </h2>
                <p className="compl-modal-sub">
                  {entityModal === "create"
                    ? "Create a legal entity for statutory compliance and filings."
                    : "Update the legal entity details for statutory compliance and filings."}
                </p>
              </div>
              <button
                type="button"
                className="compl-modal-close"
                onClick={() => setEntityModal(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="compl-modal-body">
              <div className="compl-form-group">
                <label htmlFor="entity-name" className="compl-form-label">
                  Name <span className="compl-req">*</span>
                </label>
                {entityModal === "create" ? (
                  <input
                    id="entity-name"
                    className="compl-form-input"
                    value={entityForm.name}
                    onChange={(e) => setEntityForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Enter legal entity name"
                  />
                ) : (
                  <div className="compl-input-icon-wrap">
                    <Building2 className="compl-field-icon" size={16} />
                    <input
                      id="entity-name"
                      className="compl-form-input"
                      value={entityForm.name}
                      onChange={(e) => setEntityForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="Enter legal entity name"
                    />
                  </div>
                )}
                <span className="compl-form-help">
                  {entityModal === "create"
                    ? "E.g. Karya Technologies Pvt. Ltd."
                    : "Enter the legal entity name."}
                </span>
              </div>

              <div className="compl-grid-2">
                <div className="compl-form-group">
                  <label htmlFor="entity-country" className="compl-form-label">
                    Country (ISO) <span className="compl-req">*</span>
                  </label>
                  <CountrySelect
                    id="entity-country"
                    value={entityForm.country}
                    onChange={(val) => setEntityForm((f) => ({ ...f, country: val }))}
                  />
                  <span className="compl-form-help">
                    Select the country where this entity is registered.
                  </span>
                </div>

                <div className="compl-form-group">
                  <label htmlFor="entity-currency" className="compl-form-label">
                    Currency (ISO) <span className="compl-req">*</span>
                  </label>
                  <input
                    id="entity-currency"
                    className="compl-form-input"
                    value={entityForm.currency}
                    onChange={(e) =>
                      setEntityForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))
                    }
                    maxLength={3}
                    placeholder="INR"
                  />
                  <span className="compl-form-help">
                    Enter 3-letter currency code (e.g. INR, USD, EUR).
                  </span>
                </div>
              </div>

              <div className="compl-form-group">
                <label htmlFor="entity-status" className="compl-form-label">
                  Status <span className="compl-req">*</span>
                </label>
                <Select
                  id="entity-status"
                  value={entityForm.status}
                  onChange={(val) =>
                    setEntityForm((f) => ({ ...f, status: val as "active" | "inactive" }))
                  }
                  options={[
                    { value: "active", label: "Active" },
                    { value: "inactive", label: "Inactive" },
                  ]}
                />
                <span className="compl-form-help">
                  Inactive entities will not be available for new filings.
                </span>
              </div>
            </div>

            <div className="compl-modal-actions">
              <button
                type="button"
                className="compl-btn-cancel"
                onClick={() => setEntityModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="compl-btn-save"
                disabled={saving || !entityForm.name.trim()}
                onClick={() => void saveEntity()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Statutory Scheme */}
      {schemeModal && (
        <div className="compl-modal-overlay" role="presentation">
          <div className="compl-modal-card is-wide" role="dialog" aria-modal>
            <div className="compl-modal-head">
              <div>
                <h2 className="compl-modal-title">Add statutory scheme</h2>
                <p className="compl-modal-sub">
                  Configure the scheme details and contribution rates for the selected legal entity.
                </p>
              </div>
              <button
                type="button"
                className="compl-modal-close"
                onClick={() => setSchemeModal(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="compl-modal-body">
              <div className="compl-form-group">
                <label htmlFor="scheme-entity-id" className="compl-form-label">
                  Legal entity <span className="compl-req">*</span>
                </label>
                <Select
                  id="scheme-entity-id"
                  value={schemeForm.legalEntityId}
                  onChange={(next) => setSchemeForm((f) => ({ ...f, legalEntityId: next }))}
                  placeholder="Select legal entity"
                  options={(entityOptions.length > 0 ? entityOptions : entities || []).map(
                    (row) => ({
                      value: row.id,
                      label: row.name,
                    }),
                  )}
                />
              </div>

              <div className="compl-grid-2">
                <div className="compl-form-group">
                  <label htmlFor="scheme-name" className="compl-form-label">
                    Name <span className="compl-req">*</span>
                  </label>
                  <input
                    id="scheme-name"
                    className="compl-form-input"
                    value={schemeForm.name}
                    onChange={(e) => setSchemeForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Enter scheme name"
                  />
                  <span className="compl-form-help">E.g. EPF, ESI, Professional Tax, etc.</span>
                </div>

                <div className="compl-form-group">
                  <label htmlFor="scheme-type" className="compl-form-label">
                    Scheme type <span className="compl-req">*</span>
                  </label>
                  <Select
                    id="scheme-type"
                    value={schemeForm.schemeType}
                    onChange={(next) => setSchemeForm((f) => ({ ...f, schemeType: next }))}
                    options={SCHEME_TYPE_OPTIONS}
                  />
                </div>
              </div>

              {schemeForm.schemeType !== "filing_only" && (
                <>
                  <div className="compl-grid-2">
                    <div className="compl-form-group">
                      <label htmlFor="scheme-employee-rate" className="compl-form-label">
                        Employee rate % <span className="compl-req">*</span>
                      </label>
                      <input
                        id="scheme-employee-rate"
                        className="compl-form-input"
                        value={schemeForm.employeeRate}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, employeeRate: e.target.value }))
                        }
                        placeholder="Enter employee rate"
                      />
                      <span className="compl-form-help">
                        Contribution percentage paid by employee.
                      </span>
                    </div>

                    <div className="compl-form-group">
                      <label htmlFor="scheme-employer-rate" className="compl-form-label">
                        Employer rate % <span className="compl-req">*</span>
                      </label>
                      <input
                        id="scheme-employer-rate"
                        className="compl-form-input"
                        value={schemeForm.employerRate}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, employerRate: e.target.value }))
                        }
                        placeholder="Enter employer rate"
                      />
                      <span className="compl-form-help">
                        Contribution percentage paid by employer.
                      </span>
                    </div>
                  </div>

                  <div className="compl-grid-2">
                    <div className="compl-form-group">
                      <label htmlFor="scheme-wage-ceiling" className="compl-form-label">
                        Wage ceiling <Info className="compl-info-icon" size={14} />
                      </label>
                      <input
                        id="scheme-wage-ceiling"
                        className="compl-form-input"
                        value={schemeForm.wageCeiling}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, wageCeiling: e.target.value }))
                        }
                        placeholder="Enter wage ceiling"
                      />
                      <span className="compl-form-help">
                        Maximum wage considered for contribution (per month).
                      </span>
                    </div>

                    <div className="compl-form-group">
                      <label htmlFor="scheme-min-wage" className="compl-form-label">
                        Min wage (eligibility) <Info className="compl-info-icon" size={14} />
                      </label>
                      <input
                        id="scheme-min-wage"
                        className="compl-form-input"
                        value={schemeForm.minWage}
                        onChange={(e) => setSchemeForm((f) => ({ ...f, minWage: e.target.value }))}
                        placeholder="Enter minimum wage"
                      />
                      <span className="compl-form-help">
                        Minimum wage for employee eligibility (per month).
                      </span>
                    </div>
                  </div>

                  <div className="compl-grid-2">
                    <div className="compl-form-group">
                      <label htmlFor="scheme-version-label" className="compl-form-label">
                        Version label <span className="compl-req">*</span>
                      </label>
                      <input
                        id="scheme-version-label"
                        className="compl-form-input"
                        value={schemeForm.versionLabel}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, versionLabel: e.target.value }))
                        }
                        placeholder="1.0"
                      />
                      <span className="compl-form-help">
                        Use a version label to track changes (e.g. 1.0, 1.1).
                      </span>
                    </div>

                    <div className="compl-form-group">
                      <label htmlFor="scheme-effective-from" className="compl-form-label">
                        Effective from <span className="compl-req">*</span>
                      </label>
                      <input
                        id="scheme-effective-from"
                        type="date"
                        className="compl-form-input"
                        value={schemeForm.effectiveFrom}
                        onChange={(e) =>
                          setSchemeForm((f) => ({ ...f, effectiveFrom: e.target.value }))
                        }
                      />
                      <span className="compl-form-help">
                        Select the date from which this scheme will be effective.
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="compl-modal-actions">
              <button
                type="button"
                className="compl-btn-cancel"
                onClick={() => setSchemeModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="compl-btn-save"
                disabled={saving || !schemeForm.legalEntityId || !schemeForm.name.trim()}
                onClick={() => void saveScheme()}
              >
                {saving ? "Saving…" : "Add"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: New Rate Version */}
      {versionScheme && (
        <div className="compl-modal-overlay" role="presentation">
          <div className="compl-modal-card is-wide" role="dialog" aria-modal>
            <div className="compl-modal-head">
              <div>
                <h2 className="compl-modal-title">New rate version — {versionScheme.name}</h2>
                <p className="compl-modal-sub">
                  Update contribution rules effective from a specified date.
                </p>
              </div>
              <button
                type="button"
                className="compl-modal-close"
                onClick={() => setVersionScheme(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="compl-modal-body">
              <div className="compl-grid-2">
                <div className="compl-form-group">
                  <label htmlFor="version-label" className="compl-form-label">
                    Version label <span className="compl-req">*</span>
                  </label>
                  <input
                    id="version-label"
                    className="compl-form-input"
                    value={versionForm.versionLabel}
                    onChange={(e) =>
                      setVersionForm((f) => ({ ...f, versionLabel: e.target.value }))
                    }
                    placeholder="E.g. 1.1"
                  />
                </div>

                <div className="compl-form-group">
                  <label htmlFor="version-effective-from" className="compl-form-label">
                    Effective from <span className="compl-req">*</span>
                  </label>
                  <input
                    id="version-effective-from"
                    type="date"
                    className="compl-form-input"
                    value={versionForm.effectiveFrom}
                    onChange={(e) =>
                      setVersionForm((f) => ({ ...f, effectiveFrom: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="compl-grid-2">
                <div className="compl-form-group">
                  <label htmlFor="version-employee-rate" className="compl-form-label">
                    Employee rate % <span className="compl-req">*</span>
                  </label>
                  <input
                    id="version-employee-rate"
                    className="compl-form-input"
                    value={versionForm.employeeRate}
                    onChange={(e) =>
                      setVersionForm((f) => ({ ...f, employeeRate: e.target.value }))
                    }
                    placeholder="Enter employee rate"
                  />
                </div>

                <div className="compl-form-group">
                  <label htmlFor="version-employer-rate" className="compl-form-label">
                    Employer rate % <span className="compl-req">*</span>
                  </label>
                  <input
                    id="version-employer-rate"
                    className="compl-form-input"
                    value={versionForm.employerRate}
                    onChange={(e) =>
                      setVersionForm((f) => ({ ...f, employerRate: e.target.value }))
                    }
                    placeholder="Enter employer rate"
                  />
                </div>
              </div>

              <div className="compl-form-group">
                <label htmlFor="version-wage-ceiling" className="compl-form-label">
                  Wage ceiling <Info className="compl-info-icon" size={14} />
                </label>
                <input
                  id="version-wage-ceiling"
                  className="compl-form-input"
                  value={versionForm.wageCeiling}
                  onChange={(e) => setVersionForm((f) => ({ ...f, wageCeiling: e.target.value }))}
                  placeholder="Enter wage ceiling"
                />
              </div>
            </div>

            <div className="compl-modal-actions">
              <button
                type="button"
                className="compl-btn-cancel"
                onClick={() => setVersionScheme(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="compl-btn-save"
                disabled={saving || !versionForm.versionLabel.trim()}
                onClick={() => void saveVersion()}
              >
                {saving ? "Saving…" : "Create version"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Filing Requirement */}
      {filingModal && (
        <div className="compl-modal-overlay" role="presentation">
          <div className="compl-modal-card" role="dialog" aria-modal>
            <div className="compl-modal-head">
              <div>
                <h2 className="compl-modal-title">Add filing requirement</h2>
                <p className="compl-modal-sub">
                  Define periodic reporting and compliance filing rules.
                </p>
              </div>
              <button
                type="button"
                className="compl-modal-close"
                onClick={() => setFilingModal(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="compl-modal-body">
              <div className="compl-form-group">
                <label htmlFor="filing-scheme-id" className="compl-form-label">
                  Scheme <span className="compl-req">*</span>
                </label>
                <Select
                  id="filing-scheme-id"
                  value={filingForm.schemeId}
                  onChange={(next) => setFilingForm((f) => ({ ...f, schemeId: next }))}
                  placeholder="Select scheme"
                  options={(schemes || []).map((row) => ({ value: row.id, label: row.name }))}
                />
              </div>

              <div className="compl-grid-2">
                <div className="compl-form-group">
                  <label htmlFor="filing-frequency" className="compl-form-label">
                    Frequency <span className="compl-req">*</span>
                  </label>
                  <Select
                    id="filing-frequency"
                    value={filingForm.frequency}
                    onChange={(next) => setFilingForm((f) => ({ ...f, frequency: next }))}
                    options={[
                      { value: "monthly", label: "Monthly" },
                      { value: "quarterly", label: "Quarterly" },
                      { value: "annual", label: "Annual" },
                    ]}
                  />
                </div>

                <div className="compl-form-group">
                  <label htmlFor="filing-due-day" className="compl-form-label">
                    Due day (1–28 or last) <span className="compl-req">*</span>
                  </label>
                  <input
                    id="filing-due-day"
                    className="compl-form-input"
                    value={filingForm.dueDay}
                    onChange={(e) => setFilingForm((f) => ({ ...f, dueDay: e.target.value }))}
                    placeholder="E.g. 7 or last"
                  />
                </div>
              </div>
            </div>

            <div className="compl-modal-actions">
              <button
                type="button"
                className="compl-btn-cancel"
                onClick={() => setFilingModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="compl-btn-save"
                disabled={saving || !filingForm.schemeId}
                onClick={() => void saveFilingReq()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
