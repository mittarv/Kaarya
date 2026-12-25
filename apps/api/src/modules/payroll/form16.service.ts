import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import {
  employmentScope,
  FIRST_DAY_SELECT,
  firstDayHere,
  fromEntityName,
  loadEarlierEmployment,
} from "../../lib/employment-history.js";
import { HttpError } from "../../lib/errors.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { personName } from "../notifications/events/format.js";
import { deleteStagedFiles, type StagedForm16File } from "./form16-upload.js";
import {
  FORM16_DOCUMENT_TYPES,
  buildForm16MatchIndex,
  classifyAssignedFile,
  classifyUploadFiles,
  conflictingForm16Types,
  draftSlotKey,
  employedDuringFinancialYear,
  financialYearLabel,
  financialYearOf,
  form16Name,
  form16TypeLabel,
  normalizePan,
  publishedSlotKey,
  retiredSlotKey,
  type ClassifyContext,
  type Form16DocumentType,
} from "./form16.rules.js";

type Db = Prisma.TransactionClient | typeof prisma;

const LIVE_STATUSES = ["draft", "published"];

export type Form16Employee = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
  departmentId: string | null;
  departmentName: string | null;
  pan: string | null;
  /** First day in this entity. */
  joinedOn: Date | null;
  lastWorkingDay: Date | null;
  exited: boolean;
};

