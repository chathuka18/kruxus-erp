# Lakrasa demo month

Loads November 2026 of the Lakrasa ERP Implementation Map into a new company "Lakrasa Demo":
masters, PR → PO → GRN → bill → payment, three production batches, four invoices with GINs,
receipts, a damaged return, a credit-limit block, expenses and a high-value blind count.

    npm run demo:lakrasa        # uses PORT from .env (default 8080)
    # or: node scripts/lakrasa-demo.js --url https://your-server --email admin@you --password '...'

Demo users (password `Lakrasa-demo-2026!`): stores@, purchasing@, production@, sales@, finance@lakrasa-demo.test.
Add `--domain demo2.test` to load a second copy.

The step-by-step guide, expected figures and the live month-end exercise are in the
"Demo walkthrough & dataset" tab of the Lakrasa FRD doc. `test/lakrasa-demo.test.js`
runs the same data and checks those figures (it is part of `npm run test:model`).
Screenshots: docs/screenshots/lakrasa-demo/.
