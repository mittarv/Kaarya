import { Search } from "lucide-react";
import type { ComponentProps, CSSProperties, ReactNode } from "react";

type Props = Omit<ComponentProps<"input">, "children" | "role"> & {
  containerClassName?: string;
  containerStyle?: CSSProperties;
  children?: ReactNode;
  "aria-label": string;
};

export default function SearchField({
  containerClassName,
  containerStyle,
  children,
  type = "text",
  ...inputProps
}: Props) {
  return (
    <div
      className={["app-search-field", containerClassName].filter(Boolean).join(" ")}
      style={containerStyle}
    >
      <Search size={16} aria-hidden />
      <input {...inputProps} type={type} role="searchbox" />
      {children}
    </div>
  );
}
