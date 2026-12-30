export const ACCESS_SCOPES = ["SELF", "TEAM", "DEPARTMENT", "ORGANIZATION", "ENTITY"] as const;

export type AccessScope = (typeof ACCESS_SCOPES)[number];

export const DEFAULT_ACCESS_SCOPE: AccessScope = "ORGANIZATION";

export const ACCESS_ACTIONS = ["view", "create", "edit", "delete", "approve", "export"] as const;

export type AccessAction = (typeof ACCESS_ACTIONS)[number];

export type AccessModuleDefinition = {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  productModuleId: string | null;
};

export type AccessFeatureDefinition = {
  id: string;
  moduleId: string;
  name: string;
  description: string;
  locked: boolean;
  route: string;
  productModuleId: string | null;
  defaultScope: AccessScope;
};

export type AccessPermissionDefinition = {
  id: string;
  featureId: string;
  name: string;
  action: AccessAction;
  locked: boolean;
};

export const ACCESS_MODULES: AccessModuleDefinition[] = [
  {
    id: "my_space",
    name: "Dashboard",
    description: "Personal employee dashboard shown after login.",
    locked: true,
    productModuleId: null,
  },
  {
    id: "people_structure",
    name: "People",
    description: "Directory, onboarding, offboarding, departments, and job titles.",
    locked: false,
    productModuleId: "employees",
  },
  {
    id: "operations",
    name: "Operations",
    description: "Leave and day-to-day employee operations.",
    locked: false,
    productModuleId: "leave",
  },
  {
    id: "attendance_time",
    name: "Attendance & Time",
    description: "Attendance, holidays, and extra work.",
    locked: false,
    productModuleId: "attendance",
  },
  {
    id: "payroll",
    name: "Payroll",
    description: "Salary configuration, runs, and payslips.",
    locked: false,
    productModuleId: "payroll",
  },
  {
    id: "engagement",
    name: "Engagement",
    description: "Monthly Rewards & Recognition program.",
    locked: false,
    productModuleId: "rewards",
  },
  {
    id: "administration",
    name: "Administration",
    description: "Company profile, access, settings, and audit.",
    locked: false,
    productModuleId: "organization",
  },
];