/** Everyone who has been on the employee roster, including people who have since left. */
export const loadForm16Employees = async (
  organizationId: string,
  membershipIds?: string[],
  scopeFilter?: Prisma.MembershipWhereInput | null,
): Promise<Form16Employee[]> => {
  const rows = await prisma.membership.findMany({
    where: {
      organizationId,
      ...(membershipIds ? { id: { in: membershipIds } } : {}),
      AND: [
        { OR: [{ isEmployed: true }, { employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS }] },
        ...(scopeFilter ? [scopeFilter] : []),
      ],
    },
    select: {
      id: true,
      employeeNumber: true,
      departmentId: true,
      ...FIRST_DAY_SELECT,
      lastWorkingDay: true,
      employmentStatus: true,
      department: { select: { name: true } },
      user: { select: { firstName: true, lastName: true, email: true } },
      profile: { select: { taxIdentifier: true } },
    },
  });
  return rows
    .map((row) => ({
      membershipId: row.id,
      name: personName(row.user, "Employee"),
      employeeNumber: row.employeeNumber,
      departmentId: row.departmentId,
      departmentName: row.department?.name ?? null,
      pan: normalizePan(row.profile?.taxIdentifier) || null,
      joinedOn: firstDayHere(row),
      lastWorkingDay: row.lastWorkingDay,
      exited: row.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
};

type DocRow = Prisma.TaxDocumentGetPayload<object>;

const slotSummary = (docs: DocRow[], type: Form16DocumentType) => {
  const published = docs.find((doc) => doc.documentType === type && doc.status === "published");
  const draft = docs.find((doc) => doc.documentType === type && doc.status === "draft");
  return {
    status: published ? "published" : draft ? "draft" : "not_uploaded",
    published: published
      ? { id: published.id, version: published.version, publishedAt: published.publishedAt }
      : null,
    draft: draft ? { id: draft.id, version: draft.version, createdAt: draft.createdAt } : null,
  };
};

export type Form16RowStatus = "published" | "draft" | "not_uploaded";

export const listForm16Overview = async (
  organizationId: string,
  financialYear: string,
  filters: { status?: string; departmentId?: string; search?: string },
  scopeFilter?: Prisma.MembershipWhereInput | null,
) => {
  const [employees, docs, requests] = await Promise.all([
    loadForm16Employees(organizationId, undefined, scopeFilter),
    prisma.taxDocument.findMany({
      where: { organizationId, financialYear, status: { in: LIVE_STATUSES } },
    }),
    prisma.taxDocumentRequest.findMany({
      where: { organizationId, financialYear, status: "open" },
      select: { membershipId: true, requestedAt: true, note: true },
    }),
  ]);
  const docsByMember = new Map<string, DocRow[]>();
  for (const doc of docs) {
    docsByMember.set(doc.membershipId, [...(docsByMember.get(doc.membershipId) ?? []), doc]);
  }
  const requestByMember = new Map(requests.map((row) => [row.membershipId, row]));

  const rows = employees
    // Bulk upload and a person's own history still include people who have left.
    .filter((employee) => !employee.exited)
    .map((employee) => {
      const own = docsByMember.get(employee.membershipId) ?? [];
      const eligible = employedDuringFinancialYear(employee, financialYear);
      const parts = Object.fromEntries(
        FORM16_DOCUMENT_TYPES.map((type) => [type, slotSummary(own, type)]),
      ) as Record<Form16DocumentType, ReturnType<typeof slotSummary>>;
      const status: Form16RowStatus = own.some((doc) => doc.status === "published")
        ? "published"
        : own.length
          ? "draft"
          : "not_uploaded";
      const publishedAt =
        own
          .filter((doc) => doc.status === "published" && doc.publishedAt)
          .map((doc) => doc.publishedAt!)
          .toSorted((a, b) => b.getTime() - a.getTime())[0] ?? null;
      const request = requestByMember.get(employee.membershipId);
      return {
        membershipId: employee.membershipId,
        name: employee.name,
        employeeNumber: employee.employeeNumber,
        departmentId: employee.departmentId,
        department: employee.departmentName,
        hasPan: Boolean(employee.pan),
        eligible,
        status,
        parts,
        publishedAt,
        request: request ? { requestedAt: request.requestedAt, note: request.note } : null,
      };
    })
    .filter((row) => row.eligible || row.status !== "not_uploaded");

  // People who left are not in the rows, so drafts uploaded before they left are listed apart.
  const formerDrafts = employees
    .filter((employee) => employee.exited)
    .map((employee) => ({
      membershipId: employee.membershipId,
      name: employee.name,
      employeeNumber: employee.employeeNumber,
      documentIds: (docsByMember.get(employee.membershipId) ?? [])
        .filter((doc) => doc.status === "draft")
        .map((doc) => doc.id),
    }))
    .filter((row) => row.documentIds.length > 0);

  const eligibleRows = rows.filter((row) => row.eligible);
  const summary = {
    eligible: eligibleRows.length,
    uploaded: rows.filter((row) => row.status !== "not_uploaded").length,
    published: rows.filter((row) => row.status === "published").length,
    missing: eligibleRows.filter((row) => row.status === "not_uploaded").length,
    requested: rows.filter((row) => row.request).length,
    withoutPan: eligibleRows.filter((row) => !row.hasPan).length,
  };

  const search = filters.search?.trim().toLowerCase() ?? "";
  const visible = rows.filter(
    (row) =>
      (!filters.status ||
        filters.status === "all" ||
        (filters.status === "requested" ? Boolean(row.request) : row.status === filters.status)) &&
      (!filters.departmentId || row.departmentId === filters.departmentId) &&
      (!search ||
        row.name.toLowerCase().includes(search) ||
        (row.employeeNumber ?? "").toLowerCase().includes(search)),
  );

  const departments = [
    ...new Map(
      rows
        .filter((row) => row.departmentId && row.department)
        .map((row) => [row.departmentId!, { id: row.departmentId!, name: row.department! }]),
    ).values(),
  ].toSorted((a, b) => a.name.localeCompare(b.name));

  return { summary, departments, rows: visible, formerDrafts };
};

const userNames = async (ids: Array<string | null | undefined>) => {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map<string, string>();
  const users = await prisma.user.findMany({
    where: { id: { in: wanted } },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  return new Map(users.map((user) => [user.id, personName(user, "Someone")]));
};

export const serializeTaxDocument = (doc: DocRow, names: ReadonlyMap<string, string>) => ({
  id: doc.id,
  membershipId: doc.membershipId,
  documentType: doc.documentType,
  documentLabel: form16TypeLabel(doc.documentType, doc.financialYear),
  financialYear: doc.financialYear,
  version: doc.version,
  status: doc.status,
  fileName: doc.fileName,
  fileSize: doc.fileSize,
  uploadedBy: doc.uploadedByUserId ? (names.get(doc.uploadedByUserId) ?? null) : null,
  uploadedAt: doc.createdAt,
  reissueReason: doc.reissueReason,
  publishedBy: doc.publishedByUserId ? (names.get(doc.publishedByUserId) ?? null) : null,
  publishedAt: doc.publishedAt,
  supersededAt: doc.supersededAt,
  withdrawnReason: doc.withdrawnReason,
  withdrawnBy: doc.withdrawnByUserId ? (names.get(doc.withdrawnByUserId) ?? null) : null,
  withdrawnAt: doc.withdrawnAt,
});

/**
 * One person's tax forms. Each company issues its own, so from an earlier entity only the
 * published ones for years they worked there are read.
 */
export const issuedToPerson = (
  ids: { organizationId: string; membershipId: string },
  before: Date | null,
) => ({
  ...ids,
  ...(before
    ? {
        status: "published",
        financialYear: { lte: financialYearOf(new Date(before.getTime() - 86_400_000)) },
      }
    : {}),
});

/** Every version for one employee and year, including superseded and withdrawn ones. */
export const loadEmployeeForm16History = async (
  organizationId: string,
  membershipId: string,
  financialYear: string,
) => {
  const [employee] = await loadForm16Employees(organizationId, [membershipId]);
  if (!employee) throw new HttpError(404, "NOT_FOUND", "Employee not found.");
  const earlier = await loadEarlierEmployment(prisma, organizationId, membershipId);
  const docs = await prisma.taxDocument.findMany({
    where: {
      financialYear,
      ...employmentScope({ organizationId, membershipId }, earlier, issuedToPerson),
    },
    orderBy: [{ documentType: "asc" }, { version: "desc" }],
  });
  const names = await userNames(
    docs.flatMap((doc) => [doc.uploadedByUserId, doc.publishedByUserId, doc.withdrawnByUserId]),
  );
  return {
    employee: {
      membershipId: employee.membershipId,
      name: employee.name,
      employeeNumber: employee.employeeNumber,
      department: employee.departmentName,
      exited: employee.exited,
      hasPan: Boolean(employee.pan),
      eligible: employedDuringFinancialYear(employee, financialYear),
    },
    documents: docs.map((doc) => ({
      ...serializeTaxDocument(doc, names),
      fromEntity: fromEntityName(earlier, doc.organizationId),
    })),
  };
};

const uniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export type DraftInput = {
  organizationId: string;
  membershipId: string;
  financialYear: string;
  documentType: Form16DocumentType;
  fileName: string;
  storageKey: string;
  fileSize: number;
  uploadBatchId?: string | null;
  uploadedByUserId: string;
  reissueReason?: string | null;
  /** Replace a pending draft of the same slot instead of refusing. */
  replaceDraft: boolean;
};

/**
 * Saves a file as the pending draft of its slot. Returns storage keys of any draft it
 * replaced so the caller can delete those files once the transaction commits.
 */
export const createForm16Draft = async (tx: Db, input: DraftInput) => {
  const { organizationId, membershipId, financialYear, documentType } = input;
  const label = form16TypeLabel(documentType, financialYear);
  const fy = financialYearLabel(financialYear);
  const conflict = await tx.taxDocument.findFirst({
    where: {
      organizationId,
      membershipId,
      financialYear,
      documentType: { in: conflictingForm16Types(documentType) },
      status: { in: LIVE_STATUSES },
    },
    select: { documentType: true },
  });
  if (conflict) {
    throw new HttpError(
      409,
      "form16_layout_conflict",
      documentType === "form16_combined"
        ? `This employee already has Part A / Part B for ${fy}. Withdraw or discard them before uploading a combined ${form16Name(financialYear)}.`
        : `This employee already has a combined ${form16Name(financialYear)} for ${fy}. Withdraw or discard it before uploading Part A / Part B.`,
    );
  }

  const removedStorageKeys: string[] = [];
  const pending = await tx.taxDocument.findUnique({
    where: { slotKey: draftSlotKey(membershipId, financialYear, documentType) },
  });
  if (pending) {
    if (!input.replaceDraft) {
      throw new HttpError(
        409,
        "form16_draft_exists",
        `A draft ${label} for ${fy} is already waiting to be published. Replace it to continue.`,
      );
    }
    await tx.taxDocument.delete({ where: { id: pending.id } });
    removedStorageKeys.push(pending.storageKey);
  }

  const latest = await tx.taxDocument.aggregate({
    where: { organizationId, membershipId, financialYear, documentType },
    _max: { version: true },
  });
  const published = await tx.taxDocument.findUnique({
    where: { slotKey: publishedSlotKey(membershipId, financialYear, documentType) },
    select: { id: true },
  });

  try {
    const document = await tx.taxDocument.create({
      data: {
        organizationId,
        membershipId,
        financialYear,
        documentType,
        version: (latest._max.version ?? 0) + 1,
        status: "draft",
        slotKey: draftSlotKey(membershipId, financialYear, documentType),
        fileName: input.fileName,
        storageKey: input.storageKey,
        fileSize: input.fileSize,
        uploadBatchId: input.uploadBatchId ?? null,
        uploadedByUserId: input.uploadedByUserId,
        reissueReason: published ? input.reissueReason?.trim() || null : null,
      },
    });
    return { document, removedStorageKeys, revisesPublished: Boolean(published) };
  } catch (error) {
    if (uniqueViolation(error)) {
      throw new HttpError(
        409,
        "form16_draft_exists",
        `A draft ${label} for ${fy} was just uploaded by someone else. Refresh and try again.`,
      );
    }
    throw error;
  }
};

export type PublishedForm16 = {
  id: string;
  membershipId: string;
  financialYear: string;
  documentType: Form16DocumentType;
  revised: boolean;
};

/**
 * Deletes staged files from storage only if the storageKey is not referenced
 * by any tax document row in this organization.
 */
export const deleteSafeStagedFiles = async (organizationId: string, keys: string[]) => {
  const candidateKeys = [...new Set(keys.filter(Boolean))];
  if (!candidateKeys.length) return;
  const inUse = await prisma.taxDocument.findMany({
    where: { organizationId, storageKey: { in: candidateKeys } },
    select: { storageKey: true },
  });
  const inUseSet = new Set(inUse.map((row) => row.storageKey));
  const toDelete = candidateKeys.filter((key) => !inUseSet.has(key));
  if (toDelete.length) {
    await deleteStagedFiles(
      organizationId,
      toDelete.map((storageKey) => ({ storageKey })),
    );
  }
};

/** Publishes drafts one at a time so one failure does not undo the rest. */
export const publishForm16Drafts = async (
  organizationId: string,
  documentIds: string[],
  actorUserId: string,
) => {
  const published: PublishedForm16[] = [];
  const failed: Array<{ id: string; message: string }> = [];
  for (const id of new Set(documentIds)) {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const doc = await tx.taxDocument.findFirst({ where: { id, organizationId } });
        if (!doc) throw new HttpError(404, "NOT_FOUND", "Document not found.");
        if (doc.status !== "draft") {
          throw new HttpError(409, "form16_not_draft", "Only drafts can be published.");
        }
        const type = doc.documentType as Form16DocumentType;
        const conflict = await tx.taxDocument.findFirst({
          where: {
            organizationId,
            membershipId: doc.membershipId,
            financialYear: doc.financialYear,
            documentType: { in: conflictingForm16Types(type) },
            status: "published",
          },
          select: { id: true },
        });
        if (conflict) {
          throw new HttpError(
            409,
            "form16_layout_conflict",
            `The employee already has a published ${form16Name(doc.financialYear)} in the other layout. Withdraw it first.`,
          );
        }
        const now = new Date();
        const previous = await tx.taxDocument.findUnique({
          where: { slotKey: publishedSlotKey(doc.membershipId, doc.financialYear, type) },
        });
        if (previous) {
          const sup = await tx.taxDocument.updateMany({
            where: { id: previous.id, status: "published" },
            data: {
              status: "superseded",
              slotKey: retiredSlotKey(previous.id),
              supersededById: doc.id,
              supersededAt: now,
            },
          });
          if (sup.count !== 1) {
            throw new HttpError(
              409,
              "form16_not_published",
              "Previous version was concurrently modified.",
            );
          }
        }
        const pub = await tx.taxDocument.updateMany({
          where: { id: doc.id, status: "draft" },
          data: {
            status: "published",
            slotKey: publishedSlotKey(doc.membershipId, doc.financialYear, type),
            publishedAt: now,
            publishedByUserId: actorUserId,
          },
        });
        if (pub.count !== 1) {
          throw new HttpError(409, "form16_not_draft", "Only drafts can be published.");
        }
        await tx.taxDocumentRequest.updateMany({
          where: {
            organizationId,
            membershipId: doc.membershipId,
            financialYear: doc.financialYear,
            status: "open",
          },
          data: { status: "fulfilled", fulfilledAt: now },
        });
        return {
          id: doc.id,
          membershipId: doc.membershipId,
          financialYear: doc.financialYear,
          documentType: type,
          revised: Boolean(previous),
        } satisfies PublishedForm16;
      });
      published.push(result);
    } catch (error) {
      if (error instanceof HttpError) {
        failed.push({ id, message: error.message });
        continue;
      }
      if (uniqueViolation(error)) {
        failed.push({ id, message: "Someone else published this slot at the same time." });
        continue;
      }
      throw error;
    }
  }
  return { published, failed };
};

export const withdrawForm16 = async (
  organizationId: string,
  documentId: string,
  reason: string,
  actorUserId: string,
) =>
  prisma.$transaction(async (tx) => {
    const doc = await tx.taxDocument.findFirst({ where: { id: documentId, organizationId } });
    if (!doc) throw new HttpError(404, "NOT_FOUND", "Document not found.");
    if (doc.status !== "published") {
      throw new HttpError(
        409,
        "form16_not_published",
        "Only published documents can be withdrawn.",
      );
    }
    const updated = await tx.taxDocument.updateMany({
      where: { id: doc.id, organizationId, status: "published" },
      data: {
        status: "withdrawn",
        slotKey: retiredSlotKey(doc.id),
        withdrawnReason: reason,
        withdrawnByUserId: actorUserId,
        withdrawnAt: new Date(),
      },
    });
    if (updated.count !== 1) {
      throw new HttpError(
        409,
        "form16_not_published",
        "Only published documents can be withdrawn.",
      );
    }
    const fresh = await tx.taxDocument.findUnique({ where: { id: doc.id } });
    return fresh!;
  });

/** Drafts and withdrawn documents can be removed by Finance. */
export const discardForm16Draft = async (organizationId: string, documentId: string) => {
  const doc = await prisma.taxDocument.findFirst({ where: { id: documentId, organizationId } });
  if (!doc) throw new HttpError(404, "NOT_FOUND", "Document not found.");
  if (doc.status !== "draft" && doc.status !== "withdrawn") {
    throw new HttpError(
      409,
      "form16_not_discardable",
      "Only draft or withdrawn documents can be deleted.",
    );
  }
  const deleted = await prisma.taxDocument.deleteMany({
    where: { id: doc.id, organizationId, status: { in: ["draft", "withdrawn"] } },
  });
  if (deleted.count !== 1) {
    throw new HttpError(
      409,
      "form16_not_discardable",
      "Only draft or withdrawn documents can be deleted.",
    );
  }
  await deleteSafeStagedFiles(organizationId, [doc.storageKey]);
  return doc;
};

/* ------------------------------------------------------------------ bulk upload */

const liveMembersFor = async (
  organizationId: string,
  financialYear: string,
  types: Form16DocumentType[],
) =>
  new Set(
    (
      await prisma.taxDocument.findMany({
        where: {
          organizationId,
          financialYear,
          documentType: { in: types },
          status: { in: LIVE_STATUSES },
        },
        select: { membershipId: true },
      })
    ).map((row) => row.membershipId),
  );

export const loadClassifyContext = async (
  organizationId: string,
  financialYear: string,
  documentType: Form16DocumentType,
  scopeFilter?: Prisma.MembershipWhereInput | null,
): Promise<ClassifyContext & { employees: Form16Employee[] }> => {
  const [employees, existing, conflicting] = await Promise.all([
    loadForm16Employees(organizationId, undefined, scopeFilter),
    liveMembersFor(organizationId, financialYear, [documentType]),
    liveMembersFor(organizationId, financialYear, conflictingForm16Types(documentType)),
  ]);
  return {
    employees,
    financialYear,
    index: buildForm16MatchIndex(employees),
    names: new Map(employees.map((row) => [row.membershipId, row.name])),
    eligible: new Set(
      employees
        .filter((row) => employedDuringFinancialYear(row, financialYear))
        .map((row) => row.membershipId),
    ),
    existing,
    conflicting,
  };
};

const STALE_BATCH_MS = 7 * 24 * 60 * 60 * 1000;

/** Batches nobody confirmed within a week are cancelled and their staged files removed. */
export const cancelStaleForm16Batches = async (organizationId: string) => {
  const stale = await prisma.taxDocumentUploadBatch.findMany({
    where: {
      organizationId,
      status: "uploaded",
      createdAt: { lt: new Date(Date.now() - STALE_BATCH_MS) },
    },
    select: { id: true, files: { select: { storageKey: true } } },
  });
  for (const batch of stale) {
    const claim = await prisma.taxDocumentUploadBatch.updateMany({
      where: { id: batch.id, organizationId, status: "uploaded" },
      data: { status: "cancelled" },
    });
    if (claim.count === 0) continue;
    const keys = batch.files.map((f) => f.storageKey).filter((k): k is string => Boolean(k));
    await deleteSafeStagedFiles(organizationId, keys);
  }
};

const countResults = (files: Array<{ result: string; removed: boolean }>) => {
  const live = files.filter((file) => !file.removed);
  return {
    totalFiles: files.length,
    matchedFiles: live.filter((file) => file.result === "matched" || file.result === "exists")
      .length,
    unmatchedFiles: live.filter(
      (file) => file.result === "unmatched" || file.result === "ambiguous",
    ).length,
  };
};

export const createForm16Batch = async (input: {
  organizationId: string;
  financialYear: string;
  documentType: Form16DocumentType;
  uploadedByUserId: string;
  staged: StagedForm16File[];
  scopeFilter?: Prisma.MembershipWhereInput | null;
}) => {
  const ctx = await loadClassifyContext(
    input.organizationId,
    input.financialYear,
    input.documentType,
    input.scopeFilter,
  );
  const classified = classifyUploadFiles(input.staged, ctx);
  const files = input.staged.map((file, index) => ({ ...file, ...classified[index] }));
  return prisma.taxDocumentUploadBatch.create({
    data: {
      organizationId: input.organizationId,
      financialYear: input.financialYear,
      documentType: input.documentType,
      uploadedByUserId: input.uploadedByUserId,
      status: "uploaded",
      ...countResults(files.map((file) => ({ result: file.result, removed: false }))),
      files: {
        create: files.map((file) => ({
          fileName: file.fileName,
          storageKey: file.storageKey,
          fileSize: file.size,
          result: file.result,
          matchedBy: file.matchedBy,
          membershipId: file.membershipId,
          candidateIds: file.candidateIds,
          message: file.message,
        })),
      },
    },
  });
};

export const loadForm16Batch = async (organizationId: string, batchId: string) => {
  const batch = await prisma.taxDocumentUploadBatch.findFirst({
    where: { id: batchId, organizationId },
    include: { files: { orderBy: { createdAt: "asc" } } },
  });
  if (!batch) throw new HttpError(404, "NOT_FOUND", "Upload not found.");
  return batch;
};

export const serializeForm16Batch = async (
  batch: Awaited<ReturnType<typeof loadForm16Batch>>,
  scopeFilter?: Prisma.MembershipWhereInput | null,
) => {
  const ids = [
    ...new Set(
      batch.files.flatMap((file) => [
        ...(file.membershipId ? [file.membershipId] : []),
        ...((file.candidateIds as string[] | null) ?? []),
      ]),
    ),
  ];
  const employees = ids.length
    ? await loadForm16Employees(batch.organizationId, ids, scopeFilter)
    : [];
  const byId = new Map(employees.map((row) => [row.membershipId, row]));
  const person = (id: string) => {
    const row = byId.get(id);
    return row
      ? { membershipId: id, name: row.name, employeeNumber: row.employeeNumber }
      : { membershipId: id, name: "Former member", employeeNumber: null };
  };
  const drafts = await prisma.taxDocument.count({
    where: { organizationId: batch.organizationId, uploadBatchId: batch.id, status: "draft" },
  });
  return {
    id: batch.id,
    financialYear: batch.financialYear,
    documentType: batch.documentType,
    documentLabel: form16TypeLabel(batch.documentType, batch.financialYear),
    status: batch.status,
    totalFiles: batch.totalFiles,
    matchedFiles: batch.matchedFiles,
    unmatchedFiles: batch.unmatchedFiles,
    draftsToPublish: drafts,
    createdAt: batch.createdAt,
    files: batch.files.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      fileSize: file.fileSize,
      result: file.result,
      matchedBy: file.matchedBy,
      message: file.message,
      removed: file.removed,
      replaceExisting: file.replaceExisting,
      employee: file.membershipId ? person(file.membershipId) : null,
      candidates: ((file.candidateIds as string[] | null) ?? []).map(person),
    })),
  };
};

