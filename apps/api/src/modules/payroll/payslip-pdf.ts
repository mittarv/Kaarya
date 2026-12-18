import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { getLogoStorage } from "../../lib/storage/create-logo-storage.js";
import { isInlineLogoUrl, parseInlineLogoDataUrl } from "../../lib/storage/logo-mime.js";
import { amountInWords } from "./amount-in-words.js";
import { formatPayrollMoneyExact } from "./money-display.js";
import type { PayslipDetail } from "./serialize-payslip.js";

const NAVY = "#18284c";
const BLUE = "#294379";
const MUTED = "#66718b";
const LINE = "#dce2ed";
const SOFT = "#f3f6fc";
const PAGE = { width: 595.28, margin: 28, footerHeight: 72, minBody: 400 };

/** The footer follows the content, so a short payslip has no empty band above it. */
export const payslipPageHeight = (bodyHeight: number) =>
  Math.ceil(Math.max(bodyHeight, PAGE.minBody) + 12) + PAGE.footerHeight;
const CONTENT = PAGE.width - PAGE.margin * 2;
const LEFT = PAGE.margin;
const NORMAL = "Poppins";
const BOLD = "Poppins-SemiBold";
const fontPath = (file: string) =>
  fileURLToPath(new URL("../../../assets/payroll/" + file, import.meta.url));

// Figma's blue wave artwork, drawn as vectors so it remains crisp in print.
const HEADER_WAVE = "M215.318 0C266.271 10.3456 297.5 64.1428 353.384 91.0414H595V0H215.318Z";
const HEADER_ACCENT =
  "M512.818 91.0414C547.334 80.6958 571.989 68.2811 595 55.8663V91.0414H512.818Z";
const BANK_ICON =
  "M0.97 14.50H9.91M1.71 6.81V12.30M3.95 6.81V12.30M6.93 6.81V12.30M9.16 6.81V12.30M0.22 6.81H10.65M0.22 4.62L5.44 0.22L10.65 4.62H0.22Z";
const TAX_ICON =
  "M1.71 0.22H9.16Q10.65 0.22 10.65 2.42V9.01Q10.65 11.2 9.16 11.2H1.71Q0.22 11.2 0.22 9.01V2.42Q0.22 0.22 1.71 0.22ZM0.22 3.52H10.65M1.71 7.91H4.69";

export const pdfText = (value: string | null | undefined) =>
  value?.normalize("NFC").replace(/\p{Cc}/gu, " ") ?? "";

const formatDays = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const formatDate = (iso: string | null) =>
  iso
    ? new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "-";

const initials = (name: string) =>
  pdfText(
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase(),
  );

const loadLogo = async (slip: PayslipDetail) => {
  const url = slip.company.logoUrl;
  if (!url) return null;
  try {
    if (isInlineLogoUrl(url)) {
      const { mime, buffer } = parseInlineLogoDataUrl(url);
      return mime === "image/png" || mime === "image/jpeg" ? buffer : null;
    }
    return await getLogoStorage().readOrgRasterLogo(slip.entityId, url);
  } catch {
    return null;
  }
};

