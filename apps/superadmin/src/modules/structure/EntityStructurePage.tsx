import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError } from "../../lib/api";
import Button from "../../ui/Button";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";
import DepartmentsSettingsPage from "../departments/DepartmentsSettingsPage";

const TABS = [
  { id: "departments", label: "Departments" },
  { id: "titles", label: "Job titles" },
  { id: "levels", label: "Levels" },
  { id: "employeeTypes", label: "Employee types" },
  { id: "costCenters", label: "Cost centers" },
  { id: "revenueCenters", label: "Revenue centers" },
] as const;

type TabId = (typeof TABS)[number]["id"];

type Row = {
  id: string;
  name: string;
  code?: string | null;
  status?: string;
  departmentName?: string;
  description?: string | null;
};

export default function EntityStructurePage() {
  const [tab, setTab] = useState<TabId>("departments");

  return (
    <>
      <div className="entity-structure-tabs" role="tablist" aria-label="Entity structure">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "is-active" : undefined}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === "departments" ? <DepartmentsSettingsPage /> : null}
      {tab === "titles" ? <JobTitleCatalog /> : null}
      {tab === "levels" ? (
        <NamedCatalog
          title="Levels"
          path="/api/platform/structure/levels"
          withCode
          empty="No levels yet."
        />
      ) : null}
      {tab === "employeeTypes" ? (
        <NamedCatalog
          title="Employee types"
          path="/api/platform/structure/employee-types"
          empty="No employee types yet."
        />
      ) : null}
      {tab === "costCenters" ? (
        <NamedCatalog
          title="Cost centers"
          path="/api/platform/structure/cost-centers"
          withCode
          empty="No cost centers yet."
        />
      ) : null}
      {tab === "revenueCenters" ? (
        <NamedCatalog
          title="Revenue centers"
          path="/api/platform/structure/revenue-centers"
          withCode
          empty="No revenue centers yet."
        />
      ) : null}
    </>
  );
}

function JobTitleCatalog() {
  const { setNotice, setError } = usePlatform();
  const [rows, setRows] = useState<Row[]>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [name, setName] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const [titles, deps] = await Promise.all([
      api<{ success: true; data: Row[] }>("/api/platform/structure/job-titles"),
      api<{ success: true; data: Array<{ id: string; name: string }> }>(
        "/api/platform/departments",
      ),
    ]);
    setRows(titles.data);
    setDepartments(deps.data);
    setDepartmentId((current) => current || deps.data[0]?.id || "");
  };

  useEffect(() => {
    void load().catch((err) =>
      setError(err instanceof Error ? err.message : "Could not load job titles."),
    );
  }, [setError]);

  const create = async () => {
    setSaving(true);
    setError("");
    try {
      await api("/api/platform/structure/job-titles", {
        method: "POST",
        body: JSON.stringify({ name, instanceDepartmentId: departmentId }),
      });
      setName("");
      setNotice("Job title added to every entity.");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add the job title.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <CatalogShell
      title="Job titles"
      description="Job titles belong to a department and are copied onto every entity. Access for each title is still set in the entity."
      rows={rows}
      empty="No job titles yet."
      extra={
        <>
          <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            {departments.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
          <input
            value={name}
            placeholder="Job title"
            onChange={(event) => setName(event.target.value)}
          />
          <Button
            type="button"
            disabled={saving || name.trim().length < 2}
            onClick={() => void create()}
          >
            Add job title
          </Button>
        </>
      }
      onDelete={async (id) => {
        await api(`/api/platform/structure/job-titles/${id}`, { method: "DELETE" });
        setNotice("Job title removed.");
        await load();
      }}
    />
  );
}

function NamedCatalog({
  title,
  path,
  withCode = false,
  empty,
}: {
  title: string;
  path: string;
  withCode?: boolean;
  empty: string;
}) {
  const { setNotice, setError } = usePlatform();
  const [rows, setRows] = useState<Row[]>([]);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const body = await api<{ success: true; data: Row[] }>(path);
    setRows(body.data);
  };

  useEffect(() => {
    void load().catch((err) =>
      setError(err instanceof Error ? err.message : `Could not load ${title}.`),
    );
  }, [path, setError, title]);

  const create = async () => {
    setSaving(true);
    setError("");
    try {
      await api(path, {
        method: "POST",
        body: JSON.stringify({ name, code: withCode ? code : undefined }),
      });
      setName("");
      setCode("");
      setNotice(`${title.slice(0, -1)} added to every entity.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Could not add ${title.toLowerCase()}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <CatalogShell
      title={title}
      description="Defined once here and copied onto every entity, including entities you onboard later."
      rows={rows}
      empty={empty}
      extra={
        <>
          <input
            value={name}
            placeholder="Name"
            onChange={(event) => setName(event.target.value)}
          />
          {withCode ? (
            <input
              value={code}
              placeholder="Code"
              onChange={(event) => setCode(event.target.value)}
            />
          ) : null}
          <Button
            type="button"
            disabled={saving || name.trim().length < 2 || (withCode && !code.trim())}
            onClick={() => void create()}
          >
            Add
          </Button>
        </>
      }
      onDelete={async (id) => {
        await api(`${path}/${id}`, { method: "DELETE" });
        setNotice("Removed from every entity.");
        await load();
      }}
    />
  );
}

function CatalogShell({
  title,
  description,
  rows,
  empty,
  extra,
  onDelete,
}: {
  title: string;
  description: string;
  rows: Row[];
  empty: string;
  extra: ReactNode;
  onDelete: (id: string) => Promise<void>;
}) {
  const { setError } = usePlatform();
  return (
    <>
      <AdminPageHeader title={title} description={description} />
      <div className="admin-page-body">
        <section className="admin-card">
          <div className="entity-structure-create">{extra}</div>
          {rows.length ? (
            <table className="calendar-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Details</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.departmentName || row.code || row.status || "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() =>
                          void onDelete(row.id).catch((err) =>
                            setError(err instanceof Error ? err.message : "Could not delete."),
                          )
                        }
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="hint">{empty}</p>
          )}
        </section>
      </div>
    </>
  );
}
