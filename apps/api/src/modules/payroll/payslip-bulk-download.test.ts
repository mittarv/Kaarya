import { PassThrough } from "node:stream";
import type { Response } from "express";
import { describe, expect, it } from "vitest";
import { buildPayslipPdfFileName, fileSafe, streamPayslipsZip } from "./payslip-bulk-download.js";
import type { PayslipDetail } from "./serialize-payslip.js";

const makeFakePayslip = (overrides?: Partial<PayslipDetail>): PayslipDetail => ({
  id: "slip-1",
  runId: "run-1",
  membershipId: "member-1",
  entityId: "entity-1",
  documentKind: "payslip",
  documentTitle: "Earnings Statement",
  authorizedBy: null,
  status: "published",
  currency: "INR",
  daysInPeriod: 30,
  employedDays: 30,
  unpaidLeaveDays: 0,
  manualLopDays: 0,
  unassignedDays: 0,
  paidDays: 30,
  monthlyCtc: 50000,
  grossEarnings: 50000,
  totalDeductions: 2000,
  reimbursementTotal: 0,
  employerContributions: 1800,
  lopAmount: 0,
  netPay: 48000,
  notes: [],
  skipReason: null,
  calculatedAt: new Date().toISOString(),
  finalizedAt: new Date().toISOString(),
  publishedAt: new Date().toISOString(),
  period: {
    year: 2026,
    month: 10,
    label: "October 2026",
    start: "2026-10-01",
    end: "2026-10-31",
  },
  employee: {
    name: "Priya Sharma",
    email: "priya@example.com",
    employeeNumber: "EMP-0042",
    department: "Engineering",
    designation: "Software Engineer",
    joinedOn: "2024-01-01",
    employmentType: "Full-time",
    workLocation: null,
    lastWorkingDay: null,
  },
  company: {
    entityName: "Acme",
    logoUrl: null,
    name: "Acme Corp",
    addressLines: ["123 Tech Park", "Bengaluru 560001", "India"],
    taxId: "GST123456",
  },
  identity: {
    taxIdentifier: "ABCDE1234F",
    uan: "100123456789",
    pfNumber: "PF12345",
    esicNumber: "ESIC12345",
    bankName: "HDFC Bank",
    bankAccount: "XXXX7890",
    bankCode: "HDFC0001234",
  },
  items: [
    {
      id: "e1",
      section: "earning",
      source: "structure",
      label: "Basic",
      componentId: null,
      sourceId: null,
      payFrequency: null,
      monthlyRate: 30000,
      amount: 30000,
      taxable: true,
    },
  ],
  adjustments: [],
  ...overrides,
});