export const ACCESS_FEATURES: AccessFeatureDefinition[] = [
  {
    id: "my_space_home",
    moduleId: "my_space",
    name: "Dashboard",
    description: "Default employee dashboard.",
    locked: true,
    route: "/app",
    productModuleId: null,
    defaultScope: "SELF",
  },
  {
    id: "my_profile",
    moduleId: "my_space",
    name: "Profile",
    description: "View and update your own employment and personal profile.",
    locked: true,
    route: "/app/profile",
    productModuleId: null,
    defaultScope: "SELF",
  },
  {
    id: "my_compensation",
    moduleId: "my_space",
    name: "Compensation",
    description: "View your current CTC and salary breakdown.",
    locked: true,
    route: "/app/compensation",
    productModuleId: "payroll",
    defaultScope: "SELF",
  },
  {
    id: "my_reimbursement",
    moduleId: "my_space",
    name: "Reimbursement",
    description: "Submit and track your expense reimbursement claims.",
    locked: true,
    route: "/app/my-reimbursement",
    productModuleId: "payroll",
    defaultScope: "SELF",
  },
  {
    id: "my_payslips",
    moduleId: "my_space",
    name: "Payslips",
    description: "View and download your published monthly payslips.",
    locked: true,
    route: "/app/payslips",
    productModuleId: "payroll",
    defaultScope: "SELF",
  },
  {
    id: "my_attendance",
    moduleId: "my_space",
    name: "Time & Leave",
    description: "Personal attendance and leave for the signed-in employee.",
    locked: true,
    route: "/app/time-leave",
    productModuleId: null,
    defaultScope: "SELF",
  },
  {
    id: "my_rewards",
    moduleId: "my_space",
    name: "Rewards & Recognition",
    description: "Nominate colleagues, vote, and see winners and your own awards.",
    locked: true,
    route: "/app/rewards",
    productModuleId: "rewards",
    defaultScope: "SELF",
  },
  {
    id: "my_leave",
    moduleId: "my_space",
    name: "My leave",
    description: "Leave requests live under Time & Leave.",
    locked: true,
    route: "/app/time-leave",
    productModuleId: null,
    defaultScope: "SELF",
  },
  {
    id: "people_directory",
    moduleId: "people_structure",
    name: "People",
    description: "Onboarded people, onboarding, offboarding, and employee exits.",
    locked: false,
    route: "/app/people",
    productModuleId: "employees",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "org_structure",
    moduleId: "people_structure",
    name: "Entity structure",
    description:
      "Departments, job titles, levels, and employee types. Edited in the organization superadmin and applied to every entity.",
    locked: false,
    route: "",
    productModuleId: "organization",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "cost_revenue_centers",
    moduleId: "people_structure",
    name: "Cost & revenue centers",
    description:
      "Cost and revenue centers. Edited in the organization superadmin and applied to every entity.",
    locked: false,
    route: "",
    productModuleId: "organization",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "leave_management",
    moduleId: "operations",
    name: "Leave & Attendance",
    description:
      "Leave tracker, attendance tracker, balance adjustments, and leave type and shift configuration.",
    locked: false,
    route: "/app/leave",
    productModuleId: "leave",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "approvals",
    moduleId: "operations",
    name: "Approvals",
    description: "Pending leave requests and attendance regularizations in your scope.",
    locked: false,
    route: "/app/approvals",
    productModuleId: null,
    defaultScope: "TEAM",
  },
  {
    id: "knowledge_base",
    moduleId: "operations",
    name: "Entity Policies",
    description: "Organization handbook defaults (with entity override) and entity announcements.",
    locked: false,
    route: "/app/knowledge",
    productModuleId: "knowledge",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "announcements",
    moduleId: "operations",
    name: "Announcements",
    description: "News and notices (opened from Entity Policies).",
    locked: false,
    route: "/app/knowledge",
    productModuleId: "knowledge",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "team_attendance",
    moduleId: "attendance_time",
    name: "Attendance",
    description: "Entity-level attendance calendar and extra work.",
    locked: false,
    route: "/app/attendance",
    productModuleId: "attendance",
    defaultScope: "TEAM",
  },
  {
    id: "payroll_admin",
    moduleId: "payroll",
    name: "Payroll",
    description: "Monthly payroll runs and payslips.",
    locked: false,
    route: "/app/payroll",
    productModuleId: "payroll",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "form16_admin",
    moduleId: "payroll",
    name: "Form 130",
    description: "Upload, publish, re-issue and withdraw employee Form 130 certificates.",
    locked: false,
    route: "/app/form16",
    productModuleId: "payroll",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "salary_structure",
    moduleId: "payroll",
    name: "Salary Structure",
    description: "Salary components, templates, and employee CTC assignment.",
    locked: false,
    route: "/app/payroll",
    productModuleId: "payroll",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "reimbursement",
    moduleId: "payroll",
    name: "Reimbursement",
    description: "Expense categories, claim review, and payout queue.",
    locked: false,
    route: "/app/reimbursement",
    productModuleId: "payroll",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "rewards_admin",
    moduleId: "engagement",
    name: "Rewards & Recognition",
    description: "Run monthly cycles, review nominations, see results, and announce winners.",
    locked: false,
    route: "/app/rewards-admin",
    productModuleId: "rewards",
    defaultScope: "ORGANIZATION",
  },
  // Compliance module is disabled for now. Keep the definition commented so it can be restored.
  // {
  //   id: "statutory_compliance",
  //   moduleId: "payroll",
  //   name: "Compliance & Statutory",
  //   description: "Legal entities, statutory schemes, rates, and filing status.",
  //   locked: false,
  //   route: "/app/compliance",
  //   productModuleId: "payroll",
  //   defaultScope: "ORGANIZATION",
  // },
  {
    id: "admin_overview",
    moduleId: "administration",
    name: "Overview",
    description: "Centralized snapshot of users, activity, and admin tasks.",
    locked: false,
    route: "/app/overview",
    productModuleId: "organization",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "company_profile",
    moduleId: "administration",
    name: "Entity",
    description: "Entity profile and addresses.",
    locked: false,
    route: "/app/company",
    productModuleId: "organization",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "access_permissions",
    moduleId: "administration",
    name: "Access & Permissions",
    description: "System access roles and what features each role can open.",
    locked: false,
    route: "/app/access",
    productModuleId: "access",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "audit_trail",
    moduleId: "administration",
    name: "Activity Log",
    description: "Searchable history of who changed what and when.",
    locked: false,
    route: "/app/audit",
    productModuleId: "organization",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "org_settings",
    moduleId: "administration",
    name: "Settings",
    description: "Field-sensitivity rules used across this entity.",
    locked: false,
    route: "/app/settings",
    productModuleId: "organization",
    defaultScope: "ORGANIZATION",
  },
  {
    id: "voluntary_exit",
    moduleId: "my_space",
    name: "Voluntary Exit",
    description: "Request Voluntary Exit and track exit status.",
    locked: true,
    route: "/app/exit",
    productModuleId: null,
    defaultScope: "SELF",
  },
  {
    id: "exit_management",
    moduleId: "people_structure",
    name: "Exit Management",
    description:
      "Manage voluntary exits, offboarding, clearance, and settlements from Employee Management.",
    locked: false,
    route: "/app/exit",
    productModuleId: "employees",
    defaultScope: "ORGANIZATION",
  },
];

