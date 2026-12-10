import type { ButtonHTMLAttributes } from "react";
import { IconArrowRight } from "../modules/admin/icons";

type Props = ButtonHTMLAttributes<HTMLButtonElement>;

export default function LearnMoreButton({
  className = "",
  children = "Learn more",
  ...props
}: Props) {
  return (
    <button type="button" className={`learn-more-btn ${className}`.trim()} {...props}>
      <IconArrowRight width={16} height={16} strokeWidth={2.25} />
      {children}
    </button>
  );
}
