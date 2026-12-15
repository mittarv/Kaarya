import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import {
  directoryPageBounds,
  directoryOrderBy,
  membershipSearchFilter,
  orgAdminExclusion,
  rosterMembershipFilter,
} from "../../lib/people-directory-query.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import type { Permission } from "../../lib/permissions.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { moduleEnabled } from "../../middleware/module-enabled.js";
import { ACTIVE_EMPLOYMENT_STATUSES } from "../leave/leave.constants.js";
import * as leaveService from "../leave/leave.service.js";
import {
  membershipIdsForLeaveReadScope,
  membershipIdsForLeaveScope,
} from "../leave/leave-scope.js";

const router = Router();
router.use(requireAuth, requireOrgMember);

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const LEAVE_TEAM_PERMISSIONS = [
  "leave.view",
  "leave.approve",
  "leave.edit",
  "leave.delete",
] as const satisfies readonly Permission[];

const rosterQuery = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    perPage: z.coerce.number().int().min(1).max(100).default(100),
    search: z.string().trim().max(100).default(""),
    tracker: z.enum(["attendance", "leave"]).optional(),
    membershipId: z.string().trim().min(1).optional(),
  })
  .strict();

type ScopeAccess = { membershipIds: Set<string> | null; enabled: boolean };

const idsForPermission = async (
  req: AuthedRequest,
  permission: Permission,
  enabled: boolean,
): Promise<ScopeAccess> => {
  if (!enabled || !req.permissions?.includes(permission)) {
    return { membershipIds: new Set(), enabled: false };
  }
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) return { membershipIds: new Set(), enabled: false };
  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) return { membershipIds: null, enabled: true };
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return { membershipIds: new Set(rows.map((row) => row.id)), enabled: true };
};

const serializeTrackerEmployee = (
  row: {
    id: string;
    employeeNumber: string | null;
    user: { firstName: string | null; lastName: string | null };
  },
  attendance: ScopeAccess,
  leave: ScopeAccess,
) => ({
  membershipId: row.id,
  firstName: row.user.firstName,
  lastName: row.user.lastName,
  employeeNumber: row.employeeNumber,
  canViewAttendance:
    attendance.enabled &&
    (attendance.membershipIds === null || attendance.membershipIds.has(row.id)),
  canViewLeave: leave.enabled && (leave.membershipIds === null || leave.membershipIds.has(row.id)),
  canRecordLeave: false,
});

const serializeRecordLeaveEmployee = (row: {
  id: string;
  employeeNumber: string | null;
  user: { firstName: string | null; lastName: string | null };
}) => ({
  membershipId: row.id,
  firstName: row.user.firstName,
  lastName: row.user.lastName,
  employeeNumber: row.employeeNumber,
  canViewAttendance: false,
  canViewLeave: false,
  canRecordLeave: true,
});

const loadRosterRows = async (
  req: AuthedRequest,
  input: { page: number; perPage: number; search: string; membershipId?: string },
  allowedIds: string[] | null,
  eligibility: "tracker" | "record-leave" | "adjust-balance" = "tracker",
) => {
  const where: Prisma.MembershipWhereInput = {
    organizationId: req.organizationId!,
    ...(eligibility === "record-leave"
      ? { employmentStatus: { in: [...ACTIVE_EMPLOYMENT_STATUSES] } }
      : { ...orgAdminExclusion(), ...rosterMembershipFilter("onboarded") }),
    ...(eligibility === "record-leave"
      ? {
          id:
            allowedIds === null
              ? { not: req.membershipId }
              : { in: allowedIds, not: req.membershipId },
        }
      : eligibility === "adjust-balance"
        ? allowedIds === null
          ? {}
          : { id: { in: allowedIds } }
        : allowedIds === null
          ? {}
          : { id: { in: allowedIds } }),
  };
  const search = membershipSearchFilter(input.search);
  if (search) where.AND = [...(Array.isArray(where.AND) ? where.AND : []), search];
  if (input.membershipId) {
    where.AND = [...(Array.isArray(where.AND) ? where.AND : []), { id: input.membershipId }];
  }
  const { page, perPage, skip, take } = directoryPageBounds(input.page, input.perPage);
  const [total, rows] = await Promise.all([
    prisma.membership.count({ where }),
    prisma.membership.findMany({
      where,
      orderBy:
        eligibility === "tracker"
          ? [...directoryOrderBy("name", "asc"), { id: "asc" }]
          : directoryOrderBy("name", "asc"),
      skip,
      take,
      select: {
        id: true,
        employeeNumber: true,
        user: { select: { firstName: true, lastName: true } },
      },
    }),
  ]);
  return {
    rows,
    pagination: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) },
  };
};