export const ACCESS_PERMISSIONS: AccessPermissionDefinition[] = [
  { id: "space.view", featureId: "my_space_home", name: "View", action: "view", locked: true },
  {
    id: "exit.create_voluntary",
    featureId: "voluntary_exit",
    name: "Request Voluntary Exit",
    action: "create",
    locked: true,
  },
  {
    id: "exit.view",
    featureId: "exit_management",
    name: "View exit cases",
    action: "view",
    locked: false,
  },
  {
    id: "exit.create_offboarding",
    featureId: "exit_management",
    name: "Initiate offboarding",
    action: "create",
    locked: false,
  },
  {
    id: "exit.acknowledge",
    featureId: "exit_management",
    name: "Acknowledge Voluntary Exit",
    action: "approve",
    locked: false,
  },
  {
    id: "exit.manage_pipeline",
    featureId: "exit_management",
    name: "Manage exit pipeline",
    action: "edit",
    locked: false,
  },
  {
    id: "exit.bypass_offboarding",
    featureId: "exit_management",
    name: "Offboard Immediately",
    action: "approve",
    locked: false,
  },
  {
    id: "exit.waive_clearance",
    featureId: "exit_management",
    name: "Waive clearance items",
    action: "approve",
    locked: false,
  },
  {
    id: "exit.configure_fields",
    featureId: "exit_management",
    name: "Configure exit fields and policy",
    action: "edit",
    locked: false,
  },
  {
    id: "profile.edit",
    featureId: "my_profile",
    name: "Edit personal details",
    action: "edit",
    locked: true,
  },
  {
    id: "profile.documents_manage",
    featureId: "my_profile",
    name: "Upload documents",
    action: "create",
    locked: true,
  },
  {
    id: "compensation.self.view",
    featureId: "my_compensation",
    name: "View",
    action: "view",
    locked: true,
  },
  {
    id: "reimbursement.self.view",
    featureId: "my_reimbursement",
    name: "View own claims",
    action: "view",
    locked: true,
  },
  {
    id: "reimbursement.self.submit",
    featureId: "my_reimbursement",
    name: "Submit claims",
    action: "create",
    locked: true,
  },
  {
    id: "payslip.self.view",
    featureId: "my_payslips",
    name: "View",
    action: "view",
    locked: true,
  },
  {
    id: "form16.self.view",
    featureId: "my_payslips",
    name: "View own Form 130",
    action: "view",
    locked: true,
  },
  {
    id: "rewards.self.participate",
    featureId: "my_rewards",
    name: "Nominate and vote",
    action: "create",
    locked: true,
  },
  {
    id: "rewards.view",
    featureId: "rewards_admin",
    name: "View nominations and results",
    action: "view",
    locked: false,
  },
  {
    id: "rewards.manage",
    featureId: "rewards_admin",
    name: "Run cycles and review nominations",
    action: "edit",
    locked: false,
  },
  {
    id: "rewards.announce",
    featureId: "rewards_admin",
    name: "Announce winners",
    action: "approve",
    locked: false,
  },
  {
    id: "rewards.leadership_pick",
    featureId: "rewards_admin",
    name: "Pick Leadership Choice",
    action: "approve",
    locked: false,
  },
  { id: "people.read", featureId: "people_directory", name: "View", action: "view", locked: false },
  {
    id: "people.invite",
    featureId: "people_directory",
    name: "Create",
    action: "create",
    locked: false,
  },
  { id: "people.edit", featureId: "people_directory", name: "Edit", action: "edit", locked: false },
  {
    id: "people.move",
    featureId: "people_directory",
    name: "Move to another entity",
    action: "edit",
    locked: false,
  },
  {
    id: "people.change_type",
    featureId: "people_directory",
    name: "Change employee type",
    action: "edit",
    locked: false,
  },
  {
    id: "people.bulk_onboard",
    featureId: "people_directory",
    name: "Bulk Onboard Employees",
    action: "create",
    locked: false,
  },
  {
    id: "people.import_history",
    featureId: "people_directory",
    name: "View Import History",
    action: "view",
    locked: false,
  },
  {
    id: "cost_center.manage",
    featureId: "cost_revenue_centers",
    name: "Manage cost centers",
    action: "edit",
    locked: false,
  },
  {
    id: "revenue_center.manage",
    featureId: "cost_revenue_centers",
    name: "Manage revenue centers",
    action: "edit",
    locked: false,
  },
  {
    id: "centers.assign",
    featureId: "cost_revenue_centers",
    name: "Assign cost/revenue centers",
    action: "edit",
    locked: false,
  },
  {
    id: "cost_center.reports",
    featureId: "cost_revenue_centers",
    name: "View cost center reports",
    action: "view",
    locked: false,
  },
  {
    id: "revenue_center.reports",
    featureId: "cost_revenue_centers",
    name: "View revenue center reports",
    action: "view",
    locked: false,
  },
  {
    id: "people.reveal_sensitive",
    featureId: "people_directory",
    name: "Reveal sensitive fields",
    action: "view",
    locked: false,
  },
  {
    id: "documents.read",
    featureId: "people_directory",
    name: "View documents",
    action: "view",
    locked: false,
  },
  {
    id: "documents.upload",
    featureId: "people_directory",
    name: "Upload documents",
    action: "create",
    locked: false,
  },
  {
    id: "documents.delete",
    featureId: "people_directory",
    name: "Delete documents",
    action: "delete",
    locked: false,
  },
  {
    id: "documents.verify",
    featureId: "people_directory",
    name: "Verify documents",
    action: "approve",
    locked: false,
  },
  {
    id: "structure.view",
    featureId: "org_structure",
    name: "View",
    action: "view",
    locked: false,
  },
  {
    id: "structure.manage",
    featureId: "org_structure",
    name: "Edit",
    action: "edit",
    locked: false,
  },
  { id: "leave.view", featureId: "leave_management", name: "View", action: "view", locked: false },
  {
    id: "leave.create",
    featureId: "leave_management",
    name: "Create",
    action: "create",
    locked: false,
  },
  { id: "leave.edit", featureId: "leave_management", name: "Edit", action: "edit", locked: false },
  {
    id: "leave.delete",
    featureId: "leave_management",
    name: "Delete",
    action: "delete",
    locked: false,
  },
  {
    id: "leave.approve",
    featureId: "leave_management",
    name: "Approve",
    action: "approve",
    locked: false,
  },
  {
    id: "leave.export",
    featureId: "leave_management",
    name: "Export",
    action: "export",
    locked: false,
  },
  {
    id: "leave.adjust",
    featureId: "leave_management",
    name: "Adjust balance",
    action: "edit",
    locked: false,
  },
  {
    id: "leave.payroll_exception",
    featureId: "leave_management",
    name: "Override payroll lock",
    action: "edit",
    locked: false,
  },
  {
    id: "policies.configure",
    featureId: "leave_management",
    name: "Configure leave & shift policies",
    action: "edit",
    locked: false,
  },
  {
    id: "knowledge.view",
    featureId: "knowledge_base",
    name: "View",
    action: "view",
    locked: false,
  },
  {
    id: "knowledge.upload",
    featureId: "knowledge_base",
    name: "Upload policies & versions",
    action: "create",
    locked: false,
  },
  {
    id: "knowledge.configure",
    featureId: "knowledge_base",
    name: "Configure policy metadata",
    action: "edit",
    locked: false,
  },
  {
    id: "knowledge.archive",
    featureId: "knowledge_base",
    name: "Archive policies",
    action: "delete",
    locked: false,
  },
  {
    id: "knowledge.compliance",
    featureId: "knowledge_base",
    name: "View acknowledgement compliance",
    action: "view",
    locked: false,
  },
  {
    id: "knowledge.remind",
    featureId: "knowledge_base",
    name: "Send acknowledgement reminders",
    action: "edit",
    locked: false,
  },
  {
    id: "knowledge.export",
    featureId: "knowledge_base",
    name: "Export compliance",
    action: "export",
    locked: false,
  },
  {
    id: "announcements.view",
    featureId: "announcements",
    name: "View",
    action: "view",
    locked: false,
  },
  {
    id: "announcements.create",
    featureId: "announcements",
    name: "Create",
    action: "create",
    locked: false,
  },
  {
    id: "announcements.target",
    featureId: "announcements",
    name: "Target audience",
    action: "edit",
    locked: false,
  },
  {
    id: "announcements.schedule",
    featureId: "announcements",
    name: "Schedule",
    action: "edit",
    locked: false,
  },
  {
    id: "announcements.edit",
    featureId: "announcements",
    name: "Edit",
    action: "edit",
    locked: false,
  },
  {
    id: "announcements.delete",
    featureId: "announcements",
    name: "Delete or recall",
    action: "delete",
    locked: false,
  },
  {
    id: "announcements.stats",
    featureId: "announcements",
    name: "View reach stats",
    action: "view",
    locked: false,
  },
  {
    id: "attendance.view",
    featureId: "team_attendance",
    name: "View",
    action: "view",
    locked: false,
  },
  {
    id: "attendance.create",
    featureId: "team_attendance",
    name: "Create",
    action: "create",
    locked: false,
  },
  {
    id: "attendance.edit",
    featureId: "team_attendance",
    name: "Edit",
    action: "edit",
    locked: false,
  },
  {
    id: "attendance.delete",
    featureId: "team_attendance",
    name: "Delete",
    action: "delete",
    locked: false,
  },
  {
    id: "attendance.export",
    featureId: "team_attendance",
    name: "Export",
    action: "export",
    locked: false,
  },
  {
    id: "attendance.upload",
    featureId: "team_attendance",
    name: "Upload attendance",
    action: "create",
    locked: false,
  },
  {
    id: "attendance.configure",
    featureId: "team_attendance",
    name: "Configure shifts & day engine",
    action: "edit",
    locked: false,
  },
  {
    id: "attendance.approve",
    featureId: "team_attendance",
    name: "Approve regularization",
    action: "approve",
    locked: false,
  },
  {
    id: "attendance.correct",
    featureId: "team_attendance",
    name: "Manual correction",
    action: "edit",
    locked: false,
  },
  {
    id: "attendance.payroll_exception",
    featureId: "team_attendance",
    name: "Override payroll lock",
    action: "edit",
    locked: false,
  },
  {
    id: "attendance.biometric_manage",
    featureId: "team_attendance",
    name: "Manage biometric devices & mappings",
    action: "edit",
    locked: false,
  },
  { id: "payroll.view", featureId: "payroll_admin", name: "View", action: "view", locked: false },
  {
    id: "payroll.create",
    featureId: "payroll_admin",
    name: "Create",
    action: "create",
    locked: false,
  },
  { id: "payroll.edit", featureId: "payroll_admin", name: "Edit", action: "edit", locked: false },
  {
    id: "payroll.delete",
    featureId: "payroll_admin",
    name: "Delete",
    action: "delete",
    locked: false,
  },
  {
    id: "payroll.export",
    featureId: "payroll_admin",
    name: "Export",
    action: "export",
    locked: false,
  },
  {
    id: "form16.view",
    featureId: "form16_admin",
    name: "View Form 130",
    action: "view",
    locked: false,
  },
  {
    id: "form16.manage",
    featureId: "form16_admin",
    name: "Manage Form 130",
    action: "edit",
    locked: false,
  },
  {
    id: "compensation.components.manage",
    featureId: "salary_structure",
    name: "Manage salary components",
    action: "edit",
    locked: false,
  },
  {
    id: "compensation.templates.manage",
    featureId: "salary_structure",
    name: "Manage salary templates",
    action: "edit",
    locked: false,
  },
  {
    id: "compensation.assign",
    featureId: "salary_structure",
    name: "Assign / revise compensation",
    action: "edit",
    locked: false,
  },
  {
    id: "compensation.view",
    featureId: "salary_structure",
    name: "View compensation data",
    action: "view",
    locked: false,
  },
  {
    id: "reimbursement.categories.manage",
    featureId: "reimbursement",
    name: "Manage categories",
    action: "edit",
    locked: false,
  },
  {
    id: "reimbursement.claims.review",
    featureId: "reimbursement",
    name: "Review claims",
    action: "approve",
    locked: false,
  },
  {
    id: "reimbursement.claims.finance_approve",
    featureId: "reimbursement",
    name: "Finance approve",
    action: "approve",
    locked: false,
  },
  {
    id: "reimbursement.disbursement.manage",
    featureId: "reimbursement",
    name: "Manage disbursement",
    action: "edit",
    locked: false,
  },
  {
    id: "reimbursement.reports.view",
    featureId: "reimbursement",
    name: "View reports",
    action: "view",
    locked: false,
  },
  {
    id: "legal_entity.manage",
    featureId: "statutory_compliance",
    name: "Manage legal entities",
    action: "edit",
    locked: false,
  },
  {
    id: "statutory_scheme.manage",
    featureId: "statutory_compliance",
    name: "Manage statutory schemes",
    action: "edit",
    locked: false,
  },
  {
    id: "statutory_rate.manage",
    featureId: "statutory_compliance",
    name: "Manage scheme rates",
    action: "edit",
    locked: false,
  },
  {
    id: "filing_requirement.manage",
    featureId: "statutory_compliance",
    name: "Manage filing requirements",
    action: "edit",
    locked: false,
  },
  {
    id: "filing_status.track",
    featureId: "statutory_compliance",
    name: "Track filing status",
    action: "edit",
    locked: false,
  },
  {
    id: "dashboard.view",
    featureId: "admin_overview",
    name: "View",
    action: "view",
    locked: false,
  },
  { id: "company.read", featureId: "company_profile", name: "View", action: "view", locked: false },
  {
    id: "company.manage",
    featureId: "company_profile",
    name: "Edit",
    action: "edit",
    locked: false,
  },
  {
    id: "roles.manage",
    featureId: "access_permissions",
    name: "Edit",
    action: "edit",
    locked: false,
  },
  { id: "audit.view", featureId: "audit_trail", name: "View", action: "view", locked: false },
  {
    id: "audit.export",
    featureId: "audit_trail",
    name: "Export",
    action: "export",
    locked: false,
  },
  {
    id: "audit.manage",
    featureId: "audit_trail",
    name: "Configure",
    action: "edit",
    locked: false,
  },
  {
    id: "settings.manage",
    featureId: "org_settings",
    name: "Edit",
    action: "edit",
    locked: false,
  },
  {
    id: "sensitivity.manage",
    featureId: "org_settings",
    name: "Manage field sensitivity",
    action: "edit",
    locked: false,
  },
  {
    id: "requests.hr.review",
    featureId: "approvals",
    name: "Review HR requests",
    action: "approve",
    locked: false,
  },
  {
    id: "requests.finance.review",
    featureId: "approvals",
    name: "Review Finance requests",
    action: "approve",
    locked: false,
  },
  {
    id: "requests.types.manage",
    featureId: "approvals",
    name: "Manage request types",
    action: "edit",
    locked: false,
  },
];

