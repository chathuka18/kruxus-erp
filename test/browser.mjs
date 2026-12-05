import { mkdir, writeFile, readFile } from "node:fs/promises";
import { chromium } from "playwright";
import express from "express";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { installTestDatabase, close } from "../server/db.js";
import { modelDatabase } from "./model-database.js";
import { bootstrap } from "../server/setup.js";
import app from "../server/app.js";
import ExcelJS from "exceljs";
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-browser-only-at-least-32-characters";
process.env.MONGODB_DB = "kruxus_automated_test";
process.env.MONGODB_URI = "test-double";
process.env.BOOTSTRAP_EMAIL = "admin@example.test";
process.env.BOOTSTRAP_PASSWORD = "test-browser-password-123";
installTestDatabase(modelDatabase());
await bootstrap();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
app.use(express.static(path.join(root, "dist")));
app.get("/{*path}", (req, res) =>
  res.sendFile(path.join(root, "dist/index.html")),
);
const server = await new Promise((r) => {
  const server = app.listen(0, "127.0.0.1", () => r(server));
});
const base = "http://127.0.0.1:" + server.address().port;
let browser,debugPage;
const actions = [],
  errors = [];
await mkdir(path.join(root, "test-output"), { recursive: true });
try {
  const login = await fetch(base + "/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: process.env.BOOTSTRAP_EMAIL,
      password: process.env.BOOTSTRAP_PASSWORD,
    }),
  });
  const token = (await login.json()).accessToken;
  async function api(route, b) {
    const r = await fetch(base + "/api/v1" + route, {
      method: b ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body: b ? JSON.stringify({ ...b, companyId: 1 }) : undefined,
    });
    const data = await r.json();
    assert.equal(r.status, 200, route + JSON.stringify(data));
    return data;
  }
  await api("/data/periods", {
    code: "2026",
    name: "2026",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  let data = await api("/workspace?companyId=1");
  const cash = data.accounts.find((a) => a.code === "1000").id,
    capital = data.accounts.find((a) => a.code === "3000").id;
  const customer = await api("/data/customers", {
    code: "C1",
    name: "Browser Customer",
    email: "browser+search@example.test",
  });
  await api("/data/customers", { code: "C2", name: "Customer 2" });
  await api("/data/customers", { code: "C10", name: "Customer 10" });
  await api("/data/suppliers", { code: "S1", name: "Browser Supplier" });
  const item = await api("/data/items", {
    code: "LAP",
    name: "Browser Laptop",
    itemType: "STOCK",
    costingMethod: "FIFO",
    salesPriceMinor: 150000,
  });
  const warehouse = data.warehouses[0].id;
  await api("/workflows/adjustment", {
    itemId: item.id,
    warehouseId: warehouse,
    date: "2026-11-01",
    quantity: 10,
    valueMinor: 1000000,
    offsetAccountId: capital,
    opening: true,
    reason: "Browser stock opening",
  });
  const uiBankGL=await api('/data/accounts',{code:'UI-BANK',name:'Browser bank GL',accountType:'ASSET',normalBalance:'DEBIT',isCashAccount:true});
  const uiBank=await api('/data/bankAccounts',{code:'UI-BANK',name:'Browser reconciliation bank',accountNumber:'123456789',glAccountId:uiBankGL.id});
  const uiDeposit=await api('/workflows/bank',{bankAccountId:uiBank.id,mode:'DEPOSIT',date:'2026-12-02',amountMinor:10000,offsetAccountId:capital,memo:'Browser bank deposit',bankRef:'UI-DEP-01'});
  await api(`/actions/expenses/${uiDeposit.id}/post`,{});
  browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{}), headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    acceptDownloads: true,
  });
  const page = await context.newPage();debugPage=page;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page
    .getByLabel("Email", { exact: true })
    .fill(process.env.BOOTSTRAP_EMAIL);
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.BOOTSTRAP_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("heading", { name: "Finance overview", exact: true })
    .waitFor();
  actions.push("Login and workspace load");
  assert.equal(await page.locator('.topbar').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(206, 43, 0)');
  await page.getByText('KRUXUS 1.5.0',{exact:true}).waitFor();
  const headerBounds=await page.locator('.topbar').boundingBox();assert.equal(headerBounds.height,76);
  const brandBounds=await page.locator('.brand').boundingBox();assert.equal(brandBounds.y,0);assert.equal(brandBounds.height,76);
  await page.getByLabel('Help',{exact:true}).click();
  await page.getByText('KRUXUS workspace help',{exact:true}).waitFor();
  await page.getByLabel('Help',{exact:true}).click();
  actions.push('Orange business header, release marker and working help');
  async function openScreen(id){await page.getByRole('button',{name:'All screens',exact:true}).click();const panel=page.getByRole('dialog',{name:'All screens',exact:true});await panel.locator(`a[href="#${id}"]`).click();}
  await page.getByRole('button',{name:'Receivables',exact:true}).click();
  let workspace=page.getByRole('dialog',{name:'Receivables',exact:true});
  await workspace.getByRole('heading',{name:'Transactions',exact:true}).waitFor();
  const workspaceBounds=await workspace.boundingBox();assert.equal(workspaceBounds.y,76);assert(workspaceBounds.x>=238);
  await workspace.getByRole('button',{name:'Pin Customers',exact:true}).click();
  await page.getByRole('button',{name:'Close workspace',exact:true}).click();
  await page.getByRole('button',{name:'Favorites',exact:true}).click();
  await page.getByRole('dialog',{name:'Favorites',exact:true}).locator('a[href="#customers"]').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Inventory',exact:true}).click();
  await page.getByLabel('Find workspace screen',{exact:true}).fill('warehouses');
  await page.getByRole('dialog',{name:'Inventory',exact:true}).locator('a[href="#warehouses"]').waitFor();
  await page.keyboard.press('Escape');
  actions.push('Workspace panels, screen filtering, favorites and keyboard close');
  await openScreen('customers');
  await page
    .getByRole("button", { name: "Column filters", exact: true })
    .click();
  await page.getByLabel("Filter Code", { exact: true }).fill("C2");
  await page.getByText("1 of 3 records", { exact: true }).waitFor();
  actions.push("Column filter narrows customer records");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel", exact: true }).click();
  const download = await downloadPromise;
  assert(download.suggestedFilename().endsWith(".xlsx"));
  await download.saveAs(path.join(root, "test-output/customers.xlsx"));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(root, "test-output/customers.xlsx"));
  const exported = JSON.stringify(wb.worksheets[0].getSheetValues());
  assert(exported.includes("Customer 2"));
  assert(!exported.includes("Customer 10"));
  actions.push("Filtered Excel workbook validated");
  const pdfPromise = page.waitForEvent("download");
  await page.getByRole("button", {name: "Export PDF", exact: true}).click();
  const pdfDownload = await pdfPromise;
  const pdfPath = path.join(root, "test-output/customers.pdf");
  await pdfDownload.saveAs(pdfPath);
  assert((await readFile(pdfPath)).subarray(0,4).toString() === "%PDF");
  actions.push("Filtered PDF download validated");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", {name: "Code column menu",exact:true}).click();
  await page.getByRole("button", {name:"Sort Ascending",exact:true}).click();
  assert.deepEqual(await page.locator("tbody tr td:nth-child(2)").allTextContents(), ["C1","C2","C10"]);
  await page.getByRole("button", {name: "Code column menu",exact:true}).click();
  await page.getByRole("button", {name:"Sort Descending",exact:true}).click();
  assert.deepEqual(await page.locator("tbody tr td:nth-child(2)").allTextContents(), ["C10","C2","C1"]);
  actions.push("Natural sorting verified in both directions");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Edited customer");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByText("Edited customer", { exact: true }).waitFor();
  actions.push("Master edit persists with version check");
  await openScreen('documents');
  await page
    .getByRole("button", { name: "+ Create Invoices and bills", exact: true })
    .click();
  await page
    .getByLabel("Party Id", { exact: true })
    .selectOption(String(customer.id));
  await page
    .getByLabel("Item line 1", { exact: true })
    .selectOption(String(item.id));
  await page.getByLabel("Quantity line 1", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Post", exact: true }).waitFor();
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByText("POSTED", { exact: true }).waitFor();
  actions.push("Stock invoice create and post from browser");
  const invoices = await api("/data/documents?companyId=1");
  assert.equal(invoices[0].totalMinor, 300000);
  assert.equal((await api("/data/stocks?companyId=1"))[0].quantity, 8);
  await openScreen('settlements');
  await page
    .getByRole("button", {
      name: "+ Create Receipts and payments",
      exact: true,
    })
    .click();
  await page
    .getByLabel("Party Id", { exact: true })
    .selectOption(String(customer.id));
  await page
    .getByLabel("Allocate " + invoices[0].number, { exact: true })
    .fill("1000");
  assert(await page.getByRole('button',{name:'Save',exact:true}).isDisabled());
  await page.getByLabel('Bank Reference',{exact:true}).fill('BROWSER-RCPT-01');
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("AR_RECEIPT", { exact: true }).waitFor();
  actions.push("Allocated receipt posts through browser");
  await page
    .getByRole("searchbox", { name: "Search all records", exact: true })
    .fill("LAP");
  await page
    .getByRole("searchbox", { name: "Search all records", exact: true })
    .press("Enter");
  await page
    .getByRole("heading", { name: "Universal search", exact: true })
    .waitFor();
  await page
    .getByText(/Browser Laptop/)
    .first()
    .waitFor();
  actions.push("Universal search returns matching records");
  await page.getByLabel('Search record type',{exact:true}).selectOption('customers');
  await page.getByLabel('Universal search',{exact:true}).fill('BROWSER+SEARCH@EXAMPLE.TEST');
  await page.getByLabel('Universal search',{exact:true}).press('Enter');
  await page.getByRole('table',{name:'Search results',exact:true}).getByText(/browser\+search@example.test/).waitFor();
  await page.getByRole('searchbox',{name:'Search all records',exact:true}).fill(invoices[0].number);
  await page.getByRole('searchbox',{name:'Search all records',exact:true}).press('Enter');
  await page.getByRole('table',{name:'Search results',exact:true}).getByText(invoices[0].number,{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Search record type',{exact:true}).inputValue(),'');
  await page.getByRole('table',{name:'Search results',exact:true}).getByRole('button',{name:'Open record',exact:true}).first().click();
  await page.getByRole('heading',{name:'Record #'+invoices[0].id,exact:true}).waitFor();
  await page.getByRole('button',{name:'Back to list',exact:true}).click();
  await page.getByLabel('Universal search',{exact:true}).fill('NoSuchRecordZZZ');
  await page.getByLabel('Universal search',{exact:true}).press('Enter');
  await page.getByText(/No records match “NoSuchRecordZZZ”/).waitFor();
  await page.getByLabel('Universal search',{exact:true}).fill('');
  await page.getByLabel('Universal search',{exact:true}).press('Enter');
  await page.getByRole('alert').filter({hasText:'Enter a record number'}).waitFor();
  actions.push('Universal search contact lookup, global type reset, record opening and empty feedback');

  await openScreen('reports');
  await page
    .getByLabel("Report", { exact: true })
    .selectOption("trial-balance");
  await page
    .getByRole("button", { name: "Generate report", exact: true })
    .click();
  await page.getByText("Balanced:", { exact: true }).waitFor();
  actions.push("Trial balance generated");
  for (const view of [
    "credits","advances","fulfillments","stockCounts","posSessions","posSales","branches","costCenters","budgets","yearCloses","cheques","activities","requisitions","supplierPrices","taxWithholdings","exchangeRates","revaluations","paymentPlans","companies","imports",
    "accounts",
    "periods",
    "items",
    "warehouses",
    "taxRates",
    "bankAccounts",
    "bankLines",
    "bankReconciliations",
    "assets",
    "assetCategories",
    "orders",
    "rfqs",
    "supplierQuotes",
    "repairs",
    "recurring",
    "deferrals",
    "approvalPolicies",
    "approvals",
    "users",
    "audit",
  ]) {
    await page.getByRole('button',{name:'All screens',exact:true}).click();
    const link = page.getByRole('dialog',{name:'All screens',exact:true}).locator(`a[href="#${view}"]`);
    const heading = (await link.textContent()).trim();
    await link.click();
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
  }
  actions.push("All implemented module pages open");
  await openScreen('credits');
  await page.getByRole('button',{name:'+ Create Credits and returns',exact:true}).click();
  await page.getByLabel('Document Id',{exact:true}).selectOption(String(invoices[0].id));
  await page.getByLabel('Reason',{exact:true}).fill('Browser partial credit');
  await page.getByLabel('Source quantity 1',{exact:true}).fill('0.5');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('AR_CREDIT',{exact:true}).waitFor();
  actions.push('Partial credit created with source-line quantity form');
  await openScreen('advances');
  await page.getByRole('button',{name:'+ Create Customer and supplier advances',exact:true}).click();
  await page.getByLabel('Party Id',{exact:true}).selectOption(String(customer.id));
  await page.getByLabel('Amount',{exact:true}).fill('200');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('AR_ADVANCE',{exact:true}).waitFor();
  actions.push('Customer advance posted from browser');
  await openScreen('report-catalog');
  await page.getByLabel('Catalog report',{exact:true}).selectOption('fs-trial-balance');
  await page.getByRole('button',{name:'Run report',exact:true}).click();
  await page.getByText(/source rows/).waitFor();
  actions.push('Original report catalog executes trial balance dataset');
  const reportTable=page.getByRole('table',{name:'Trial Balance (Opening / Movement / Closing)',exact:true});
  const reportCode=await reportTable.locator('tbody tr').first().locator('td').first().textContent();
  await reportTable.locator('tbody tr').first().locator('td').first().focus();
  await page.keyboard.press('Shift+f');
  assert.equal(await reportTable.locator('tbody tr').count(),1);
  assert.equal(await reportTable.locator('tbody tr td').first().textContent(),reportCode);
  const reportCells=await reportTable.locator('tbody tr td').allTextContents();
  const reportTotals=await reportTable.locator('tfoot th').allTextContents();
  for(let i=4;i<reportCells.length;i++)assert.equal(reportTotals[i],reportCells[i]);
  const [reportDownload]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export Excel',exact:true}).click()]);
  const reportPath=path.join(root,'test-output','filtered-report.xlsx');await reportDownload.saveAs(reportPath);
  const reportBook=new ExcelJS.Workbook();await reportBook.xlsx.readFile(reportPath);
  const numericReportCells=reportCells.slice(4).map(x=>Number(x.replaceAll(',',''))).filter(x=>x!==0);
  assert(numericReportCells.length>0);
  const reportValues=[];reportBook.worksheets[0].eachRow(row=>row.eachCell(cell=>{if(typeof cell.value==='number')reportValues.push(cell.value);}));
  assert(numericReportCells.some(value=>reportValues.includes(value)),'Report money is exported in displayed currency units');
  actions.push('Catalog source filtering updates rows, totals and currency-scaled Excel export');

  await page.getByLabel('Catalog report',{exact:true}).selectOption('fs-profit-loss-monthly');
  await page.getByRole('button',{name:'Run report',exact:true}).click();
  await page.getByText(/source rows/).waitFor();
  await page.getByRole('button',{name:/2026-11/}).first().waitFor();
  actions.push('Monthly comparative report columns generated');


  await openScreen('customers');
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  await page.getByRole('button',{name:'Code column menu',exact:true}).click();
  let modal=page.getByRole('dialog',{name:'Sort and filter Code',exact:true});
  await modal.getByLabel('Column filter condition',{exact:true}).selectOption('equals');
  await modal.getByLabel('Column filter value',{exact:true}).fill('C2');
  await modal.getByRole('button',{name:'Apply',exact:true}).click();
  await page.getByText('1 of 3 records',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Save filter',exact:true}).click();
  modal=page.getByRole('dialog',{name:'Save filter',exact:true});
  await modal.getByLabel('Filter name',{exact:true}).fill('C2 default');
  await modal.getByLabel('Default filter',{exact:true}).check();
  await modal.getByRole('button',{name:'Save as new',exact:true}).click();
  await page.getByText('Filter saved as your default.',{exact:true}).waitFor();
  await page.reload();
  await page.getByText('1 of 3 records',{exact:true}).waitFor();
  actions.push('Personal default filter persists after reload');
  await page.getByRole('button',{name:'Delete filter',exact:true}).click();
  await page.getByRole('dialog',{name:'Delete saved filter',exact:true}).getByRole('button',{name:'Delete saved filter',exact:true}).click();
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  await page.getByRole('button',{name:'Advanced filter',exact:true}).click();
  modal=page.getByRole('dialog',{name:'Advanced filter',exact:true});
  await modal.getByLabel('Advanced clause 1 field',{exact:true}).selectOption('code');
  await modal.getByLabel('Advanced clause 1 condition',{exact:true}).selectOption('in');
  await modal.getByLabel('Advanced clause 1 value',{exact:true}).fill('C2;C10');
  await modal.getByRole('button',{name:'Add group',exact:true}).click();
  await modal.getByLabel('Advanced group 2 clause 1 field',{exact:true}).selectOption('code');
  await modal.getByLabel('Advanced group 2 clause 1 condition',{exact:true}).selectOption('equals');
  await modal.getByLabel('Advanced group 2 clause 1 value',{exact:true}).fill('C2');
  const subgroup=modal.getByRole('group',{name:'Grouped conditions',exact:true});
  await subgroup.getByRole('button',{name:'Add condition',exact:true}).click();
  await modal.getByLabel('Advanced group 2 clause 2 field',{exact:true}).selectOption('code');
  await modal.getByLabel('Advanced group 2 clause 2 condition',{exact:true}).selectOption('equals');
  await modal.getByLabel('Advanced group 2 clause 2 value',{exact:true}).fill('C10');
  await modal.getByRole('button',{name:'Apply advanced filter',exact:true}).click();
  await page.getByText('2 of 3 records',{exact:true}).waitFor();
  actions.push('Nested AND/OR filter builder applies grouped predicates');
  await page.getByRole('button',{name:'Columns',exact:true}).click();
  await page.getByLabel('Show column Code',{exact:true}).uncheck();
  assert.equal(await page.getByRole('button',{name:'Code column menu',exact:true}).count(),0);
  await page.getByText('2 of 3 records',{exact:true}).waitFor();
  await page.getByLabel('Show column Code',{exact:true}).check();
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  actions.push('Column visibility does not discard active filters');
  await page.getByRole('button',{name:'Sort settings',exact:true}).click();
  modal=page.getByRole('dialog',{name:'Sort settings',exact:true});
  await modal.getByLabel('Sort field 1',{exact:true}).selectOption('name');
  await modal.getByRole('button',{name:'Add sort field',exact:true}).click();
  await modal.getByLabel('Sort field 2',{exact:true}).selectOption('code');
  await modal.getByRole('button',{name:'Apply sorting',exact:true}).click();
  assert((await page.getByRole('button',{name:'Name column menu',exact:true}).textContent()).includes('1'));
  assert((await page.getByRole('button',{name:'Code column menu',exact:true}).textContent()).includes('2'));
  actions.push('Multi-column sort priorities are visible');
  for(let n=1;n<=30;n++)await api('/data/customers',{code:'G'+String(n).padStart(3,'0'),name:'Grid customer '+n});
  await page.reload();
  await page.getByText('33 of 33 records',{exact:true}).waitFor();
  await page.getByLabel('Rows per page Customers',{exact:true}).selectOption('10');
  assert.equal(await page.getByRole('table',{name:'Customers',exact:true}).locator('tbody tr').count(),10);
  await page.getByRole('button',{name:'Next',exact:true}).click();
  await page.getByText('Page 2 of 4',{exact:true}).waitFor();
  await page.getByRole('searchbox',{name:'Search Customers',exact:true}).fill('Grid customer');
  await page.getByText('30 of 33 records',{exact:true}).waitFor();
  const allPagesPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Export Excel',exact:true}).click();
  const allPages=await allPagesPromise;
  await allPages.saveAs(path.join(root,'test-output/all-filtered-pages.xlsx'));
  const pagesWb=new ExcelJS.Workbook();await pagesWb.xlsx.readFile(path.join(root,'test-output/all-filtered-pages.xlsx'));
  const pageValues=JSON.stringify(pagesWb.worksheets[0].getSheetValues());
  assert(pageValues.includes('Grid customer 1')&&pageValues.includes('Grid customer 30'));
  assert(!pageValues.includes('Browser Customer'));
  actions.push('Pagination and filtered Excel export cover all matching pages');
  await page.screenshot({path:path.join(root,'test-output/dense-record-grid.png'),fullPage:true});
  await openScreen('documents');
  await page.getByRole('button',{name:'Total column menu',exact:true}).click();
  modal=page.getByRole('dialog',{name:'Sort and filter Total',exact:true});
  await modal.getByLabel('Column filter condition',{exact:true}).selectOption('between');
  await modal.getByLabel('Column filter value',{exact:true}).fill('2500');
  await modal.getByLabel('Column filter second value',{exact:true}).fill('3500');
  await modal.getByRole('button',{name:'Apply',exact:true}).click();
  await page.getByText('1 of 1 records',{exact:true}).waitFor();
  const amountDownloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Export Excel',exact:true}).click();const amountDownload=await amountDownloadPromise;await amountDownload.saveAs(path.join(root,'test-output/money-units.xlsx'));const amountsWb=new ExcelJS.Workbook();await amountsWb.xlsx.readFile(path.join(root,'test-output/money-units.xlsx'));const values=amountsWb.worksheets[0].getSheetValues();assert(values.some(row=>Array.isArray(row)&&row.includes(3000)));assert(!values.some(row=>Array.isArray(row)&&row.includes(300000)));
  actions.push('Money range uses currency units and Excel exports scaled amounts');
  await page.getByRole('table',{name:'Invoices and bills',exact:true}).locator('tbody tr').first().click();
  assert.equal(await page.getByRole('table',{name:'Invoices and bills',exact:true}).locator('tbody tr[aria-selected=true]').count(),1);
  const toolbarTools=page.locator('.grid-action-strip').getByRole('button',{name:'Export Excel',exact:true});
  await toolbarTools.waitFor();assert.equal(await toolbarTools.getAttribute('title'),'Export Excel');
  const selectedColor=await page.locator('tr[aria-selected=true]').evaluate(el=>getComputedStyle(el).backgroundColor);assert.equal(selectedColor,'rgb(248, 227, 219)');
  actions.push('Compact icon toolbar, bottom record count and selected-row styling');
  await openScreen('bank-recon');
  await page.getByRole('heading',{name:'Bank reconciliation workspace',exact:true}).waitFor();
  await page.getByRole('tab',{name:'Import',exact:true}).click();
  await page.getByLabel('Statement file',{exact:true}).setInputFiles({name:'browser-statement.csv',mimeType:'text/csv',buffer:Buffer.from('date,description,reference,debit,credit\n2026-12-02,Browser deposit,UI-DEP-01,0,100.00')});
  await page.getByLabel('Opening balance',{exact:true}).fill('0');
  await page.getByLabel('Closing balance',{exact:true}).fill('100.00');
  await page.getByRole('button',{name:'Preview first 20 rows',exact:true}).click();
  await page.getByRole('heading',{name:/Preview: 1 valid rows/}).waitFor();
  await page.getByRole('button',{name:'Confirm import and match',exact:true}).click();
  await page.getByRole('tab',{name:'Matched',exact:true}).click();
  await page.getByRole('table',{name:'Bank statement lines',exact:true}).getByText('UI-DEP-01',{exact:false}).waitFor();
  await page.screenshot({path:path.join(root,'test-output/bank-two-panel.png'),fullPage:true});
  actions.push('Bank preview, import, exact reference matching and two-panel workspace');
  await page.getByRole('tab',{name:'History',exact:true}).click();
  await page.getByRole('button',{name:'Start reconciliation',exact:true}).click();
  await page.getByRole('button',{name:'Submit reconciliation',exact:true}).click();
  await page.getByRole('button',{name:'Approve and close',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'preparer cannot approve'}).waitFor();
  const bankPDF=page.waitForEvent('download');await page.getByRole('button',{name:'Statement PDF',exact:true}).click();assert((await bankPDF).suggestedFilename().endsWith('.pdf'));
  actions.push('Bank submission, self-approval prevention and PDF export');
  await openScreen('documents');
  await page.screenshot({
    path: path.join(root, "test-output/workspace.png"),
    fullPage: true,
  });
  await page.getByRole('button',{name:'Sales',exact:true}).click();
  await page.screenshot({path:path.join(root,'test-output/workspace-panel.png'),fullPage:true});
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('a[href="#users"]').count();
  await page.getByRole("button", { name: "☰", exact: true }).click();
  await page.locator('a[href="#dashboard"]').click();
  await page
    .getByRole("heading", { name: "Finance overview", exact: true })
    .waitFor();
  actions.push("Mobile navigation");
  await page.getByRole('button',{name:'☰',exact:true}).click();
  await page.getByRole('button',{name:'Payables',exact:true}).click();
  await page.getByRole('dialog',{name:'Payables',exact:true}).waitFor();
  await page.screenshot({path:path.join(root,'test-output/mobile-workspace.png'),fullPage:true});
  await page.keyboard.press('Escape');
  actions.push('Mobile workspace panel navigation');
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(root, "test-output/browser-results.json"),
    JSON.stringify(
      {
        database:
          "Explicit in-memory test double; not a MongoDB integration test",
        actions,
        errors,
        completedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ actions, errors }, null, 2));
} catch(error) {if(debugPage){console.error(await debugPage.locator("body").innerText());await debugPage.screenshot({path:path.join(root,"test-output/bank-failure.png"),fullPage:true});}throw error;} finally {
  await browser?.close();
  await new Promise((r) => server.close(r));
  await close();
}
