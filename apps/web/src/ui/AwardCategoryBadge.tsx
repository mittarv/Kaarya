import { Award, Trophy } from "lucide-react";

type AwardCategoryBadgeProps = {
  awardKey: string;
  label: string;
  variant?: "pill" | "icon";
  className?: string;
};

/** Shared, data-driven award category label and icon. */
export default function AwardCategoryBadge({
  awardKey,
  label,
  variant = "pill",
  className = "",
}: AwardCategoryBadgeProps) {
  const normalizedKey = awardKey.toLowerCase();
  const categoryKind =
    normalizedKey === "employee_choice"
      ? "employee_choice"
      : normalizedKey === "leadership_choice"
        ? "leadership_choice"
        : "custom";
  const Icon = categoryKind === "employee_choice" ? Trophy : Award;
  const classes = ["rr-award", `is-${categoryKind}`, `rr-award-${variant}`, className]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} title={label} aria-label={variant === "icon" ? label : undefined}>
      <Icon size={variant === "icon" ? 18 : 15} strokeWidth={1.8} aria-hidden />
      {variant === "pill" ? <span>{label}</span> : null}
    </span>
  );
}
