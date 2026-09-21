import { prisma, type Prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const DEFAULT_EXIT_FIELD_DEFINITIONS = [
  // Locked system fields (bound to case columns)
  {
    key: "employee",
    label: "Employee",
    fieldType: "system_readonly",
    appliesTo: "both",
    required: true,
    visibility: "both",
    isLocked: true,
    displayOrder: 0,
  },
  {
    key: "exit_type",
    label: "Exit Type",
    fieldType: "system_readonly",
    appliesTo: "both",
    required: true,
    visibility: "both",
    isLocked: true,
    displayOrder: 1,
  },
  {
    key: "last_working_day",
    label: "Last Working Day",
    fieldType: "date",
    appliesTo: "both",
    required: true,
    visibility: "both",
    isLocked: true,
    displayOrder: 2,
  },
  {
    key: "status",
    label: "Status",
    fieldType: "system_readonly",
    appliesTo: "both",
    required: true,
    visibility: "both",
    isLocked: true,
    displayOrder: 3,
  },

  // Standard voluntary & common fields
  {
    key: "reason_for_leaving",
    label: "Reason for Leaving",
    fieldType: "dropdown",
    appliesTo: "voluntary",
    required: true,
    optionsJson: [
      "Better Opportunity",
      "Career Change",
      "Relocation",
      "Personal / Family Reasons",
      "Higher Education",
      "Health Reasons",
      "Other",
    ],
    visibility: "both",
    isLocked: false,
    displayOrder: 4,
  },
  {
    key: "personal_email",
    label: "Personal Email Address",
    fieldType: "text",
    appliesTo: "both",
    required: false,
    visibility: "both",
    isLocked: false,
    displayOrder: 5,
  },
  {
    key: "contact_number",
    label: "Personal Contact Number",
    fieldType: "text",
    appliesTo: "both",
    required: false,
    visibility: "both",
    isLocked: false,
    displayOrder: 6,
  },
  {
    key: "feedback",
    label: "Feedback / Exit Remarks",
    fieldType: "textarea",
    appliesTo: "voluntary",
    required: false,
    visibility: "operations",
    isLocked: false,
    displayOrder: 7,
  },
  {
    key: "resignation_letter",
    label: "Resignation Letter / Supporting Document",
    fieldType: "file",
    appliesTo: "voluntary",
    required: false,
    visibility: "both",
    isLocked: false,
    displayOrder: 8,
  },

  // Standard offboarding-specific fields
  {
    key: "offboarding_reason",
    label: "Offboarding Reason",
    fieldType: "dropdown",
    appliesTo: "offboarding",
    required: true,
    optionsJson: [
      "Performance",
      "Restructuring / Downsizing",
      "Misconduct / Policy Violation",
      "End of Contract",
      "Mutual Agreement",
      "Other",
    ],
    visibility: "operations",
    isLocked: false,
    displayOrder: 9,
  },
  {
    key: "severance_eligible",
    label: "Eligible for Severance",
    fieldType: "checkbox",
    appliesTo: "offboarding",
    required: false,
    visibility: "operations",
    isLocked: false,
    displayOrder: 10,
  },
  {
    key: "handover_to",
    label: "Handover Designated To",
    fieldType: "text",
    appliesTo: "both",
    required: false,
    visibility: "operations",
    isLocked: false,
    displayOrder: 11,
  },
  {
    key: "internal_notes",
    label: "Internal Operations Notes",
    fieldType: "textarea",
    appliesTo: "both",
    required: false,
    visibility: "operations",
    isLocked: false,
    displayOrder: 12,
  },
];

export const seedExitFieldDefinitions = async (db: Db, organizationId: string) => {
  for (const def of DEFAULT_EXIT_FIELD_DEFINITIONS) {
    await db.exitFieldDefinition.upsert({
      where: {
        organizationId_key: {
          organizationId,
          key: def.key,
        },
      },
      create: {
        organizationId,
        key: def.key,
        label: def.label,
        fieldType: def.fieldType,
        appliesTo: def.appliesTo,
        required: def.required,
        optionsJson: def.optionsJson ?? undefined,
        visibility: def.visibility,
        isLocked: def.isLocked,
        isActive: true,
        displayOrder: def.displayOrder,
        version: 1,
      },
      update: def.isLocked
        ? {
            label: def.label,
            fieldType: def.fieldType,
            appliesTo: def.appliesTo,
            required: def.required,
            visibility: def.visibility,
            isLocked: true,
          }
        : {},
    });
  }
};
