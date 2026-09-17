import type { ClearanceTemplateItemInput } from "./clearance.types.js";

export type UpdateClearanceTemplateParsed = {
  ok: true;
  data: {
    title?: string;
    description?: string;
    items: ClearanceTemplateItemInput[];
  };
};

export type UpdateClearanceTemplateError = {
  ok: false;
  message: string;
};

export const parseUpdateClearanceTemplate = (
  raw: unknown,
): UpdateClearanceTemplateParsed | UpdateClearanceTemplateError => {
  if (!raw || typeof raw !== "object") {
    return { ok: false, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  const title = typeof payload.title === "string" ? payload.title.trim() : undefined;
  const description =
    typeof payload.description === "string" ? payload.description.trim() : undefined;

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { ok: false, message: "Clearance checklist must have at least one item." };
  }

  const items: ClearanceTemplateItemInput[] = [];
  for (let i = 0; i < payload.items.length; i++) {
    const item = payload.items[i];
    if (!item || typeof item !== "object") {
      return { ok: false, message: `Item ${i + 1} is invalid.` };
    }
    const itemObj = item as Record<string, unknown>;
    const itemTitle = typeof itemObj.title === "string" ? itemObj.title.trim() : "";
    if (!itemTitle) {
      return { ok: false, message: `Item ${i + 1} must have a title.` };
    }

    items.push({
      id: typeof itemObj.id === "string" ? itemObj.id.trim() : undefined,
      title: itemTitle,
      description: typeof itemObj.description === "string" ? itemObj.description.trim() : null,
      required: itemObj.required !== false,
      displayOrder: Number.isInteger(Number(itemObj.displayOrder))
        ? Number(itemObj.displayOrder)
        : i,
    });
  }

  return {
    ok: true,
    data: {
      title,
      description,
      items,
    },
  };
};

export type UpdateClearanceItemParsed = {
  ok: true;
  data: {
    status: "pending" | "done" | "waived";
    actionNote?: string;
  };
};

export type UpdateClearanceItemError = {
  ok: false;
  message: string;
};

export const parseUpdateClearanceItem = (
  raw: unknown,
): UpdateClearanceItemParsed | UpdateClearanceItemError => {
  if (!raw || typeof raw !== "object") {
    return { ok: false, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;
  const status = typeof payload.status === "string" ? payload.status.trim().toLowerCase() : "";

  if (status !== "pending" && status !== "done" && status !== "waived") {
    return { ok: false, message: "Status must be 'pending', 'done', or 'waived'." };
  }

  const actionNote = typeof payload.actionNote === "string" ? payload.actionNote.trim() : undefined;

  if (status === "waived" && (!actionNote || actionNote.length < 3)) {
    return { ok: false, message: "A reason is required to waive a clearance requirement." };
  }

  return {
    ok: true,
    data: {
      status,
      actionNote,
    },
  };
};
