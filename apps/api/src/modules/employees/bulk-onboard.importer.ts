import { env } from "../../config/env.js";
import { writeAuditLog } from "../../lib/audit.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { notifyUser } from "../notifications/in-app.js";
import { missingSmtpMessage, sendMail } from "../notifications/mailer.js";
import type { EntityReferenceData, ValidatedRow } from "./bulk-onboard.types.js";
import { type InviteDraft, provisionMembership } from "./provision.js";

export const loadEntityReferenceData = async (
  organizationId: string,
  tx?: Prisma.TransactionClient | typeof prisma,
): Promise<EntityReferenceData> => {
  const db = tx ?? prisma;
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true },
  });

  const [
    departments,
    designations,
    businessUnits,
    salaryGrades,
    employeeTypes,
    shiftTypes,
    costCenters,
    revenueCenters,
    memberships,
  ] = await Promise.all([
    db.department.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true, code: true },
    }),
    db.designation.findMany({
      where: { organizationId, isActive: true, deletedAt: null },
      select: { id: true, name: true, departmentId: true, isActive: true },
    }),
    db.businessUnit.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.salaryGrade.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, code: true, name: true },
    }),
    db.employeeType.findMany({
      where: { organizationId },
      select: { id: true, name: true, isDefault: true },
    }),
    db.shiftType.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true, code: true, startTime: true, endTime: true },
    }),
    db.costCenter.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true, code: true, status: true },
    }),
    db.revenueCenter.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true, code: true, status: true },
    }),
    db.membership.findMany({
      where: { organizationId },
      select: {
        id: true,
        employeeNumber: true,
        isEmployed: true,
        employmentStatus: true,
        user: { select: { email: true } },
      },
    }),
  ]);

  return {
    organizationId,
    organizationName: org?.name ?? "",
    departments: departments.map((d) => ({ id: d.id, name: d.name, code: d.code, isActive: true })),
    designations: designations.map((d) => ({
      id: d.id,
      name: d.name,
      departmentId: d.departmentId,
      isActive: d.isActive,
    })),
    businessUnits,
    salaryGrades: salaryGrades.map((g) => ({
      id: g.id,
      grade: g.code,
      name: g.name,
    })),
    employeeTypes: employeeTypes.map((t) => ({
      id: t.id,
      name: t.name,
      isDefault: t.isDefault,
    })),
    shiftTypes: shiftTypes.map((s) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      startTime: s.startTime,
      endTime: s.endTime,
    })),
    costCenters: costCenters.map((c) => ({
      id: c.id,
      name: c.name,
      code: c.code,
      status: c.status,
    })),
    revenueCenters: revenueCenters.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      status: r.status,
    })),
    existingEmployees: memberships
      .filter((m) => m.user?.email)
      .map((m) => ({
        id: m.id,
        employeeNumber: m.employeeNumber,
        email: m.user.email,
        isEligibleManager: Boolean(m.isEmployed && m.employmentStatus !== "exited"),
      })),
  };
};

export const topologicalSortRows = <
  T extends { rowNumber: number; dependsOnRowNumber?: number | null },
>(
  rows: T[],
): T[] => {
  const rowMap = new Map<number, T>();
  for (const r of rows) {
    rowMap.set(r.rowNumber, r);
  }

  const inDegree = new Map<number, number>();
  const dependents = new Map<number, number[]>();

  for (const r of rows) {
    const dep = r.dependsOnRowNumber;
    if (dep && rowMap.has(dep)) {
      inDegree.set(r.rowNumber, 1);
      const list = dependents.get(dep) || [];
      list.push(r.rowNumber);
      dependents.set(dep, list);
    } else {
      inDegree.set(r.rowNumber, 0);
    }
  }

  const queue: number[] = [];
  for (const r of rows) {
    if ((inDegree.get(r.rowNumber) || 0) === 0) {
      queue.push(r.rowNumber);
    }
  }

  const result: T[] = [];
  while (queue.length > 0) {
    const rowNum = queue.shift()!;
    const rowObj = rowMap.get(rowNum);
    if (rowObj) {
      result.push(rowObj);
    }
    const deps = dependents.get(rowNum) || [];
    for (const depNum of deps) {
      const currentDeg = inDegree.get(depNum) || 1;
      const nextDeg = currentDeg - 1;
      inDegree.set(depNum, nextDeg);
      if (nextDeg === 0) {
        queue.push(depNum);
      }
    }
  }

  if (result.length < rows.length) {
    const included = new Set(result.map((r) => r.rowNumber));
    for (const r of rows) {
      if (!included.has(r.rowNumber)) {
        result.push(r);
      }
    }
  }

  return result;
};

export type ImportBatchOptions = {
  batchId: string;
  organizationId: string;
  actorUserId: string;
  actorName: string;
  sendWelcomeEmails?: boolean;
};

