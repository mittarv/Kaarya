import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ChevronRight,
  FileText,
  RefreshCw,
  Send,
  Upload,
  UploadCloud,
} from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { canManageForm16 } from "../lib/finance-access";
import {
  FORM16_SHORT_LABEL,
  FORM16_TYPES,
  form16Name,
  type Form16DocumentType,
  type Form16Overview,
  type Form16Row,
  type Form16Slot,
} from "../lib/form16";
import { formatShortDate } from "../lib/payroll";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FilePicker from "../ui/FilePicker";
import Form16BulkUpload from "../ui/Form16BulkUpload";
import Form16EmployeeDrawer from "../ui/Form16EmployeeDrawer";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";
import Select from "../ui/Select";
import SearchField from "../ui/SearchField";

const BASE = "/api/org/payroll/form16";

type StatusFilter = "all" | "not_uploaded" | "draft" | "published" | "requested";

const STATUS_FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "not_uploaded", label: "Not uploaded" },
  { id: "draft", label: "Draft" },
  { id: "published", label: "Published" },
  { id: "requested", label: "Requested" },
];

const isStatusFilter = (value: string | null): value is StatusFilter =>
  STATUS_FILTERS.some((row) => row.id === value);

const draftIdsOf = (row: Form16Row) =>
  FORM16_TYPES.map((type) => row.parts[type].draft?.id).filter((id): id is string => Boolean(id));

function SlotCell({ slot }: { slot: Form16Slot }) {
  if (slot.status === "not_uploaded") return <span className="payrun-muted">—</span>;
  return (
    <span className="form16-slot">
      {slot.published ? (
        <span className="payrun-status is-published">
          Published{slot.published.version > 1 ? ` v${slot.published.version}` : ""}
        </span>
      ) : null}
      {slot.draft ? (
        <span className="payrun-status is-draft">
          {slot.published ? "Revision draft" : "Draft"}
        </span>
      ) : null}
    </span>
  );
}

