export const FORM16_DOCUMENT_TYPES = ["form16_part_a", "form16_part_b", "form16_combined"] as const;

export type Form16DocumentType = (typeof FORM16_DOCUMENT_TYPES)[number];

const PART_LABEL: Record<Form16DocumentType, string> = {
  form16_part_a: "Part A",
  form16_part_b: "Part B",
  form16_combined: "Combined",
};

/** The certificate is Form 16 up to FY 2025-26, and Form 130 from tax year 2026-27. */
export const form16Name = (financialYear: string) =>
  Number(financialYear.slice(0, 4)) >= 2026 ? "Form 130" : "Form 16";

export const form16TypeLabel = (type: string, financialYear: string) =>
  `${form16Name(financialYear)} – ${PART_LABEL[type as Form16DocumentType] ?? type}`;

export const FORM16_STATUSES = ["draft", "published", "superseded", "withdrawn"] as const;

export type Form16Status = (typeof FORM16_STATUSES)[number];

export const FORM16_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const FORM16_MAX_BATCH_FILES = 1000;
export const FORM16_MAX_BATCH_BYTES = 500 * 1024 * 1024;
/** Financial years offered for upload, counting back from the last completed one. */
export const FORM16_YEARS_SHOWN = 8;

export const isForm16DocumentType = (value: unknown): value is Form16DocumentType =>
  typeof value === "string" && (FORM16_DOCUMENT_TYPES as readonly string[]).includes(value);

/** An organization issues either Part A + Part B, or one combined PDF, per employee and year. */
export const conflictingForm16Types = (type: Form16DocumentType): Form16DocumentType[] =>
  type === "form16_combined" ? ["form16_part_a", "form16_part_b"] : ["form16_combined"];

/** "2025-26" — the year runs 1 April 2025 to 31 March 2026. */
export const isFinancialYear = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const start = Number(match[1]);
  return start >= 2000 && start <= 2099 && Number(match[2]) === (start + 1) % 100;
};

