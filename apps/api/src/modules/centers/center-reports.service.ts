import { hereOn } from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import { toCsv } from "../payroll/payroll-run.rules.js";
import { openAssignmentWhere, todayIsoDate } from "./centers.shared.js";

export type CenterType = "cost" | "revenue";

export type CenterReportRow = {
  centerId: string;
  name: string;
  code: string;
  status: string;
  owner: {
    id: string;
    name: string;
    inactive: boolean;
  } | null;
  budgetAmount: number | null;
  headcount: number;
  payrollCost: number | null;
  isUnassigned?: boolean;
};

export type CenterDrilldownEmployee = {
  membershipId: string;
  employeeNumber: string;
  name: string;
  department: string;
  designation: string;
  payrollCost: number | null;
};

export const parsePeriod = (periodRaw?: string | null) => {
  let period = typeof periodRaw === "string" ? periodRaw.trim() : "";
  if (!/^\d{4}-\d{2}$/.test(period)) {
    period = todayIsoDate().slice(0, 7);
  }
  const [yearStr, monthStr] = period.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  // Last day of period month
  const asOf = new Date(Date.UTC(year, month, 0));
  const asOfIso = asOf.toISOString().slice(0, 10);
  return { period, year, month, asOf, asOfIso };
};

export const getCenterReport = async (
  organizationId: string,
  type: CenterType,
  query: { period?: string; centerId?: string; departmentId?: string },
  canViewPayroll: boolean,
) => {
  const { period, year, month, asOf, asOfIso } = parsePeriod(query.period);
  const departmentId = query.departmentId?.trim() || undefined;
  const centerIdFilter = query.centerId?.trim() || undefined;

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { currency: true },
  });
  const currency = org?.currency || "INR";

  // 1. Fetch centers
  const centers =
    type === "cost"
      ? await prisma.costCenter.findMany({
          where: {
            organizationId,
            ...(centerIdFilter && centerIdFilter !== "unassigned" ? { id: centerIdFilter } : {}),
          },
          include: {
            owner: {
              select: {
                id: true,
                employmentStatus: true,
                user: { select: { firstName: true, lastName: true, email: true } },
              },
            },
          },
          orderBy: { name: "asc" },
        })
      : await prisma.revenueCenter.findMany({
          where: {
            organizationId,
            ...(centerIdFilter && centerIdFilter !== "unassigned" ? { id: centerIdFilter } : {}),
          },
          include: {
            owner: {
              select: {
                id: true,
                employmentStatus: true,
                user: { select: { firstName: true, lastName: true, email: true } },
              },
            },
          },
          orderBy: { name: "asc" },
        });

  // 2. Fetch assignments active on asOf
  const assignmentWhere = {
    organizationId,
    ...openAssignmentWhere(asOf),
    ...(departmentId ? { membership: { departmentId } } : {}),
  };

  const costAssignments =
    type === "cost"
      ? await prisma.membershipCostCenterAssignment.findMany({
          where: assignmentWhere,
          select: { costCenterId: true, membershipId: true },
        })
      : [];

  const revAssignments =
    type === "revenue"
      ? await prisma.membershipRevenueCenterAssignment.findMany({
          where: assignmentWhere,
          select: { revenueCenterId: true, membershipId: true },
        })
      : [];

  const assignments = type === "cost" ? costAssignments : revAssignments;
  const assignedCenterByMember = new Map<string, string>();
  const headcountByCenter = new Map<string, number>();

  for (const row of assignments) {
    const cId = type === "cost" ? (row as any).costCenterId : (row as any).revenueCenterId;
    assignedCenterByMember.set(row.membershipId, cId);
    headcountByCenter.set(cId, (headcountByCenter.get(cId) ?? 0) + 1);
  }

  // 3. Fetch payslips for payroll cost
  const payrollCostByMember = new Map<string, number>();
  if (canViewPayroll) {
    const payslips = await prisma.payslip.findMany({
      where: {
        entityId: organizationId,
        status: { in: ["finalized", "published"] },
        run: { periodYear: year, periodMonth: month },
        ...(departmentId ? { membership: { departmentId } } : {}),
      },
      select: {
        membershipId: true,
        grossEarnings: true,
        employerContributions: true,
      },
    });

    for (const slip of payslips) {
      const cost = Number(slip.grossEarnings || 0) + Number(slip.employerContributions || 0);
      payrollCostByMember.set(
        slip.membershipId,
        (payrollCostByMember.get(slip.membershipId) ?? 0) + cost,
      );
    }
  }

  // 4. Attribute payroll costs to centers
  const payrollCostByCenter = new Map<string, number>();
  if (canViewPayroll) {
    for (const [memberId, cost] of payrollCostByMember.entries()) {
      const cId = assignedCenterByMember.get(memberId);
      if (cId) {
        payrollCostByCenter.set(cId, (payrollCostByCenter.get(cId) ?? 0) + cost);
      }
    }
  }

  // 5. Build center rows
  const rows: CenterReportRow[] = centers.map((center) => {
    const ownerName = center.owner
      ? `${center.owner.user?.firstName || ""} ${center.owner.user?.lastName || ""}`.trim() ||
        center.owner.user?.email ||
        "Unknown"
      : null;
    const ownerInactive = center.owner ? center.owner.employmentStatus === "exited" : false;

    return {
      centerId: center.id,
      name: center.name,
      code: center.code,
      status: center.status,
      owner: center.owner
        ? {
            id: center.owner.id,
            name: ownerName || "Owner",
            inactive: ownerInactive,
          }
        : null,
      budgetAmount:
        "budgetAmount" in center &&
        center.budgetAmount !== null &&
        center.budgetAmount !== undefined
          ? Number(center.budgetAmount)
          : null,
      headcount: headcountByCenter.get(center.id) ?? 0,
      payrollCost: canViewPayroll
        ? Math.round((payrollCostByCenter.get(center.id) ?? 0) * 100) / 100
        : null,
    };
  });

  // 6. Calculate Unassigned
  // Unassigned employees: members active on asOf or having payslips in period, who are not in assignedCenterByMember
  const potentialUnassignedMembers = await prisma.membership.findMany({
    where: {
      organizationId,
      ...hereOn(asOf),
      employmentStatus: { not: "exited" },
      ...(departmentId ? { departmentId } : {}),
    },
    select: { id: true },
  });

  const unassignedMemberIds = new Set<string>();
  for (const m of potentialUnassignedMembers) {
    if (!assignedCenterByMember.has(m.id)) {
      unassignedMemberIds.add(m.id);
    }
  }
  // Also check members with payslips who had no assignment
  for (const mId of payrollCostByMember.keys()) {
    if (!assignedCenterByMember.has(mId)) {
      unassignedMemberIds.add(mId);
    }
  }

  let unassignedPayrollCost = 0;
  if (canViewPayroll) {
    for (const mId of unassignedMemberIds) {
      unassignedPayrollCost += payrollCostByMember.get(mId) ?? 0;
    }
  }

  const unassignedRow: CenterReportRow = {
    centerId: "unassigned",
    name: "Unassigned",
    code: "—",
    status: "active",
    owner: null,
    budgetAmount: null,
    headcount: unassignedMemberIds.size,
    payrollCost: canViewPayroll ? Math.round(unassignedPayrollCost * 100) / 100 : null,
    isUnassigned: true,
  };

  // If centerIdFilter is "unassigned", return only unassigned
  if (centerIdFilter === "unassigned") {
    return {
      period,
      asOf: asOfIso,
      type,
      currency,
      rows: [unassignedRow],
    };
  }

  // If centerIdFilter was for a specific center, don't include unassigned
  if (centerIdFilter) {
    return {
      period,
      asOf: asOfIso,
      type,
      currency,
      rows,
    };
  }

  return {
    period,
    asOf: asOfIso,
    type,
    currency,
    rows: [...rows, unassignedRow],
  };
};

