import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";
import DepartmentsSettingsPage from "../departments/DepartmentsSettingsPage";
import StructureCatalog from "./StructureCatalog";

const TABS = [
  { id: "departments", label: "Departments" },
  { id: "titles", label: "Job titles" },
  { id: "levels", label: "Levels" },
  { id: "employeeTypes", label: "Employee types" },
  { id: "costCenters", label: "Cost centers" },
  { id: "revenueCenters", label: "Revenue centers" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function EntityStructurePage() {
  const [tab, setTab] = useState<TabId>("departments");

  return (
    <div className="entity-structure">
      <AdminPageHeader title="Organization structure" />
      <div className="entity-structure-tabs" role="tablist" aria-label="Organization structure">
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
      {tab === "departments" ? <DepartmentsSettingsPage embedded /> : null}
      {tab === "titles" ? <JobTitleCatalog /> : null}
      {tab === "levels" ? (
        <StructureCatalog
          embedded
          title="Levels"
          singular="Level"
          description="Define levels once. They are copied onto every entity, including entities you onboard later."
          path="/api/platform/structure/levels"
          searchPlaceholder="Search levels"
          emptyHint="Add a level with a name, code, and rank. It is created on every entity."
          fields={["code", "sortOrder", "status", "description"]}
          codeRequired
        />
      ) : null}
      {tab === "employeeTypes" ? (
        <StructureCatalog
          embedded
          title="Employee types"
          singular="Employee type"
          description="Define employee types once. They are copied onto every entity, including entities you onboard later."
          path="/api/platform/structure/employee-types"
          searchPlaceholder="Search employee types"
          emptyHint="Add an employee type once. It is created on every entity."
          fields={["code", "description"]}
        />
      ) : null}
      {tab === "costCenters" ? (
        <StructureCatalog
          embedded
          title="Cost centers"
          singular="Cost center"
          description="Define cost centers once. They are copied onto every entity, including entities you onboard later."
          path="/api/platform/structure/cost-centers"
          searchPlaceholder="Search cost centers"
          emptyHint="Add a cost center with a name and code. It is created on every entity."
          fields={["code", "status"]}
          codeRequired
          showEntityCount
        />
      ) : null}
      {tab === "revenueCenters" ? (
        <StructureCatalog
          embedded
          title="Revenue centers"
          singular="Revenue center"
          description="Define revenue centers once. They are copied onto every entity, including entities you onboard later."
          path="/api/platform/structure/revenue-centers"
          searchPlaceholder="Search revenue centers"
          emptyHint="Add a revenue center with a name and code. It is created on every entity."
          fields={["code", "status"]}
          codeRequired
          showEntityCount
        />
      ) : null}
    </div>
  );
}

function JobTitleCatalog() {
  const { setError } = usePlatform();
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    void api<{ success: true; data: Array<{ id: string; name: string }> }>(
      "/api/platform/departments",
    )
      .then((body) => setDepartments(body.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load departments."));
  }, [setError]);

  return (
    <StructureCatalog
      embedded
      title="Job titles"
      singular="Job title"
      description="Job titles belong to a department and are copied onto every entity. Access for each title is still set in the entity."
      path="/api/platform/structure/job-titles"
      searchPlaceholder="Search job titles"
      emptyHint="Add a job title for a department. It is created on every entity."
      fields={["department", "status", "description"]}
      departments={departments}
    />
  );
}
