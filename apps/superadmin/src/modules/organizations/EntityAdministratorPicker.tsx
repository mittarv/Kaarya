import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconSearch } from "../admin/icons";
import { adminDisplayName, type EntityAdmin } from "../admin/utils";

export type AdminPickerValue =
  { mode: "existing"; userId: string } | { mode: "invite"; email: string };

type Props = {
  admins: EntityAdmin[];
  value: AdminPickerValue;
  onChange: (next: AdminPickerValue) => void;
  label?: string;
  allowInvite?: boolean;
  hint?: string | null;
};

const matchesQuery = (admin: EntityAdmin, query: string) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const name = adminDisplayName(admin).toLowerCase();
  return name.includes(needle) || admin.email.toLowerCase().includes(needle);
};

const isValidEmail = (raw: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());

const displayForValue = (value: AdminPickerValue, admins: EntityAdmin[]) => {
  if (value.mode === "existing") {
    const admin = admins.find((row) => row.id === value.userId);
    return admin ? adminDisplayName(admin) : "";
  }
  return value.email;
};

export default function EntityAdministratorPicker({
  admins,
  value,
  onChange,
  label = "Entity administrator",
  allowInvite = true,
  hint,
}: Props) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [panelStyle, setPanelStyle] = useState<{ top: number; left: number; width: number } | null>(
    null,
  );

  const filtered = useMemo(
    () => admins.filter((admin) => matchesQuery(admin, query)),
    [admins, query],
  );

  const trimmedQuery = query.trim();
  const inviteEmail = isValidEmail(trimmedQuery) ? trimmedQuery.toLowerCase() : "";
  const showInviteAction =
    allowInvite && (inviteEmail.length > 0 || (admins.length === 0 && trimmedQuery.length > 0));

  const closedDisplay = displayForValue(value, admins);
  const inputValue = open ? query : closedDisplay;
  const showClear = open ? query.length > 0 : closedDisplay.length > 0;

  useLayoutEffect(() => {
    if (!open) {
      setPanelStyle(null);
      return;
    }
    const control = rootRef.current?.querySelector(".admin-combobox-control");
    if (!control) return;
    const place = () => {
      const rect = control.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const width = Math.min(rect.width, viewportWidth);
      const left = Math.min(Math.max(0, rect.left), viewportWidth - width);
      setPanelStyle({ top: rect.bottom + 6, left, width });
    };
    place();
    const resizeObserver = new ResizeObserver(place);
    resizeObserver.observe(control);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const commitQuery = (text: string) => {
    const trimmed = text.trim();
    const exact = admins.find((admin) => admin.email.toLowerCase() === trimmed.toLowerCase());
    if (exact) {
      onChange({ mode: "existing", userId: exact.id });
      return;
    }
    if (allowInvite && isValidEmail(trimmed)) {
      onChange({ mode: "invite", email: trimmed.toLowerCase() });
      return;
    }
  };

  const pickExisting = (userId: string) => {
    onChange({ mode: "existing", userId });
    setQuery("");
    setOpen(false);
  };

  const pickInvite = (email: string) => {
    const normalized = email.trim().toLowerCase();
    onChange({ mode: "invite", email: normalized });
    setQuery("");
    setOpen(false);
  };

  const onBlur = () => {
    if (trimmedQuery) {
      commitQuery(trimmedQuery);
    }
    setOpen(false);
    setQuery("");
  };

  const defaultHint =
    admins.length > 0
      ? "Search for an administrator who already manages another entity, or enter a work email to invite someone new."
      : "No administrators exist on other entities yet. Enter a work email to send the first invitation.";

  const placeholder =
    admins.length === 0
      ? "Enter a work email to invite"
      : "Search administrators or enter an email to invite";

  const panelBox = panelStyle
    ? {
        position: "fixed" as const,
        top: panelStyle.top,
        left: panelStyle.left,
        width: panelStyle.width,
        right: "auto",
      }
    : undefined;

  return (
    <div className="admin-admin-picker" ref={rootRef}>
      <span className="admin-admin-picker-label">{label}</span>
      {hint === null ? null : <p className="org-edit-section-hint">{hint ?? defaultHint}</p>}

      <div className={`admin-combobox admin-combobox-creatable${open ? " is-open" : ""}`}>
        <div className="admin-combobox-control">
          <IconSearch className="admin-combobox-icon" aria-hidden />
          <input
            ref={inputRef}
            type="text"
            name="entity-administrator-query"
            inputMode="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            data-form-type="other"
            readOnly={!open}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            placeholder={placeholder}
            value={inputValue}
            onMouseDown={(event) => {
              event.currentTarget.readOnly = false;
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onFocus={(event) => {
              event.currentTarget.readOnly = false;
              setOpen(true);
              setQuery("");
            }}
            onBlur={onBlur}
          />
          {showClear ? (
            <button
              type="button"
              className="admin-combobox-clear"
              aria-label="Clear"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setQuery("");
                setOpen(false);
                onChange(
                  admins.length ? { mode: "existing", userId: "" } : { mode: "invite", email: "" },
                );
                inputRef.current?.focus();
              }}
            >
              Clear
            </button>
          ) : null}
        </div>

        {open && admins.length > 0 && panelBox
          ? createPortal(
              <div
                ref={panelRef}
                className="admin-combobox-panel is-portaled"
                id={listId}
                role="listbox"
                style={panelBox}
              >
                {filtered.map((admin) => (
                  <button
                    key={admin.id}
                    type="button"
                    role="option"
                    aria-selected={value.mode === "existing" && value.userId === admin.id}
                    className={`admin-combobox-option${value.mode === "existing" && value.userId === admin.id ? " is-selected" : ""}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickExisting(admin.id)}
                  >
                    <strong>{adminDisplayName(admin)}</strong>
                    <small>{admin.email}</small>
                  </button>
                ))}
                {filtered.length === 0 && !showInviteAction ? (
                  <p className="admin-combobox-empty">
                    No administrators match. Enter a work email to invite.
                  </p>
                ) : null}
                {showInviteAction ? (
                  <button
                    type="button"
                    className="admin-combobox-create"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      if (inviteEmail) {
                        pickInvite(inviteEmail);
                      }
                    }}
                    disabled={!inviteEmail}
                  >
                    {inviteEmail
                      ? `Send invitation to ${inviteEmail}`
                      : "Enter a complete email address to invite"}
                  </button>
                ) : null}
              </div>,
              document.body,
            )
          : null}
        {open && admins.length === 0 && allowInvite && trimmedQuery && panelBox
          ? createPortal(
              <div
                ref={panelRef}
                className="admin-combobox-panel is-portaled"
                id={listId}
                role="listbox"
                style={panelBox}
              >
                {showInviteAction ? (
                  <button
                    type="button"
                    className="admin-combobox-create"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickInvite(trimmedQuery)}
                    disabled={!inviteEmail}
                  >
                    {inviteEmail
                      ? `Send invitation to ${inviteEmail}`
                      : "Enter a complete email address to invite"}
                  </button>
                ) : null}
              </div>,
              document.body,
            )
          : null}
      </div>

      {value.mode === "invite" && value.email ? (
        <p className="admin-admin-picker-footnote">
          An invitation email is sent when you save. They can sign in as administrator after they
          accept.
        </p>
      ) : null}
    </div>
  );
}
