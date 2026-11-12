import { useState } from "react";
import AdminPageHeader from "../admin/AdminPageHeader";
import DepartmentsSettingsPage from "../departments/DepartmentsSettingsPage";
import JobTitlesSettingsPage from "../job-titles/JobTitlesSettingsPage";
import StructureCatalog from "./StructureCatalog";

const TABS = [
  { id: "departments", label: "Departments" },
  { id: "titles", label: "Job Titles" },
  { id: "levels", label: "Levels" },
  { id: "employeeTypes", label: "Employee Types" },
  { id: "costCenters", label: "Cost Centers" },
  { id: "revenueCenters", label: "Revenue Centers" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function EntityStructurePage() {
  const [tab, setTab] = useState<TabId>("departments");

  return (
    <div className="entity-structure">
      <AdminPageHeader
        title="Organization Structure"
        description="Departments, Job Titles, Levels, employee types, and centers."
      />
      <div className="org-structure-tabs" role="tablist" aria-label="Organization Structure">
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
      {tab === "titles" ? <JobTitlesSettingsPage embedded /> : null}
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
