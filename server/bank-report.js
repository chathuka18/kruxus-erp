import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
export async function renderBankReport(report, format) {
  let rows;
  if (report.kind === "statement") {
    rows = [
      ["Balance per statement", report.statementClosingBalanceMinor],
      ["Deposits in transit", report.depositsInTransitMinor],
      ["Unpresented payments", -report.unpresentedPaymentsMinor],
      ["Bank error adjustment", report.bankErrorAdjustmentMinor],
      ["Adjusted bank balance", report.adjustedBankBalanceMinor],
      ["Balance per books", report.bookBalanceMinor],
      ["Unrecorded bank items", report.unrecordedBankItemsMinor],
      ["Adjusted book balance", report.adjustedBookBalanceMinor],
      ["Difference", report.differenceMinor],
    ].map(([label, v]) => ({ description: label, amountMinor: v }));
    rows.push(
      ...(report.erpItems || []).map((i) => ({
        date: i.date,
        reference: i.reference,
        description: i.number,
        amountMinor: i.amountMinor,
      })),
    );
    rows.push(
      ...(report.lines || [])
        .filter((l) => l.exceptionType === "BANK_ERROR")
        .map((l) => ({
          date: l.date,
          reference: l.reference,
          description: "Bank error: " + l.description,
          amountMinor: l.amountMinor,
        })),
    );
  } else rows = report.rows || [];
  const keys = [
    ...new Set(
      rows.flatMap((r) =>
        Object.keys(r).filter(
          (k) => !["record", "suggestions", "extracted_refs"].includes(k),
        ),
      ),
    ),
  ];
  const display = (r, k) =>
    k.endsWith("Minor") && typeof r[k] === "number" ? r[k] / 100 : (r[k] ?? "");
  const title = "Bank reconciliation - " + (report.kind || "report"),
    footer = `Prepared by ${report.preparedByName || report.preparedBy || "-"} at ${report.preparedAt || "-"} | Approved by ${report.approvedByName || report.approvedBy || "-"} at ${report.approvedAt || "-"}`;
  if (format === "xlsx") {
    const book = new ExcelJS.Workbook(),
      sheet = book.addWorksheet("Reconciliation");
    sheet.addRow([title]);
    sheet.addRow([footer]);
    sheet.addRow(keys);
    for (const r of rows) sheet.addRow(keys.map((k) => display(r, k)));
    keys.forEach((k, i) => {
      sheet.getColumn(i + 1).width = 25;
      if (k.endsWith("Minor")) sheet.getColumn(i + 1).numFmt = "#,##0.00";
    });
    return {
      fileName: "bank-reconciliation.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileBase64: Buffer.from(await book.xlsx.writeBuffer()).toString("base64"),
    };
  }
  const pdf = new jsPDF({
    orientation: keys.length > 6 ? "landscape" : "portrait",
  });
  pdf.setFontSize(14);
  pdf.text(title, 14, 18);
  pdf.setFontSize(8);
  pdf.text(pdf.splitTextToSize(footer, 250), 14, 25);
  autoTable(pdf, {
    startY: 36,
    head: [keys],
    body: rows.map((r) => keys.map((k) => String(display(r, k)))),
    styles: { fontSize: 7 },
    didDrawPage: () => {
      pdf.setFontSize(7);
      pdf.text(
        "KRUXUS - " + (report.bank?.name || ""),
        14,
        pdf.internal.pageSize.getHeight() - 8,
      );
    },
  });
  return {
    fileName: "bank-reconciliation.pdf",
    mimeType: "application/pdf",
    fileBase64: Buffer.from(pdf.output("arraybuffer")).toString("base64"),
  };
}