export const LOCKED_MODULE_IDS = ACCESS_MODULES.filter((row) => row.locked).map((row) => row.id);
export const LOCKED_FEATURE_IDS = ACCESS_FEATURES.filter((row) => row.locked).map((row) => row.id);
export const LOCKED_PERMISSION_IDS = ACCESS_PERMISSIONS.filter((row) => row.locked).map(
  (row) => row.id,
);

/** Features with a working screen in apps/web. Placeholder routes stay out of UAM and nav. */
export const SHIPPED_ACCESS_FEATURE_IDS = new Set([
  "my_space_home",
  "my_profile",
  "my_compensation",
  "my_reimbursement",
  "my_payslips",
  "my_attendance",
  "my_leave",
  "voluntary_exit",
  "exit_management",
  "people_directory",
  "org_structure",
  "admin_overview",
  "company_profile",
  "access_permissions",
  "audit_trail",
  "org_settings",
  "leave_management",
  "approvals",
  "team_attendance",
  "knowledge_base",
  "announcements",
  "salary_structure",
  "payroll_admin",
  "form16_admin",
  "reimbursement",
  "my_rewards",
  "rewards_admin",
  // "statutory_compliance",
  "cost_revenue_centers",
]);

const moduleById = new Map(ACCESS_MODULES.map((row) => [row.id, row]));
const featureById = new Map(ACCESS_FEATURES.map((row) => [row.id, row]));
const permissionById = new Map(ACCESS_PERMISSIONS.map((row) => [row.id, row]));

