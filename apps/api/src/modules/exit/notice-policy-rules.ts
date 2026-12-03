import { readExitJsonArray } from "./exit-json.js";
import type { NoticePolicyRule } from "./notice-policy.types.js";

export const readNoticePolicyRules = (value: unknown): NoticePolicyRule[] =>
  readExitJsonArray(value).filter((rule): rule is NoticePolicyRule => {
    if (!rule || typeof rule !== "object") return false;
    const item = rule as Partial<NoticePolicyRule>;
    return (
      typeof item.employeeTypeId === "string" &&
      typeof item.noticeDays === "number" &&
      Number.isInteger(item.noticeDays) &&
      item.noticeDays >= 0 &&
      item.noticeDays <= 365
    );
  });
