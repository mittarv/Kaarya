import type { ReactNode } from "react";
import FieldLabel from "./FieldLabel";

export function EmployeeProfileField({
  label,
  required = false,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="employee-profile-field">
      <FieldLabel required={required}>{label}</FieldLabel>
      {children}
    </label>
  );
}

export function EmployeeProfileNav({
  groups,
  activeId,
  onSelect,
}: {
  groups: Array<{ label: string; items: Array<{ id: string; label: string }> }>;
  activeId: string;
  onSelect?: (id: string) => void;
}) {
  const items = groups.flatMap((group) => group.items);
  return (
    <nav className="employee-profile-nav" aria-label="Profile sections">
      <ul>
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <li key={item.id}>
              <button
                type="button"
                className={active ? "is-active" : undefined}
                aria-current={active ? "true" : undefined}
                onClick={() => onSelect?.(item.id)}
              >
                {item.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