const assertOpenBatch = (batch: { status: string }) => {
  if (batch.status !== "uploaded") {
    throw new HttpError(
      409,
      "form16_batch_closed",
      "This upload has already been saved or cancelled.",
    );
  }
};

export const updateForm16BatchFile = async (input: {
  organizationId: string;
  batchId: string;
  fileId: string;
  membershipId?: string | null;
  removed?: boolean;
  replaceExisting?: boolean;
  scopeFilter?: Prisma.MembershipWhereInput | null;
}) => {
  const batch = await loadForm16Batch(input.organizationId, input.batchId);
  assertOpenBatch(batch);
  const file = batch.files.find((row) => row.id === input.fileId);
  if (!file) throw new HttpError(404, "NOT_FOUND", "File not found in this upload.");
  if (file.result === "invalid" && input.membershipId) {
    throw new HttpError(400, "form16_invalid_file", "This file cannot be used. Remove it instead.");
  }

  const data: Prisma.TaxDocumentUploadFileUpdateInput = {};
  if (input.removed !== undefined) data.removed = input.removed;
  if (input.replaceExisting !== undefined) data.replaceExisting = input.replaceExisting;

  let assignment: "assigned" | "cleared" | null = null;
  if (input.membershipId !== undefined) {
    if (input.membershipId === null) {
      Object.assign(data, {
        membership: { disconnect: true },
        result: "unmatched",
        matchedBy: null,
        message: "Assign an employee or remove the file.",
        replaceExisting: false,
      });
      assignment = "cleared";
    } else {
      const ctx = await loadClassifyContext(
        input.organizationId,
        batch.financialYear,
        batch.documentType as Form16DocumentType,
        input.scopeFilter,
      );
      if (!ctx.names.has(input.membershipId)) {
        throw new HttpError(404, "NOT_FOUND", "Employee not found.");
      }
      const takenBy = new Set(
        batch.files
          .filter(
            (row) =>
              row.id !== file.id &&
              !row.removed &&
              row.membershipId &&
              (row.result === "matched" || row.result === "exists"),
          )
          .map((row) => row.membershipId!),
      );
      if (takenBy.has(input.membershipId)) {
        throw new HttpError(
          409,
          "form16_already_assigned",
          `Another file in this upload is already assigned to ${ctx.names.get(input.membershipId)}.`,
        );
      }
      const classified = classifyAssignedFile(input.membershipId, "manual", ctx, takenBy);
      if (!classified.membershipId) {
        throw new HttpError(400, "form16_not_eligible", classified.message ?? "Not eligible.");
      }
      Object.assign(data, {
        membership: { connect: { id: classified.membershipId } },
        result: classified.result,
        matchedBy: "manual",
        message: classified.message,
        candidateIds: classified.candidateIds,
      });
      assignment = "assigned";
    }
  }

  await prisma.taxDocumentUploadFile.update({ where: { id: file.id }, data });
  const fresh = await loadForm16Batch(input.organizationId, input.batchId);
  await prisma.taxDocumentUploadBatch.update({
    where: { id: fresh.id },
    data: countResults(fresh.files),
  });
  return { batch: await loadForm16Batch(input.organizationId, input.batchId), file, assignment };
};

