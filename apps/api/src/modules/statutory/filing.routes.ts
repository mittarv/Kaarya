import { Router } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import Busboy from "busboy";
import type { NextFunction, Response } from "express";
import { allowedDocumentMime, maxDocumentBytes } from "../../lib/employee-documents.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { defaultGenerateAhead, generateFilingPeriods } from "./filing-periods.js";
import { FILING_MESSAGES } from "./statutory.constants.js";
import { parseStatusFilter, todayIsoDate, toDateOnly } from "./statutory.shared.js";
import {
  createFilingRequirementSchema,
  markFiledSchema,
  patchFilingRequirementSchema,
} from "./statutory.validation.js";
import { serializeFilingRecord, serializeFilingRequirement } from "./serialize-statutory.js";
import type { FilingFrequency } from "./statutory.constants.js";

const filingRouter = Router();

const requirementWrite = [requireAuth, requirePermission("filing_requirement.manage")] as const;
const statusTrack = [requireAuth, requirePermission("filing_status.track")] as const;

const recordInclude = {
  requirement: {
    select: {
      id: true,
      frequency: true,
      scheme: {
        select: {
          id: true,
          name: true,
          legalEntity: { select: { id: true, name: true } },
        },
      },
    },
  },
  filedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
} as const;

const refreshOverdue = async (organizationId: string) => {
  const today = toDateOnly(todayIsoDate());
  await prisma.filingRecord.updateMany({
    where: {
      organizationId,
      status: "pending",
      dueDate: { lt: today },
    },
    data: { status: "overdue" },
  });
};

const materializeRecords = async (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    requirementId: string;
    frequency: FilingFrequency;
    dueDay: string;
    generateAhead?: number;
    /** When frequency changed, drop non-filed periods that no longer match the schedule. */
    pruneOrphanPending?: boolean;
  },
) => {
  const count = input.generateAhead ?? defaultGenerateAhead(input.frequency);
  const periods = generateFilingPeriods({
    frequency: input.frequency,
    dueDay: input.dueDay,
    from: toDateOnly(todayIsoDate()),
    count,
  });
  const today = toDateOnly(todayIsoDate());

  for (const period of periods) {
    const existing = await tx.filingRecord.findUnique({
      where: {
        requirementId_periodStart_periodEnd: {
          requirementId: input.requirementId,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
        },
      },
    });

    if (!existing) {
      await tx.filingRecord.create({
        data: {
          organizationId: input.organizationId,
          requirementId: input.requirementId,
          periodStart: period.periodStart,
          periodEnd: period.periodEnd,
          dueDate: period.dueDate,
          status: "pending",
        },
      });
      continue;
    }

    // Filed / revised history keeps its original due date.
    if (existing.status === "filed" || existing.status === "revised") {
      continue;
    }

    const nextStatus =
      period.dueDate < today
        ? "overdue"
        : existing.status === "overdue"
          ? "pending"
          : existing.status;

    await tx.filingRecord.update({
      where: { id: existing.id },
      data: {
        dueDate: period.dueDate,
        status: nextStatus,
      },
    });
  }

  if (input.pruneOrphanPending) {
    await tx.filingRecord.deleteMany({
      where: {
        organizationId: input.organizationId,
        requirementId: input.requirementId,
        status: { in: ["pending", "overdue"] },
        NOT: {
          OR: periods.map((period) => ({
            periodStart: period.periodStart,
            periodEnd: period.periodEnd,
          })),
        },
      },
    });
  }
};