/** GET /api/org/tracker/employees — minimal roster scoped to tracker permissions. */
router.get(
  "/employees",
  runAsync(async (req, res) => {
    const parsed = rosterQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid employee roster query.",
        code: "validation_error",
      });
      return;
    }
    if (
      parsed.data.membershipId &&
      ["page", "perPage", "search"].some((key) => req.query[key] !== undefined)
    ) {
      res.status(400).json({
        success: false,
        message: "Membership lookup cannot be combined with search or pagination.",
        code: "validation_error",
      });
      return;
    }

    const [attendanceModule, leaveModule] = await Promise.all([
      moduleEnabled(req.organizationId!, "attendance"),
      moduleEnabled(req.organizationId!, "leave"),
    ]);
    const [attendance, leave] = await Promise.all([
      idsForPermission(req, "attendance.view", attendanceModule),
      leaveModule &&
      req.permissions?.some((permission) =>
        LEAVE_TEAM_PERMISSIONS.includes(permission as (typeof LEAVE_TEAM_PERMISSIONS)[number]),
      )
        ? membershipIdsForLeaveReadScope(req).then(({ membershipIds }) => ({
            membershipIds: membershipIds === null ? null : new Set(membershipIds),
            enabled: true,
          }))
        : Promise.resolve({ membershipIds: new Set<string>(), enabled: false }),
    ]);

    if (!attendance.enabled && !leave.enabled) {
      res.status(403).json({
        success: false,
        message: "Tracker employee access is required.",
        code: "forbidden",
      });
      return;
    }

    const selectedAccess =
      parsed.data.tracker === "attendance"
        ? attendance
        : parsed.data.tracker === "leave"
          ? leave
          : null;
    if (selectedAccess && !selectedAccess.enabled) {
      res.status(403).json({
        success: false,
        message: "Tracker employee access is required.",
        code: "forbidden",
      });
      return;
    }

    if (parsed.data.membershipId) {
      const row = await prisma.membership.findFirst({
        where: {
          id: parsed.data.membershipId,
          organizationId: req.organizationId!,
          ...orgAdminExclusion(),
          ...rosterMembershipFilter("onboarded"),
        },
        select: {
          id: true,
          employeeNumber: true,
          user: { select: { firstName: true, lastName: true } },
        },
      });
      const inAttendance = Boolean(
        row &&
        attendance.enabled &&
        (attendance.membershipIds === null || attendance.membershipIds.has(row.id)),
      );
      const inLeave = Boolean(
        row && leave.enabled && (leave.membershipIds === null || leave.membershipIds.has(row.id)),
      );
      const eligible =
        parsed.data.tracker === "attendance"
          ? inAttendance
          : parsed.data.tracker === "leave"
            ? inLeave
            : inAttendance || inLeave;
      if (!row || !eligible) {
        res
          .status(404)
          .json({ success: false, message: "Employee was not found.", code: "not_found" });
        return;
      }
      res.json({
        success: true,
        data: {
          members: [serializeTrackerEmployee(row, attendance, leave)],
          pagination: { page: 1, perPage: 1, total: 1, totalPages: 1 },
        },
      });
      return;
    }

    const restrictedIds = (selectedAccess ? [selectedAccess] : [attendance, leave]).reduce<
      string[]
    >((ids, access) => {
      if (access.enabled && access.membershipIds) ids.push(...access.membershipIds);
      return ids;
    }, []);
    const unrestricted = (selectedAccess ? [selectedAccess] : [attendance, leave]).some(
      (access) => access.enabled && access.membershipIds === null,
    );
    const allowedIds = unrestricted ? null : [...new Set(restrictedIds)];
    const { rows, pagination } = await loadRosterRows(req, parsed.data, allowedIds);

    res.json({
      success: true,
      data: {
        members: rows.map((row) => serializeTrackerEmployee(row, attendance, leave)),
        pagination,
      },
    });
  }),
);

