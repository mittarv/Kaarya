import { useSearchParams } from "react-router-dom";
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

const isTabId = (value: string | null): value is TabId => TABS.some((item) => item.id === value);

export default function EntityStructurePage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab: TabId = isTabId(requested) ? requested : "departments";
  const setTab = (next: TabId) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set("tab", next);
    setParams(nextParams, { replace: true });
  };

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
