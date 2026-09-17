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
    // name: "Organization",
    name: "Entity",
    description: "Company profile, branding, and structure",
    core: true,
    defaultEnabled: true,
    employeeDefault: false,
  },
  {
    id: "access",
    name: "Access",
    description: "Roles and who can open which tools",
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
    id: "leave",
    name: "Leave",
    description: "Leave types, balances, and requests",
    core: false,
    defaultEnabled: true,
    employeeDefault: true,
  },
  // Not shipped yet — keep out of superadmin onboarding / catalog until the
  // product surfaces exist (see SHIPPED_ACCESS_FEATURE_IDS).
  // {
  //   id: "attendance",
  //   name: "Attendance",
  //   description: "Calendar, holidays, and extra work",
  //   core: false,
  //   defaultEnabled: true,
  //   employeeDefault: true,
  // },
  // {
  //   id: "payroll",
  //   name: "Payroll",
  //   description: "Salary config, runs, and payslips",
  //   core: false,
  //   defaultEnabled: true,
  //   employeeDefault: false,
  // },
  // {
  //   id: "knowledge",
  //   name: "Policies & links",
  //   description: "Company policies and important links",
  //   core: false,
  //   defaultEnabled: true,
  //   employeeDefault: true,
  // },
  // {
  //   id: "rewards",
  //   name: "Rewards",
  //   description: "Nominations, voting, and winners",
  //   core: false,
  //   defaultEnabled: false,
  //   employeeDefault: true,
  // },
  // {
  //   id: "locations",
  //   name: "Locations",
  //   description: "Offices and secondary working locations",
  //   core: false,
  //   defaultEnabled: false,
  //   employeeDefault: false,
  // },
];

export const EMPLOYEE_LOCKED_MODULE_IDS = new Set(["identity", "organization", "access"]);

export const getModuleCatalog = () => HRMS_MODULES;

export const resolveEnabledModules = (selectedIds?: string[]) => {
  const optional = new Set(
    selectedIds?.length
      ? selectedIds
      : HRMS_MODULES.filter((module) => module.defaultEnabled).map((module) => module.id),
  );

  return HRMS_MODULES.filter((module) => module.core || optional.has(module.id));
};
