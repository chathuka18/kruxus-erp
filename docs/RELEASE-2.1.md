# KRUXUS 2.1 — cheque printing, payment methods, provider licence controls

## Cheque printing
- A supplier payment (AP), an advance or a cash-management disbursement made with a payment method whose means is **Cheque** takes the next number from the bank account's cheque book and can be printed after posting/release: **Print cheque** on the record.
- Layout **LK-CTS** (Sri Lanka CTS leaf, 174 × 89 mm) is seeded: date boxes DDMMYY, A/C PAYEE crossing, payee, amount in words (two lines), amount in figures, company name, payment voucher number, signature line. Every position is in millimetres and editable in **Cash management › Preferences › Cheque layouts**, with X/Y printer calibration offsets and **Test print**.
- Bank account › **Cheque layout** chooses the layout; supplier › **Name to print on cheques** overrides the supplier name.
- Controls: an AP_PAYMENT approval map (Approval maps › document type Supplier payment) holds printing until approved; the preparer cannot approve their own; a reprint needs Banking approve rights and a reason; every print goes to the **Cheque print log** and the audit trail; a cancelled or bounced cheque cannot be printed; the cheque date cannot be earlier than the payment.
- Cheque book numbers are controlled fields (Bank reconciliation › Settings, finance manager with a reason).

## Payment methods
- Every payment-method field reads the **Payment methods** master (code, name, means CASH / CHEQUE / TRANSFER / CARD…, use in AR / AP). Inactive methods and methods not allowed for the direction are refused. A TRANSFER method (e.g. CEFT) gets a system bank reference; a CHEQUE method gets a cheque number.

## Provider (host) controls
- Host administrators set a **licence** per tenant: licensed features, maximum companies, maximum active users, valid-until date, plan. Tenant administrators can only switch on licensed features (others show "Not in your licence"); creating more companies or users than licensed is refused; an expired tenant cannot sign in.

## Other
- All references to the example company used during build-out were removed; examples now use Lakrasa Foods.
- Schema version 21 (auto-upgrade at sign-in seeds the cheque layout).
- Tests: `test/lakrasa-foods.test.js` (licence, set-up, approvals, cheques, reprint and cancel controls) and `test/cheque-ui.mjs` (prints a cheque from the browser).