export const accessModule = (id: string) => moduleById.get(id);
export const accessFeature = (id: string) => featureById.get(id);
export const accessPermission = (id: string) => permissionById.get(id);

export const isAccessScope = (value: string): value is AccessScope =>
  (ACCESS_SCOPES as readonly string[]).includes(value);

export const uniqueIds = (values: string[]) => [...new Set(values)];

export const defaultScopeForPermission = (permissionId: string): AccessScope => {
  const permission = permissionById.get(permissionId);
  if (!permission) {
    return DEFAULT_ACCESS_SCOPE;
  }
  return featureById.get(permission.featureId)?.defaultScope ?? DEFAULT_ACCESS_SCOPE;
};

export const expandAccessFromPermissions = (
  permissionIds: string[],
  grants?: Array<{ permission: string; scope: string }>,
) => {
  const granted = uniqueIds([...LOCKED_PERMISSION_IDS, ...permissionIds]);
  const known = granted.filter((id) => permissionById.has(id));
  const featureIds = uniqueIds([
    ...LOCKED_FEATURE_IDS,
    ...known
      .map((id) => permissionById.get(id)?.featureId)
      .filter((id): id is string => Boolean(id)),
  ]);
  const moduleIds = uniqueIds([
    ...LOCKED_MODULE_IDS,
    ...featureIds
      .map((id) => featureById.get(id)?.moduleId)
      .filter((id): id is string => Boolean(id)),
  ]);
  const grantMap = new Map(
    (grants ?? []).map((row) => [row.permission, isAccessScope(row.scope) ? row.scope : null]),
  );
  return {
    modules: moduleIds.filter((id) => moduleById.has(id)),
    features: featureIds.filter((id) => featureById.has(id)),
    permissions: known,
    grants: known.map((permission) => ({
      permission,
      scope: grantMap.get(permission) || defaultScopeForPermission(permission),
    })),
  };
};

