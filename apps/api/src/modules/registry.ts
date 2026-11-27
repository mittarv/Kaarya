export type HrmsModule = {
  id: string;
  name: string;
  description: string;
  core: boolean;
  defaultEnabled: boolean;
  employeeDefault: boolean;
};

export const HRMS_MODULES: HrmsModule[] = [
  {
    id: "identity",
    name: "Identity",
    description: "Login, users, and invites",
    core: true,
    defaultEnabled: true,
    employeeDefault: false,
  },
  {
    id: "organization",
    name: "Entity",
    description: "Company profile, branding, and structure",
    core: true,
    defaultEnabled: true,
    employeeDefault: false,
  },
  {
    id: "access",
    name: "Access & Permissions (UAM)",
    description: "Roles, permissions, and user access management",
    core: true,
    defaultEnabled: true,
    employeeDefault: false,
  },
  {
    id: "employees",
    name: "Employee Management",
    description: "Directory, onboarding, and exit",
    core: true,
    defaultEnabled: true,
    employeeDefault: true,
  },
  {
    id: "time_leave",
    name: "Attendance & Leave",
    description: "Attendance tracking, holidays, work shifts, leave requests, and balances",
    core: true,
    defaultEnabled: true,
    employeeDefault: true,
  },
  {
    id: "payroll",
    name: "Payroll",
    description: "Salary config, runs, and payslips",
    core: false,
    defaultEnabled: false,
    employeeDefault: false,
  },
  {
    id: "reimbursements",
    name: "Reimbursements",
    description: "Employee claims, approvals, and in-house or external provider sync",
    core: false,
    defaultEnabled: false,
    employeeDefault: true,
  },
  {
    id: "knowledge",
    name: "Policies & links",
    description: "Entity policies, handbook, and important links",
    core: false,
    defaultEnabled: false,
    employeeDefault: true,
  },
  {
    id: "rewards",
    name: "Rewards & Recognition",
    description: "Monthly nominations, voting, and winners",
    core: false,
    defaultEnabled: false,
    employeeDefault: true,
  },
  {
    id: "biometric_essl",
    name: "Biometric Attendance (eSSL)",
    description:
      "Sync attendance in real-time from eSSL / ZKTeco biometric devices using ADMS push",
    core: false,
    defaultEnabled: false,
    employeeDefault: false,
  },
  {
    id: "leave_by_email",
    name: "Leave by email",
    description: "Create leave requests from messages sent to the entity's leave alias",
    core: false,
    defaultEnabled: false,
    employeeDefault: false,
  },
];

export const EMPLOYEE_LOCKED_MODULE_IDS = new Set(["identity", "organization", "access"]);

export const getModuleCatalog = () => HRMS_MODULES;

export const resolveEnabledModules = (selectedIds?: string[]) => {
  const optional = new Set(
    selectedIds !== undefined
      ? selectedIds
      : HRMS_MODULES.filter((module) => module.defaultEnabled).map((module) => module.id),
  );

  return HRMS_MODULES.filter((module) => module.core || optional.has(module.id));
};
