import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BriefcaseBusiness, ChevronDown, Copy, Search, Shield, Users, Wallet } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  AccessCatalog,
  AccessConfig,
  AccessGrant,
  AccessRole,
  AccessRoleConfig,
  AccessStructureContext,
} from "../lib/types";
import LoadingMark from "../ui/LoadingMark";

type Draft = {
  modules: string[];
  features: string[];
  permissions: string[];
  grants: AccessGrant[];
};

const ACTION_LABELS: Record<string, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  delete: "Delete",
  approve: "Approve",
  export: "Export",
};

const FEATURE_LABELS: Record<string, string> = {
  people_directory: "People Directory",
  org_structure: "Entity Structure",
  cost_revenue_centers: "Cost & Revenue Centers",
  leave_management: "Leave Management",
  team_attendance: "Attendance Tracking",
  approvals: "Approvals",
  knowledge_base: "Entity Policies",
  exit_management: "Exit & Resignation",
  rewards_admin: "Rewards & Recognition",
  salary_structure: "Salary Structure",
  reimbursement: "Reimbursement",
  payroll_admin: "Payroll Processing",
  form16_admin: "Form 16",
  company_profile: "Entity Profile",
  access_permissions: "Access & Permissions (UAM)",
  audit_trail: "Activity Log",
  org_settings: "Settings",
  admin_overview: "Overview",
};

const FEATURE_DESCRIPTIONS: Record<string, string> = {
  people_directory: "Manage employee profiles, onboarding invites, and official documents.",
  org_structure: "Configure organizational hierarchy, departments, and job titles.",
  cost_revenue_centers: "Track cost allocations and business revenue tracking centers.",
  leave_management: "Review leave applications, adjust balances, and configure leave policies.",
  team_attendance: "Monitor daily employee punch logs, shift rules, and regularization requests.",
  approvals:
    "Review pending leave requests, attendance regularizations, and employee document verifications.",
  knowledge_base: "Publish policy documents, handbook guidelines, and track compliance.",
  exit_management: "Handle employee resignations, offboarding pipelines, and asset clearances.",
  rewards_admin:
    "Run the monthly nominations and voting cycle, review citations, and announce winners.",
  salary_structure: "Configure salary grade templates, allowances, and CTC components.",
  reimbursement: "Review expense claims, policy spending limits, and payout approvals.",
  payroll_admin: "Run monthly payroll, review and publish payslips, and export pay registers.",
  form16_admin: "Upload, publish, re-issue and withdraw employee Form 16 certificates.",
  company_profile: "Manage legal company details, registration, and office locations.",
  access_permissions: "Control administrative roles and security permissions across job titles.",
  audit_trail: "Search through system security audit logs and change histories.",
  org_settings: "Configure entity-wide data sensitivity and operational settings.",
  admin_overview: "View overall entity health, headcount stats, and pending tasks.",
};

const SIDEBAR_SECTIONS = [
  {
    id: "management",
    name: "Management",
    description: "Workforce directory, leave, attendance, approvals, and entity policies.",
    Icon: Users,
    featureIds: [
      "people_directory",
      "org_structure",
      "cost_revenue_centers",
      "leave_management",
      "team_attendance",
      "approvals",
      "knowledge_base",
      "exit_management",
      "rewards_admin",
    ],
  },
  {
    id: "finance",
    name: "Finance",
    description: "Compensation structure, salary components, and expense reimbursements.",
    Icon: Wallet,
    featureIds: ["salary_structure", "reimbursement", "payroll_admin", "form16_admin"],
  },
  {
    id: "admin",
    name: "Admin",
    description: "Company profile, user access & permissions, activity logs, and settings.",
    Icon: Shield,
    featureIds: [
      "company_profile",
      "access_permissions",
      "audit_trail",
      "org_settings",
      "admin_overview",
    ],
  },
] as const;

