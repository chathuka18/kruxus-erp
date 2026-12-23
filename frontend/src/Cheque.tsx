// Prints a cheque on a pre-printed leaf. Every position comes from the bank
// account's cheque layout (millimetres from the top-left corner of the leaf),
// plus the layout's X/Y calibration offsets for the printer.
import { Row } from "./client";

const esc = (s: string) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
function splitWords(text: string, widthMm: number, fontPt: number) {
  // Courier: each character is 0.6 em wide; 1 pt = 0.3528 mm.
  const perLine = Math.max(10, Math.floor(widthMm / (fontPt * 0.6 * 0.3528)));
  if (text.length <= perLine) return [text, ""];
  const cut = text.lastIndexOf(" ", perLine);
  const i = cut > 0 ? cut : perLine;
  return [text.slice(0, i), text.slice(i).trim()];
}
export function chequeHtml(c: Row) {
  const L = c.layout, ox = Number(L.offsetXmm || 0), oy = Number(L.offsetYmm || 0), fs = Number(L.fontSizePt || 10);
  const at = (x: number, y: number, body: string, extra = "") => `<div style="position:absolute;left:${x + ox}mm;top:${y + oy}mm;${extra}">${body}</div>`;
  const [yy, mm, dd] = [String(c.date).slice(0, 4), String(c.date).slice(5, 7), String(c.date).slice(8, 10)];
  const dm = (dd + mm).split(""), year = (L.dateFormat === "DDMMYYYY" ? yy : yy.slice(2)).split("");
  const pitch = Number(L.datePitchMm || 6.35), df = `font-size:${L.dateFontSizePt || fs + 2}pt`;
  const digits = [...dm.map((ch, i) => at(L.dateXmm + i * pitch, L.dateYmm, esc(ch), df)), ...year.map((ch, i) => at(L.yearXmm + i * pitch, L.dateYmm, esc(ch), df))].join("");
  const [w1, w2] = splitWords(c.amountWords, Number(L.wordsWidthMm || 118), fs);
  const parts = [
    digits,
    c.crossed && L.printCrossing !== false ? at(L.crossingXmm, L.crossingYmm - 0.5, esc(L.crossingText || "A/C PAYEE"), `width:${L.crossingWidthMm || 21}mm;text-align:center;border-top:0.3mm solid #000;border-bottom:0.3mm solid #000;padding:0.6mm 0;font-size:${fs - 1}pt`) : "",
    at(L.payeeXmm, L.payeeYmm, esc(c.payee), `width:${L.payeeWidthMm || 140}mm;white-space:nowrap;overflow:hidden`),
    at(L.wordsXmm, L.wordsYmm, esc(w1), "white-space:nowrap"),
    w2 ? at(L.words2Xmm, L.words2Ymm, esc(w2), "white-space:nowrap") : "",
    at(L.figuresXmm - 50, L.figuresYmm, esc(c.amountFigures), "width:50mm;text-align:right;white-space:nowrap"),
    L.printDrawer !== false ? at(L.drawerXmm - 35, L.drawerYmm, esc(c.drawer), "width:70mm;text-align:center;font-family:Helvetica,Arial,sans-serif;font-weight:700;font-size:7pt") : "",
    L.printVoucher !== false ? at(L.drawerXmm - 35, L.voucherYmm, esc(c.voucherNumber), "width:70mm;text-align:center;font-family:Helvetica,Arial,sans-serif;font-weight:700;font-size:6pt") : "",
    L.printSignature !== false ? at(L.signatureXmm - (L.signatureWidthMm || 52.6) / 2, L.signatureYmm, "", `width:${L.signatureWidthMm || 52.6}mm;border-top:0.3mm dotted #000`) + at((L.signatureLabelXmm ?? L.signatureXmm) - 35, L.signatureYmm + 2.6, esc(L.signatureLabel || "Authorised Signatories"), "width:70mm;text-align:center;font-family:Helvetica,Arial,sans-serif;font-weight:700;font-size:8pt") : "",
    c.test ? at(4, L.heightMm - 6, "TEST PRINT · check positions against a blank leaf", "font-family:Helvetica,Arial,sans-serif;font-size:6pt;color:#666") : "",
  ];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cheque ${esc(c.chequeNumber)}</title><style>
@page{size:${L.widthMm}mm ${L.heightMm}mm;margin:0}html,body{margin:0;padding:0}
.leaf{position:relative;width:${L.widthMm}mm;height:${L.heightMm}mm;overflow:hidden;font-family:"Courier New",Courier,monospace;font-size:${fs}pt;color:#000}
@media screen{body{background:#eee;padding:10mm}.leaf{background:#fff;box-shadow:0 0 0 0.3mm #999}}
</style></head><body><div class="leaf">${parts.join("")}</div><script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`;
}
export function printCheque(c: Row) {
  const w = window.open("", "_blank", "width=900,height=520");
  if (!w) throw Error("Allow pop-up windows for KRUXUS to print cheques");
  w.document.open();
  w.document.write(chequeHtml(c));
  w.document.close();
}
