const EMPLOYEE_PF_NAMES = new Set([
  "pf",
  "epf",
  "employeepf",
  "employeespf",
  "employeeepf",
  "pfemployee",
  "epfemployee",
  "pfcontribution",
  "epfcontribution",
  "employeepfcontribution",
  "employeespfcontribution",
  "pfemployeecontribution",
  "pfemployeescontribution",
  "employeeepfcontribution",
  "epfemployeecontribution",
  "providentfund",
  "employeeprovidentfund",
  "employeeprovidentfundcontribution",
  "employeesprovidentfund",
]);

export const isEmployeePf = (label: string) =>
  EMPLOYEE_PF_NAMES.has(label.toLowerCase().replace(/[^a-z0-9]/g, ""));

export const hasAutomaticEmployeePf = (
  items: ReadonlyArray<{ section: string; source: string; label: string; amount: number }>,
) =>
  items.some(
    (item) =>
      item.section === "deduction" &&
      (item.source === "structure" || item.source === "payroll") &&
      item.amount > 0 &&
      isEmployeePf(item.label),
  );
