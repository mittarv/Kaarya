import { useSearchParams } from "react-router-dom";
import { structureTabFromSearch, type StructureTab } from "../../lib/structure-tab";
import AdminPageHeader from "../admin/AdminPageHeader";
import BusinessUnitsSettingsPage from "../business-units/BusinessUnitsSettingsPage";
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
  { id: "businessUnits", label: "Business Units" },
] as const;

export default function EntityStructurePage() {
  const [params, setParams] = useSearchParams();
  const tab = structureTabFromSearch(
    params.has("tab") ? params.toString() : window.location.search,
  );
  const setTab = (next: StructureTab) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", next);
    setParams(nextParams, { replace: true });
  };

  return (
    <div className="entity-structure">
      <AdminPageHeader
        title="Organization Structure"
        description="Manage organizational attributes, employment details, and business units across entities."
      />
      <div className="org-structure-card">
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
        {tab === "businessUnits" ? <BusinessUnitsSettingsPage embedded /> : null}
      </div>
    </div>
  );
}