describe("payslip-bulk-download", () => {
  describe("fileSafe", () => {
    it("replaces invalid filesystem characters with underscores", () => {
      expect(fileSafe("Acme/Corp:Test*File?")).toBe("Acme_Corp_Test_File");
      expect(fileSafe("EMP/001\\dept")).toBe("EMP_001_dept");
      expect(fileSafe("   spaces   around   ")).toBe("spaces_around");
    });

    it("falls back to 'file' if input is empty or invalid", () => {
      expect(fileSafe("")).toBe("file");
      expect(fileSafe(null)).toBe("file");
      expect(fileSafe(undefined)).toBe("file");
      expect(fileSafe("///")).toBe("file");
    });
  });

  describe("buildPayslipPdfFileName", () => {
    it("formats filename according to spec: <EmployeeID>_<EmployeeName>_<YYYY-MM>.pdf", () => {
      const used = new Set<string>();
      const slip = makeFakePayslip();
      const filename = buildPayslipPdfFileName(slip, used);
      expect(filename).toBe("EMP-0042_Priya_Sharma_2026-10.pdf");
      expect(used.has("EMP-0042_Priya_Sharma_2026-10.pdf")).toBe(true);
    });

    it("appends _2, _3 when two files would share the same name", () => {
      const used = new Set<string>();
      const slip1 = makeFakePayslip();
      const slip2 = makeFakePayslip();
      const slip3 = makeFakePayslip();

      const f1 = buildPayslipPdfFileName(slip1, used);
      const f2 = buildPayslipPdfFileName(slip2, used);
      const f3 = buildPayslipPdfFileName(slip3, used);

      expect(f1).toBe("EMP-0042_Priya_Sharma_2026-10.pdf");
      expect(f2).toBe("EMP-0042_Priya_Sharma_2026-10_2.pdf");
      expect(f3).toBe("EMP-0042_Priya_Sharma_2026-10_3.pdf");
    });
  });

  describe("streamPayslipsZip", () => {
    it("puts payroll and uploaded payslips in one zip", async () => {
      const headers: Record<string, string> = {};
      const chunks: Buffer[] = [];
      const passThrough = new PassThrough();
      passThrough.on("data", (chunk: Buffer) => chunks.push(chunk));
      const fakeRes = Object.assign(passThrough, {
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
        status: () => fakeRes,
        json: () => fakeRes,
        headersSent: false,
      }) as unknown as Response;

      await streamPayslipsZip({
        res: fakeRes,
        zipFileName: "my_payslips_2026-10_to_2026-10.zip",
        slips: [makeFakePayslip()],
        files: [{ name: "Uploaded-Aug.pdf", load: async () => Buffer.from("%PDF-1.4") }],
      });

      expect(headers["Content-Type"]).toBe("application/zip");
      expect(headers["Content-Disposition"]).toContain(".zip");
      expect(Buffer.concat(chunks).subarray(0, 2).toString()).toBe("PK");
      expect(Buffer.concat(chunks).toString("latin1")).toContain("Uploaded-Aug.pdf");
    });

    it("streams a valid zip archive with the expected headers and entries", async () => {
      const headers: Record<string, string> = {};
      const chunks: Buffer[] = [];
      const passThrough = new PassThrough();

      passThrough.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });

      const fakeRes = Object.assign(passThrough, {
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
        status: () => fakeRes,
        json: () => fakeRes,
        headersSent: false,
      }) as unknown as Response;

      const slip1 = makeFakePayslip({
        employee: {
          name: "Aarav Sharma",
          employeeNumber: "EMP-001",
          department: "Tech",
          designation: "SDE",
        },
      });
      const slip2 = makeFakePayslip({
        employee: {
          name: "Ananya Reddy",
          employeeNumber: "EMP-002",
          department: "Design",
          designation: "UI/UX",
        },
      });

      await streamPayslipsZip({
        res: fakeRes,
        zipFileName: "payslips_Acme_2026-10.zip",
        slips: [slip1, slip2],
      });

      expect(headers["Content-Type"]).toBe("application/zip");
      expect(headers["Content-Disposition"]).toBe(
        'attachment; filename="payslips_Acme_2026-10.zip"',
      );
      expect(headers["Cache-Control"]).toBe("private, no-store");

      const totalBuffer = Buffer.concat(chunks);
      expect(totalBuffer.length).toBeGreaterThan(100);
      // ZIP files start with magic bytes PK (0x50, 0x4B)
      expect(totalBuffer[0]).toBe(0x50);
      expect(totalBuffer[1]).toBe(0x4b);
    });

    it("streams a valid zip archive in batches using fetchBatch", async () => {
      const headers: Record<string, string> = {};
      const chunks: Buffer[] = [];
      const passThrough = new PassThrough();

      passThrough.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });

      const fakeRes = Object.assign(passThrough, {
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
        status: () => fakeRes,
        json: () => fakeRes,
        headersSent: false,
      }) as unknown as Response;

      const slip1 = makeFakePayslip({
        employee: {
          name: "Batch Person 1",
          employeeNumber: "EMP-101",
        },
      });
      const slip2 = makeFakePayslip({
        employee: {
          name: "Batch Person 2",
          employeeNumber: "EMP-102",
        },
      });

      const all = [slip1, slip2];
      await streamPayslipsZip({
        res: fakeRes,
        zipFileName: "batch_payslips.zip",
        fetchBatch: async (skip, take) => all.slice(skip, skip + take),
      });

      expect(headers["Content-Type"]).toBe("application/zip");
      const totalBuffer = Buffer.concat(chunks);
      expect(totalBuffer.length).toBeGreaterThan(100);
      expect(totalBuffer[0]).toBe(0x50);
      expect(totalBuffer[1]).toBe(0x4b);
    });
  });
});