export const financialYearFromStart = (startYear: number) =>
  `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;

export const financialYearLabel = (financialYear: string) => `FY ${financialYear}`;

export const financialYearRange = (financialYear: string) => {
  const start = Number(financialYear.slice(0, 4));
  return {
    start: new Date(Date.UTC(start, 3, 1)),
    end: new Date(Date.UTC(start + 1, 2, 31)),
  };
};

/** The financial year a calendar date (read in UTC) falls in. */
export const financialYearOf = (date: Date) => {
  const year = date.getUTCFullYear();
  return financialYearFromStart(date.getUTCMonth() >= 3 ? year : year - 1);
};

/**
 * The certificate is issued after the year closes, so the newest year offered is the last
 * completed one.
 */
export const completedFinancialYears = (today: Date, count = FORM16_YEARS_SHOWN) => {
  const current = Number(financialYearOf(today).slice(0, 4));
  return Array.from({ length: count }, (_, index) => financialYearFromStart(current - 1 - index));
};

export const employedDuringFinancialYear = (
  employment: { joinedOn: Date | null; lastWorkingDay: Date | null },
  financialYear: string,
) => {
  const { start, end } = financialYearRange(financialYear);
  if (employment.joinedOn && employment.joinedOn > end) return false;
  if (employment.lastWorkingDay && employment.lastWorkingDay < start) return false;
  return true;
};

export const publishedSlotKey = (
  membershipId: string,
  financialYear: string,
  type: Form16DocumentType,
) => `published:${membershipId}:${financialYear}:${type}`;

export const draftSlotKey = (
  membershipId: string,
  financialYear: string,
  type: Form16DocumentType,
) => `draft:${membershipId}:${financialYear}:${type}`;

export const retiredSlotKey = (documentId: string) => `retired:${documentId}`;

/** TRACES PDFs may carry a few bytes before the header, which the PDF spec allows. */
export const looksLikePdf = (buffer: Buffer) =>
  buffer.length > 0 && buffer.subarray(0, 1024).includes("%PDF-");

export const pdfProblem = (fileName: string, buffer: Buffer | null, size: number) => {
  if (!/\.pdf$/i.test(fileName)) return "Not a PDF file.";
  if (size === 0 || (buffer && buffer.length === 0)) return "The file is empty.";
  if (size > FORM16_MAX_FILE_BYTES) return "The file is larger than 5 MB.";
  if (buffer && !looksLikePdf(buffer)) return "The file is not a valid PDF.";
  return null;
};

export const normalizePan = (value: string | null | undefined) =>
  (value ?? "").replace(/\s+/g, "").toUpperCase();

export const isPan = (value: string) => /^[A-Z]{5}\d{4}[A-Z]$/.test(value);

export type MatchableEmployee = {
  membershipId: string;
  name: string;
  pan: string | null;
  employeeNumber: string | null;
};

export type Form16MatchIndex = {
  byPan: Map<string, string[]>;
  byEmployeeNumber: Array<{ key: string; membershipId: string }>;
};

const pushTo = (map: Map<string, string[]>, key: string, value: string) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

export const buildForm16MatchIndex = (employees: MatchableEmployee[]): Form16MatchIndex => {
  const byPan = new Map<string, string[]>();
  const byEmployeeNumber: Form16MatchIndex["byEmployeeNumber"] = [];
  for (const employee of employees) {
    const pan = normalizePan(employee.pan);
    if (isPan(pan)) pushTo(byPan, pan, employee.membershipId);
    const number = (employee.employeeNumber ?? "").trim().toUpperCase();
    if (number) byEmployeeNumber.push({ key: number, membershipId: employee.membershipId });
  }
  return { byPan, byEmployeeNumber };
};

const isWordChar = (value: string | undefined) => Boolean(value && /[A-Z0-9]/.test(value));

/** Whole-token occurrence, so EMP-004 does not match inside EMP-0042. */
const containsToken = (haystack: string, needle: string) => {
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;
    if (!isWordChar(haystack[at - 1]) && !isWordChar(haystack[at + needle.length])) return true;
    from = at + 1;
  }
};

/**
 * Year ranges and the words "Form 130", the older "Form 16" and "Part A" are in most
 * file names and would otherwise read as short numeric Employee IDs such as "26" or "130".
 */
const stripBoilerplate = (name: string) =>
  name
    .replace(/\d{4}\s*[-_/]\s*\d{2,4}/g, " ")
    .replace(/FORM\s*[-_]?\s*(?:16[AB]?|130)/g, " ")
    .replace(/PART\s*[-_]?\s*[AB]\b/g, " ")
    .replace(/\bFY\b/g, " ");

export type FileNameMatch =
  | { result: "matched"; membershipId: string; matchedBy: "pan" | "employee_id" }
  | { result: "unmatched" }
  | { result: "ambiguous"; candidateIds: string[] };

/** A file matches when its name holds exactly one employee's PAN or Employee ID. */
export const matchForm16FileName = (fileName: string, index: Form16MatchIndex): FileNameMatch => {
  const upper = fileName.replace(/\.[^.]+$/, "").toUpperCase();
  const byPan = new Set<string>();
  for (const pan of upper.match(/[A-Z]{5}\d{4}[A-Z]/g) ?? []) {
    for (const id of index.byPan.get(pan) ?? []) byPan.add(id);
  }
  const cleaned = stripBoilerplate(upper);
  const byNumber = new Set<string>();
  for (const { key, membershipId } of index.byEmployeeNumber) {
    if (containsToken(cleaned, key)) byNumber.add(membershipId);
  }
  const all = new Set([...byPan, ...byNumber]);
  if (all.size === 0) return { result: "unmatched" };
  if (all.size > 1) return { result: "ambiguous", candidateIds: [...all] };
  const [membershipId] = all;
  return {
    result: "matched",
    membershipId,
    matchedBy: byPan.has(membershipId) ? "pan" : "employee_id",
  };
};

export type UploadFileResult = "matched" | "unmatched" | "ambiguous" | "exists" | "invalid";

export type ClassifiedFile = {
  result: UploadFileResult;
  membershipId: string | null;
  matchedBy: "pan" | "employee_id" | "manual" | null;
  candidateIds: string[];
  message: string | null;
};

export type ClassifyContext = {
  financialYear: string;
  index: Form16MatchIndex;
  names: ReadonlyMap<string, string>;
  /** Members employed at some point in the financial year. */
  eligible: ReadonlySet<string>;
  /** Members who already have a draft or published document of this type and year. */
  existing: ReadonlySet<string>;
  /** Members holding the other Form 130 layout (combined vs Part A/B) for the year. */
  conflicting: ReadonlySet<string>;
};

const nameOf = (ctx: ClassifyContext, membershipId: string) =>
  ctx.names.get(membershipId) ?? "This employee";

/** Outcome for a file already tied to one employee, by match or by hand. */
export const classifyAssignedFile = (
  membershipId: string,
  matchedBy: ClassifiedFile["matchedBy"],
  ctx: ClassifyContext,
  takenBy: ReadonlySet<string>,
): ClassifiedFile => {
  const base = { membershipId, matchedBy, candidateIds: [membershipId] };
  const name = nameOf(ctx, membershipId);
  if (!ctx.eligible.has(membershipId)) {
    return {
      ...base,
      result: "unmatched",
      membershipId: null,
      message: `${name} was not employed during ${financialYearLabel(ctx.financialYear)}.`,
    };
  }
  if (takenBy.has(membershipId)) {
    return {
      ...base,
      result: "ambiguous",
      membershipId: null,
      message: `Another file in this upload already matches ${name}.`,
    };
  }
  if (ctx.conflicting.has(membershipId)) {
    return {
      ...base,
      result: "exists",
      message: `${name} already has a ${form16Name(ctx.financialYear)} in the other layout (Part A + Part B vs Combined) for ${financialYearLabel(ctx.financialYear)}. Withdraw it first.`,
    };
  }
  if (ctx.existing.has(membershipId)) {
    return {
      ...base,
      result: "exists",
      message: `${name} already has this document for ${financialYearLabel(ctx.financialYear)}. It is replaced only if you confirm.`,
    };
  }
  return { ...base, result: "matched", message: null };
};

/** Classifies every file of a bulk upload in order, so a repeat match is the one flagged. */
export const classifyUploadFiles = (
  files: Array<{ fileName: string; problem: string | null }>,
  ctx: ClassifyContext,
): ClassifiedFile[] => {
  const taken = new Set<string>();
  return files.map((file) => {
    if (file.problem) {
      return {
        result: "invalid",
        membershipId: null,
        matchedBy: null,
        candidateIds: [],
        message: file.problem,
      };
    }
    const match = matchForm16FileName(file.fileName, ctx.index);
    if (match.result === "unmatched") {
      return {
        result: "unmatched",
        membershipId: null,
        matchedBy: null,
        candidateIds: [],
        message: "No employee's PAN or Employee ID was found in the file name.",
      };
    }
    if (match.result === "ambiguous") {
      return {
        result: "ambiguous",
        membershipId: null,
        matchedBy: null,
        candidateIds: match.candidateIds,
        message: `The file name matches ${match.candidateIds.length} employees: ${match.candidateIds
          .map((id) => nameOf(ctx, id))
          .join(", ")}.`,
      };
    }
    const classified = classifyAssignedFile(match.membershipId, match.matchedBy, ctx, taken);
    if (classified.membershipId) taken.add(classified.membershipId);
    return classified;
  });
};

export const form16DownloadName = (input: {
  documentType: Form16DocumentType;
  financialYear: string;
  employeeNumber?: string | null;
  employeeName?: string | null;
  version?: number;
}) => {
  const part =
    input.documentType === "form16_part_a"
      ? "PartA"
      : input.documentType === "form16_part_b"
        ? "PartB"
        : "Combined";
  const num = (input.employeeNumber ?? "").replace(/[^A-Za-z0-9._-]/g, "");
  const name = (input.employeeName ?? "").replace(/[^A-Za-z0-9._-]/g, "_");
  const who = [num, name].filter(Boolean).join("_");
  const version = input.version && input.version > 1 ? `_v${input.version}` : "";
  return `${[form16Name(input.financialYear).replace(" ", ""), part, `FY${input.financialYear}`, who].filter(Boolean).join("_")}${version}.pdf`;
};
