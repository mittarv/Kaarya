import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import {
  customFieldKey,
  FIELD_SENSITIVITY_CATALOG,
  loadCustomFieldDefinitions,
  loadFieldPolicies,
  SENSITIVITY_LEVELS,
} from "../../lib/field-sensitivity.js";
import { normalizeNameKey } from "../../lib/names.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";

const router = Router();

const maskPatternSchema = z.enum(["full", "last4", "phone", "email", "firstN"]);
const sensitivityLevelSchema = z.enum(["standard", "sensitive", "highly_sensitive"]);

router.get("/", requireAuth, requirePermission("people.read"), async (req: AuthedRequest, res) => {
  const [policies, customDefinitions] = await Promise.all([
    loadFieldPolicies(req.organizationId!),
    loadCustomFieldDefinitions(req.organizationId!),
  ]);
  res.json({
    success: true,
    data: {
      catalog: FIELD_SENSITIVITY_CATALOG,
      policies,
      sensitivityLevels: SENSITIVITY_LEVELS,
      customDefinitions,
    },
  });
});

const updateSchema = z.object({
  settings: z.array(
    z.object({
      fieldKey: z.string().trim().min(1),
      sensitive: z.boolean(),
      sensitivityLevel: sensitivityLevelSchema,
      maskPattern: maskPatternSchema,
      maskFirstN: z.coerce.number().int().min(1).max(32).optional().nullable(),
      revealRequiresReason: z.boolean(),
    }),
  ),
});

router.put(
  "/",
  requireAuth,
  requirePermission("sensitivity.manage"),
  async (req: AuthedRequest, res) => {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid sensitivity settings.",
      });
      return;
    }

    const customDefinitions = await loadCustomFieldDefinitions(req.organizationId!);
    const allowedKeys = new Set([
      ...FIELD_SENSITIVITY_CATALOG.map((row) => row.key),
      ...customDefinitions.map((row) => customFieldKey(row.fieldKey)),
    ]);

    for (const row of parsed.data.settings) {
      if (!allowedKeys.has(row.fieldKey)) {
        res.status(400).json({ success: false, message: `Unknown field: ${row.fieldKey}` });
        return;
      }
      if (row.maskPattern === "firstN" && !row.maskFirstN) {
        res.status(400).json({
          success: false,
          message: `Field ${row.fieldKey} requires maskFirstN when using firstN pattern.`,
        });
        return;
      }
    }

    const previousPolicies = await loadFieldPolicies(req.organizationId!);
    const previousByKey = new Map(previousPolicies.map((row) => [row.key, row]));

    await prisma.$transaction(
      parsed.data.settings.map((row) =>
        prisma.fieldSensitivitySetting.upsert({
          where: {
            organizationId_fieldKey: {
              organizationId: req.organizationId!,
              fieldKey: row.fieldKey,
            },
          },
          create: {
            organizationId: req.organizationId!,
            fieldKey: row.fieldKey,
            sensitive: row.sensitive,
            sensitivityLevel: row.sensitivityLevel,
            maskPattern: row.maskPattern,
            maskFirstN: row.maskFirstN ?? null,
            revealRequiresReason: row.revealRequiresReason,
          },
          update: {
            sensitive: row.sensitive,
            sensitivityLevel: row.sensitivityLevel,
            maskPattern: row.maskPattern,
            maskFirstN: row.maskFirstN ?? null,
            revealRequiresReason: row.revealRequiresReason,
          },
        }),
      ),
    );

    for (const row of parsed.data.settings) {
      const before = previousByKey.get(row.fieldKey);
      const after = {
        sensitive: row.sensitive,
        sensitivityLevel: row.sensitivityLevel,
        maskPattern: row.maskPattern,
        maskFirstN: row.maskFirstN ?? null,
        revealRequiresReason: row.revealRequiresReason,
      };
      const diff = snapshotDiff(
        before
          ? {
              sensitive: before.sensitive,
              sensitivityLevel: before.sensitivityLevel,
              maskPattern: before.maskPattern,
              maskFirstN: before.maskFirstN,
              revealRequiresReason: before.revealRequiresReason,
            }
          : {},
        after,
      );
      if (!diff.changedFields.length) {
        continue;
      }
      await writeAuditLog(prisma, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
        action: "CONFIGURATION_CHANGE",
        entityType: "field_sensitivity",
        entityId: `${req.organizationId}:${row.fieldKey}`,
        feature: "org_settings",
        description: `Updated sensitivity for ${row.fieldKey}.`,
        changedFields: diff.changedFields,
        previousValues: diff.previousValues,
        updatedValues: diff.updatedValues,
        metadata: { fieldKey: row.fieldKey },
      });
    }

    const policies = await loadFieldPolicies(req.organizationId!);
    res.json({ success: true, message: "Sensitivity settings saved.", data: { policies } });
  },
);