/** Render one page for the drawer, ZIP and email download paths. */
export const renderPayslipPdf = async (slip: PayslipDetail): Promise<Buffer> => {
  const logo = await loadLogo(slip);
  const title = pdfText(slip.documentTitle);
  const entity = pdfText(slip.company.entityName);
  const generated = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date());
  const money = (value: number) => formatPayrollMoneyExact(value, slip.currency);
  const section = (name: string) => slip.items.filter((item) => item.section === name);
  const reimbursements = slip.reimbursementTotal !== 0 ? section("reimbursement") : [];
  const employer = section("employer_contribution");
  type Table = { label: string; rows: PayslipDetail["items"]; total: [string, number] };
  const tables: Table[] = [
    { label: "Earnings", rows: section("earning"), total: ["Total Earnings", slip.grossEarnings] },
    {
      label: "Deductions",
      rows: section("deduction"),
      total: ["Total Deductions", slip.totalDeductions],
    },
  ];
  if (reimbursements.length) {
    tables.push({
      label: "Reimbursements",
      rows: reimbursements,
      total: ["Total Reimbursements", slip.reimbursementTotal],
    });
  }
  if (employer.length) {
    tables.push({
      label: "Employer contributions (part of CTC)",
      rows: employer,
      total: ["Total Employer Contributions", slip.employerContributions],
    });
  }
  const bank = [slip.identity.bankName, slip.identity.bankAccount, slip.identity.bankCode]
    .filter(Boolean)
    .join(" / ");
  const paymentDetails = [
    { label: "Bank Account", value: bank, icon: BANK_ICON },
    { label: "PAN / Tax ID", value: slip.identity.taxIdentifier, icon: TAX_ICON },
    ...(slip.identity.uan ? [{ label: "UAN", value: slip.identity.uan, icon: TAX_ICON }] : []),
    ...(slip.identity.pfNumber
      ? [{ label: "PF Number", value: slip.identity.pfNumber, icon: TAX_ICON }]
      : []),
    ...(slip.identity.esicNumber
      ? [{ label: "ESIC Number", value: slip.identity.esicNumber, icon: TAX_ICON }]
      : []),
  ];
  const words = pdfText(amountInWords(slip.netPay, slip.currency));
  const periodCaption = "Payroll for the month of " + slip.period.label;
  const attendance = [
    `Paid days: ${formatDays(slip.paidDays)} / ${slip.daysInPeriod}`,
    `Employed days: ${formatDays(slip.employedDays)}`,
    `Loss-of-pay days: ${formatDays(slip.unpaidLeaveDays + slip.manualLopDays)}`,
    ...(slip.extraDays > 0 ? [`Extra days: ${formatDays(slip.extraDays)}`] : []),
  ].join("  |  ");

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      autoFirstPage: false,
      info: {
        Title: title + " " + slip.period.label + " - " + pdfText(slip.employee.name),
        Author: entity,
      },
    });
    doc.registerFont(NORMAL, fontPath("Poppins-Regular.ttf"));
    doc.registerFont(BOLD, fontPath("Poppins-SemiBold.ttf"));
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const tableHeading = 16;
    const tableHeader = 19;
    const tableTotal = 20;
    const tableGap = 8;
    const pad = 10;
    const amountWidth = 100;
    const amountX = LEFT + CONTENT - pad - amountWidth;
    const labelWidth = amountX - LEFT - pad * 2;
    const detailWidth = CONTENT - 133;
    const heightOf = (font: string, size: number, value: string, width = CONTENT) =>
      doc.font(font).fontSize(size).heightOfString(value, { width });
    const measuredTables = tables.map(({ label, rows, total }) => ({
      label,
      total,
      rows: (rows.length
        ? rows.map((row) => [pdfText(row.label), money(row.amount)])
        : [["None", ""]]
      ).map(([description, value]) => ({
        description: description!,
        value: value!,
        height:
          Math.max(
            heightOf(NORMAL, 9, description!, labelWidth),
            heightOf(NORMAL, 9, value!, amountWidth),
          ) + 7,
      })),
    }));
    const measuredPayment = paymentDetails.map(({ label, value, icon }) => {
      const detail = pdfText(value) || "-";
      return {
        label,
        detail,
        icon,
        height: Math.max(21, heightOf(NORMAL, 9, detail, detailWidth) + 8),
      };
    });
    const wordsHeight = heightOf(NORMAL, 8, words, CONTENT - 24);
    const settlementWidth = 190;
    const titleWidth = slip.finalSettlement ? CONTENT - settlementWidth - 12 : CONTENT;
    const facts: Array<[string, string | null]> = [
      ["Department", slip.employee.department],
      ["Designation", slip.employee.designation],
      ["Date of Joining", formatDate(slip.employee.joinedOn)],
      ...(slip.finalSettlement
        ? [["Last Working Day", formatDate(slip.employee.lastWorkingDay)] as [string, string]]
        : []),
    ];
    const factsHeight = 18 + facts.length * 19;
    let y = 97;
    const bodyHeight =
      y +
      heightOf(BOLD, 19, title, titleWidth) +
      5 +
      heightOf(NORMAL, 11, periodCaption) +
      12 +
      factsHeight +
      11 +
      70 +
      measuredTables.reduce(
        (height, table) =>
          height +
          tableHeading +
          tableHeader +
          tableTotal +
          tableGap +
          table.rows.reduce((sum, row) => sum + row.height, 0),
        0,
      ) +
      58 +
      wordsHeight +
      measuredPayment.reduce((sum, row) => sum + row.height, 0) +
      4 +
      heightOf(NORMAL, 8, attendance);
    // Keep the A4 width; the page grows or shrinks with the content.
    const footerTop = payslipPageHeight(bodyHeight) - PAGE.footerHeight;
    doc.addPage({
      size: [PAGE.width, footerTop + PAGE.footerHeight],
      margins: { top: PAGE.margin, left: PAGE.margin, right: PAGE.margin, bottom: 12 },
    });

    const divider = (x: number, top: number, width: number) =>
      doc
        .moveTo(x, top)
        .lineTo(x + width, top)
        .lineWidth(0.6)
        .strokeColor(LINE)
        .stroke();
    const fitText = (
      value: string,
      x: number,
      top: number,
      width: number,
      height: number,
      size: number,
    ) => {
      doc.fontSize(size);
      while (size > 6 && doc.heightOfString(value, { width }) > height) {
        size -= 0.5;
        doc.fontSize(size);
      }
      doc.text(value, x, top, { width, height, ellipsis: true });
    };
    const mark = (value: string, x: number, top: number, size: number) => {
      doc.roundedRect(x, top, size, size, 5).fill("#e5ecfc");
      doc
        .font(BOLD)
        .fontSize(size * 0.36)
        .fillColor(BLUE);
      doc.text(value, x, top + size * 0.34, { width: size, align: "center" });
    };

    const gradient = doc.linearGradient(0, 0, PAGE.width, 80);
    gradient.stop(0, "#2a447a").stop(1, "#34518d");
    doc.rect(0, 0, PAGE.width, 80).fill(gradient);
    doc.save().rect(0, 0, PAGE.width, 80).clip();
    doc.path(HEADER_WAVE).fillOpacity(0.68).fill("#193364");
    doc.path(HEADER_ACCENT).fillOpacity(0.55).fill("#4f75ca");
    doc.restore();

    let drewLogo = false;
    if (logo) {
      // Invalid or deleted logos should not prevent receipt of the payroll document.
      try {
        doc.image(logo, LEFT, 25, { fit: [30, 30], align: "center", valign: "center" });
        drewLogo = true;
      } catch {
        drewLogo = false;
      }
    }
    if (!drewLogo) mark(initials(slip.company.entityName), LEFT, 25, 30);
    doc.font(BOLD).fillColor("#ffffff");
    fitText(entity, LEFT + 39, 22, 258, 47, 17);
    const headerX = LEFT + 321;
    doc
      .moveTo(headerX - 12, 17)
      .lineTo(headerX - 12, 63)
      .strokeColor("#91a4cf")
      .stroke();
    doc.font(BOLD).fillColor("#ffffff");
    fitText(pdfText(slip.company.name), headerX, 16, CONTENT - 321, 24, 9);
    const addressY = doc.y + 2;
    doc.font(NORMAL).fillColor("#e2eafa");
    if (slip.company.addressLines.length) {
      fitText(
        pdfText(slip.company.addressLines.join(", ")),
        headerX,
        addressY,
        CONTENT - 321,
        72 - addressY,
        8,
      );
    }
    if (slip.finalSettlement) {
      // Offset so the smaller label sits on the title's baseline.
      doc
        .font(BOLD)
        .fontSize(13)
        .fillColor(BLUE)
        .text("Full and Final Settlement", LEFT + CONTENT - settlementWidth, y + 6.3, {
          width: settlementWidth,
          align: "right",
        });
    }
    doc.font(BOLD).fontSize(19).fillColor(NAVY).text(title, LEFT, y, { width: titleWidth });
    y = doc.y + 5;
    doc.font(NORMAL).fontSize(11).fillColor(MUTED);
    doc.text(periodCaption, LEFT, y, { width: CONTENT });
    y = doc.y + 12;

    const nameTop = y + (factsHeight - 75) / 2;
    doc.roundedRect(LEFT, y, CONTENT, factsHeight, 8).fillAndStroke(SOFT, "#d0dcfb");
    mark(initials(slip.employee.name), LEFT + 18, nameTop + 18, 40);
    doc.font(BOLD).fontSize(15).fillColor(NAVY);
    fitText(pdfText(slip.employee.name), LEFT + 68, nameTop + 13, 174, 36, 15);
    const employeeIdY = doc.y + 2;
    doc.font(NORMAL).fontSize(9).fillColor(MUTED);
    fitText(pdfText(slip.employee.employeeNumber) || "-", LEFT + 68, employeeIdY, 174, 15, 9);
    const factsX = LEFT + 262;
    doc
      .moveTo(factsX - 13, y + 8)
      .lineTo(factsX - 13, y + factsHeight - 8)
      .strokeColor("#d0dcfb")
      .stroke();
    facts.forEach(([label, value], index) => {
      const top = y + 13 + index * 19;
      doc.font(NORMAL).fontSize(9).fillColor(MUTED).text(label, factsX, top);
      doc.fillColor(NAVY).text(":   " + (pdfText(value) || "-"), factsX + 98, top, {
        width: CONTENT - 372,
        height: 16,
        ellipsis: true,
      });
    });
    y += factsHeight + 11;

    const totals = [
      { label: "Net Pay", value: slip.netPay, color: BLUE, operator: "" },
      { label: "Gross Pay", value: slip.grossEarnings, color: "#16864f", operator: "=" },
      ...(slip.reimbursementTotal !== 0
        ? [
            {
              label: "Reimbursements",
              value: slip.reimbursementTotal,
              color: "#79a625",
              operator: "+",
            },
          ]
        : []),
      { label: "Deductions", value: slip.totalDeductions, color: "#db3945", operator: "-" },
    ];
    doc.roundedRect(LEFT, y, CONTENT, 60, 8).fill(SOFT);
    const boxWidth = (CONTENT - 16 - 22 * (totals.length - 1)) / totals.length;
    totals.forEach(({ label, value, color, operator }, index) => {
      const x = LEFT + 8 + (boxWidth + 22) * index;
      if (operator) {
        doc.font(BOLD).fontSize(11).fillColor(MUTED);
        doc.text(operator, x - 22, y + 24, { width: 22, align: "center" });
        doc.roundedRect(x, y + 15, 3, 30, 1.5).fill(color);
      } else {
        doc.roundedRect(x, y + 6, boxWidth, 48, 6).fill("#e2e9fa");
      }
      doc.font(NORMAL).fontSize(8).fillColor(MUTED);
      doc.text(label, x + 10, y + 16, { width: boxWidth - 10 });
      doc.font(BOLD).fillColor(index === 0 ? BLUE : NAVY);
      fitText(money(value), x + 10, y + 30, boxWidth - 10, 17, index === 0 ? 13 : 10);
    });
    y += 70;

    for (const { label, rows, total } of measuredTables) {
      doc.font(BOLD).fontSize(11).fillColor(NAVY).text(label, LEFT, y, { width: CONTENT });
      y += tableHeading;
      doc.roundedRect(LEFT, y, CONTENT, tableHeader, 3).fill("#eef1f6");
      doc
        .font(BOLD)
        .fontSize(8)
        .fillColor(MUTED)
        .text("Description", LEFT + pad, y + 5);
      doc.text("Amount (" + slip.currency + ")", amountX, y + 5, {
        width: amountWidth,
        align: "right",
      });
      y += tableHeader;
      for (const { description, value, height } of rows) {
        doc.font(NORMAL).fontSize(9).fillColor(NAVY);
        doc.text(description, LEFT + pad, y + 3, { width: labelWidth });
        doc.text(value, amountX, y + 3, { width: amountWidth, align: "right" });
        y += height;
        divider(LEFT, y, CONTENT);
      }
      doc.roundedRect(LEFT, y, CONTENT, tableTotal, 3).fill("#e2e9fa");
      doc
        .font(BOLD)
        .fontSize(9)
        .fillColor(BLUE)
        .text(total[0], LEFT + pad, y + 4);
      doc.text(money(total[1]), amountX, y + 4, { width: amountWidth, align: "right" });
      y += tableTotal;
      divider(LEFT, y, CONTENT);
      y += tableGap;
    }
    doc.roundedRect(LEFT, y, CONTENT, 46 + wordsHeight, 5).fill("#e0e6fa");
    doc
      .font(BOLD)
      .fontSize(10)
      .fillColor(BLUE)
      .text("Net Pay", LEFT + 12, y + 10, { width: CONTENT - 24 });
    doc
      .fontSize(19)
      .text(money(slip.netPay), LEFT + 12, y + 8, { width: CONTENT - 24, align: "right" });
    doc
      .font(NORMAL)
      .fontSize(8)
      .fillColor(MUTED)
      .text(words, LEFT + 12, y + 35, { width: CONTENT - 24 });
    y += 58 + wordsHeight;

    measuredPayment.forEach(({ label, detail, icon, height }) => {
      doc
        .save()
        .translate(LEFT + 2, y + 2)
        .path(icon)
        .lineWidth(0.55)
        .stroke(MUTED)
        .restore();
      doc
        .font(BOLD)
        .fontSize(9)
        .fillColor(NAVY)
        .text(label, LEFT + 22, y + 4);
      doc.font(NORMAL).text(detail, LEFT + 128, y + 4, { width: detailWidth });
      y += height;
    });

    doc.font(NORMAL).fontSize(8).fillColor(MUTED);
    doc.text(attendance, LEFT, y + 4, { width: CONTENT });

    doc.rect(0, footerTop, PAGE.width, PAGE.footerHeight).fill("#eaf0f9");
    doc.font(NORMAL).fontSize(7.5).fillColor(MUTED);
    doc.text(
      "This document is computer-generated and does not require a signature.",
      LEFT,
      footerTop + 16,
      { width: CONTENT },
    );
    doc.text("Generated on " + generated + " UTC", LEFT, footerTop + 36, {
      width: CONTENT,
      lineBreak: false,
    });
    doc.end();
  });
};