export const getCenterDrilldown = async (
  organizationId: string,
  type: CenterType,
  centerId: string,
  query: { period?: string; departmentId?: string },
  canViewPayroll: boolean,
) => {
  const { period, year, month, asOf, asOfIso } = parsePeriod(query.period);
  const departmentId = query.departmentId?.trim() || undefined;

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { currency: true },
  });
  const currency = org?.currency || "INR";

  let centerInfo: { id: string; name: string; code: string; type: CenterType } | null = null;

  if (centerId === "unassigned") {
    centerInfo = {
      id: "unassigned",
      name: "Unassigned",
      code: "—",
      type,
    };
  } else if (type === "cost") {
    const c = await prisma.costCenter.findFirst({
      where: { id: centerId, organizationId },
      select: { id: true, name: true, code: true },
    });
    if (c) centerInfo = { ...c, type };
  } else {
    const r = await prisma.revenueCenter.findFirst({
      where: { id: centerId, organizationId },
      select: { id: true, name: true, code: true },
    });
    if (r) centerInfo = { ...r, type };
  }

  if (!centerInfo) {
    return null;
  }

  // Fetch payslips for payroll costs
  const payrollCostByMember = new Map<string, number>();
  if (canViewPayroll) {
    const payslips = await prisma.payslip.findMany({
      where: {
        entityId: organizationId,
        status: { in: ["finalized", "published"] },
        run: { periodYear: year, periodMonth: month },
        ...(departmentId ? { membership: { departmentId } } : {}),
      },
      select: {
        membershipId: true,
        grossEarnings: true,
        employerContributions: true,
      },
    });

    for (const slip of payslips) {
      const cost = Number(slip.grossEarnings || 0) + Number(slip.employerContributions || 0);
      payrollCostByMember.set(
        slip.membershipId,
        (payrollCostByMember.get(slip.membershipId) ?? 0) + cost,
      );
    }
  }

  let matchedMemberIds: string[] = [];

  if (centerId === "unassigned") {
    // Unassigned employees:
    const assignmentWhere = {
      organizationId,
      ...openAssignmentWhere(asOf),
    };
    const assigned =
      type === "cost"
        ? await prisma.membershipCostCenterAssignment.findMany({
            where: assignmentWhere,
            select: { membershipId: true },
          })
        : await prisma.membershipRevenueCenterAssignment.findMany({
            where: assignmentWhere,
            select: { membershipId: true },
          });

    const assignedSet = new Set(assigned.map((a) => a.membershipId));

    const potential = await prisma.membership.findMany({
      where: {
        organizationId,
        ...hereOn(asOf),
        employmentStatus: { not: "exited" },
        ...(departmentId ? { departmentId } : {}),
      },
      select: { id: true },
    });

    const unassignedSet = new Set<string>();
    for (const p of potential) {
      if (!assignedSet.has(p.id)) unassignedSet.add(p.id);
    }
    for (const mId of payrollCostByMember.keys()) {
      if (!assignedSet.has(mId)) unassignedSet.add(mId);
    }
    matchedMemberIds = Array.from(unassignedSet);
  } else {
    // Specific center
    const assignmentWhere = {
      organizationId,
      ...(type === "cost" ? { costCenterId: centerId } : { revenueCenterId: centerId }),
      ...openAssignmentWhere(asOf),
      ...(departmentId ? { membership: { departmentId } } : {}),
    };

    const assigned =
      type === "cost"
        ? await prisma.membershipCostCenterAssignment.findMany({
            where: assignmentWhere,
            select: { membershipId: true },
          })
        : await prisma.membershipRevenueCenterAssignment.findMany({
            where: assignmentWhere,
            select: { membershipId: true },
          });

    matchedMemberIds = assigned.map((a) => a.membershipId);
  }

  const members = await prisma.membership.findMany({
    where: { id: { in: matchedMemberIds }, organizationId },
    include: {
      user: { select: { firstName: true, lastName: true, email: true } },
      department: { select: { name: true } },
      designation: { select: { name: true } },
    },
    orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
  });

  let totalPayrollCost = 0;
  const employees: CenterDrilldownEmployee[] = members.map((m) => {
    const name =
      `${m.user?.firstName || ""} ${m.user?.lastName || ""}`.trim() || m.user?.email || "Employee";
    const cost = canViewPayroll ? (payrollCostByMember.get(m.id) ?? 0) : null;
    if (cost !== null) totalPayrollCost += cost;

    return {
      membershipId: m.id,
      employeeNumber: m.employeeNumber || "—",
      name,
      department: m.department?.name || "—",
      designation: m.designation?.name || "—",
      payrollCost: cost !== null ? Math.round(cost * 100) / 100 : null,
    };
  });

  return {
    center: centerInfo,
    period,
    asOf: asOfIso,
    currency,
    totalHeadcount: employees.length,
    totalPayrollCost: canViewPayroll ? Math.round(totalPayrollCost * 100) / 100 : null,
    employees,
  };
};