const customFieldSchema = z.object({
  fieldKey: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_]*$/),
  label: z.string().trim().min(1).max(191),
  defaultSensitive: z.boolean().optional(),
  sensitivityLevel: sensitivityLevelSchema.optional(),
  maskPattern: maskPatternSchema.optional(),
  maskFirstN: z.number().int().min(1).max(32).optional().nullable(),
  revealRequiresReason: z.boolean().optional(),
});

router.post(
  "/custom-fields",
  requireAuth,
  requirePermission("sensitivity.manage"),
  async (req: AuthedRequest, res) => {
    const parsed = customFieldSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid custom field.",
      });
      return;
    }
    const fieldKey = normalizeNameKey(parsed.data.fieldKey).replace(/-/g, "_");
    const existing = await prisma.employeeCustomFieldDefinition.findFirst({
      where: { organizationId: req.organizationId!, fieldKey },
    });
    if (existing) {
      res
        .status(409)
        .json({ success: false, message: "A custom field with that key already exists." });
      return;
    }
    const row = await prisma.employeeCustomFieldDefinition.create({
      data: {
        organizationId: req.organizationId!,
        fieldKey,
        label: parsed.data.label,
        defaultSensitive: parsed.data.defaultSensitive ?? true,
        sensitivityLevel: parsed.data.sensitivityLevel ?? "sensitive",
        maskPattern: parsed.data.maskPattern ?? "full",
        maskFirstN: parsed.data.maskFirstN ?? null,
        revealRequiresReason: parsed.data.revealRequiresReason ?? false,
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "CREATE",
      entityType: "employee_custom_field",
      entityId: row.id,
      feature: "org_settings",
      description: `Created custom field ${row.label}.`,
      metadata: { fieldKey: row.fieldKey },
    });
    res.status(201).json({ success: true, message: "Custom field created.", data: row });
  },
);

router.patch(
  "/custom-fields/:id",
  requireAuth,
  requirePermission("sensitivity.manage"),
  async (req: AuthedRequest, res) => {
    const parsed = customFieldSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid custom field.",
      });
      return;
    }
    const existing = await prisma.employeeCustomFieldDefinition.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Custom field not found." });
      return;
    }
    const row = await prisma.employeeCustomFieldDefinition.update({
      where: { id: existing.id },
      data: {
        ...(parsed.data.label ? { label: parsed.data.label } : {}),
        ...(parsed.data.defaultSensitive !== undefined
          ? { defaultSensitive: parsed.data.defaultSensitive }
          : {}),
        ...(parsed.data.sensitivityLevel ? { sensitivityLevel: parsed.data.sensitivityLevel } : {}),
        ...(parsed.data.maskPattern ? { maskPattern: parsed.data.maskPattern } : {}),
        ...(parsed.data.maskFirstN !== undefined ? { maskFirstN: parsed.data.maskFirstN } : {}),
        ...(parsed.data.revealRequiresReason !== undefined
          ? { revealRequiresReason: parsed.data.revealRequiresReason }
          : {}),
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "employee_custom_field",
      entityId: row.id,
      feature: "org_settings",
      description: `Updated custom field ${row.label}.`,
      metadata: { fieldKey: row.fieldKey },
    });
    res.json({ success: true, message: "Custom field updated.", data: row });
  },
);

router.delete(
  "/custom-fields/:id",
  requireAuth,
  requirePermission("sensitivity.manage"),
  async (req: AuthedRequest, res) => {
    const existing = await prisma.employeeCustomFieldDefinition.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Custom field not found." });
      return;
    }
    await prisma.employeeCustomFieldDefinition.delete({ where: { id: existing.id } });
    await prisma.fieldSensitivitySetting.deleteMany({
      where: {
        organizationId: req.organizationId!,
        fieldKey: customFieldKey(existing.fieldKey),
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DELETE",
      entityType: "employee_custom_field",
      entityId: existing.id,
      feature: "org_settings",
      description: `Deleted custom field ${existing.label}.`,
      metadata: { fieldKey: existing.fieldKey },
    });
    res.json({ success: true, message: "Custom field deleted." });
  },
);

export default router;