export type NavigationItem = {
  id: string;
  name: string;
  to: string;
  locked?: boolean;
  children?: Array<{ id: string; name: string; to: string }>;
};

export type AccessConfigShape = {
  modules: string[];
  features: string[];
  permissions: string[];
  grants: Array<{ permission: string; scope: AccessScope }>;
};

export const trimAccessConfigToCatalog = (
  config: AccessConfigShape,
  enabledProductModuleIds: string[],
): AccessConfigShape => {
  const catalog = catalogForEnabledModules(enabledProductModuleIds);
  const moduleIds = new Set(catalog.modules.map((row) => row.id));
  const featureIds = new Set(catalog.features.map((row) => row.id));
  const permissionIds = new Set(catalog.permissions.map((row) => row.id));
  const grants = config.grants.filter((row) => permissionIds.has(row.permission));
  return {
    modules: config.modules.filter((id) => moduleIds.has(id)),
    features: config.features.filter((id) => featureIds.has(id)),
    permissions: config.permissions.filter((id) => permissionIds.has(id)),
    grants,
  };
};

/**
 * Shipped permissions hidden only because their product module is turned off. The
 * access editor can't show them, so saving must keep them for when the module returns.
 */
export const permissionsOfDisabledModules = (enabledProductModuleIds: string[]) => {
  const enabled = new Set(enabledProductModuleIds);
  const featureIds = new Set(
    ACCESS_FEATURES.filter(
      (feature) =>
        !feature.locked &&
        SHIPPED_ACCESS_FEATURE_IDS.has(feature.id) &&
        feature.productModuleId &&
        !enabled.has(feature.productModuleId),
    ).map((feature) => feature.id),
  );
  return new Set(
    ACCESS_PERMISSIONS.filter((permission) => featureIds.has(permission.featureId)).map(
      (permission) => permission.id,
    ),
  );
};

