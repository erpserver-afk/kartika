export type ValidationResult = { valid: true; value: Record<string, any> } | { valid: false; errors: string[] };
const text = (value: unknown, max = 2000) => String(value ?? "").trim().slice(0, max);
const positive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0;
export function validateBusinessDocument(module: string, input: Record<string, any>): ValidationResult {
  const errors: string[] = [];
  const value = { ...input };
  const requiredByModule: Record<string, string[]> = {
    purchase: ["docNo", "supplierName"], sales: ["docNo", "customerName"],
    manufacturing: ["orderNo", "productCode", "productName"],
    "hr-attendance": ["entryNo", "employeeCode", "date"],
    "hr-leaves": ["requestNo", "employeeCode", "fromDate", "toDate"],
    payroll: ["payrollNo", "employeeCode", "employeeName", "period"],
    accounting: ["journalNo", "date", "description"],
  };
  for (const field of requiredByModule[module] || []) if (!text(value[field])) errors.push(field + " is required.");
  for (const field of ["docNo", "orderNo", "entryNo", "requestNo", "payrollNo", "journalNo", "customerName", "supplierName", "employeeCode", "employeeName", "productCode", "productName", "location", "salesPersonName", "description", "notes", "reason"]) {
    if (value[field] !== undefined) value[field] = text(value[field], field === "notes" || field === "description" ? 2000 : 200);
  }
  if (module === "sales" && value.deliveryDate && value.orderDate && value.deliveryDate < value.orderDate) errors.push("Delivery date cannot be earlier than order date.");
  if (module === "hr-leaves" && value.fromDate && value.toDate && value.toDate < value.fromDate) errors.push("Leave end date cannot be earlier than start date.");
  if (module === "manufacturing" && !positive(value.plannedQty)) errors.push("Planned quantity must be greater than zero.");
  if (module === "hr-leaves" && !positive(value.days)) errors.push("Leave days must be greater than zero.");
  if (module === "payroll") {
    for (const field of ["basic", "hra", "allowance", "deduction"]) {
      const amount = Number(value[field] ?? 0);
      if (!Number.isFinite(amount) || amount < 0) errors.push(field + " must be a non-negative number.");
      value[field] = amount;
    }
    value.netPay = value.basic + value.hra + value.allowance - value.deduction;
    if (value.netPay < 0) errors.push("Payroll deductions cannot exceed earnings.");
  }
  if (Array.isArray(value.lines)) {
    value.lines = value.lines.map((line: any, index: number) => {
      const item = { ...line };
      if (module === "sales") {
        item.stylesNo = text(item.stylesNo || item.itemCode, 80);
        item.productDescription = text(item.productDescription || item.itemName, 200);
        item.sizeName = text(item.sizeName, 80);
        item.unitName = text(item.unitName || item.unit, 80);
        item.qty = Number(item.qty);
        if (!item.stylesNo || !item.productDescription || !item.sizeName || !item.unitName || !positive(item.qty)) errors.push("Sales line " + (index + 1) + " needs style, description, size, unit and positive quantity.");
      } else if (module === "purchase") {
        item.itemName = text(item.itemName, 200);
        item.qty = Number(item.qty); item.rate = Number(item.rate); item.gstRate = Number(item.gstRate ?? 0);
        if (!item.itemName || !positive(item.qty) || !Number.isFinite(item.rate) || item.rate < 0 || !Number.isFinite(item.gstRate) || item.gstRate < 0 || item.gstRate > 100) errors.push("PO line " + (index + 1) + " has invalid order material, quantity, rate or GST.");
      } else if (module !== "accounting") {
        item.itemCode = text(item.itemCode, 80); item.itemName = text(item.itemName, 200);
        item.qty = Number(item.qty); item.rate = Number(item.rate); item.gstRate = Number(item.gstRate ?? 0);
        if (!item.itemCode || !item.itemName || !positive(item.qty) || !Number.isFinite(item.rate) || item.rate < 0 || !Number.isFinite(item.gstRate) || item.gstRate < 0 || item.gstRate > 100) errors.push("Document line " + (index + 1) + " has invalid item, quantity, rate or GST.");
      }
      return item;
    });
  }
  return errors.length ? { valid: false, errors } : { valid: true, value };
}
