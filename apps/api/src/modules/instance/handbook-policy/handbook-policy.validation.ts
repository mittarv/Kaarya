import { z } from "zod";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const titleKeyFor = (title: string) => title.trim().toLowerCase();

const versionFields = {
  versionLabel: z.string().trim().min(1).max(40).optional(),
  effectiveOn: z.string().regex(ISO_DATE).optional().nullable(),
  requiresAcknowledgement: z.boolean().optional().default(false),
  body: z.string().max(200_000).optional().nullable(),
  externalUrl: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .nullable()
    .refine((value) => !value || /^https?:\/\//i.test(value), {
      message: "Link must start with http:// or https://",
    }),
  publish: z.boolean().optional().default(true),
};

const optionalCategory = z.string().trim().max(120).optional().default("");

export const createHandbookSchema = z.object({
  title: z.string().trim().min(2).max(191),
  category: optionalCategory,
  status: z.enum(["active", "inactive"]).optional().default("active"),
  ...versionFields,
});

export const updateHandbookSchema = z.object({
  title: z.string().trim().min(2).max(191).optional(),
  category: z.string().trim().max(120).optional(),
  status: z.enum(["active", "inactive"]).optional(),
});

export const versionHandbookSchema = z.object({
  title: z.string().trim().min(2).max(191).optional(),
  category: optionalCategory,
  ...versionFields,
});

export type CreateHandbookInput = z.infer<typeof createHandbookSchema>;
export type UpdateHandbookInput = z.infer<typeof updateHandbookSchema>;
export type VersionHandbookInput = z.infer<typeof versionHandbookSchema>;