export const confirmForm16Batch = async (input: {
  organizationId: string;
  batchId: string;
  actorUserId: string;
  scopeFilter?: Prisma.MembershipWhereInput | null;
}) => {
  const batch = await loadForm16Batch(input.organizationId, input.batchId);
  assertOpenBatch(batch);
  const claim = await prisma.taxDocumentUploadBatch.updateMany({
    where: { id: input.batchId, organizationId: input.organizationId, status: "uploaded" },
    data: { status: "confirmed" },
  });
  if (claim.count !== 1) {
    throw new HttpError(
      409,
      "form16_batch_closed",
      "This upload has already been saved or cancelled.",
    );
  }
  const documentType = batch.documentType as Form16DocumentType;
  const conflicting = await liveMembersFor(
    input.organizationId,
    batch.financialYear,
    conflictingForm16Types(documentType),
  );

  let inScopeMemberIds: Set<string> | null = null;
  if (input.scopeFilter) {
    const batchMemberIds = batch.files
      .map((f) => f.membershipId)
      .filter((id): id is string => Boolean(id));
    if (batchMemberIds.length > 0) {
      const inScope = await prisma.membership.findMany({
        where: {
          organizationId: input.organizationId,
          id: { in: batchMemberIds },
          AND: [input.scopeFilter],
        },
        select: { id: true },
      });
      inScopeMemberIds = new Set(inScope.map((m) => m.id));
    } else {
      inScopeMemberIds = new Set();
    }
  }

  const created: string[] = [];
  const failed: Array<{ fileId: string; fileName: string; message: string }> = [];
  const used = new Set<string>();
  const removedKeys: string[] = [];

  for (const file of batch.files) {
    const wanted =
      !file.removed &&
      file.storageKey &&
      file.membershipId &&
      (file.result === "matched" || (file.result === "exists" && file.replaceExisting));
    if (!wanted) {
      if (file.storageKey) removedKeys.push(file.storageKey);
      continue;
    }
    if (inScopeMemberIds && !inScopeMemberIds.has(file.membershipId!)) {
      failed.push({
        fileId: file.id,
        fileName: file.fileName,
        message: "The employee is outside your management scope.",
      });
      removedKeys.push(file.storageKey!);
      continue;
    }
    if (conflicting.has(file.membershipId!)) {
      failed.push({
        fileId: file.id,
        fileName: file.fileName,
        message: `The employee has a ${form16Name(batch.financialYear)} in the other layout for this year.`,
      });
      removedKeys.push(file.storageKey!);
      continue;
    }
    try {
      const result = await prisma.$transaction((tx) =>
        createForm16Draft(tx, {
          organizationId: input.organizationId,
          membershipId: file.membershipId!,
          financialYear: batch.financialYear,
          documentType,
          fileName: file.fileName,
          storageKey: file.storageKey!,
          fileSize: file.fileSize,
          uploadBatchId: batch.id,
          uploadedByUserId: input.actorUserId,
          reissueReason: `Revised ${form16Name(batch.financialYear)} uploaded in bulk.`,
          replaceDraft: file.result === "exists",
        }),
      );
      created.push(result.document.id);
      used.add(file.storageKey!);
      removedKeys.push(...result.removedStorageKeys);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      failed.push({ fileId: file.id, fileName: file.fileName, message: error.message });
      removedKeys.push(file.storageKey!);
    }
  }

  await deleteSafeStagedFiles(
    input.organizationId,
    removedKeys.filter((key) => !used.has(key)),
  );
  return { batch: { ...batch, status: "confirmed" }, created, failed };
};

export const cancelForm16Batch = async (organizationId: string, batchId: string) => {
  const batch = await loadForm16Batch(organizationId, batchId);
  assertOpenBatch(batch);
  const claim = await prisma.taxDocumentUploadBatch.updateMany({
    where: { id: batch.id, organizationId, status: "uploaded" },
    data: { status: "cancelled" },
  });
  if (claim.count !== 1) {
    throw new HttpError(
      409,
      "form16_batch_closed",
      "This upload has already been saved or cancelled.",
    );
  }
  const keys = batch.files.map((f) => f.storageKey).filter((k): k is string => Boolean(k));
  await deleteSafeStagedFiles(organizationId, keys);
  return { ...batch, status: "cancelled" };
};
