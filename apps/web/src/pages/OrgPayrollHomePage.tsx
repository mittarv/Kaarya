import { useSearchParams } from "react-router-dom";
import { payrollTabs } from "../lib/finance-access";
import OrgPayrollLocksPage from "./OrgPayrollLocksPage";
import OrgPayrollPage from "./OrgPayrollPage";

const TAB_LABEL = { runs: "Payroll runs", locks: "Period locks" };

/** Payroll runs and period locks. Someone who only manages locks never loads payroll. */
export default function OrgPayrollHomePage({ permissions }: { permissions: string[] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const allowed = payrollTabs(permissions);
  const tab =
    allowed.includes("locks") && (searchParams.get("tab") === "locks" || !allowed.includes("runs"))
      ? "locks"
      : "runs";

  const tabs =
    allowed.length > 1 ? (
      <div className="reim-tabs" role="tablist" aria-label="Payroll">
        {allowed.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`reim-tab${tab === id ? " is-active" : ""}`}
            onClick={() => setSearchParams(id === "locks" ? { tab: "locks" } : {})}
          >
            {TAB_LABEL[id]}
          </button>
        ))}
      </div>
    ) : null;

  return tab === "locks" ? (
    <OrgPayrollLocksPage tabs={tabs} />
  ) : (
    <OrgPayrollPage permissions={permissions} tabs={tabs} />
  );
}
