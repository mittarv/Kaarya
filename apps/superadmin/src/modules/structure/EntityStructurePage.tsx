import { useState } from "react";
import AdminPageHeader from "../admin/AdminPageHeader";
import CostCentersSettingsPage from "../cost-centers/CostCentersSettingsPage";
import DepartmentsSettingsPage from "../departments/DepartmentsSettingsPage";
import EmployeeTypesSettingsPage from "../employee-types/EmployeeTypesSettingsPage";
import JobTitlesSettingsPage from "../job-titles/JobTitlesSettingsPage";
import LevelsSettingsPage from "../levels/LevelsSettingsPage";
import RevenueCentersSettingsPage from "../revenue-centers/RevenueCentersSettingsPage";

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
      {tab === "levels" ? <LevelsSettingsPage embedded /> : null}
      {tab === "employeeTypes" ? <EmployeeTypesSettingsPage embedded /> : null}
      {tab === "costCenters" ? <CostCentersSettingsPage embedded /> : null}
      {tab === "revenueCenters" ? <RevenueCentersSettingsPage embedded /> : null}
    </div>
  );
}
