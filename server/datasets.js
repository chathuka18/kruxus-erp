import { fail } from "./db.js";
import { date, today } from "./values.js";
import * as d from "./domain.js";
import { accumulatedAt, inBooksFrom } from "./structure.js";
export async function dataset(s, kind, q) {
  const from = date(q.from || "1900-01-01"),
    to = date(q.to || q.asOf || today());
  if (from > to) fail("Invalid report date range");
  const inRange = (x) => x >= from && x <= to,
    accounts = await s.all("accounts"),
    items = await s.all("items"),
    customers = await s.all("customers"),
    suppliers = await s.all("suppliers"),
    warehouses = await s.all("warehouses");
  const ac = (id) => accounts.find((a) => a.id === id),
    it = (id) => items.find((i) => i.id === id),
    party = (ar, id) => (ar ? customers : suppliers).find((p) => p.id === id);
  const docs = (await s.all("documents")).filter((x) => x.journalId),
    credits = await s.all("credits"),
    settlements = await s.all("settlements");
  const names = (ar, id) => {
    const p = party(ar, id);
    return {
      customerCode: ar ? p?.code : undefined,
      customerName: ar ? p?.name : undefined,
      supplierName: ar ? undefined : p?.name,
      party: p?.name,
      customerTin: ar ? p?.taxNumber : undefined,
      supplierTin: ar ? undefined : p?.taxNumber,
    };
  };
  const lineRows = (ar) => {
    const out = [];
    for (const doc of docs.filter((x) =>
      ar ? x.kind === "AR_INVOICE" : x.kind === "AP_BILL",
    ))
      for (const l of doc.lines) {
        const item = it(l.itemId);
        const row = {
          id: doc.id,
          warehouseId: doc.warehouseId,
          invoiceNumber: doc.number,
          billNumber: doc.number,
          invoiceDate: doc.date,
          billDate: doc.date,
          supplierInvoiceNo: doc.externalRef,
          ...names(ar, doc.partyId),
          sku: item?.code,
          itemName: item?.name || l.description,
          description: l.description,
          brand: item?.brand || "",
          salesPerson: String(doc.createdBy),
          quantity: l.quantity4 / 10000,
          unitPrice: l.unitPriceMinor / 100,
          listPrice: l.unitPriceMinor / 100,
          discount:
            ((l.discountMinor || 0) * (doc.rate8 || 100000000)) /
            100000000 /
            100,
          discountPct: (l.discountBasisPoints || 0) / 100,
          net: l.netMinor / 100,
          vat: l.taxMinor / 100,
          total: l.totalMinor / 100,
          cost: (l.costMinor || 0) / 100,
          grossProfit: (l.netMinor - (l.costMinor || 0)) / 100,
          marginPct: l.netMinor
            ? ((l.netMinor - (l.costMinor || 0)) * 100) / l.netMinor
            : 0,
          month: doc.date.slice(0, 7),
          weekday: new Date(doc.date).toLocaleDateString("en", {
            weekday: "long",
            timeZone: "UTC",
          }),
          channel: doc.posSessionId ? "POS" : "TRADE",
          status: doc.status,
          taxCategory: l.taxCategory || "VAT",
        };
        if (inRange(doc.date)) out.push(row);
        if (doc.reversalDate && inRange(doc.reversalDate))
          out.push({
            ...row,
            invoiceDate: doc.reversalDate,
            billDate: doc.reversalDate,
            net: -row.net,
            vat: -row.vat,
            total: -row.total,
            cost: -row.cost,
            grossProfit: -row.grossProfit,
            quantity: -row.quantity,
            status: "REVERSAL",
          });
      }
    for (const c of credits.filter(
      (c) =>
        (ar ? c.kind === "AR_CREDIT" : c.kind === "AP_CREDIT") &&
        c.status !== "REVERSED" &&
        inRange(c.date),
    )) {
      const orig = docs.find((x) => x.id === c.documentId);
      for (const l of c.lines) {
        const item = it(l.itemId);
        out.push({
          id: c.id,
          warehouseId: orig?.warehouseId,
          taxCategory: orig?.lines[l.lineIndex]?.taxCategory || "VAT",
          invoiceNumber: c.number,
          billNumber: c.number,
          invoiceDate: c.date,
          billDate: c.date,
          ...names(ar, c.partyId),
          sku: item?.code,
          itemName: item?.name || orig?.lines[l.lineIndex]?.description,
          quantity: -l.quantity4 / 10000,
          net: -l.netMinor / 100,
          vat: -l.taxMinor / 100,
          total: -l.totalMinor / 100,
          cost: -(l.costMinor || 0) / 100,
          grossProfit: (-l.netMinor + (l.costMinor || 0)) / 100,
          month: c.date.slice(0, 7),
          status: "CREDIT",
        });
      }
    }
    return out;
  };
  if (kind === "salesLines" || kind === "purchaseLines")
    return lineRows(kind === "salesLines");
  if (["vatOutput", "vatInput"].includes(kind))
    return lineRows(kind === "vatOutput")
      .filter((r) => r.taxCategory === "VAT")
      .map((r) => ({
        ...r,
        taxableValue: r.net,
        customerTin: r.customerTin || "",
        supplierTin: r.supplierTin || "",
        zeroRatedOrExempt: r.vat === 0 ? "ZERO / EXEMPT" : "TAXABLE",
        importOrLocal: "LOCAL",
      }));
  if (kind === "salesInvoices" || kind === "bills")
    return docs
      .filter(
        (x) =>
          (kind === "salesInvoices"
            ? x.kind === "AR_INVOICE"
            : x.kind === "AP_BILL") && inRange(x.date),
      )
      .map((x) => ({
        id: x.id,
        invoiceNumber: x.number,
        billNumber: x.number,
        invoiceDate: x.date,
        billDate: x.date,
        dueDate: x.dueDate,
        ...names(kind === "salesInvoices", x.partyId),
        supplierInvoiceNo: x.externalRef,
        net: x.netMinor / 100,
        vat: x.taxMinor / 100,
        total: x.totalMinor / 100,
        status: x.status,
        paid: (x.totalMinor - x.outstandingMinor) / 100,
        balance: x.outstandingMinor / 100,
      }));
  if (kind === "arOpen" || kind === "apOpen") {
    const ar = kind === "arOpen",
      rows = (await d.report(s, ar ? "ar-aging" : "ap-aging", to)).rows;
    return rows.map((x) => ({
      ...x,
      invoiceNumber: x.number,
      billNumber: x.number,
      invoiceDate: x.date,
      billDate: x.date,
      ...names(ar, x.partyId),
      balance: x.outstandingMinor / 100,
      daysOverdue: x.overdueDays,
      agingBucket: x.bucket,
      dueInDays: Math.floor(
        (Date.parse(x.dueDate) - Date.parse(to)) / 86400000,
      ),
    }));
  }
  if (kind === "receipts" || kind === "payments")
    return settlements
      .filter(
        (x) =>
          (kind === "receipts"
            ? x.kind === "AR_RECEIPT"
            : x.kind === "AP_PAYMENT") && inRange(x.date),
      )
      .map((x) => ({
        ...names(kind === "receipts", x.partyId),
        id: x.id,
        receiptNumber: x.number,
        paymentNumber: x.number,
        receiptDate: x.date,
        paymentDate: x.date,
        amount: (x.cashMinor ?? x.totalMinor - (x.withholdingMinor || 0)) / 100,
        depositAccount: ac(x.cashAccountId)?.name,
        paidFrom: ac(x.cashAccountId)?.name,
        paymentMode: "BANK/CASH",
        referenceNo: x.reference,
        status: x.status,
        appliedTo: x.allocations
          .map((a) => docs.find((d) => d.id === a.documentId)?.number)
          .join(", "),
      }));
  if (kind === "journalLines" || kind === "expenses") {
    const js = (await s.all("journals")).filter((j) => inRange(j.entryDate));
    return js.flatMap((j) =>
      j.lines
        .filter(
          (l) =>
            kind !== "expenses" || ac(l.accountId)?.accountType === "EXPENSE",
        )
        .map((l) => ({
          id: j.id,
          entryNumber: `JE-${j.id}`,
          entryDate: j.entryDate,
          description: l.description,
          memo: j.memo,
          sourceType: j.sourceType,
          account: ac(l.accountId)?.code,
          accountName: ac(l.accountId)?.name,
          accountType: ac(l.accountId)?.accountType,
          debit: l.debitMinor / 100,
          credit: l.creditMinor / 100,
          amount: (l.debitMinor - l.creditMinor) / 100,
          month: j.entryDate.slice(0, 7),
        })),
    );
  }
  if (kind === "trialBalance") {
    const tb = await d.report(s, "trial-balance", to),
      opening =
        from === "1900-01-01"
          ? null
          : await d.report(
              s,
              "trial-balance",
              new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10),
            );
    return tb.rows.map((a) => {
      const op = opening?.rows.find((x) => x.id === a.id);
      return {
        code: a.code,
        name: a.name,
        accountType: a.accountType,
        openingDebit: Math.max(0, op?.balanceMinor || 0) / 100,
        openingCredit: Math.max(0, -(op?.balanceMinor || 0)) / 100,
        periodDebit: (a.debitMinor - (op?.debitMinor || 0)) / 100,
        periodCredit: (a.creditMinor - (op?.creditMinor || 0)) / 100,
        closingDebit: Math.max(0, a.balanceMinor) / 100,
        closingCredit: Math.max(0, -a.balanceMinor) / 100,
      };
    });
  }
  if (kind === "stockStatus") {
    const stocks = (await d.report(s, "stock-valuation", to)).rows,
      sales = lineRows(true);
    return stocks.map((x) => {
      const item = it(x.itemId),
        sold = sales.filter(
          (l) => l.sku === item?.code && l.warehouseId === x.warehouseId,
        ),
        q = x.quantity4 / 10000,
        wac = q ? x.valueMinor / 100 / q : 0,
        qty = sold.reduce((n, r) => n + r.quantity, 0),
        turnover = sold.reduce((n, r) => n + r.net, 0),
        cogs = sold.reduce((n, r) => n + r.cost, 0),
        last = sold
          .map((r) => r.invoiceDate)
          .sort()
          .at(-1);
      return {
        sku: item?.code,
        itemName: item?.name,
        brand: item?.brand || "",
        location: warehouses.find((w) => w.id === x.warehouseId)?.name,
        onHand: q,
        wac,
        stockValue: x.valueMinor / 100,
        salesPrice: item?.salesPriceMinor / 100,
        retailValue: (q * item?.salesPriceMinor) / 100,
        potentialMarginPct: item?.salesPriceMinor
          ? ((item.salesPriceMinor - wac * 100) * 100) / item.salesPriceMinor
          : 0,
        reorderLevel: item?.reorderLevel || 0,
        preferredSupplier: suppliers.find(
          (p) => p.id === item?.preferredSupplierId,
        )?.name,
        suggestedOrderQty: Math.max(0, (item?.reorderLevel || 0) - q),
        suggestedOrderValue: Math.max(0, (item?.reorderLevel || 0) - q) * wac,
        soldInPeriod: qty,
        salesInPeriod: turnover,
        cogsInPeriod: cogs,
        lastSaleDate: last,
        daysSinceLastSale: last
          ? Math.floor((Date.parse(to) - Date.parse(last)) / 86400000)
          : null,
        daysOfCover:
          qty > 0
            ? q /
              (qty /
                Math.max(1, (Date.parse(to) - Date.parse(from)) / 86400000))
            : null,
        turnover: cogs && x.valueMinor ? cogs / (x.valueMinor / 100) : 0,
      };
    });
  }
  if (kind === "stockMovements")
    return (await s.all("stockMoves"))
      .filter((x) => inRange(x.date))
      .map((x) => ({
        id: x.id,
        sku: it(x.itemId)?.code,
        itemName: it(x.itemId)?.name,
        location: warehouses.find((w) => w.id === x.warehouseId)?.name,
        movementDate: x.date,
        movementType:
          x.quantity4 > 0 ? "RECEIPT" : x.quantity4 < 0 ? "ISSUE" : "VALUE",
        qtyIn: Math.max(0, x.quantity4) / 10000,
        qtyOut: Math.max(0, -x.quantity4) / 10000,
        valueIn: Math.max(0, x.valueMinor) / 100,
        valueOut: Math.max(0, -x.valueMinor) / 100,
        unitCost: x.quantity4
          ? Math.abs((x.valueMinor / x.quantity4) * 100)
          : 0,
        referenceNo: x.reference,
      }));
  if (kind === "customers") {
    const aging = (await d.report(s, "ar-aging", to)).rows;
    return customers.map((p) => {
      const ds = docs.filter(
          (x) => x.kind === "AR_INVOICE" && x.partyId === p.id && x.date <= to,
        ),
        balance = aging
          .filter((x) => x.partyId === p.id)
          .reduce((n, x) => n + x.outstandingMinor, 0),
        last = ds
          .map((x) => x.date)
          .sort()
          .at(-1);
      return {
        code: p.code,
        name: p.name,
        phone: p.phone,
        tin: p.taxNumber,
        customerType: "CUSTOMER",
        balance: balance / 100,
        creditLimit:
          p.creditLimitMinor == null ? null : p.creditLimitMinor / 100,
        creditUtilisationPct: p.creditLimitMinor
          ? (balance * 100) / p.creditLimitMinor
          : null,
        creditTermsDays: p.termsDays,
        lastInvoiceDate: last,
        daysSinceLastPurchase: last
          ? Math.floor((Date.parse(to) - Date.parse(last)) / 86400000)
          : null,
        invoicesInPeriod: ds.filter((x) => inRange(x.date)).length,
        salesInPeriod:
          ds
            .filter((x) => inRange(x.date))
            .reduce((n, x) => n + x.netMinor, 0) / 100,
        overdue:
          aging
            .filter((x) => x.partyId === p.id && x.overdueDays > 0)
            .reduce((n, x) => n + x.outstandingMinor, 0) / 100,
      };
    });
  }
  if (kind === "fixedAssets") {
    const cats = await s.all("assetCategories");
    return (await historicalAssets(s, to)).map((a) => ({
      assetCode: a.code,
      assetName: a.name,
      category: cats.find((c) => c.id === a.categoryId)?.name,
      acquisitionDate: a.date,
      cost: a.costMinor / 100,
      accumulatedDepreciation: a.accumulatedMinor / 100,
      netBookValue:
        a.status === "DISPOSED" ? 0 : (a.costMinor - a.accumulatedMinor) / 100,
      depreciatedPct: (a.accumulatedMinor * 100) / a.costMinor,
      status: a.status,
    }));
  }
  if (kind === "depreciation")
    return (await depreciationRows(s, from, to)).map((r) => ({ assetCode: r.assetCode, assetName: r.assetName, period: r.date.slice(0, 7), depreciation: r.amountMinor / 100 }));
  if (kind === "bankTransactions") {
    const banks = await s.all("bankAccounts"),
      lines = await s.all("bankLines");
    return (await s.all("journals"))
      .filter((j) => inRange(j.entryDate))
      .flatMap((j) =>
        j.lines
          .filter((l) => banks.some((b) => b.glAccountId === l.accountId))
          .map((l) => ({
            id: j.id,
            bankAccount: banks.find((b) => b.glAccountId === l.accountId)?.name,
            entryDate: j.entryDate,
            description: j.memo,
            deposit: l.debitMinor / 100,
            withdrawal: l.creditMinor / 100,
            matched: lines.some(
              (x) => x.status === "MATCHED" && x.journalId === j.id,
            ),
            referenceNo: `JE-${j.id}`,
          })),
      );
  }
  fail("Unknown report dataset", 404);
}
export async function historicalAssets(s, to) {
  const txns = await s.all("faTransactions"), js = (await s.all("journals")).filter((j) => j.entryDate <= to);
  return (await s.all("assets"))
    .filter((a) => inBooksFrom(a, txns) <= to)
    .map((a) => {
      // assets depreciated before 1.9 have no transactions: read their own journals
      const legacy = !txns.some((t) => t.assetId === a.id);
      const accumulated = legacy
          ? js.filter((j) => j.sourceType === "DEPRECIATION" && j.sourceId === a.id).reduce((n, j) => n + j.totalMinor, 0)
          : accumulatedAt(a, txns, to),
        capitalized = a.status !== "DRAFT" && (!legacy || js.some((j) => j.id === a.journalId)),
        disposed = a.disposalDate && a.disposalDate <= to;
      return {
        ...a,
        accumulatedMinor: accumulated,
        status: disposed ? "DISPOSED" : capitalized ? "ACTIVE" : "DRAFT",
        netBookMinor: disposed ? 0 : a.costMinor - accumulated,
      };
    });
}
// One row per asset and month, whether charged by a run, on its own or at disposal.
export async function depreciationRows(s, from, to) {
  const assets = new Map((await s.all("assets")).map((a) => [a.id, a])), rows = [];
  const txns = (await s.all("faTransactions")).filter((t) => ["DEPRECIATION", "DEPRECIATION_REVERSAL"].includes(t.type) && t.date >= from && t.date <= to);
  for (const t of txns) rows.push({ id: t.id, date: t.date, assetId: t.assetId, amountMinor: t.amountMinor, journalId: t.journalId, memo: t.type === "DEPRECIATION" ? "Depreciation" : "Depreciation reversed" });
  const known = new Set(txns.map((t) => t.journalId));
  for (const j of await s.all("journals")) if (j.sourceType === "DEPRECIATION" && !known.has(j.id) && j.entryDate >= from && j.entryDate <= to && assets.has(j.sourceId)) rows.push({ id: j.id, date: j.entryDate, assetId: j.sourceId, amountMinor: j.totalMinor, journalId: j.id, memo: j.memo });
  return rows.map((r) => ({ ...r, assetCode: assets.get(r.assetId)?.code, assetName: assets.get(r.assetId)?.name })).sort((a, b) => a.date.localeCompare(b.date) || String(a.assetCode).localeCompare(String(b.assetCode)));
}