export type ImportBatchResult = {
  batchId: string;
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  failedRows: number;
  welcomeEmailsSent: number;
};

type CreatedEmployeeInfo = {
  email: string;
  firstName: string;
  membershipId: string;
  userId: string;
  employmentStatus: string;
  isEmployed: boolean;
};

export const executeBulkImport = async (
  options: ImportBatchOptions,
): Promise<ImportBatchResult> => {
  const { batchId, organizationId, actorUserId, actorName } = options;
  const sendWelcomeEmails = Boolean(options.sendWelcomeEmails);

  const batch = await prisma.employeeImportBatch.findFirst({
    where: { id: batchId, organizationId },
    include: {
      rows: {
        orderBy: { rowNumber: "asc" },
      },
      organization: {
        select: { id: true, name: true },
      },
    },
  });

  if (!batch) {
    throw notFound("Import batch not found.");
  }

  // Atomically transition status from validated to importing
  const updateResult = await prisma.employeeImportBatch.updateMany({
    where: {
      id: batchId,
      organizationId,
      status: "validated",
    },
    data: {
      status: "importing",
      sendWelcomeEmails,
    },
  });

  if (updateResult.count === 0) {
    if (batch.status === "importing") {
      throw badRequest("This batch is currently being imported.");
    }
    if (batch.status === "completed") {
      throw badRequest("This batch has already been imported.");
    }
    if (batch.status === "cancelled") {
      throw badRequest("This batch was cancelled.");
    }
    throw badRequest(`Cannot import batch in '${batch.status}' status.`);
  }

  // Filter rows eligible for import (valid or warning, not already imported)
  const importableRowRecords = batch.rows.filter(
    (r) => (r.status === "valid" || r.status === "warning") && !r.membershipId,
  );

  const skippedRows = batch.rows.length - importableRowRecords.length;

  // Map database row records to parsed ValidatedRow objects
  const parsedRows: Array<{
    dbId: string;
    validatedRow: ValidatedRow;
  }> = [];

  for (const record of importableRowRecords) {
    try {
      const data = record.rawData as unknown as ValidatedRow;
      if (data && typeof data === "object") {
        parsedRows.push({
          dbId: record.id,
          validatedRow: data,
        });
      }
    } catch {
      // Ignore unparseable raw data
    }
  }

  // Topologically sort rows based on manager dependencies
  const sortedPairs = topologicalSortRows(
    parsedRows.map((p) => ({
      ...p,
      rowNumber: p.validatedRow.rowNumber,
      dependsOnRowNumber: p.validatedRow.dependsOnRowNumber,
    })),
  );

  const colorScheme = await getInstanceColorScheme();
  const rowNumberToMembershipId = new Map<number, string>();
  const createdEmployees: CreatedEmployeeInfo[] = [];

  // Seed existing imported rows if any were already created
  for (const r of batch.rows) {
    if (r.membershipId && r.rowNumber) {
      rowNumberToMembershipId.set(r.rowNumber, r.membershipId);
    }
  }

  const CHUNK_SIZE = 25;
  let importedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < sortedPairs.length; i += CHUNK_SIZE) {
    const chunk = sortedPairs.slice(i, i + CHUNK_SIZE);

    // Collect chunk mutations locally; only merge into outer state if the transaction succeeds
    const chunkCreatedEmployees: CreatedEmployeeInfo[] = [];
    const chunkRowNumberMap = new Map<number, string>();
    let chunkImportedCount = 0;

    try {
      await prisma.$transaction(
        async (tx) => {
          for (const item of chunk) {
            const { dbId, validatedRow: row } = item;
            const email = row.workEmail?.toLowerCase().trim();
            if (!email) continue;

            // Check if already created or duplicate
            const existingMember = await tx.membership.findFirst({
              where: {
                organizationId,
                user: { email },
              },
            });
            if (existingMember) {
              await tx.employeeImportRow.update({
                where: { id: dbId },
                data: {
                  status: "skipped",
                  messages: [
                    ...((row.messages as object[]) || []),
                    {
                      type: "warning",
                      field: "Work Email",
                      message: "Employee already exists in this entity; skipped.",
                    },
                  ],
                },
              });
              continue;
            }

            // Create or reuse User
            const currentUser = await tx.user.findUnique({ where: { email } });
            const account =
              currentUser ??
              (await tx.user.create({
                data: {
                  email,
                  passwordHash: null,
                  firstName: row.firstName || "",
                  lastName: row.lastName || "",
                  phone: row.phone || null,
                  colorScheme: colorScheme as Prisma.InputJsonValue,
                },
              }));

            if (currentUser) {
              await tx.user.update({
                where: { id: currentUser.id },
                data: {
                  firstName: row.firstName || currentUser.firstName,
                  ...(row.lastName ? { lastName: row.lastName } : {}),
                  ...(row.phone ? { phone: row.phone } : {}),
                },
              });
            }

            // Resolve manager: if row depended on in-file manager, check chunk-local map first, then outer map
            let reportsToMembershipId = row.reportsToMembershipId || null;
            if (row.dependsOnRowNumber) {
              if (chunkRowNumberMap.has(row.dependsOnRowNumber)) {
                reportsToMembershipId = chunkRowNumberMap.get(row.dependsOnRowNumber) || null;
              } else if (rowNumberToMembershipId.has(row.dependsOnRowNumber)) {
                reportsToMembershipId = rowNumberToMembershipId.get(row.dependsOnRowNumber) || null;
              }
            }

            const draft: InviteDraft = {
              firstName: row.firstName,
              lastName: row.lastName,
              phone: row.phone,
              employeeNumber: row.employeeNumber,
              departmentId: row.departmentId,
              designationId: row.designationId,
              businessUnitId: row.businessUnitId,
              businessUnitCustom: row.businessUnitCustom,
              salaryGradeId: row.salaryGradeId,
              employmentType: row.employmentType,
              employmentStatus: row.employmentStatus || "active",
              shiftTypeId: row.shiftTypeId,
              reportsToMembershipId,
              joinedOn: row.joinedOn,
              workLocation: row.workLocation,
              profile: {
                dateOfBirth: row.dateOfBirth,
                gender: row.gender,
              },
            };

            const membership = await provisionMembership(tx, {
              userId: account.id,
              organizationId,
              roleSlug: "member",
              draft,
            });

            // Set lastWorkingDay and workType if provided (persisted lowercase)
            if (row.lastWorkingDay || row.workType) {
              await tx.membership.update({
                where: { id: membership.id },
                data: {
                  ...(row.lastWorkingDay
                    ? { lastWorkingDay: new Date(`${row.lastWorkingDay}T00:00:00.000Z`) }
                    : {}),
                  ...(row.workType ? { workType: row.workType.toLowerCase() } : {}),
                },
              });
            }

            // Cost Center assignment
            const effectiveFromDate = row.joinedOn
              ? new Date(`${row.joinedOn}T00:00:00.000Z`)
              : new Date();

            if (row.costCenterId) {
              await tx.membershipCostCenterAssignment.create({
                data: {
                  organizationId,
                  membershipId: membership.id,
                  costCenterId: row.costCenterId,
                  effectiveFrom: effectiveFromDate,
                  createdByUserId: actorUserId,
                },
              });
            }

            // Revenue Center assignment
            if (row.revenueCenterId) {
              await tx.membershipRevenueCenterAssignment.create({
                data: {
                  organizationId,
                  membershipId: membership.id,
                  revenueCenterId: row.revenueCenterId,
                  effectiveFrom: effectiveFromDate,
                  createdByUserId: actorUserId,
                },
              });
            }

            // Audit log for this created employee
            await writeAuditLog(tx, {
              organizationId,
              actorUserId,
              actorName,
              action: "CREATE",
              entityType: "membership",
              entityId: membership.id,
              module: "people_structure",
              feature: "people_directory",
              source: "Bulk Import",
              metadata: {
                batchId,
                rowNumber: row.rowNumber,
                employeeNumber: row.employeeNumber,
              },
              description: `Added ${email} to the employee roster via bulk onboarding (Batch ${batchId}).`,
            });

            // Mark import row as imported
            await tx.employeeImportRow.update({
              where: { id: dbId },
              data: {
                status: "imported",
                membershipId: membership.id,
              },
            });

            chunkRowNumberMap.set(row.rowNumber, membership.id);
            chunkImportedCount++;

            chunkCreatedEmployees.push({
              email,
              firstName: row.firstName || "Employee",
              membershipId: membership.id,
              userId: account.id,
              employmentStatus: row.employmentStatus || "active",
              isEmployed: membership.isEmployed,
            });
          }
        },
        { timeout: 35000 },
      );

      // Merge chunk mutations into outer state only after successful transaction commit
      importedCount += chunkImportedCount;
      for (const [rowNum, memId] of chunkRowNumberMap) {
        rowNumberToMembershipId.set(rowNum, memId);
      }
      createdEmployees.push(...chunkCreatedEmployees);
    } catch (chunkErr) {
      // On chunk failure, record failure for the rows in this chunk
      console.error(`[bulk-onboard] Error importing chunk:`, chunkErr);
      failedCount += chunk.length;
      const errMsg = chunkErr instanceof Error ? chunkErr.message : "Import execution failed";

      await prisma.employeeImportRow.updateMany({
        where: { id: { in: chunk.map((c) => c.dbId) } },
        data: {
          status: "error",
          messages: [{ type: "error", message: `Transaction failed: ${errMsg}` }],
        },
      });
    }
  }

  // Update batch final status
  const finalStatus =
    importedCount > 0
      ? "completed"
      : failedCount > 0
        ? "failed"
        : batch.rows.length === 0
          ? "completed"
          : "completed";

  await prisma.employeeImportBatch.update({
    where: { id: batchId },
    data: {
      status: finalStatus,
      importedRows: importedCount,
      completedAt: new Date(),
    },
  });

  // Audit log for the import batch execution
  await writeAuditLog(prisma, {
    organizationId,
    actorUserId,
    actorName,
    action: "IMPORT",
    entityType: "employee_import_batch",
    entityId: batchId,
    module: "people_structure",
    feature: "people_directory",
    source: "Bulk Import",
    metadata: {
      batchId,
      totalRows: batch.rows.length,
      importedRows: importedCount,
      skippedRows,
      failedRows: failedCount,
      sendWelcomeEmails,
    },
    description: `Executed bulk employee import for batch ${batchId}: ${importedCount} imported, ${skippedRows} skipped, ${failedCount} failed.`,
  });

  // Welcome emails
  let welcomeEmailsSent = 0;
  if (sendWelcomeEmails && importedCount > 0) {
    const smtpError = await missingSmtpMessage();

    for (const emp of createdEmployees) {
      if (emp.employmentStatus === "exited") {
        // Exited employees must NEVER receive a welcome email
        continue;
      }

      if (!smtpError) {
        try {
          await sendMail(
            emp.email,
            "employeeAdded",
            {
              orgName: batch.organization.name,
              firstName: emp.firstName,
              appUrl: env.appUrl,
            },
            { organizationId },
          );
          welcomeEmailsSent++;
        } catch {
          // In case SMTP delivery fails for an individual email, continue
        }
      }

      if (emp.isEmployed) {
        try {
          await notifyUser({
            organizationId,
            userId: emp.userId,
            title: `Welcome to ${batch.organization.name}!`,
            body: "Welcome to the team! We are glad to have you on board.",
          });
        } catch {
          // Ignore in-app notification failure
        }
      }
    }
  }

  return {
    batchId,
    totalRows: batch.rows.length,
    importedRows: importedCount,
    skippedRows,
    failedRows: failedCount,
    welcomeEmailsSent,
  };
};

