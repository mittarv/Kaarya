/**
 * Browsers step a focused number input when the wheel turns over it, so
 * scrolling a form silently changes amounts. Blurring the input first keeps
 * the value and lets the page scroll as usual.
 */
export function preventNumberInputWheel() {
  document.addEventListener(
    "wheel",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === "number" &&
        target === document.activeElement
      ) {
        target.blur();
      }
    },
    { passive: true },
  );
}