export default function OrgForm16Page({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canManage = canManageForm16(permissions);
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<Form16Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestedStatus = searchParams.get("status");
  const [status, setStatus] = useState<StatusFilter>(
    isStatusFilter(requestedStatus) ? requestedStatus : "all",
  );
  const [departmentId, setDepartmentId] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openMember, setOpenMember] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [publishAsk, setPublishAsk] = useState<string[] | null>(null);
  const [publishing, setPublishing] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadMember, setUploadMember] = useState("");
  const [uploadType, setUploadType] = useState<Form16DocumentType>("form16_part_a");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPublish, setUploadPublish] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [replaceDraftAsk, setReplaceDraftAsk] = useState<string | null>(null);

  const financialYear = searchParams.get("fy") ?? "";

  const load = useCallback(
    async (fy: string) => {
      setLoading(true);
      try {
        const res = await api<{ success: true; data: Form16Overview }>(
          `${BASE}${fy ? `?financialYear=${encodeURIComponent(fy)}` : ""}`,
        );
        setData(res.data);
        setLoadError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not load Form 130.";
        showError(message);
        setLoadError(message);
      } finally {
        setLoading(false);
      }
    },
    [showError],
  );

  useEffect(() => {
    void load(financialYear);
  }, [financialYear, load]);

  useEffect(() => {
    setSelected(new Set());
  }, [data?.financialYear]);

  const setYear = (value: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("fy", value);
    setSearchParams(next);
  };

  const fyLabel =
    data?.financialYears.find((row) => row.value === data.financialYear)?.label ??
    `FY ${data?.financialYear ?? ""}`;

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.rows ?? []).filter(
      (row) =>
        (status === "all" ||
          (status === "requested" ? Boolean(row.request) : row.status === status)) &&
        (!departmentId || row.departmentId === departmentId) &&
        (!term ||
          row.name.toLowerCase().includes(term) ||
          (row.employeeNumber ?? "").toLowerCase().includes(term)),
    );
  }, [data, departmentId, search, status]);

  const statusCounts = useMemo(() => {
    const all = data?.rows ?? [];
    return {
      all: all.length,
      not_uploaded: all.filter((row) => row.status === "not_uploaded").length,
      draft: all.filter((row) => row.status === "draft" || draftIdsOf(row).length > 0).length,
      published: all.filter((row) => row.status === "published").length,
      requested: all.filter((row) => row.request).length,
    } satisfies Record<StatusFilter, number>;
  }, [data]);

  const allDraftIds = useMemo(() => (data?.rows ?? []).flatMap(draftIdsOf), [data]);
  const selectableRows = rows.filter((row) => draftIdsOf(row).length > 0);
  const selectedDraftIds = (data?.rows ?? [])
    .filter((row) => selected.has(row.membershipId))
    .flatMap(draftIdsOf);
  const allVisibleSelected =
    selectableRows.length > 0 && selectableRows.every((row) => selected.has(row.membershipId));

  const toggleOne = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected(
      allVisibleSelected ? new Set() : new Set(selectableRows.map((row) => row.membershipId)),
    );

  const publish = async () => {
    if (!publishAsk?.length) return;
    setPublishing(true);
    try {
      const res = await api<{
        success: true;
        data: { published: number; failed: Array<{ message: string }> };
      }>(`${BASE}/documents/publish`, {
        method: "POST",
        body: JSON.stringify({ documentIds: publishAsk }),
      });
      showSuccess(
        `Published ${res.data.published} document${res.data.published === 1 ? "" : "s"}. Employees have been notified.`,
      );
      if (res.data.failed.length) {
        showError(
          `${res.data.failed.length} could not be published: ${res.data.failed[0].message}`,
        );
      }
      setSelected(new Set());
      setPublishAsk(null);
      void load(data?.financialYear ?? financialYear);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not publish.");
    } finally {
      setPublishing(false);
    }
  };

  const openUpload = (membershipId = "") => {
    setUploadMember(membershipId);
    setUploadType("form16_part_a");
    setUploadFile(null);
    setUploadPublish(false);
    setUploadOpen(true);
  };

  const submitUpload = async (replaceDraft = false) => {
    if (!data) return;
    if (!uploadMember) {
      showError("Choose an employee.");
      return;
    }
    if (!uploadFile) {
      showError(`Choose the ${form16Name(data.financialYear)} PDF.`);
      return;
    }
    setUploadBusy(true);
    try {
      const body = new FormData();
      body.append("financialYear", data.financialYear);
      body.append("membershipId", uploadMember);
      body.append("documentType", uploadType);
      body.append("publish", uploadPublish ? "true" : "false");
      body.append("replaceDraft", replaceDraft ? "true" : "false");
      body.append("file", uploadFile);
      const res = await api<{
        success: true;
        data: { published: boolean; failed: Array<{ message: string }> };
      }>(`${BASE}/documents`, { method: "POST", body });
      if (res.data.failed.length) showError(res.data.failed[0].message);
      else
        showSuccess(
          res.data.published
            ? `${form16Name(data.financialYear)} published. The employee has been notified.`
            : `${form16Name(data.financialYear)} saved as a draft. Publish it when you are ready.`,
        );
      setUploadOpen(false);
      setReplaceDraftAsk(null);
      void load(data.financialYear);
    } catch (err) {
      if (err instanceof ApiError && err.code === "form16_draft_exists" && !replaceDraft) {
        setReplaceDraftAsk(err.message);
      } else {
        showError(
          err instanceof Error
            ? err.message
            : `Could not upload ${form16Name(data.financialYear)}.`,
        );
      }
    } finally {
      setUploadBusy(false);
    }
  };

  if (!data) {
    return loadError ? (
      <div className="payrun-page">
        <div className="payrun-empty">
          <AlertTriangle size={28} aria-hidden />
          <h3>Form 130 could not be loaded</h3>
          <p>{loadError}</p>
          <Button variant="ghost" onClick={() => void load(financialYear)}>
            <RefreshCw size={15} aria-hidden /> Try again
          </Button>
        </div>
      </div>
    ) : (
      <LoadingMark label="Loading Form 130" />
    );
  }

  const formName = form16Name(data.financialYear);
  const employeeOptions = data.rows
    .filter((row) => row.eligible)
    .map((row) => ({
      value: row.membershipId,
      label: row.employeeNumber ? `${row.name} (${row.employeeNumber})` : row.name,
      description: row.department ?? "",
    }));

  return (
    <div className="payrun-page form16-page">
      <header className="payrun-header">
        <div>
          <h1>{formName}</h1>
          <p>
            Upload each employee&apos;s {formName} for the financial year and publish it to them.
          </p>
        </div>
        <div className="payrun-header-actions">
          <div className="payrun-year">
            <Select
              value={data.financialYear}
              onChange={setYear}
              options={data.financialYears}
              aria-label="Financial year"
              compact
              matchTrigger
            />
          </div>
          {canManage ? (
            <>
              <Button variant="ghost" onClick={() => openUpload()}>
                <Upload size={15} aria-hidden /> Upload
              </Button>
              <Button variant="ghost" onClick={() => setBulkOpen(true)}>
                <UploadCloud size={15} aria-hidden /> Bulk upload
              </Button>
              {allDraftIds.length ? (
                <Button onClick={() => setPublishAsk(allDraftIds)}>
                  <Send size={15} aria-hidden /> Publish all drafts ({allDraftIds.length})
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      <section className="payrun-stats">
        <div>
          <span>Employees eligible</span>
          <strong>{data.summary.eligible}</strong>
        </div>
        <div>
          <span>{formName} uploaded</span>
          <strong>{data.summary.uploaded}</strong>
        </div>
        <div className="is-highlight">
          <span>Published</span>
          <strong>{data.summary.published}</strong>
        </div>
        <div>
          <span>Missing</span>
          <strong>{data.summary.missing}</strong>
        </div>
        <div>
          <span>Requested by employees</span>
          <strong>{data.summary.requested}</strong>
        </div>
      </section>

      {data.summary.withoutPan > 0 ? (
        <section className="payrun-callout">
          <AlertTriangle size={17} aria-hidden />
          <div>
            <strong>
              {data.summary.withoutPan} eligible employee
              {data.summary.withoutPan === 1 ? " has" : "s have"} no PAN on their profile
            </strong>
            <p>
              Bulk uploads match them by Employee ID only. Add PAN under People → Statutory details,
              or assign their files by hand while reviewing an upload.
            </p>
          </div>
        </section>
      ) : null}

      {canManage && data.formerDrafts.length > 0 ? (
        <section className="payrun-callout">
          <AlertTriangle size={17} aria-hidden />
          <div>
            <strong>
              {data.formerDrafts.length} former employee
              {data.formerDrafts.length === 1 ? " has" : "s have"} a {formName} draft to publish
            </strong>
            <p>
              They can no longer sign in and are not notified. Open each one to publish it, then
              download the PDF and send it to them.
            </p>
            <ul className="payrun-excluded-list">
              {data.formerDrafts.map((row) => (
                <li key={row.membershipId}>
                  <span>
                    <strong>{row.name}</strong>
                    {row.employeeNumber ? ` (${row.employeeNumber})` : ""} ·{" "}
                    {row.documentIds.length} draft{row.documentIds.length === 1 ? "" : "s"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpenMember(row.membershipId)}
                    aria-label={`Open ${formName} for ${row.name}`}
                  >
                    Open
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      <div className="payrun-toolbar">
        <div className="payrun-filters" role="tablist" aria-label={`${formName} status`}>
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              role="tab"
              aria-selected={status === filter.id}
              className={status === filter.id ? "is-active" : ""}
              onClick={() => setStatus(filter.id)}
            >
              {filter.label} <span>{statusCounts[filter.id]}</span>
            </button>
          ))}
        </div>
        <div className="form16-toolbar-right">
          {data.departments.length ? (
            <div className="form16-department">
              <Select
                value={departmentId}
                onChange={setDepartmentId}
                options={[
                  { value: "", label: "All departments" },
                  ...data.departments.map((row) => ({ value: row.id, label: row.name })),
                ]}
                aria-label="Department"
                compact
                matchTrigger
              />
            </div>
          ) : null}
          <SearchField
            containerClassName="payrun-search"

            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name or Employee ID"
            aria-label="Search employees"
          />
        </div>
      </div>

      {canManage && selected.size > 0 ? (
        <div className="payrun-bulkbar">
          <span>
            {selected.size} selected
            <button type="button" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </span>
          <div>
            <Button
              onClick={() => setPublishAsk(selectedDraftIds)}
              disabled={!selectedDraftIds.length}
            >
              <Send size={15} aria-hidden /> Publish drafts ({selectedDraftIds.length})
            </Button>
          </div>
        </div>
      ) : null}

      {data.rows.length === 0 ? (
        <div className="payrun-empty">
          <FileText size={30} aria-hidden />
          <h3>Nobody was employed in {fyLabel}</h3>
          <p>Employees appear here for each financial year they worked in.</p>
        </div>
      ) : (
        <PagedTable
          items={rows}
          resetKey={`${status}|${departmentId}|${search}`}
          itemLabel="employees"
          className="payrun-table-wrap"
        >
          {(pageRows) => (
            <table className={`payrun-table data-table${loading ? " is-loading" : ""}`}>
              <thead>
                <tr>
                  {canManage ? (
                    <th className="payrun-check">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleAll}
                        disabled={selectableRows.length === 0}
                        aria-label="Select all with drafts"
                      />
                    </th>
                  ) : null}
                  <th className="payrun-person-column">Employee</th>
                  {FORM16_TYPES.map((type) => (
                    <th key={type}>{FORM16_SHORT_LABEL[type]}</th>
                  ))}
                  <th>Published on</th>
                  <th className="payrun-chevron" aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 7 : 6} className="payrun-none">
                      No employees match these filters.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row) => (
                    <tr
                      key={row.membershipId}
                      className={`is-clickable${selected.has(row.membershipId) ? " is-selected" : ""}`}
                      onClick={() => setOpenMember(row.membershipId)}
                    >
                      {canManage ? (
                        <td className="payrun-check" onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selected.has(row.membershipId)}
                            onChange={() => toggleOne(row.membershipId)}
                            disabled={draftIdsOf(row).length === 0}
                            aria-label={`Select ${row.name}`}
                          />
                        </td>
                      ) : null}
                      <td>
                        <div className="payrun-person">
                          <strong>
                            {row.name}
                            {row.request ? (
                              <span
                                className="form16-tag is-request"
                                title={row.request.note ?? undefined}
                              >
                                Requested {formatShortDate(row.request.requestedAt)}
                              </span>
                            ) : null}
                          </strong>
                          <span>
                            {[row.employeeNumber, row.department].filter(Boolean).join(" · ") ||
                              "—"}
                            {row.hasPan ? "" : " · No PAN"}
                          </span>
                        </div>
                      </td>
                      {FORM16_TYPES.map((type) => (
                        <td key={type}>
                          <SlotCell slot={row.parts[type]} />
                        </td>
                      ))}
                      <td>{row.publishedAt ? formatShortDate(row.publishedAt) : "—"}</td>
                      <td className="payrun-chevron">
                        <ChevronRight size={16} aria-hidden />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}

      {openMember ? (
        <Form16EmployeeDrawer
          membershipId={openMember}
          financialYear={data.financialYear}
          financialYearLabel={fyLabel}
          canManage={canManage}
          onClose={() => setOpenMember(null)}
          onChanged={() => void load(data.financialYear)}
          onUpload={(membershipId) => {
            setOpenMember(null);
            openUpload(membershipId);
          }}
        />
      ) : null}

      {bulkOpen ? (
        <Form16BulkUpload
          financialYear={data.financialYear}
          financialYearLabel={fyLabel}
          documentTypes={data.documentTypes}
          employees={data.rows}
          onClose={() => setBulkOpen(false)}
          onDone={() => {
            setBulkOpen(false);
            void load(data.financialYear);
          }}
        />
      ) : null}

      <FormModal
        open={uploadOpen}
        title={`Upload ${formName} · ${fyLabel}`}
        description="Saved as a draft that only Finance can see, unless you publish it now."
        busy={uploadBusy}
        submitLabel={uploadPublish ? "Upload and publish" : "Upload as draft"}
        pinned
        onClose={() => setUploadOpen(false)}
        onSubmit={() => submitUpload(false)}
      >
        <label className="payrun-field">
          <span>Employee</span>
          <Select
            value={uploadMember}
            onChange={setUploadMember}
            options={employeeOptions}
            placeholder="Choose employee"
            searchable
            aria-label="Employee"
          />
        </label>
        <label className="payrun-field">
          <span>Document type</span>
          <Select
            value={uploadType}
            onChange={(value) => setUploadType(value as Form16DocumentType)}
            options={data.documentTypes.map((row) => ({ value: row.value, label: row.label }))}
            aria-label="Document type"
          />
        </label>
        <FilePicker
          accept="application/pdf,.pdf"
          file={uploadFile}
          onChange={setUploadFile}
          label={`Choose ${formName} PDF`}
          hint="PDF up to 5 MB. Password-protected TRACES files are fine."
        />
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={uploadPublish}
            onChange={(event) => setUploadPublish(event.target.checked)}
          />
          Publish now and notify the employee
        </label>
      </FormModal>

      <ConfirmDialog
        open={replaceDraftAsk !== null}
        title="Replace the pending draft?"
        description={`${replaceDraftAsk ?? ""} The current draft was never shown to the employee.`}
        confirmLabel="Replace draft"
        busy={uploadBusy}
        onConfirm={() => void submitUpload(true)}
        onClose={() => setReplaceDraftAsk(null)}
      />

      <ConfirmDialog
        open={publishAsk !== null}
        title={`Publish ${publishAsk?.length ?? 0} ${formName} document${publishAsk?.length === 1 ? "" : "s"}?`}
        description="Employees can view and download them right away and are notified by email and in the app. A newer version replaces the one they see now."
        confirmLabel="Publish"
        confirmIcon={<Send size={14} aria-hidden />}
        busy={publishing}
        onConfirm={() => void publish()}
        onClose={() => setPublishAsk(null)}
      />
    </div>
  );
}
