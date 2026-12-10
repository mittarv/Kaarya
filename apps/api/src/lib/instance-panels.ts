export const INSTANCE_PANELS = [
  { id: "overview", label: "Overview" },
  { id: "email", label: "Emails & Notifications" },
  { id: "authentication", label: "Google Sign-in" },
  { id: "branding", label: "Brand & Appearance" },
  { id: "organizations", label: "Entities" },
  { id: "calendars", label: "Holiday Calendars" },
  { id: "policies", label: "Policies" },
  { id: "departments", label: "Entity structure" },
  { id: "uam", label: "Access & Permissions" },
] as const;

export type InstancePanelId = (typeof INSTANCE_PANELS)[number]["id"];

export const INSTANCE_PANEL_IDS: InstancePanelId[] = INSTANCE_PANELS.map((panel) => panel.id);

export const ALL_INSTANCE_PANELS: InstancePanelId[] = [...INSTANCE_PANEL_IDS];

export const isInstancePanelId = (value: string): value is InstancePanelId =>
  (INSTANCE_PANEL_IDS as string[]).includes(value);

export const parseInstancePanels = (value: unknown): InstancePanelId[] | null => {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const panels: InstancePanelId[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string" || !isInstancePanelId(item) || seen.has(item)) {
      continue;
    }
    seen.add(item);
    panels.push(item);
  }
  return panels.length ? panels : null;
};

export const panelsForStaff = (staff: {
  isOwner: boolean;
  panels: Array<{ panel: string }>;
}): InstancePanelId[] => {
  if (staff.isOwner) {
    return [...ALL_INSTANCE_PANELS];
  }
  return staff.panels
    .map((row) => row.panel)
    .filter((panel): panel is InstancePanelId => isInstancePanelId(panel));
};

export const hasInstancePanel = (
  access: { isInstanceOwner?: boolean; instancePanels?: string[] } | null | undefined,
  panel: InstancePanelId,
) => {
  if (!access) return false;
  if (access.isInstanceOwner) return true;
  return Boolean(access.instancePanels?.includes(panel));
};

/** The owner and staff holding Access & Permissions may open any entity with full powers. */
export const ENTITY_ENTER_PANEL: InstancePanelId = "uam";

export const canEnterEntityAsSuperadmin = (
  access: { isInstanceOwner?: boolean; instancePanels?: string[] } | null | undefined,
) => hasInstancePanel(access, ENTITY_ENTER_PANEL);
