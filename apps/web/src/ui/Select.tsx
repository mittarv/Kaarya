import type { SelectOption } from "@hrms/ui/select";
import { FIGMA_GENDER_OPTIONS, genderOptionsFor } from "../lib/profile-display";

export { default } from "@hrms/ui/select";
export * from "@hrms/ui/select";

export const GENDER_OPTIONS: SelectOption[] = [
  { value: "", label: "Select" },
  ...FIGMA_GENDER_OPTIONS,
];

export { genderOptionsFor };
