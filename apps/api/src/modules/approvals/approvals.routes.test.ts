import { describe, expect, it } from "vitest";
import { documentReviewFields } from "./approvals.routes.js";

describe("documentReviewFields", () => {
  const member = {
    user: {
      firstName: "Aarav",
      lastName: "Patel",
      email: "aarav@example.com",
      phone: "9876543210",
    },
    profile: {
      identityDocumentType: "passport",
      identityIssuingCountry: "IN",
      identityExpiresOn: "2030-01-01",
      identityVerificationStatus: "verified",
      governmentId: "A1234567",
      bankAccountHolderName: "Aarav Patel",
      bankName: "HDFC Bank",
      bankBranch: "Indiranagar",
      bankAccountNumber: "123456789012",
      bankCode: "HDFC0001234",
      bankAccountType: "savings",
      bankVerificationStatus: "verified",
      taxIdentifier: "ABCDE1234F",
      uan: "100123456789",
      pfNumber: "PF98765",
      esicNumber: "ESIC12345",
      addressLine1: "123 Main St",
      addressLine2: "Apt 4B",
      city: "Bengaluru",
      state: "Karnataka",
      postalCode: "560038",
      country: "India",
    },
  };

  it("returns an empty array for an unmapped document type", () => {
    const fields = documentReviewFields("offer_letter", member, true);
    expect(fields).toEqual([]);
  });

  it("extracts identity details with masked sensitive fields when canReveal is false", () => {
    const fields = documentReviewFields("id_proof", member, false);
    const idField = fields.find((f) => f.key === "governmentId");
    expect(idField).toBeDefined();
    expect(idField?.label).toBe("ID number");
    // Should be masked
    expect(idField?.value).not.toBe("A1234567");
    expect(idField?.value).toContain("*");

    const typeField = fields.find((f) => f.key === "identityDocumentType");
    expect(typeField?.value).toBe("passport");
  });

  it("extracts identity details with plain values when canReveal is true", () => {
    const fields = documentReviewFields("identity_document", member, true);
    const idField = fields.find((f) => f.key === "governmentId");
    expect(idField).toBeDefined();
    expect(idField?.value).toBe("A1234567");
  });

  it("extracts bank details for bank_statutory documents", () => {
    const masked = documentReviewFields("bank_statutory", member, false);
    const accMasked = masked.find((f) => f.key === "bankAccountNumber");
    expect(accMasked).toBeDefined();
    expect(accMasked?.label).toBe("Account number");
    expect(accMasked?.value).toContain("*");

    const plain = documentReviewFields("bank_statutory", member, true);
    const accPlain = plain.find((f) => f.key === "bankAccountNumber");
    expect(accPlain?.value).toBe("123456789012");

    const bankName = plain.find((f) => f.key === "bankName");
    expect(bankName?.value).toBe("HDFC Bank");
  });

  it("extracts personal address fields for address_proof documents", () => {
    const fields = documentReviewFields("address_proof", member, true);
    const line1 = fields.find((f) => f.key === "addressLine1");
    expect(line1?.value).toBe("123 Main St");
    const city = fields.find((f) => f.key === "city");
    expect(city?.value).toBe("Bengaluru");
    const postal = fields.find((f) => f.key === "postalCode");
    expect(postal?.value).toBe("560038");
  });

  it("extracts statutory details for tax_form documents", () => {
    const fields = documentReviewFields("tax_form", member, true);
    const pan = fields.find((f) => f.key === "taxIdentifier");
    expect(pan?.label).toBe("Tax ID");
    expect(pan?.value).toBe("ABCDE1234F");

    const uan = fields.find((f) => f.key === "uan");
    expect(uan?.label).toBe("UAN");
    expect(uan?.value).toBe("100123456789");
  });
});
