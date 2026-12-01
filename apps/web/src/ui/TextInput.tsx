import type { ComponentProps } from "react";

type Props = ComponentProps<"input"> & {
  invalid?: boolean;
};

export default function TextInput({ className, invalid, ...props }: Props) {
  return (
    <input
      {...props}
      aria-invalid={invalid || props["aria-invalid"]}
      className={["text-input", invalid && "has-error", className].filter(Boolean).join(" ")}
    />
  );
}
