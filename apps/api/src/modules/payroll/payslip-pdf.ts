import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { getLogoStorage } from "../../lib/storage/create-logo-storage.js";
import { isInlineLogoUrl, parseInlineLogoDataUrl } from "../../lib/storage/logo-mime.js";
import { amountInWords } from "./amount-in-words.js";
import type { PayslipDetail } from "./serialize-payslip.js";

const NAVY = "#18284c";
const BLUE = "#294379";
const MUTED = "#66718b";
const LINE = "#dce2ed";
const SOFT = "#f3f6fc";
const PAGE = { width: 595.28, margin: 28, bodyEnd: 755, footerTop: 770 };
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

export const formatPdfMoney = (value: number, currency: string) => {
  const code = currency.toUpperCase();
  const locale = code === "INR" ? "en-IN" : "en-US";
  const digits = {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  };
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
      ...digits,
    }).format(value);
  } catch {
    return code + " " + value.toLocaleString(locale, digits);
  }
};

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

/** Render a single A4 document for the drawer, ZIP and email download paths. */
export const renderPayslipPdf = async (slip: PayslipDetail): Promise<Buffer> => {
  const logo = await loadLogo(slip);
  const title = pdfText(slip.documentTitle);
  const entity = pdfText(slip.company.entityName);
  const generated = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date());
  const money = (value: number) => formatPdfMoney(value, slip.currency);
  const section = (name: string) => slip.items.filter((item) => item.section === name);
  const reimbursements = section("reimbursement");
  const employer = section("employer_contribution");
  const compact = reimbursements.length + employer.length > 0;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: PAGE.margin, left: PAGE.margin, right: PAGE.margin, bottom: 12 },
      bufferPages: true,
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

    let y = 108;
    const divider = (x: number, top: number, width: number) =>
      doc
        .moveTo(x, top)
        .lineTo(x + width, top)
        .lineWidth(0.6)
        .strokeColor(LINE)
        .stroke();
    const watermark = () => {
      if (slip.status === "published") return;
      const status = slip.status === "skipped" ? "SKIPPED" : "DRAFT";
      doc.save().rotate(-30, { origin: [PAGE.width / 2, 420] });
      doc.opacity(0.08).font(BOLD).fontSize(72).fillColor("#e11d48");
      doc.text(status, 0, 380, { width: PAGE.width, align: "center", lineBreak: false });
      doc.restore();
    };
    const nextPage = () => {
      doc.addPage();
      watermark();
      doc.font(BOLD).fontSize(10).fillColor(BLUE);
      doc.text(entity, LEFT, 28, { width: CONTENT * 0.6, height: 15, ellipsis: true });
      doc.font(NORMAL).fontSize(8).fillColor(MUTED);
      doc.text(title + " / " + slip.period.label, LEFT, 29, { width: CONTENT, align: "right" });
      divider(LEFT, 48, CONTENT);
      y = 62;
    };
    const reserve = (height: number) => {
      if (y + height > PAGE.bodyEnd) nextPage();
    };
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
    watermark();

    doc.font(BOLD).fontSize(19).fillColor(NAVY).text(title, LEFT, y, { width: CONTENT });
    y = doc.y + 5;
    doc.font(NORMAL).fontSize(11).fillColor(MUTED);
    doc.text("Payroll for the month of " + slip.period.label, LEFT, y, { width: CONTENT });
    y = doc.y + 15;

    const facts: Array<[string, string | null]> = [
      ["Department", slip.employee.department],
      ["Designation", slip.employee.designation],
      ["Date of Joining", formatDate(slip.employee.joinedOn)],
    ];
    doc.roundedRect(LEFT, y, CONTENT, 88, 8).fillAndStroke(SOFT, "#d0dcfb");
    mark(initials(slip.employee.name), LEFT + 18, y + 22, 40);
    doc.font(BOLD).fontSize(15).fillColor(NAVY);
    doc.text(pdfText(slip.employee.name), LEFT + 68, y + 16, {
      width: 174,
      height: 34,
      ellipsis: true,
    });
    doc.font(NORMAL).fontSize(9).fillColor(MUTED);
    doc.text(pdfText(slip.employee.employeeNumber) || "-", LEFT + 68, y + 54, { width: 174 });
    const factsX = LEFT + 262;
    doc
      .moveTo(factsX - 13, y + 8)
      .lineTo(factsX - 13, y + 80)
      .strokeColor("#d0dcfb")
      .stroke();
    facts.forEach(([label, value], index) => {
      const top = y + 16 + index * 21;
      doc.font(NORMAL).fontSize(9).fillColor(MUTED).text(label, factsX, top);
      doc.fillColor(NAVY).text(":   " + (pdfText(value) || "-"), factsX + 98, top, {
        width: CONTENT - 372,
        height: 16,
        ellipsis: true,
      });
    });
    y += 101;

    const totals = [
      { label: "Net Pay", value: slip.netPay, color: BLUE, operator: "" },
      { label: "Gross Pay", value: slip.grossEarnings, color: "#16864f", operator: "=" },
      { label: "Reimbursements", value: slip.reimbursementTotal, color: "#79a625", operator: "+" },
      { label: "Deductions", value: slip.totalDeductions, color: "#db3945", operator: "-" },
    ];
    doc.roundedRect(LEFT, y, CONTENT, 60, 8).fill(SOFT);
    const boxWidth = (CONTENT - 16 - 66) / totals.length;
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
    y += 80;

    const table = (label: string, rows: PayslipDetail["items"], total?: [string, number]) => {
      const pad = 10;
      const headingGap = compact ? 14 : 17;
      const headerHeight = compact ? 19 : 22;
      const totalHeight = compact ? 20 : 23;
      const amountWidth = 100;
      const amountX = LEFT + CONTENT - pad - amountWidth;
      const labelWidth = amountX - LEFT - pad * 2;
      const header = () => {
        doc.font(BOLD).fontSize(11).fillColor(NAVY).text(label, LEFT, y, { width: CONTENT });
        y += headingGap;
        doc.roundedRect(LEFT, y, CONTENT, headerHeight, 3).fill("#eef1f6");
        doc
          .font(BOLD)
          .fontSize(8)
          .fillColor(MUTED)
          .text("Description", LEFT + pad, y + 7);
        doc.text("Amount (" + slip.currency + ")", amountX, y + 7, {
          width: amountWidth,
          align: "right",
        });
        y += headerHeight;
      };
      reserve(63);
      header();
      const data = rows.length ? rows.map((row) => [row.label, money(row.amount)]) : [["None", ""]];
      data.forEach(([description, value]) => {
        const text = pdfText(description);
        doc.font(NORMAL).fontSize(9);
        const rowHeight = doc.heightOfString(text, { width: labelWidth }) + (compact ? 7 : 11);
        if (y + rowHeight > PAGE.bodyEnd) {
          nextPage();
          header();
        }
        doc.font(NORMAL).fontSize(9).fillColor(NAVY);
        doc.text(text, LEFT + pad, y + 6, { width: labelWidth });
        doc.text(value, amountX, y + 6, { width: amountWidth, align: "right" });
        y += rowHeight;
        divider(LEFT, y, CONTENT);
      });
      if (total) {
        if (y + totalHeight > PAGE.bodyEnd) {
          nextPage();
          header();
        }
        doc.roundedRect(LEFT, y, CONTENT, totalHeight, 3).fill("#e2e9fa");
        doc
          .font(BOLD)
          .fontSize(9)
          .fillColor(BLUE)
          .text(total[0], LEFT + pad, y + 6);
        doc.text(money(total[1]), amountX, y + 6, { width: amountWidth, align: "right" });
        y += totalHeight;
        divider(LEFT, y, CONTENT);
      }
      y += compact ? 8 : 13;
    };

    table("Earnings", section("earning"), ["Total Earnings", slip.grossEarnings]);
    table("Deductions", section("deduction"), ["Total Deductions", slip.totalDeductions]);
    if (reimbursements.length) {
      table("Reimbursements", reimbursements, ["Total Reimbursements", slip.reimbursementTotal]);
    }
    if (employer.length) {
      table("Employer contributions (part of CTC)", employer, [
        "Total Employer Contributions",
        slip.employerContributions,
      ]);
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
    doc.font(NORMAL).fontSize(8);
    const wordsHeight = doc.heightOfString(words, { width: CONTENT - 24 });
    reserve(58 + wordsHeight);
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

    paymentDetails.forEach(({ label, value, icon }) => {
      const detailWidth = CONTENT - 133;
      const detail = pdfText(value) || "-";
      doc.font(NORMAL).fontSize(9);
      const rowHeight = Math.max(21, doc.heightOfString(detail, { width: detailWidth }) + 8);
      reserve(rowHeight);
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
      y += rowHeight;
    });

    const lopDays = slip.unpaidLeaveDays + slip.manualLopDays;
    reserve(16);
    doc.font(NORMAL).fontSize(8).fillColor(MUTED);
    doc.text(
      "Paid days: " +
        formatDays(slip.paidDays) +
        " / " +
        slip.daysInPeriod +
        "  |  Employed days: " +
        formatDays(slip.employedDays) +
        "  |  Loss-of-pay days: " +
        formatDays(lopDays),
      LEFT,
      y + 4,
      { width: CONTENT },
    );

    const pages = doc.bufferedPageRange();
    for (let index = pages.start; index < pages.start + pages.count; index += 1) {
      doc.switchToPage(index);
      doc.rect(0, PAGE.footerTop, PAGE.width, doc.page.height - PAGE.footerTop).fill("#eaf0f9");
      doc.font(NORMAL).fontSize(7.5).fillColor(MUTED);
      doc.text(
        "This document is computer-generated and does not require a signature.",
        LEFT,
        PAGE.footerTop + 16,
        {
          width: CONTENT,
        },
      );
      doc.text("Generated on " + generated + " UTC", LEFT, PAGE.footerTop + 36, {
        width: CONTENT,
        lineBreak: false,
      });
    }
    doc.end();
  });
};
