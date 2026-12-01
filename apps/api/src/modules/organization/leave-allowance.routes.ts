import { Router, type NextFunction, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";

const router = Router();
type ScopeKind = "job-title" | "employee-type";
const scopeKind = (value: string): ScopeKind | null =>
  value === "job-title" || value === "employee-type" ? value : null;

const run =
  (handler: (req: AuthedRequest, res: Response) => Promise<void>) =>
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };

const scopeExists = async (kind: ScopeKind, id: string, organizationId: string) =>
  kind === "job-title"
    ? Boolean(
        await prisma.designation.findFirst({ where: { id, organizationId, deletedAt: null } }),
      )
    : Boolean(await prisma.employeeType.findFirst({ where: { id, organizationId } }));

router.get(
  "/:kind/:id",
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage"),
  run(async (req, res) => {
    const kind = scopeKind(String(req.params.kind));
    const id = String(req.params.id);
    const organizationId = req.organizationId!;
    if (!kind || !(await scopeExists(kind, id, organizationId))) {
      res.status(404).json({ success: false, message: "Employee type or job title not found." });
      return;
    }
    const [types, overrides] = await Promise.all([
      prisma.leaveType.findMany({
        where: { organizationId, status: "active", compOff: false },
        orderBy: { name: "asc" },
        select: { id: true, name: true, annualAllowance: true },
      }),
      prisma.leaveAllowanceOverride.findMany({
        where: { organizationId, scopeKind: kind, scopeId: id },
        select: { leaveTypeId: true, days: true },
      }),
    ]);
    res.json({ success: true, data: { types, overrides } });
  }),
);

router.put(
  "/:kind/:id",
  requireAuth,
  requirePermission("structure.manage"),
  run(async (req, res) => {
    const kind = scopeKind(String(req.params.kind));
    const id = String(req.params.id);
    const organizationId = req.organizationId!;
    if (!kind || !(await scopeExists(kind, id, organizationId))) {
      res.status(404).json({ success: false, message: "Employee type or job title not found." });
      return;
    }
    const rows: unknown = req.body?.overrides;
    if (
      !Array.isArray(rows) ||
      rows.length > 100 ||
      rows.some(
        (row) =>
          !row ||
          typeof row.leaveTypeId !== "string" ||
          !Number.isInteger(row.days) ||
          row.days < 0 ||
          row.days > 366,
      )
    ) {
      res.status(400).json({ success: false, message: "Enter 0 to 366 days for each leave type." });
      return;
    }
    const overrides = rows as Array<{ leaveTypeId: string; days: number }>;
    const ids = overrides.map((row) => row.leaveTypeId);
    if (new Set(ids).size !== ids.length) {
      res.status(400).json({ success: false, message: "Each leave type may appear only once." });
      return;
    }
    const validCount = await prisma.leaveType.count({
      where: { id: { in: ids }, organizationId, status: "active", compOff: false },
    });
    if (validCount !== ids.length) {
      res
        .status(400)
        .json({ success: false, message: "Select active leave types from this organization." });
      return;
    }
    await prisma.$transaction(async (tx) => {
      const previous = await tx.leaveAllowanceOverride.findMany({
        where: {
          organizationId,
          scopeKind: kind,
          scopeId: id,
          leaveType: { status: "active", compOff: false },
        },
        select: { leaveTypeId: true, days: true },
      });
      await tx.leaveAllowanceOverride.deleteMany({
        where: {
          organizationId,
          scopeKind: kind,
          scopeId: id,
          leaveType: { status: "active", compOff: false },
        },
      });
      if (overrides.length) {
        await tx.leaveAllowanceOverride.createMany({
          data: overrides.map((row) => ({
            organizationId,
            scopeKind: kind,
            scopeId: id,
            leaveTypeId: row.leaveTypeId,
            days: row.days,
          })),
        });
      }
      await writeAuditLog(tx, {
        organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "UPDATE",
        entityType: "leave_allowance_override",
        entityId: id,
        feature: "leave",
        description: `Updated leave days for ${kind === "job-title" ? "job title" : "employee type"}.`,
        previousValues: { overrides: previous },
        updatedValues: { overrides },
      });
    });
    res.json({ success: true, data: { overrides } });
  }),
);

export default router;