const PERMISSION_FRIENDLY_META: Record<string, { label: string; description: string }> = {
  // People
  "people.read": {
    label: "View Directory",
    description: "Browse employee directory, team structures, and public profiles",
  },
  "people.invite": {
    label: "Invite & Add Staff",
    description: "Send onboarding invitations and register new employees into the entity",
  },
  "people.bulk_onboard": {
    label: "Bulk Onboard Employees",
    description: "Download template, upload, validate and import employees in bulk",
  },
  "people.import_history": {
    label: "View Import History",
    description: "View previous bulk employee uploads and download their error reports",
  },
  "people.edit": {
    label: "Edit Profiles",
    description: "Update employment details, departments, designations, and personal data",
  },
  "people.reveal_sensitive": {
    label: "View Sensitive Info",
    description: "Access confidential profile data including compensation and IDs",
  },
  "documents.read": {
    label: "View Documents",
    description: "Read employee documents, agreements, and uploaded records",
  },
  "documents.upload": {
    label: "Upload Documents",
    description: "Attach official files and records to employee profiles",
  },
  "documents.delete": {
    label: "Delete Documents",
    description: "Remove uploaded documents from employee records",
  },
  "documents.verify": {
    label: "Verify Documents",
    description: "Review and approve or reject documents employees upload from My Profile",
  },

  // Organization Structure
  "structure.view": {
    label: "View Structure",
    description: "View entity hierarchy, departments, and job titles",
  },
  "structure.manage": {
    label: "Manage Structure",
    description: "Create and update departments, designations, and reporting lines",
  },

  // Cost & Revenue Centers
  "cost_center.manage": {
    label: "Manage Cost Centers",
    description: "Configure cost allocation centers and departmental budgets",
  },
  "revenue_center.manage": {
    label: "Manage Revenue Centers",
    description: "Configure business revenue divisions and tracking units",
  },
  "centers.assign": {
    label: "Assign Centers",
    description: "Allocate employees to cost and revenue centers",
  },
  "cost_center.reports": {
    label: "Cost Center Reports",
    description: "View financial reports by cost center",
  },
  "revenue_center.reports": {
    label: "Revenue Reports",
    description: "View financial reports by revenue center",
  },

  // Leave Management
  "leave.view": {
    label: "View Leave Records",
    description: "View employee leave applications, balances, and team calendars",
  },
  "leave.create": {
    label: "Apply for Team",
    description: "Submit leave requests on behalf of team members",
  },
  "leave.edit": {
    label: "Edit Leave Requests",
    description: "Modify submitted leave dates and request details",
  },
  "leave.delete": {
    label: "Cancel Leave",
    description: "Cancel or revoke approved / pending leave requests",
  },
  "leave.approve": {
    label: "Approve / Reject Leave",
    description: "Take approval actions on employee leave applications",
  },
  "leave.adjust": {
    label: "Adjust Leave Quota",
    description: "Manually credit or deduct employee leave balances",
  },
  "leave.export": {
    label: "Export Leave Data",
    description: "Download leave utilization reports in CSV / Excel",
  },
  "leave.payroll_exception": {
    label: "Override Payroll Lock",
    description: "Make leave balance adjustments past payroll cutoff dates",
  },
  "policies.configure": {
    label: "Configure Leave Policies",
    description: "Define leave quotas, accrual cycles, carryover, and holiday lists",
  },

  // Knowledge & Policies
  "knowledge.view": {
    label: "View Policy Handbook",
    description: "Read organizational handbooks and company policies",
  },
  "knowledge.upload": {
    label: "Publish Policies",
    description: "Upload and publish new policy documents and revision versions",
  },
  "knowledge.configure": {
    label: "Configure Policy Rules",
    description: "Set mandatory sign-off rules, categories, and target departments",
  },
  "knowledge.archive": {
    label: "Archive Policies",
    description: "Deactivate or retire superseded company policies",
  },
  "knowledge.compliance": {
    label: "Track Compliance",
    description: "Monitor employee policy acknowledgement status and completion rates",
  },
  "knowledge.remind": {
    label: "Send Sign-off Reminders",
    description: "Notify employees who have not yet signed mandatory policies",
  },
  "knowledge.export": {
    label: "Export Compliance Logs",
    description: "Download audit-ready policy acknowledgement records",
  },

  // Attendance
  "attendance.view": {
    label: "View Team Attendance",
    description: "View daily check-ins, work hours, and punch records",
  },
  "attendance.create": {
    label: "Log Check-ins",
    description: "Record attendance entries on behalf of team members",
  },
  "attendance.edit": {
    label: "Edit Attendance Logs",
    description: "Adjust check-in and check-out timestamps",
  },
  "attendance.delete": {
    label: "Delete Logs",
    description: "Remove incorrect attendance punches",
  },
  "attendance.approve": {
    label: "Approve Regularization",
    description: "Review and approve employee attendance correction requests",
  },
  "attendance.correct": {
    label: "Direct Corrections",
    description: "Directly fix missed punches and attendance statuses",
  },
  "attendance.upload": {
    label: "Upload Attendance",
    description: "Upload, validate, and import punch logs or daily summaries",
  },
  "attendance.export": {
    label: "Export Timesheets",
    description: "Download monthly attendance records and work hour summaries",
  },
  "attendance.configure": {
    label: "Shift & Attendance Rules",
    description: "Configure work shifts, late grace periods, and auto-punch rules",
  },
  "attendance.payroll_exception": {
    label: "Payroll Cutoff Override",
    description: "Correct attendance logs for past locked payroll periods",
  },

  // Payroll & Salary Structure
  "payroll.view": {
    label: "View Payroll Records",
    description: "View monthly payroll runs and every payslip in them",
  },
  "payroll.create": {
    label: "Run Payroll",
    description: "Start payroll for a month and calculate draft payslips",
  },
  "payroll.edit": {
    label: "Edit Payroll Inputs",
    description:
      "Recalculate, add one-off earnings or deductions, and finalize, skip or publish payslips",
  },
  "payroll.delete": {
    label: "Cancel Payroll Run",
    description: "Delete a payroll run that has no published payslips",
  },
  "payroll.export": {
    label: "Export Pay Register",
    description: "Download the payroll register as a spreadsheet",
  },
  "form16.view": {
    label: "View Form 16",
    description: "See and download other employees' Form 16 documents",
  },
  "form16.manage": {
    label: "Manage Form 16",
    description: "Upload, match, publish, replace and withdraw Form 16 documents",
  },
  "compensation.view": {
    label: "View Salary Slabs",
    description: "View compensation templates and salary component breakdowns",
  },
  "compensation.assign": {
    label: "Assign Salary to Staff",
    description: "Assign compensation structures and CTC revisions to employees",
  },
  "compensation.components.manage": {
    label: "Manage Salary Components",
    description: "Define allowances, deductions, PF, ESI, and tax formulas",
  },
  "compensation.templates.manage": {
    label: "Manage Salary Templates",
    description: "Create and edit salary grade templates across designations",
  },

  // Reimbursements
  "reimbursement.categories.manage": {
    label: "Manage Expense Policies",
    description: "Define reimbursement categories, spending limits, and receipt rules",
  },
  "reimbursement.claims.review": {
    label: "Review Claims (Level 1)",
    description: "Perform initial manager review and verification on submitted claims",
  },
  "reimbursement.claims.finance_approve": {
    label: "Finance Payout Approval",
    description: "Grant final finance sign-off for expense disbursement",
  },
  "reimbursement.disbursement.manage": {
    label: "Process Disbursements",
    description: "Execute or record payouts for approved reimbursement claims",
  },
  "reimbursement.reports.view": {
    label: "View Expense Reports",
    description: "Access department and entity-wide reimbursement spending analytics",
  },

  // Exit & Resignation
  "exit.view": {
    label: "View Exit Pipeline",
    description: "View employee resignation requests and active offboarding cases",
  },
  "exit.acknowledge": {
    label: "Acknowledge Resignation",
    description: "Accept, negotiate, or decline employee voluntary resignation requests",
  },
  "exit.create_offboarding": {
    label: "Initiate Offboarding",
    description: "Start offboarding and clearance workflows for an employee",
  },
  "exit.manage_pipeline": {
    label: "Manage Clearance Tasks",
    description: "Track departmental handovers, asset returns, and clearance approvals",
  },
  "exit.waive_clearance": {
    label: "Waive Clearance Items",
    description: "Waive pending clearance requirements when needed",
  },
  "exit.configure_fields": {
    label: "Configure Exit Policies",
    description: "Set notice period durations, exit checklists, and interview forms",
  },

  // Rewards & Recognition
  "rewards.view": {
    label: "View Nominations & Results",
    description: "See every cycle, who nominated whom, citations, and live vote counts",
  },
  "rewards.manage": {
    label: "Run Reward Cycles",
    description:
      "Start, close, and reopen phases, edit closing dates, write group citations, and remove nominations",
  },
  "rewards.announce": {
    label: "Announce Winners",
    description: "Choose and announce the monthly winners, and correct an announcement",
  },
  "rewards.leadership_pick": {
    label: "Pick Leadership Choice",
    description: "Vote for the Leadership Choice award instead of Employee's Choice",
  },

  // Administration
  "company.read": {
    label: "View Entity Profile",
    description: "View company profile, legal details, and registered offices",
  },
  "company.manage": {
    label: "Edit Entity Profile",
    description: "Update company details, branding assets, and office addresses",
  },
  "roles.manage": {
    label: "Manage Permissions (UAM)",
    description: "Grant and configure access permissions for job titles",
  },
  "audit.view": {
    label: "View Activity Log",
    description: "Browse detailed audit trail of changes made across the entity",
  },
  "audit.export": {
    label: "Export Audit Log",
    description: "Download activity logs for security and compliance audits",
  },
  "settings.manage": {
    label: "Entity Settings",
    description: "Manage global entity security rules and configuration options",
  },
};