filingRouter.get("/requirements", ...requirementWrite, async (req: AuthedRequest, res) => {
  const status = parseStatusFilter(req.query.status);
  const schemeId = typeof req.query.schemeId === "string" ? req.query.schemeId.trim() : "";
  const rows = await prisma.filingRequirement.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status === "all" ? {} : { status }),
      ...(schemeId ? { schemeId } : {}),
    },
    include: {
      scheme: { select: { id: true, name: true, legalEntityId: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json({ success: true, data: rows.map(serializeFilingRequirement) });
});

filingRouter.post("/requirements", ...requirementWrite, async (req: AuthedRequest, res) => {
  const parsed = createFilingRequirementSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid filing requirement.",
    });
    return;
  }

  const scheme = await prisma.statutoryScheme.findFirst({
    where: { id: parsed.data.schemeId, organizationId: req.organizationId },
  });
  if (!scheme) {
    res.status(400).json({ success: false, message: "Statutory scheme not found." });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.filingRequirement.create({
      data: {
        organizationId: req.organizationId!,
        schemeId: scheme.id,
        frequency: parsed.data.frequency,
        dueDay: parsed.data.dueDay.toLowerCase() === "last" ? "last" : parsed.data.dueDay,
        status: parsed.data.status,
      },
      include: {
        scheme: { select: { id: true, name: true, legalEntityId: true } },
      },
    });
    await materializeRecords(tx, {
      organizationId: req.organizationId!,
      requirementId: row.id,
      frequency: parsed.data.frequency,
      dueDay: row.dueDay,
      generateAhead: parsed.data.generateAhead,
    });
    await writeAuditLog(tx, {
      ...actor,
      action: "FILING_REQUIREMENT_CREATED",
      entityType: "filing_requirement",
      entityId: row.id,
      module: "payroll",
      feature: "statutory_compliance",
      changedFields: ["schemeId", "frequency", "dueDay", "status"],
      previousValues: {},
      updatedValues: {
        schemeId: row.schemeId,
        frequency: row.frequency,
        dueDay: row.dueDay,
        status: row.status,
      },
    });
    return serializeFilingRequirement(row);
  });

  res.status(201).json({
    success: true,
    message: "Filing requirement created.",
    data: saved,
  });
});

filingRouter.patch("/requirements/:id", ...requirementWrite, async (req: AuthedRequest, res) => {
  const existing = await prisma.filingRequirement.findFirst({
    where: { id: String(req.params.id), organizationId: req.organizationId },
    include: { scheme: { select: { id: true, name: true, legalEntityId: true } } },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: FILING_MESSAGES.requirementNotFound });
    return;
  }

  const parsed = patchFilingRequirementSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid filing requirement.",
    });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  const nextFrequency = parsed.data.frequency ?? (existing.frequency as FilingFrequency);
  const nextDueDay =
    parsed.data.dueDay !== undefined
      ? parsed.data.dueDay.toLowerCase() === "last"
        ? "last"
        : parsed.data.dueDay
      : existing.dueDay;

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.filingRequirement.update({
      where: { id: existing.id },
      data: {
        frequency: nextFrequency,
        dueDay: nextDueDay,
        status: parsed.data.status ?? existing.status,
      },
      include: { scheme: { select: { id: true, name: true, legalEntityId: true } } },
    });
    if (parsed.data.frequency || parsed.data.dueDay) {
      await materializeRecords(tx, {
        organizationId: req.organizationId!,
        requirementId: row.id,
        frequency: nextFrequency,
        dueDay: nextDueDay,
        pruneOrphanPending: Boolean(
          parsed.data.frequency && parsed.data.frequency !== existing.frequency,
        ),
      });
    }
    await writeAuditLog(tx, {
      ...actor,
      action: "FILING_REQUIREMENT_UPDATED",
      entityType: "filing_requirement",
      entityId: row.id,
      module: "payroll",
      feature: "statutory_compliance",
      changedFields: ["frequency", "dueDay", "status"],
      previousValues: {
        frequency: existing.frequency,
        dueDay: existing.dueDay,
        status: existing.status,
      },
      updatedValues: {
        frequency: row.frequency,
        dueDay: row.dueDay,
        status: row.status,
      },
    });
    return serializeFilingRequirement(row);
  });

  res.json({ success: true, message: "Filing requirement updated.", data: saved });
});

filingRouter.get("/records", ...statusTrack, async (req: AuthedRequest, res) => {
  await refreshOverdue(req.organizationId!);

  const status = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "";
  const legalEntityId =
    typeof req.query.legalEntityId === "string" ? req.query.legalEntityId.trim() : "";
  const schemeId = typeof req.query.schemeId === "string" ? req.query.schemeId.trim() : "";

  const rows = await prisma.filingRecord.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status && status !== "all" ? { status } : {}),
      ...(schemeId ? { requirement: { schemeId } } : {}),
      ...(legalEntityId ? { requirement: { scheme: { legalEntityId } } } : {}),
    },
    include: recordInclude,
    orderBy: [{ dueDate: "asc" }, { periodStart: "asc" }],
  });

  res.json({ success: true, data: rows.map(serializeFilingRecord) });
});

