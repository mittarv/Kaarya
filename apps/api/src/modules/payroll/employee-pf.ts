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
  "providentfundpf",
  "providentfundepf",
  "employeeprovidentfundpf",
  "employeeprovidentfundepf",
]);

export const isEmployeePf = (label: string) =>
  EMPLOYEE_PF_NAMES.has(label.toLowerCase().replace(/[^a-z0-9]/g, ""));

const isEmployerPf = (label: string) => /\be?pf\b|provident/i.test(label);

/**
 * Payroll-only PF is for salaries that have Employer PF. A salary without any PF pays
 * none, and one with its own employee PF line already pays it.
 */
export const needsPayrollPf = (
  lines: ReadonlyArray<{ componentType: string; name: string; annualAmount: number }>,
) => {
  const paid = lines.filter((line) => line.annualAmount > 0);
  return (
    paid.some(
      (line) => line.componentType === "employer_contribution" && isEmployerPf(line.name),
    ) && !paid.some((line) => line.componentType === "deduction" && isEmployeePf(line.name))
  );
};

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
