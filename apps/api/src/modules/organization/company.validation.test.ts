import { describe, expect, it } from "vitest";
import { COMPANY_MESSAGES, validateAddress, validateCompanyUpdate } from "./company.validation.js";

describe("validateCompanyUpdate", () => {
  const valid = {
    name: "  MittArv Labs  ",
    parentCompanyName: null,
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

  it("persists an Indian state as its select code", () => {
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
    expect(byCode.address?.state).toBe("TS");

    const byName = validateAddress(
      {
        addressLine: "Plot 1",
        country: "IN",
        state: "Telangana",
        city: "Hyderabad",
        postalCode: "500081",
      },
      "registeredOffice",
    );
    expect(byName.address?.state).toBe("TS");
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

  it("leaves omitted address keys untouched", () => {
    const result = validateCompanyUpdate({ name: "MittArv Labs" });
    expect(result.fields).toEqual({});
    expect(result.values?.registeredOffice).toEqual({ omitted: true });
    expect(result.values?.headquarters).toEqual({ omitted: true });
    expect(result.values?.corporate).toEqual({ omitted: true });
    expect(result.values?.parentCompanyName).toEqual({ omitted: true });
  });

  it("clears an address when the key is explicitly null", () => {
    const result = validateCompanyUpdate({
      name: "MittArv Labs",
      registeredOffice: null,
    });
    expect(result.values?.registeredOffice).toEqual({ omitted: false, address: null });
  });

  it("stores parent company as a free-text label", () => {
    const result = validateCompanyUpdate({
      name: "MittArv Labs",
      parentCompanyName: "  MittArv Holdings  ",
    });
    expect(result.values?.parentCompanyName).toEqual({
      omitted: false,
      value: "MittArv Holdings",
    });
  });
});