const permissionInfo = (permission: { id: string; name: string; action: string }) => {
  const meta = PERMISSION_FRIENDLY_META[permission.id];
  if (meta) {
    return meta;
  }
  const actionLabel = ACTION_LABELS[permission.action] || permission.action;
  return {
    label: permission.name || actionLabel,
    description: `Grant ability to ${actionLabel.toLowerCase()} records in this section.`,
  };
};

const uniqueById = <T extends { id: string }>(rows: T[]) => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.id)) {
      return false;
    }
    seen.add(row.id);
    return true;
  });
};

const snapshot = (draft: Draft) =>
  JSON.stringify({
    modules: [...draft.modules].toSorted(),
    features: [...draft.features].toSorted(),
    grants: [...draft.grants]
      .map((row) => ({ permission: row.permission, scope: row.scope }))
      .toSorted((a, b) => a.permission.localeCompare(b.permission)),
  });

const fromConfig = (config: AccessConfig): Draft => ({
  modules: [...(config.modules || [])],
  features: [...(config.features || [])],
  permissions: [...(config.permissions || [])],
  grants: (config.grants || []).map((row) => ({
    permission: row.permission,
    scope: row.scope || "ORGANIZATION",
  })),
});

const grantFor = (
  permissionId: string,
  existing: AccessGrant[],
  catalog: AccessCatalog,
): AccessGrant => {
  const kept = existing.find((row) => row.permission === permissionId);
  if (kept) {
    return kept;
  }
  const permission = catalog.permissions.find((row) => row.id === permissionId);
  const feature = catalog.features.find((row) => row.id === permission?.featureId);
  return { permission: permissionId, scope: feature?.defaultScope || "ORGANIZATION" };
};