export const exportCenterReportToCsv = (
  report: Awaited<ReturnType<typeof getCenterReport>>,
  canViewPayroll: boolean,
) => {
  const isCost = report.type === "cost";
  const currencySuffix = report.currency ? ` (${report.currency})` : "";
  const headers = [
    isCost ? "Cost Center" : "Revenue Center",
    "Code",
    "Owner",
    "Headcount",
    ...(canViewPayroll ? [`Payroll Cost${currencySuffix}`] : []),
    ...(isCost ? [`Budget Amount${currencySuffix}`] : []),
    "Status",
  ];

  const rows = report.rows.map((row) => {
    const ownerText = row.owner
      ? `${row.owner.name}${row.owner.inactive ? " (Inactive)" : ""}`
      : "—";

    return [
      row.name,
      row.code,
      ownerText,
      row.headcount,
      ...(canViewPayroll ? [row.payrollCost !== null ? row.payrollCost.toFixed(2) : "0.00"] : []),
      ...(isCost ? [row.budgetAmount !== null ? row.budgetAmount.toFixed(2) : "—"] : []),
      row.status,
    ];
  });

  return toCsv([headers, ...rows]);
};

export const exportCenterDrilldownToCsv = (
  drilldown: NonNullable<Awaited<ReturnType<typeof getCenterDrilldown>>>,
  canViewPayroll: boolean,
) => {
  const currencySuffix = drilldown.currency ? ` (${drilldown.currency})` : "";
  const headers = [
    "Employee ID",
    "Name",
    "Department",
    "Job Title",
    ...(canViewPayroll ? [`Payroll Cost${currencySuffix}`] : []),
  ];

  const rows = drilldown.employees.map((emp) => [
    emp.employeeNumber,
    emp.name,
    emp.department,
    emp.designation,
    ...(canViewPayroll ? [emp.payrollCost !== null ? emp.payrollCost.toFixed(2) : "0.00"] : []),
  ]);

  return toCsv([headers, ...rows]);
};