export const sendWelcomeEmailsToMemberships = async (input: {
  organizationId: string;
  membershipIds: string[];
  batchId?: string;
  actorUserId: string;
  actorName: string;
}): Promise<{ sentCount: number }> => {
  const { organizationId, membershipIds, batchId, actorUserId, actorName } = input;
  if (!membershipIds || membershipIds.length === 0) {
    return { sentCount: 0 };
  }

  // If batchId is specified, scope strictly to memberships belonging to this batch & organization
  let scopedMembershipIds = membershipIds;
  if (batchId) {
    const batchRows = await prisma.employeeImportRow.findMany({
      where: {
        batchId,
        batch: { organizationId },
        membershipId: { in: membershipIds },
      },
      select: { membershipId: true },
    });
    const validInBatch = new Set(batchRows.map((r) => r.membershipId).filter(Boolean));
    scopedMembershipIds = membershipIds.filter((id) => validInBatch.has(id));
    if (scopedMembershipIds.length === 0) {
      return { sentCount: 0 };
    }
  }

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, name: true },
  });
  if (!org) {
    throw notFound("Organization not found.");
  }

  const memberships = await prisma.membership.findMany({
    where: {
      organizationId,
      id: { in: scopedMembershipIds },
      employmentStatus: { not: "exited" }, // Never send to exited employees
    },
    include: {
      user: {
        select: { id: true, email: true, firstName: true },
      },
    },
  });

  const smtpError = await missingSmtpMessage();
  let sentCount = 0;

  for (const m of memberships) {
    if (!m.user?.email) continue;

    if (!smtpError) {
      try {
        await sendMail(
          m.user.email,
          "employeeAdded",
          {
            orgName: org.name,
            firstName: m.user.firstName || "Employee",
            appUrl: env.appUrl,
          },
          { organizationId },
        );
        sentCount++;
      } catch {
        // Continue if single send fails
      }
    }

    if (m.isEmployed) {
      try {
        await notifyUser({
          organizationId,
          userId: m.user.id,
          title: `Welcome to ${org.name}!`,
          body: "Welcome to the team! We are glad to have you on board.",
        });
      } catch {
        // Ignore in-app notice error
      }
    }
  }

  await writeAuditLog(prisma, {
    organizationId,
    actorUserId,
    actorName,
    action: "UPDATE",
    entityType: "membership",
    entityId: organizationId,
    module: "people_structure",
    feature: "people_directory",
    source: "Bulk Import",
    metadata: {
      membershipIds,
      sentCount,
    },
    description: `Sent welcome emails to ${sentCount} employee(s).`,
  });

  return { sentCount };
};
