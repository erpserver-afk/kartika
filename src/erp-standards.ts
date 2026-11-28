export type ErpCompany = { name?: string; address?: string; gstin?: string; phone?: string; email?: string };
export type ErpColumn = { key: string; label: string; align?: "left" | "center" | "right" };
export const ERP_TIME_ZONE = "Asia/Kolkata";
export const formatErpDateTime = (value: unknown): string => {
  if (!value) return "—";
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === "number" || typeof value === "string") date = new Date(value);
  else if (typeof value === "object") {
    const item = value as Record<string, unknown>;
    const seconds = Number(item.seconds ?? item._seconds);
    const nanos = Number(item.nanoseconds ?? item._nanoseconds ?? 0);
    date = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000 + nanos / 1e6) : new Date(NaN);
  } else date = new Date(NaN);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: ERP_TIME_ZONE }).format(date);
};
export const formatErpDate = (value: unknown): string => {
  if (!value) return "—";
  const date = new Date(String(value).length === 10 ? String(value) + "T00:00:00" : String(value));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: ERP_TIME_ZONE }).format(date);
};
export const formatErpNumber = (value: unknown, digits = 2): string => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(number) : "—";
};
export const formatErpCurrency = (value: unknown, currency = "INR"): string => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(number) : "—";
};
export const cleanFieldValue = (value: unknown, maxLength = 2000): string => String(value ?? "").trim().slice(0, maxLength);
export const validateRequiredFields = (record: Record<string, unknown>, fields: string[]): string[] =>
  fields.filter((field) => !cleanFieldValue(record[field])).map((field) => field + " is required.");
export const isPositiveNumber = (value: unknown): boolean => Number.isFinite(Number(value)) && Number(value) > 0;
export const isValidGstin = (value: unknown): boolean => !cleanFieldValue(value) || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(cleanFieldValue(value).toUpperCase());
export const isValidEmail = (value: unknown): boolean => !cleanFieldValue(value) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanFieldValue(value));
export const canEditDocument = (status: unknown): boolean => !["Dispatch", "Dispatched", "Cancelled", "Posted", "Paid"].includes(String(status ?? ""));
export const canDeleteDocument = (status: unknown): boolean => ["Pending", "Draft"].includes(String(status ?? ""));
export const getConditionalFieldState = (field: string, context: Record<string, unknown>) => ({
  visible: !(field === "adjustmentDirection" && context.movement !== "ADJUSTMENT"),
  required: field === "adjustmentDirection" ? context.movement === "ADJUSTMENT" : false,
  disabled: field === "deliveryDate" && ["Dispatch", "Dispatched", "Cancelled"].includes(String(context.status ?? "")),
});