const draftFromPermissionIds = (
  permissionIds: string[],
  catalog: AccessCatalog,
  existing: AccessGrant[],
): Draft => {
  const selected = [...new Set(permissionIds)];
  const features: string[] = [];
  const modules: string[] = [];
  for (const id of selected) {
    const permission = catalog.permissions.find((row) => row.id === id);
    if (!permission) {
      continue;
    }
    if (!features.includes(permission.featureId)) {
      features.push(permission.featureId);
    }
    const feature = catalog.features.find((row) => row.id === permission.featureId);
    if (feature && !modules.includes(feature.moduleId)) {
      modules.push(feature.moduleId);
    }
  }
  for (const feature of catalog.features) {
    if (feature.locked && !features.includes(feature.id)) {
      features.push(feature.id);
    }
  }
  for (const module of catalog.modules) {
    if (module.locked && !modules.includes(module.id)) {
      modules.push(module.id);
    }
  }
  return {
    modules,
    features,
    permissions: selected,
    grants: selected.map((id) => grantFor(id, existing, catalog)),
  };
};

const mapError = (err: unknown, fallback: string) => {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return "You don't have permission to modify access settings.";
    }
    if (err.status >= 500 || err.code === "network_error") {
      return "Unable to update access configuration. Please try again.";
    }
    return err.message || fallback;
  }
  return fallback;
};

const matches = (needle: string, ...values: Array<string | null | undefined>) => {
  if (!needle) {
    return true;
  }
  return values.some((value) => (value || "").toLowerCase().includes(needle));
};

