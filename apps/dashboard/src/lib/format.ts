export { formatINR, rupeesToPaise } from "@agentos/shared";

// "Daily" budgets reset at midnight Indian time (matches budget_day_start() in SQL)
const IST_MS = 5.5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
export const istDayStart = () => new Date(Math.floor((Date.now() + IST_MS) / DAY_MS) * DAY_MS - IST_MS);

export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour12: false });
export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { hour12: false, dateStyle: "medium", timeStyle: "medium" });
export const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
