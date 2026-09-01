import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
  required?: boolean;
};

export default function FieldLabel({ children, required = false }: Props) {
  return (
    <span className="field-label">
      {children}
      {required ? (
        <span className="req" aria-hidden="true">
          *
        </span>
      ) : null}
    </span>
  );
}