filingRouter.post("/records/:id/mark-filed", ...statusTrack, async (req: AuthedRequest, res) => {
  const existing = await prisma.filingRecord.findFirst({
    where: { id: String(req.params.id), organizationId: req.organizationId },
    include: recordInclude,
  });
  if (!existing) {
    res.status(404).json({ success: false, message: FILING_MESSAGES.recordNotFound });
    return;
  }
  if (existing.status === "filed") {
    res.status(400).json({ success: false, message: FILING_MESSAGES.alreadyFiled });
    return;
  }

  const parsed = markFiledSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid filing update.",
    });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };
  const filedAt = parsed.data.filedAt ? new Date(parsed.data.filedAt) : new Date();

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.filingRecord.update({
      where: { id: existing.id },
      data: {
        status: "filed",
        filedAt,
        filedByUserId: req.user!.id,
        notes: parsed.data.notes === undefined ? existing.notes : parsed.data.notes,
      },
      include: recordInclude,
    });
    await writeAuditLog(tx, {
      ...actor,
      action: "FILING_STATUS_CHANGED",
      entityType: "filing_record",
      entityId: row.id,
      module: "payroll",
      feature: "statutory_compliance",
      changedFields: ["status", "filedAt", "filedByUserId", "notes"],
      previousValues: { status: existing.status, filedAt: null },
      updatedValues: {
        status: "filed",
        filedAt: filedAt.toISOString(),
        filedByUserId: req.user!.id,
      },
    });
    return serializeFilingRecord(row);
  });

  res.json({ success: true, message: "Filing marked as filed.", data: saved });
});

type FilingProofUpload = { buffer: Buffer; mime: string; fileName: string };
type FilingProofRequest = AuthedRequest & { filingProof?: FilingProofUpload };

const parseFilingProof = (req: FilingProofRequest, res: Response, next: NextFunction) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Choose a document file." });
    return;
  }
  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: maxDocumentBytes },
  });
  let upload: FilingProofUpload | undefined;
  let rejected = false;
  let tooLarge = false;

  busboy.on("file", (_name, file, info) => {
    const chunks: Buffer[] = [];
    file.on("data", (chunk: Buffer) => chunks.push(chunk));
    file.on("limit", () => {
      tooLarge = true;
    });
    file.on("end", () => {
      const mime = (info.mimeType || "").toLowerCase();
      if (!allowedDocumentMime(mime)) {
        rejected = true;
        return;
      }
      upload = {
        buffer: Buffer.concat(chunks),
        mime,
        fileName: info.filename || "proof.pdf",
      };
    });
  });
  busboy.on("finish", () => {
    if (tooLarge) {
      res.status(400).json({ success: false, message: "Document must be under 10 MB." });
      return;
    }
    if (rejected || !upload) {
      res.status(400).json({
        success: false,
        message: "Document must be a PDF, DOCX, JPG, or PNG.",
      });
      return;
    }
    req.filingProof = upload;
    next();
  });
  busboy.on("error", () => {
    res.status(400).json({ success: false, message: "Could not read the uploaded file." });
  });
  req.pipe(busboy);
};

filingRouter.post(
  "/records/:id/proof",
  ...statusTrack,
  parseFilingProof,
  async (req: FilingProofRequest, res) => {
    const upload = req.filingProof;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }

    const existing = await prisma.filingRecord.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId },
      include: recordInclude,
    });
    if (!existing) {
      res.status(404).json({ success: false, message: FILING_MESSAGES.recordNotFound });
      return;
    }

    const storageKey = `orgs/${req.organizationId}/filings/${existing.id}/${Date.now()}-${upload.fileName}`;
    await getBlobStorage().putObject(storageKey, upload.buffer, upload.mime);

    const actor = {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
    };

    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.filingRecord.update({
        where: { id: existing.id },
        data: {
          proofFileName: upload.fileName,
          proofMimeType: upload.mime,
          proofFileSize: upload.buffer.length,
          proofStorageKey: storageKey,
        },
        include: recordInclude,
      });
      await writeAuditLog(tx, {
        ...actor,
        action: "FILING_PROOF_UPLOADED",
        entityType: "filing_record",
        entityId: row.id,
        module: "payroll",
        feature: "statutory_compliance",
        changedFields: ["proofFileName", "proofStorageKey"],
        previousValues: { proofFileName: existing.proofFileName },
        updatedValues: { proofFileName: upload.fileName },
      });
      return serializeFilingRecord(row);
    });

    res.json({ success: true, message: "Filing proof uploaded.", data: saved });
  },
);

export default filingRouter;
