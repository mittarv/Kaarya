import PDFDocument from "pdfkit";
import { amountInWords } from "./amount-in-words.js";
import type { PayslipDetail } from "./serialize-payslip.js";

const NAVY = "#1f2a44";
const MUTED = "#6b7280";
const LINE = "#e5e7eb";
const SOFT = "#f5f7fb";
const PAGE = { width: 595.28, margin: 40 };
const CONTENT = PAGE.width - PAGE.margin * 2;

/**
 * The built-in PDF fonts only cover Latin-1; anything else would print as garbage.
 * Accented letters outside it fall back to their base letter (ā -> a), the rest to "?".
 */
export const pdfSafeText = (value: string | null | undefined) =>
  [...(value ?? "")]
    .map((char) => {
      if (/[\x20-\x7E\u00A0-\u00FF]/.test(char)) return char;
      const base = char.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      return /^[\x20-\x7E\u00A0-\u00FF]+$/.test(base) ? base : "?";
    })
    .join("");
const safe = pdfSafeText;

export const formatPdfMoney = (value: number, currency: string) => {
  const locale = currency.toUpperCase() === "INR" ? "en-IN" : "en-US";
  const number = Math.abs(value).toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${value < 0 ? "-" : ""}${currency.toUpperCase()} ${number}`;
};

const formatDays = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

const formatDate = (iso: string | null) => {
  if (!iso) return "-";
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

type Row = { label: string; rate?: string; amount: string };

/** Render a published (or preview) payslip as an A4 PDF. */
export const renderPayslipPdf = (slip: PayslipDetail): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: PAGE.margin,
      info: {
        Title: `Payslip ${slip.period.label} - ${safe(slip.employee.name)}`,
        Author: safe(slip.company.name),
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const money = (value: number) => formatPdfMoney(value, slip.currency);
    const left = PAGE.margin;
    let y = PAGE.margin;

    // Header
    doc.rect(0, 0, PAGE.width, 92).fill(NAVY);
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(16);
    doc.text(safe(slip.company.name), left, 26, { width: CONTENT * 0.62 });
    doc.font("Helvetica").fontSize(8.5).fillColor("#d7dcea");
    doc.text(safe(slip.company.addressLines.join(", ")), left, doc.y + 3, {
      width: CONTENT * 0.62,
    });
    doc.font("Helvetica").fontSize(9).fillColor("#d7dcea");
    doc.text("PAYSLIP", left, 28, { width: CONTENT, align: "right", characterSpacing: 1.5 });
    doc.font("Helvetica-Bold").fontSize(14).fillColor("#ffffff");
    doc.text(slip.period.label, left, 42, { width: CONTENT, align: "right" });
    y = 112;

    if (slip.status !== "published") {
      const watermark = () => {
        doc.save();
        doc.rotate(-30, { origin: [PAGE.width / 2, 420] });
        doc.font("Helvetica-Bold").fontSize(72).fillColor("#e11d48").opacity(0.08);
        doc.text(slip.status === "skipped" ? "SKIPPED" : "DRAFT", 0, 380, {
          width: PAGE.width,
          align: "center",
          lineBreak: false,
        });
        doc.restore();
        doc.opacity(1);
      };
      watermark();
      doc.on("pageAdded", watermark);
    }

    // Employee details
    const details: Array<[string, string]> = [
      ["Employee name", safe(slip.employee.name)],
      ["Employee code", safe(slip.employee.employeeNumber) || "-"],
      ["Department", safe(slip.employee.department) || "-"],
      ["Designation", safe(slip.employee.designation) || "-"],
      ["Date of joining", formatDate(slip.employee.joinedOn)],
      ["PAN", safe(slip.identity.taxIdentifier) || "-"],
      ["UAN", safe(slip.identity.uan) || "-"],
      ["Bank", safe(slip.identity.bankName) || "-"],
      ["Account number", safe(slip.identity.bankAccount) || "-"],
      ["IFSC", safe(slip.identity.bankCode) || "-"],
    ];
    const columnWidth = CONTENT / 2;
    const detailRows = Math.ceil(details.length / 2);
    const detailHeight = detailRows * 30 + 16;
    doc.roundedRect(left, y, CONTENT, detailHeight, 6).fill(SOFT);
    details.forEach(([label, value], index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = left + 14 + column * columnWidth;
      const top = y + 10 + row * 30;
      doc.font("Helvetica").fontSize(7.5).fillColor(MUTED).text(label.toUpperCase(), x, top);
      doc
        .font("Helvetica-Bold")
        .fontSize(9.5)
        .fillColor(NAVY)
        .text(value, x, top + 10, { width: columnWidth - 24, lineBreak: false, ellipsis: true });
    });
    y += detailHeight + 12;

    // Attendance strip
    const lopDays = slip.unpaidLeaveDays + slip.manualLopDays;
    const strip: Array<[string, string]> = [
      ["Days in month", String(slip.daysInPeriod)],
      ["Days employed", formatDays(slip.employedDays)],
      ["Loss-of-pay days", formatDays(lopDays)],
      ["Paid days", formatDays(slip.paidDays)],
    ];
    const stripWidth = CONTENT / strip.length;
    doc
      .moveTo(left, y)
      .lineTo(left + CONTENT, y)
      .strokeColor(LINE)
      .lineWidth(1)
      .stroke();
    strip.forEach(([label, value], index) => {
      const x = left + index * stripWidth;
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(MUTED)
        .text(label.toUpperCase(), x, y + 8, {
          width: stripWidth,
          align: "center",
        });
      doc
        .font("Helvetica-Bold")
        .fontSize(12)
        .fillColor(NAVY)
        .text(value, x, y + 20, {
          width: stripWidth,
          align: "center",
        });
    });
    y += 44;
    doc
      .moveTo(left, y)
      .lineTo(left + CONTENT, y)
      .strokeColor(LINE)
      .stroke();
    y += 14;

    const table = (title: string, rows: Row[], total: Row | null, withRate: boolean) => {
      if (rows.length === 0 && !total) return;
      if (y > 700) {
        doc.addPage();
        y = PAGE.margin;
      }
      const amountX = left + CONTENT - 130;
      const rateX = amountX - 130;
      doc.font("Helvetica-Bold").fontSize(10).fillColor(NAVY).text(title, left, y);
      if (withRate) {
        doc.font("Helvetica").fontSize(7.5).fillColor(MUTED);
        doc.text("FULL MONTH", rateX, y + 2, { width: 120, align: "right" });
        doc.text("THIS MONTH", amountX, y + 2, { width: 130, align: "right" });
      }
      y += 18;
      const labelWidth = withRate ? rateX - left - 10 : amountX - left - 10;
      for (const row of rows) {
        const label = safe(row.label);
        doc.font("Helvetica").fontSize(9.5);
        const rowHeight = Math.max(16, doc.heightOfString(label, { width: labelWidth }) + 5);
        if (y + rowHeight > 790) {
          doc.addPage();
          y = PAGE.margin;
        }
        doc.font("Helvetica").fontSize(9.5).fillColor("#111827");
        doc.text(label, left, y, { width: labelWidth });
        if (withRate && row.rate) {
          doc.fillColor(MUTED).text(row.rate, rateX, y, { width: 120, align: "right" });
        }
        doc.fillColor("#111827").text(row.amount, amountX, y, { width: 130, align: "right" });
        y += rowHeight;
      }
      if (total) {
        doc
          .moveTo(left, y)
          .lineTo(left + CONTENT, y)
          .strokeColor(LINE)
          .stroke();
        y += 6;
        doc.font("Helvetica-Bold").fontSize(9.5).fillColor(NAVY);
        doc.text(total.label, left, y);
        doc.text(total.amount, amountX, y, { width: 130, align: "right" });
        y += 22;
      } else {
        y += 6;
      }
    };

    const section = (name: string) => slip.items.filter((item) => item.section === name);
    table(
      "Earnings",
      section("earning").map((item) => ({
        label: item.label,
        rate: item.monthlyRate === null ? undefined : money(item.monthlyRate),
        amount: money(item.amount),
      })),
      { label: "Gross earnings", amount: money(slip.grossEarnings) },
      true,
    );
    table(
      "Deductions",
      section("deduction").map((item) => ({ label: item.label, amount: money(item.amount) })),
      { label: "Total deductions", amount: money(slip.totalDeductions) },
      false,
    );
    const reimbursements = section("reimbursement");
    if (reimbursements.length > 0) {
      table(
        "Reimbursements",
        reimbursements.map((item) => ({ label: item.label, amount: money(item.amount) })),
        { label: "Total reimbursements", amount: money(slip.reimbursementTotal) },
        false,
      );
    }

    // Net pay
    const inner = CONTENT - 32;
    const words = amountInWords(slip.netPay, slip.currency);
    doc.font("Helvetica-Oblique").fontSize(8.5);
    const wordsHeight = doc.heightOfString(words, { width: inner });
    const boxHeight = 52 + wordsHeight + 12;
    if (y + boxHeight > 790) {
      doc.addPage();
      y = PAGE.margin;
    }
    doc.roundedRect(left, y, CONTENT, boxHeight, 6).fill(NAVY);
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor("#d7dcea")
      .text("NET PAY", left + 16, y + 12);
    doc
      .font("Helvetica-Bold")
      .fontSize(18)
      .fillColor("#ffffff")
      .text(money(slip.netPay), left + 16, y + 24, { width: inner, lineBreak: false });
    const formula = `Gross ${money(slip.grossEarnings)}  -  Deductions ${money(slip.totalDeductions)}${
      slip.reimbursementTotal ? `  +  Reimbursements ${money(slip.reimbursementTotal)}` : ""
    }`;
    const formulaWidth = inner - 70;
    let formulaSize = 8;
    doc.font("Helvetica");
    while (formulaSize > 6 && doc.fontSize(formulaSize).widthOfString(formula) > formulaWidth) {
      formulaSize -= 0.5;
    }
    doc
      .fontSize(formulaSize)
      .fillColor("#d7dcea")
      .text(formula, left + 16 + 70, y + 12, { width: formulaWidth, align: "right" });
    doc
      .font("Helvetica-Oblique")
      .fontSize(8.5)
      .fillColor("#ffffff")
      .text(words, left + 16, y + 52, { width: inner });
    y += boxHeight + 14;

    const employer = section("employer_contribution");
    if (employer.length > 0) {
      table(
        "Employer contributions (part of CTC, not paid out)",
        employer.map((item) => ({ label: item.label, amount: money(item.amount) })),
        null,
        false,
      );
    }

    if (y > 772) {
      doc.addPage();
      y = PAGE.margin;
    }
    doc.font("Helvetica").fontSize(7.5).fillColor(MUTED);
    doc.text(
      "This is a computer-generated payslip and does not need a signature.",
      left,
      Math.max(y + 8, 780),
      { width: CONTENT, align: "center" },
    );
    doc.end();
  });