export default function OrgAccessPage({
  permissions,
  onDirtyChange,
}: {
  permissions: string[];
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams] = useSearchParams();
  const canManage = permissions.includes("roles.manage");
  const [roles, setRoles] = useState<AccessRole[] | null>(null);
  const [catalog, setCatalog] = useState<AccessCatalog | null>(null);
  const [structureContext, setStructureContext] = useState<AccessStructureContext | null>(null);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [configs, setConfigs] = useState<Record<string, AccessRoleConfig>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pendingRoleId, setPendingRoleId] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [openModules, setOpenModules] = useState<Set<string>>(new Set());
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyQuery, setCopyQuery] = useState("");
  const [listOverflow, setListOverflow] = useState(false);
  const copyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    const [rolesBody, catalogBody, structureBody] = await Promise.all([
      api<{ success: true; data: AccessRole[] }>("/api/org/access-roles"),
      api<{ success: true; data: AccessCatalog }>("/api/org/access-roles/catalog"),
      api<{ success: true; data: AccessStructureContext }>(
        "/api/org/access-roles/structure-context",
      ).catch(() => null),
    ]);
    setRoles(rolesBody.data);
    setCatalog(catalogBody.data);
    setStructureContext(structureBody?.data ?? null);
  };

  useEffect(() => {
    void load().catch((err) => showError(mapError(err, "Could not load access roles.")));
  }, [showError]);

  const dirty = Boolean(draft) && snapshot(draft!) !== baseline;

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    setEditing(false);
  }, [expandedId]);

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (!copyOpen) {
      return;
    }
    const onPointer = (event: MouseEvent) => {
      if (copyRef.current && !copyRef.current.contains(event.target as Node)) {
        setCopyOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCopyOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [copyOpen]);

  const fetchConfig = async (key: string) => {
    const cached = configs[key];
    if (cached) {
      return cached;
    }
    const isJobRole = key.startsWith("jr:");
    const body = isJobRole
      ? await api<{
          success: true;
          data: AccessRoleConfig & { jobRole: { id: string; name: string } };
        }>(`/api/org/job-roles/${key.slice(3)}/access`)
      : await api<{ success: true; data: AccessRoleConfig }>(`/api/org/access-roles/${key}/access`);
    const config = body.data;
    setConfigs((current) => ({ ...current, [key]: config }));
    return config;
  };

  const selectKey = async (key: string) => {
    if (expandedId === key) {
      return;
    }
    if (dirty) {
      setPendingRoleId(key);
      setConfirmLeave(true);
      return;
    }
    await expandRole(key);
  };

  const expandRole = async (key: string) => {
    const config = await fetchConfig(key);
    const next = fromConfig(config);
    setDraft(next);
    setBaseline(snapshot(next));
    setExpandedId(key);
    setCopyOpen(false);
    setCopyQuery("");
  };

  const discardAndSwitch = async () => {
    const nextId = pendingRoleId;
    setConfirmLeave(false);
    setPendingRoleId(null);
    if (!nextId) {
      setExpandedId(null);
      setDraft(null);
      setBaseline("");
      return;
    }
    await expandRole(nextId);
  };

  const discardChanges = () => {
    if (!expandedId || !configs[expandedId]) {
      return;
    }
    const next = fromConfig(configs[expandedId]);
    setDraft(next);
    setBaseline(snapshot(next));
  };

  const togglePermission = (permissionId: string, locked: boolean, role: AccessRole) => {
    if (!draft || locked || !canManage || !editing || !catalog) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const selected = new Set(current.permissions);
      const turningOff = selected.has(permissionId);
      if (turningOff) {
        selected.delete(permissionId);
      } else {
        selected.add(permissionId);
      }
      if (
        !turningOff &&
        (permissionId === "people.invite" || permissionId === "people.bulk_onboard")
      ) {
        selected.add("people.read");
      }
      if (role.protected && permissionId === "roles.manage" && turningOff) {
        return current;
      }
      return draftFromPermissionIds([...selected], catalog, current.grants);
    });
  };

  const setModuleSelection = (moduleId: string, selected: boolean, role: AccessRole) => {
    if (!draft || !canManage || !editing || !catalog) {
      return;
    }
    const group = capabilityGroups.find((row) => row.module.id === moduleId);
    if (!group) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const next = new Set(current.permissions);
      for (const feature of group.features) {
        for (const permission of feature.permissions) {
          const locked = permission.locked || (role.protected && permission.id === "roles.manage");
          if (locked) {
            continue;
          }
          if (selected) {
            next.add(permission.id);
          } else {
            next.delete(permission.id);
          }
        }
      }
      return draftFromPermissionIds([...next], catalog, current.grants);
    });
  };

  const setFeatureSelection = (
    featurePermissions: Array<{ id: string; locked: boolean }>,
    selected: boolean,
    role: AccessRole,
  ) => {
    if (!draft || !canManage || !editing || !catalog) {
      return;
    }
    setDraft((current) => {
      if (!current) {
        return current;
      }
      const next = new Set(current.permissions);
      for (const permission of featurePermissions) {
        const locked = permission.locked || (role.protected && permission.id === "roles.manage");
        if (locked) {
          continue;
        }
        if (selected) {
          next.add(permission.id);
        } else {
          next.delete(permission.id);
        }
      }
      return draftFromPermissionIds([...next], catalog, current.grants);
    });
  };

  const copyFromRole = async (key: string) => {
    if (!catalog || !draft || !editing || key === expandedId) {
      return;
    }
    try {
      const config = await fetchConfig(key);
      setDraft(fromConfig(config));
      setCopyOpen(false);
      setCopyQuery("");
    } catch (err) {
      showError(mapError(err, "Could not copy permissions."));
    }
  };

  const onSave = async () => {
    if (!expandedId || !draft || !editing || saving || !catalog) {
      return;
    }
    setSaving(true);
    try {
      const featureModuleIds = new Set(
        draft.features
          .map((featureId) => catalog.features.find((row) => row.id === featureId)?.moduleId)
          .filter((moduleId): moduleId is string => Boolean(moduleId)),
      );
      const modules = draft.modules.filter(
        (moduleId) =>
          catalog.modules.find((row) => row.id === moduleId)?.locked ||
          featureModuleIds.has(moduleId),
      );

      const features = draft.features.filter((featureId) => {
        const feature = catalog.features.find((row) => row.id === featureId);
        return feature && (feature.locked || modules.includes(feature.moduleId));
      });

      let grants = draft.grants.filter((row) => {
        const permission = catalog.permissions.find((item) => item.id === row.permission);
        return permission && (permission.locked || features.includes(permission.featureId));
      });

      for (const featureId of features) {
        const feature = catalog.features.find((row) => row.id === featureId);
        if (!feature || feature.locked) {
          continue;
        }
        const hasPermission = grants.some((row) => {
          const permission = catalog.permissions.find((item) => item.id === row.permission);
          return permission?.featureId === featureId;
        });
        if (!hasPermission) {
          const view =
            catalog.permissions.find(
              (permission) => permission.featureId === featureId && permission.action === "view",
            ) || catalog.permissions.find((permission) => permission.featureId === featureId);
          if (view) {
            grants.push(grantFor(view.id, draft.grants, catalog));
          }
        }
      }

      const isJobRole = expandedId.startsWith("jr:");
      const body = isJobRole
        ? await api<{ success: true; message: string; data: AccessRoleConfig }>(
            `/api/org/job-roles/${expandedId.slice(3)}/access`,
            {
              method: "PUT",
              body: JSON.stringify({
                modules,
                features,
                permissions: grants.map((row) => ({
                  id: row.permission,
                  scope: row.scope,
                })),
              }),
            },
          )
        : await api<{ success: true; message: string; data: AccessRoleConfig }>(
            `/api/org/access-roles/${expandedId}/access`,
            {
              method: "PUT",
              body: JSON.stringify({
                modules,
                features,
                permissions: grants.map((row) => ({
                  id: row.permission,
                  scope: row.scope,
                })),
              }),
            },
          );

      const message = body.message || "Access saved.";
      const next = fromConfig(body.data);
      setConfigs((current) => ({ ...current, [expandedId]: body.data }));
      setDraft(next);
      setBaseline(snapshot(next));
      setEditing(false);
      showSuccess(message);
    } catch (err) {
      if (err instanceof ApiError && err.fields) {
        const first = Object.values(err.fields)[0];
        if (first) {
          showError(first);
        }
      } else {
        showError(mapError(err, "Unable to update access configuration. Please try again."));
      }
    } finally {
      setSaving(false);
    }
  };

  const needle = search.trim().toLowerCase();

  const capabilityGroups = useMemo(() => {
    if (!catalog) {
      return [];
    }
    const configurableFeatures = uniqueById(
      catalog.features.filter(
        (feature) =>
          !feature.locked &&
          // UI-only: announcements permissions still exist on the API until that feature ships.
          feature.id !== "announcements",
      ),
    );
    const featureMap = new Map(configurableFeatures.map((f) => [f.id, f]));

    const fallbackSection = (feature: (typeof configurableFeatures)[0]) => {
      if (feature.moduleId === "payroll") return "finance";
      if (feature.moduleId === "administration") return "admin";
      return "management";
    };

    return SIDEBAR_SECTIONS.map((section) => {
      const sectionFeatures: typeof configurableFeatures = [];
      const assignedIds = new Set<string>();

      for (const fId of section.featureIds) {
        const feat = featureMap.get(fId);
        if (feat) {
          sectionFeatures.push(feat);
          assignedIds.add(fId);
        }
      }

      for (const feat of configurableFeatures) {
        if (!assignedIds.has(feat.id) && fallbackSection(feat) === section.id) {
          sectionFeatures.push(feat);
          assignedIds.add(feat.id);
        }
      }

      return {
        module: {
          id: section.id,
          name: section.name,
          description: section.description,
          locked: false,
          productModuleId: section.id,
        },
        Icon: section.Icon,
        features: sectionFeatures.map((feature) => ({
          feature,
          permissions: uniqueById(
            catalog.permissions.filter(
              (permission) => !permission.locked && permission.featureId === feature.id,
            ),
          ),
        })),
      };
    }).filter((group) => group.features.length > 0);
  }, [catalog]);

  useEffect(() => {
    if (!capabilityGroups.length) {
      return;
    }
    setOpenModules((current) => {
      if (current.size) {
        return current;
      }
      return new Set(capabilityGroups.map((group) => group.module.id));
    });
  }, [capabilityGroups]);

  const flatJobRoles = useMemo(() => {
    const rows: Array<{ id: string; name: string; departmentName: string }> = [];
    const seen = new Set<string>();
    for (const department of structureContext?.departments ?? []) {
      for (const role of uniqueById(department.jobRoles)) {
        if (seen.has(role.id)) {
          continue;
        }
        seen.add(role.id);
        rows.push({ ...role, departmentName: department.name });
      }
    }
    return rows;
  }, [structureContext]);

  const visibleJobRoles = useMemo(() => {
    if (!needle) {
      return flatJobRoles;
    }
    return flatJobRoles.filter((role) => matches(needle, role.name, role.departmentName));
  }, [flatJobRoles, needle]);

  const rolesByDepartment = useMemo(() => {
    const map = new Map<string, typeof flatJobRoles>();
    for (const role of visibleJobRoles) {
      const list = map.get(role.departmentName) || [];
      list.push(role);
      map.set(role.departmentName, list);
    }
    return Array.from(map.entries()).toSorted(([a], [b]) => a.localeCompare(b));
  }, [visibleJobRoles]);

  const selectedPermissions = new Set(draft?.permissions || []);
  const expandedAdminRole = roles?.find((role) => role.id === expandedId) ?? null;
  const expandedJobRole =
    expandedId?.startsWith("jr:") && structureContext
      ? (flatJobRoles.find((row) => row.id === expandedId.slice(3)) ?? null)
      : null;
  const configRole: AccessRole | null = expandedAdminRole
    ? expandedAdminRole
    : expandedJobRole
      ? {
          id: expandedId!,
          slug: "job_role",
          name: expandedJobRole.name,
          description: expandedJobRole.departmentName,
          isSystem: false,
          protected: false,
          updatedAt: "",
        }
      : null;

  useEffect(() => {
    if (expandedId) {
      return;
    }
    if (!structureContext) {
      return;
    }
    const jobRoleId = searchParams.get("jobRole")?.trim();
    if (jobRoleId) {
      void expandRole(`jr:${jobRoleId}`).catch((err) =>
        showError(mapError(err, "Could not load job title access.")),
      );
      return;
    }
    const firstJobRole = flatJobRoles[0];
    if (!firstJobRole) {
      return;
    }
    void expandRole(`jr:${firstJobRole.id}`).catch((err) =>
      showError(mapError(err, "Could not load job title access.")),
    );
  }, [expandedId, flatJobRoles, searchParams, showError, structureContext]);

  const copyTargets = useMemo(() => {
    const q = copyQuery.trim().toLowerCase();
    const items = flatJobRoles
      .filter((role) => `jr:${role.id}` !== expandedId)
      .map((role) => {
        const clashes =
          flatJobRoles.filter(
            (row) => row.name.trim().toLowerCase() === role.name.trim().toLowerCase(),
          ).length > 1;
        return {
          key: `jr:${role.id}`,
          name: clashes ? `${role.name} · ${role.departmentName}` : role.name,
        };
      });
    if (!q) {
      return items;
    }
    return items.filter((item) => item.name.toLowerCase().includes(q));
  }, [copyQuery, expandedId, flatJobRoles]);

  useEffect(() => {
    const node = listRef.current;
    if (!node) {
      setListOverflow(false);
      return;
    }
    const update = () => setListOverflow(node.scrollHeight > node.clientHeight + 8);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, [visibleJobRoles, search]);

  const roleCount = flatJobRoles.length;
  const moduleSelectedCount = (moduleId: string) => {
    const group = capabilityGroups.find((row) => row.module.id === moduleId);
    if (!group) {
      return { on: 0, total: 0 };
    }
    const ids = group.features.flatMap((row) => row.permissions.map((permission) => permission.id));
    return {
      on: ids.filter((id) => selectedPermissions.has(id)).length,
      total: ids.length,
    };
  };

  const openRole = (key: string, fallback: string) => {
    void selectKey(key).catch((err) => showError(mapError(err, fallback)));
  };

  const toggleModule = (moduleId: string) => {
    setOpenModules((current) => {
      const next = new Set(current);
      if (next.has(moduleId)) {
        next.delete(moduleId);
      } else {
        next.add(moduleId);
      }
      return next;
    });
  };

  const structureReady = Boolean(structureContext);
  const hasJobTitles = flatJobRoles.length > 0;
  const showJobTitleSetup = structureReady && !hasJobTitles;

  return (
    <div className="org-stack access-page">
      <header className="access-page-head">
        <div className="access-page-title-row">
          <div>
            <h1>Access &amp; Permissions</h1>
            <p className="access-page-subtitle">
              Assign permissions to job titles across your entity
            </p>
          </div>
          {structureReady && hasJobTitles ? (
            <span className="access-page-meta-badge">
              {roleCount} {roleCount === 1 ? "job title" : "job titles"}
            </span>
          ) : null}
        </div>
      </header>

      {!structureReady ? (
        <section className="card access-board access-board-loading">
          <LoadingMark label="Loading access" />
        </section>
      ) : showJobTitleSetup ? (
        <section className="card access-board access-board-empty" aria-label="Job titles required">
          <div className="struct-empty-panel is-access-empty">
            <BriefcaseBusiness size={28} strokeWidth={1.8} aria-hidden />
            <h3>Add a job title to continue</h3>
            <p>
              Permissions are assigned to job titles. A platform administrator creates job titles in
              Superadmin under Entity structure. Return here to set access once a title exists.
            </p>
          </div>
        </section>
      ) : (
        <section className="card access-board">
          <aside className="access-role-pane">
            <div className="access-role-pane-tools">
              <label className="access-search">
                <Search size={16} aria-hidden />
                <span className="sr-only">Search job titles</span>
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search job titles…"
                />
              </label>
            </div>

            <div className="access-role-list-wrap">
              <div
                className="access-role-list"
                ref={listRef}
                role="tablist"
                aria-label="Job titles"
              >
                {rolesByDepartment.map(([deptName, deptRoles]) => (
                  <div key={deptName} className="access-dept-group">
                    <div className="access-dept-header">
                      <span>{deptName}</span>
                      <span className="access-dept-count">{deptRoles.length}</span>
                    </div>
                    {deptRoles.map((role) => {
                      const key = `jr:${role.id}`;
                      return (
                        <button
                          key={role.id}
                          type="button"
                          role="tab"
                          aria-selected={expandedId === key}
                          className={`access-role-item${expandedId === key ? " is-active" : ""}`}
                          onClick={() => openRole(key, "Could not load job title access.")}
                        >
                          <span className="access-role-item-name">{role.name}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}

                {!visibleJobRoles.length ? (
                  <p className="hint access-role-empty">No job titles match your search.</p>
                ) : null}
              </div>
              {listOverflow ? (
                <div className="access-role-list-more" aria-hidden>
                  <ChevronDown size={16} />
                </div>
              ) : null}
            </div>
          </aside>

          <section className="access-detail">
            {draft && catalog && configRole ? (
              <>
                <div className="access-detail-head">
                  <div>
                    <div className="access-detail-title">
                      <h2>{configRole.name}</h2>
                    </div>
                    {configRole.description ? (
                      <p className="access-detail-lede">{configRole.description}</p>
                    ) : null}
                  </div>
                  {canManage && editing && copyTargets.length ? (
                    <div className="access-copy" ref={copyRef}>
                      <button
                        type="button"
                        className="access-copy-trigger"
                        aria-expanded={copyOpen}
                        onClick={() => setCopyOpen((open) => !open)}
                      >
                        <Copy size={16} aria-hidden />
                        Copy permissions from…
                      </button>
                      {copyOpen ? (
                        <div className="access-copy-menu">
                          <p>Copy permissions from</p>
                          <label className="access-copy-search">
                            <Search size={14} aria-hidden />
                            <span className="sr-only">Search roles to copy</span>
                            <input
                              value={copyQuery}
                              onChange={(event) => setCopyQuery(event.target.value)}
                              placeholder="Search roles…"
                            />
                          </label>
                          <div className="access-copy-list">
                            {copyTargets.length ? (
                              copyTargets.map((item) => (
                                <button
                                  key={item.key}
                                  type="button"
                                  onClick={() => void copyFromRole(item.key)}
                                >
                                  {item.name}
                                </button>
                              ))
                            ) : (
                              <p className="hint">No matching roles.</p>
                            )}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="access-config">
                  {capabilityGroups.length ? (
                    <div className="access-capability-groups">
                      {capabilityGroups.map(({ module, features, Icon }) => {
                        const open = openModules.has(module.id);
                        const counts = moduleSelectedCount(module.id);
                        return (
                          <section
                            key={module.id}
                            className={`access-module-group${open ? " is-open" : ""}`}
                          >
                            <div className="access-module-head">
                              <button
                                type="button"
                                className="access-module-toggle"
                                aria-expanded={open}
                                onClick={() => toggleModule(module.id)}
                              >
                                <ChevronDown size={16} aria-hidden />
                                {Icon ? (
                                  <Icon
                                    size={16}
                                    strokeWidth={2.1}
                                    className="access-module-icon"
                                    aria-hidden
                                  />
                                ) : null}
                                <span>
                                  <strong>{module.name}</strong>
                                  <em>
                                    {counts.on}/{counts.total} selected
                                  </em>
                                </span>
                              </button>
                              {canManage && editing ? (
                                <div className="access-module-actions">
                                  <button
                                    type="button"
                                    onClick={() => setModuleSelection(module.id, true, configRole)}
                                  >
                                    Select all
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setModuleSelection(module.id, false, configRole)}
                                  >
                                    Clear all
                                  </button>
                                </div>
                              ) : null}
                            </div>
                            <div className="access-module-body">
                              <div className="access-module-body-inner">
                                <ul className="access-feature-list">
                                  {features.map(({ feature, permissions: featurePermissions }) => {
                                    const featureName = FEATURE_LABELS[feature.id] || feature.name;
                                    const featureDesc =
                                      FEATURE_DESCRIPTIONS[feature.id] || feature.description;
                                    return (
                                      <li key={feature.id} className="access-feature-card">
                                        <div className="access-feature-card-head">
                                          <div className="access-feature-card-info">
                                            <strong>{featureName}</strong>
                                            {featureDesc ? <p>{featureDesc}</p> : null}
                                          </div>
                                          {canManage && editing && featurePermissions.length > 1 ? (
                                            <div className="access-feature-actions">
                                              <button
                                                type="button"
                                                className="access-feature-quick-btn"
                                                onClick={() =>
                                                  setFeatureSelection(
                                                    featurePermissions,
                                                    true,
                                                    configRole,
                                                  )
                                                }
                                              >
                                                Select all
                                              </button>
                                              <span className="uam-picker-divider">•</span>
                                              <button
                                                type="button"
                                                className="access-feature-quick-btn"
                                                onClick={() =>
                                                  setFeatureSelection(
                                                    featurePermissions,
                                                    false,
                                                    configRole,
                                                  )
                                                }
                                              >
                                                Clear all
                                              </button>
                                            </div>
                                          ) : null}
                                        </div>

                                        {featurePermissions.length ? (
                                          <div
                                            className="access-permission-grid"
                                            role="group"
                                            aria-label={`${featureName} permissions`}
                                          >
                                            {featurePermissions.map((permission) => {
                                              const locked =
                                                permission.locked ||
                                                (configRole.protected &&
                                                  permission.id === "roles.manage");
                                              const isChecked = selectedPermissions.has(
                                                permission.id,
                                              );
                                              const info = permissionInfo(permission);
                                              return (
                                                <label
                                                  key={permission.id}
                                                  className={`access-permission-box${isChecked ? " is-selected" : ""}${locked ? " is-locked" : ""}`}
                                                >
                                                  <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    disabled={locked || !canManage || !editing}
                                                    onChange={() =>
                                                      togglePermission(
                                                        permission.id,
                                                        locked,
                                                        configRole,
                                                      )
                                                    }
                                                  />
                                                  <div className="access-permission-box-copy">
                                                    <span className="access-permission-box-title">
                                                      <span>{info.label}</span>
                                                    </span>
                                                    <span className="access-permission-box-desc">
                                                      {info.description}
                                                    </span>
                                                  </div>
                                                </label>
                                              );
                                            })}
                                          </div>
                                        ) : null}
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            </div>
                          </section>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="hint">No access items are enabled for this entity yet.</p>
                  )}

                  {!canManage ? (
                    <p className="hint">
                      You don&apos;t have permission to modify access settings.
                    </p>
                  ) : null}
                </div>

                {canManage ? (
                  <div className={`access-save-bar${editing && dirty ? " is-dirty" : ""}`}>
                    {editing ? (
                      <>
                        <p className="access-save-status">
                          {dirty ? (
                            <>
                              <span className="access-save-dot" aria-hidden />
                              Unsaved changes
                            </>
                          ) : (
                            <span>Editing access</span>
                          )}
                        </p>
                        <div className="access-save-actions">
                          <button
                            type="button"
                            className="access-btn-ghost"
                            disabled={saving}
                            onClick={() => {
                              discardChanges();
                              setEditing(false);
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="access-btn-primary"
                            disabled={!dirty || saving}
                            onClick={() => void onSave()}
                          >
                            {saving ? "Saving…" : "Save changes"}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="access-save-status">
                          <span>View only</span>
                        </p>
                        <div className="access-save-actions">
                          <button
                            type="button"
                            className="access-btn-primary"
                            onClick={() => setEditing(true)}
                          >
                            Edit
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </>
            ) : pendingRoleId ? (
              <div className="access-detail-empty">
                <LoadingMark label="Loading job title" />
              </div>
            ) : (
              <div className="access-detail-empty">
                <p>Select a job title to view and manage its permissions.</p>
              </div>
            )}
          </section>
        </section>
      )}

      {confirmLeave ? (
        <div className="access-modal-overlay" role="presentation">
          <div
            className="access-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="access-unsaved-title"
          >
            <div className="access-modal-head">
              <h2 id="access-unsaved-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved changes. Are you sure you want to leave?</p>
            <div className="access-modal-actions">
              <button
                type="button"
                className="access-btn-ghost"
                onClick={() => setConfirmLeave(false)}
              >
                Continue editing
              </button>
              <button
                type="button"
                className="access-btn-primary"
                onClick={() => void discardAndSwitch()}
              >
                Discard changes
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