export const catalogForEnabledModules = (enabledProductModuleIds: string[]) => {
  const enabled = new Set(enabledProductModuleIds);
  const productOk = (productModuleId: string | null) =>
    !productModuleId || enabled.has(productModuleId);
  const features = ACCESS_FEATURES.filter((feature) => {
    if (feature.locked) {
      return true;
    }
    if (!SHIPPED_ACCESS_FEATURE_IDS.has(feature.id)) {
      return false;
    }
    return productOk(feature.productModuleId);
  });
  const featureIds = new Set(features.map((row) => row.id));
  const moduleIds = new Set(features.map((row) => row.moduleId));
  const modules = ACCESS_MODULES.filter((module) => module.locked || moduleIds.has(module.id));
  const permissions = ACCESS_PERMISSIONS.filter((permission) =>
    featureIds.has(permission.featureId),
  );
  return { modules, features, permissions };
};

export const serializeAccessCatalog = (enabledProductModuleIds: string[]) => {
  const catalog = catalogForEnabledModules(enabledProductModuleIds);
  return {
    scopes: ACCESS_SCOPES.map((id) => ({ id, name: id.charAt(0) + id.slice(1).toLowerCase() })),
    modules: catalog.modules.map((module) => ({
      id: module.id,
      name: module.name,
      description: module.description,
      locked: module.locked,
    })),
    features: catalog.features.map((feature) => ({
      id: feature.id,
      moduleId: feature.moduleId,
      name: feature.name,
      description: feature.description,
      locked: feature.locked,
      route: feature.route,
      defaultScope: feature.defaultScope,
    })),
    permissions: catalog.permissions.map((permission) => ({
      id: permission.id,
      featureId: permission.featureId,
      name: permission.name,
      action: permission.action,
      locked: permission.locked,
    })),
  };
};