/** GET /api/org/tracker/record-leave-employees — targets eligible under the record mutation. */
router.get(
  "/record-leave-employees",
  runAsync(async (req, res) => {
    const parsed = rosterQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid employee roster query.",
        code: "validation_error",
      });
      return;
    }
    if (
      parsed.data.membershipId &&
      ["page", "perPage", "search"].some((key) => req.query[key] !== undefined)
    ) {
      res.status(400).json({
        success: false,
        message: "Membership lookup cannot be combined with search or pagination.",
        code: "validation_error",
      });
      return;
    }
    const enabled = await moduleEnabled(req.organizationId!, "leave");
    if (
      !enabled ||
      !req.permissions?.some((permission) => ["leave.edit", "leave.approve"].includes(permission))
    ) {
      res.status(403).json({
        success: false,
        message: "Record Leave access is required.",
        code: "forbidden",
      });
      return;
    }

    // Keep this identical to POST /api/org/leave/requests/record, including edit-only callers.
    const { membershipIds } = await membershipIdsForLeaveScope(req, "leave.approve");
    const { rows, pagination } = await loadRosterRows(
      req,
      parsed.data,
      membershipIds,
      "record-leave",
    );
    if (parsed.data.membershipId && !rows.length) {
      res
        .status(404)
        .json({ success: false, message: "Employee was not found.", code: "not_found" });
      return;
    }
    res.json({
      success: true,
      data: { members: rows.map(serializeRecordLeaveEmployee), pagination },
    });
  }),
);

/** GET /api/org/tracker/adjust-balance-employees — targets in the adjustment permission scope. */
router.get(
  "/adjust-balance-employees",
  runAsync(async (req, res) => {
    const parsed = rosterQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid employee roster query.",
        code: "validation_error",
      });
      return;
    }
    if (
      parsed.data.membershipId &&
      ["page", "perPage", "search"].some((key) => req.query[key] !== undefined)
    ) {
      res.status(400).json({
        success: false,
        message: "Membership lookup cannot be combined with search or pagination.",
        code: "validation_error",
      });
      return;
    }
    const enabled = await moduleEnabled(req.organizationId!, "leave");
    if (!enabled || !req.permissions?.includes("leave.adjust")) {
      res.status(403).json({
        success: false,
        message: "Leave balance adjustment access is required.",
        code: "forbidden",
      });
      return;
    }
    const { membershipIds } = await membershipIdsForLeaveScope(req, "leave.adjust");
    const { rows, pagination } = await loadRosterRows(
      req,
      parsed.data,
      membershipIds,
      "adjust-balance",
    );
    if (parsed.data.membershipId && !rows.length) {
      res
        .status(404)
        .json({ success: false, message: "Employee was not found.", code: "not_found" });
      return;
    }
    res.json({
      success: true,
      data: {
        members: rows.map((row) => ({
          membershipId: row.id,
          firstName: row.user.firstName,
          lastName: row.user.lastName,
          employeeNumber: row.employeeNumber,
        })),
        pagination,
      },
    });
  }),
);

/** Minimal employee-specific data needed to validate an authorized balance adjustment. */
router.get(
  "/adjust-balance-context",
  requirePermission("leave.adjust"),
  runAsync(async (req, res) => {
    const membershipId = typeof req.query.membershipId === "string" ? req.query.membershipId : "";
    const enabled = await moduleEnabled(req.organizationId!, "leave");
    if (!enabled || !req.permissions?.includes("leave.adjust")) {
      res.status(403).json({
        success: false,
        message: "Leave balance adjustment access is required.",
        code: "forbidden",
      });
      return;
    }
    if (!membershipId) {
      res
        .status(400)
        .json({ success: false, message: "Select an employee.", code: "validation_error" });
      return;
    }
    const { membershipIds } = await membershipIdsForLeaveScope(req, "leave.adjust");
    if (membershipIds && !membershipIds.includes(membershipId)) {
      res.status(403).json({
        success: false,
        message: "Outside your leave adjustment scope.",
        code: "forbidden",
      });
      return;
    }
    const member = await prisma.membership.findFirst({
      where: { id: membershipId, organizationId: req.organizationId },
      select: { id: true },
    });
    if (!member) {
      res
        .status(404)
        .json({ success: false, message: "Employee was not found.", code: "not_found" });
      return;
    }
    const [leaveTypes, balances] = await Promise.all([
      prisma.leaveType.findMany({
        where: { organizationId: req.organizationId, status: "active" },
        orderBy: { name: "asc" },
        select: { id: true, name: true, code: true, status: true, negativeBalanceAllowed: true },
      }),
      leaveService.listBalances(req.organizationId!, membershipId),
    ]);
    res.json({
      success: true,
      data: {
        leaveTypes,
        balances: balances.map((row) => ({
          leaveTypeId: row.leaveTypeId,
          balance: row.balance,
          available: row.available,
        })),
      },
    });
  }),
);

export default router;
