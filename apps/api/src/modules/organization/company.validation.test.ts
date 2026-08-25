import { describe, expect, it } from "vitest";
import {
  COMPANY_MESSAGES,
  parentWouldCycle,
  validateAddress,
  validateCompanyUpdate,
} from "./company.validation.js";

describe("parentWouldCycle", () => {
  it("rejects a company parenting itself", () => {
    expect(parentWouldCycle("a", "a", new Map())).toBe(true);
  });

  it("rejects a circular chain", () => {
    const chain = new Map<string, string | null>([
      ["a", "b"],
      ["b", "c"],
      ["c", null],
    ]);
    expect(parentWouldCycle("c", "a", chain)).toBe(true);
    expect(parentWouldCycle("b", "a", chain)).toBe(true);
    expect(parentWouldCycle("a", "b", chain)).toBe(false);
    expect(parentWouldCycle("a", "c", chain)).toBe(false);
  });

  it("allows a valid parent", () => {
    const chain = new Map<string, string | null>([
      ["a", null],
      ["b", null],
    ]);
    expect(parentWouldCycle("a", "b", chain)).toBe(false);
  });
});

describe("validateCompanyUpdate", () => {
  const valid = {
    name: "  MittArv Labs  ",
    parentCompanyId: null,
    registeredOffice: null,
    headquarters: null,
    corporate: null,
  };

  it("trims the company name", () => {
    const result = validateCompanyUpdate(valid);
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("MittArv Labs");
  });

  it("rejects a blank or whitespace name", () => {
    expect(validateCompanyUpdate({ ...valid, name: "" }).fields.name).toBe(
      COMPANY_MESSAGES.nameRequired,
    );
    expect(validateCompanyUpdate({ ...valid, name: "   " }).fields.name).toBe(
      COMPANY_MESSAGES.nameRequired,
    );
  });

  it("rejects an unsupported country", () => {
    const result = validateCompanyUpdate({
      ...valid,
      headquarters: {
        addressLine: "1 Main St",
        country: "ZZ",
        city: "Nowhere",
        postalCode: "00000",
      },
    });
    expect(result.fields["headquarters.country"]).toBe(COMPANY_MESSAGES.countryInvalid);
  });

  it("rejects an invalid Indian PIN and state mismatch", () => {
    const result = validateAddress(
      {
        addressLine: "Plot 1",
        country: "IN",
        state: "California",
        city: "Hyderabad",
        postalCode: "5000",
      },
      "registeredOffice",
    );
    expect(result.fields["registeredOffice.state"]).toBe(COMPANY_MESSAGES.stateInvalid);
    expect(result.fields["registeredOffice.postalCode"]).toBe(COMPANY_MESSAGES.postalInvalid);
  });

  it("accepts an Indian state code or name", () => {
    const byCode = validateAddress(
      {
        addressLine: "Plot 1",
        country: "IN",
        state: "TS",
        city: "Hyderabad",
        postalCode: "500081",
      },
      "registeredOffice",
    );
    expect(byCode.fields).toEqual({});
    expect(byCode.address?.state).toBe("Telangana");
  });

  it("accepts a complete Indian registered office", () => {
    const result = validateAddress(
      {
        addressLine: "Plot 1, HITEC City",
        country: "in",
        state: "Telangana",
        city: "Hyderabad",
        postalCode: "500081",
      },
      "registeredOffice",
    );
    expect(result.fields).toEqual({});
    expect(result.address?.country).toBe("IN");
    expect(result.address?.postalCode).toBe("500081");
  });

  it("treats a fully blank address as cleared", () => {
    const result = validateAddress(
      { addressLine: "  ", country: "", state: "", city: "", postalCode: "" },
      "corporate",
    );
    expect(result.address).toBeNull();
    expect(result.fields).toEqual({});
  });
});