export const buildNavigation = (
  permissionIds: string[],
  enabledProductModuleIds: string[],
): NavigationItem[] => {
  const catalog = catalogForEnabledModules(enabledProductModuleIds);
  const granted = new Set([...LOCKED_PERMISSION_IDS, ...permissionIds]);
  const features = catalog.features.filter((feature) => {
    if (feature.id === "approvals") {
      return (
        granted.has("leave.approve") ||
        granted.has("attendance.approve") ||
        granted.has("documents.verify") ||
        granted.has("people.edit") ||
        granted.has("requests.hr.review") ||
        granted.has("requests.finance.review") ||
        granted.has("requests.types.manage") ||
        granted.has("reimbursement.claims.review") ||
        granted.has("exit.acknowledge")
      );
    }
    if (feature.locked) {
      return true;
    }
    return catalog.permissions.some(
      (permission) => permission.featureId === feature.id && granted.has(permission.id),
    );
  });
  const featureIds = new Set(features.map((row) => row.id));
  const items: Array<NavigationItem | null> = catalog.modules.map((module) => {
    const children = features
      .filter((feature) => feature.moduleId === module.id && featureIds.has(feature.id))
      .filter(
        (feature) =>
          feature.id !== "my_space_home" &&
          feature.id !== "my_leave" &&
          feature.id !== "exit_management" &&
          feature.id !== "voluntary_exit" &&
          // Announcements live as a tab inside Entity Policies, not a second sidebar item.
          feature.id !== "announcements" &&
          // Catalogs are edited in the organization superadmin. There is no entity screen.
          feature.id !== "org_structure" &&
          feature.id !== "cost_revenue_centers",
      )
      .map((feature) => ({ id: feature.id, name: feature.name, to: feature.route }));

    // Announcements-only access still needs the shared Entity Policies screen.
    if (
      module.id === "operations" &&
      !children.some((row) => row.id === "knowledge_base") &&
      features.some((feature) => feature.id === "announcements")
    ) {
      children.push({
        id: "knowledge_base",
        name: "Entity Policies",
        to: "/app/knowledge",
      });
    }

    if (module.id === "my_space") {
      return {
        id: module.id,
        name: module.name,
        to: "/app",
        locked: true,
        children,
      };
    }
    if (!children.length) {
      return null;
    }
    return {
      id: module.id,
      name: module.name,
      to: children[0]?.to || "/app",
      children,
    };
  });
  return items.filter((item): item is NavigationItem => item !== null);
};
