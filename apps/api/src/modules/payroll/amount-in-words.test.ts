import { describe, expect, it } from "vitest";
import { amountInWords } from "./amount-in-words.js";

describe("amountInWords", () => {
  it("uses lakh and crore for rupees", () => {
    expect(amountInWords(77_600, "INR")).toBe("Rupees Seventy Seven Thousand Six Hundred Only");
    expect(amountInWords(1_25_43_210.5, "INR")).toBe(
      "Rupees One Crore Twenty Five Lakh Forty Three Thousand Two Hundred Ten and Fifty Paise Only",
    );
    expect(amountInWords(0, "INR")).toBe("Rupees Zero Only");
    expect(amountInWords(-12_400, "INR")).toBe("Minus Rupees Twelve Thousand Four Hundred Only");
  });

  it("uses thousand and million elsewhere", () => {
    expect(amountInWords(1_234_567.08, "USD")).toBe(
      "Dollars One Million Two Hundred Thirty Four Thousand Five Hundred Sixty Seven and Eight Cents Only",
    );
    expect(amountInWords(19, "XYZ")).toBe("XYZ Nineteen Only");
  });
});
