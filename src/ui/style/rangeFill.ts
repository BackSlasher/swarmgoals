// Range sliders draw their filled part from a --fill custom property (see
// app.css). Setting input.value from code fires no event, so callers that do
// so call syncRangeFill() afterwards; user input is handled by the listener.

export function syncRangeFill(input: HTMLInputElement): void {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const pct = max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--fill", `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`);
}

/** Keep `input`'s fill in step with user input, and paint it now. */
export function trackRangeFill(input: HTMLInputElement): void {
  input.addEventListener("input", () => syncRangeFill(input));
  syncRangeFill(input);
}
