import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
  required?: boolean;
  htmlFor?: string;
};

export default function FieldLabel({ children, required = false, htmlFor }: Props) {
  const Tag = htmlFor ? "label" : "span";
  return (
    <Tag className="field-label" htmlFor={htmlFor}>
      {children}
      {required ? (
        <span className="req" aria-hidden="true">
          *
        </span>
      ) : null}
    </Tag>
  );
}
