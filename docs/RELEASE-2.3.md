# KRUXUS 2.3 — clean companies, company roles, modules, branding, modern interface

## Clean start
- A new tenant or company starts **clean**: no chart of accounts, stores, tax codes, payment masters, cheque layouts or roles.
  The standard template is still available ("Start with: Standard template").
- **General ledger › Account mapping**: KRUXUS no longer assumes account codes. Each posting role (receivables control,
  payables control, sales, cost of sales, inventory, output/input VAT, GRNI, stock adjustments, retained earnings,
  opening balance clearing, WHT, SSCL, project accounts …) is mapped to an account of your own chart. Required roles are
  flagged; a posting that needs an unmapped role stops with the role's name. Template companies keep working through
  their template codes.
- Customers, suppliers and items take their default accounts from the mapping; services need only sales and expense accounts.

## Company roles and access
- **Administration › Company roles & access** is role-centred. Create a role for the company (e.g. "X user"), tick its rights
  area by area, and add **members**. Being a member of a company role is what gives a person access to that company;
  removing them from their last role there removes the access. Users are created once and added to roles company by company.
- "Add standard roles" adds the predefined set when wanted.

## Modules (top administrator)
- **Administration › Modules**: the system administrator chooses every module per company — Sales & receivables,
  Purchasing & payables, Cash management & banking, Inventory, Manufacturing, Dispatch, Lot/serial, POS, Service,
  Projects, Fixed assets, Multi-currency, Deferrals, Bidding, Approval maps, Automation. General ledger is always on.
- A clean company starts with every module off. Switching a module on switches on what it needs (POS → Sales + Inventory);
  switching a module off switches off what depends on it. Company administrators see the modules read-only.
- Menus, screens, data and the API follow the modules, inside the client's licence. Licences issued before 2.3 keep
  Sales, Purchasing and Banking.

## Branding and interface
- **Administration › Branding**: primary, accent, sidebar and top-bar colours (six presets or any colour), light/dark mode,
  comfortable/compact density and the company logo. Applies to everyone working in that company; switching company
  switches the theme.
- New interface: dark sidebar with the company's logo and name, light top bar, rounded cards, switch-style module toggles,
  clearer tables, tabs and status pills.
- Guide panels, the go-live checklist, the team access guide, the help pop-up and explanatory blocks were removed from the screens.

## Attachments
- Invoice, bill, order, credit-note, payment, journal, expense and master-record forms take attachments while you create them;
  files are stored with the record when it is saved (8 MB each). The Files tab on every record works as before.

## Upgrade
- Existing companies are unchanged (they are "STANDARD"). New companies created by the API without `setupMode` are clean;
  pass `setupMode: "STANDARD"` for the template.
- Tests: `test/release-2.3.test.js` (clean company from scratch to a posted invoice, mapping, role members, modules,
  branding), `test/ui23.mjs` (screens). Full model suite 136 pass; browser acceptance pass.

## 2.3.1 — choose the company when creating a user
- The New user form has **Company access**: pick the company (from any company you are in) and tick that company's roles;
  "Add another company" for more. The user gets access only to the companies chosen, whichever company is open
  when you create them. Leaving it empty creates the user without access (add them to a company role later).
- API: `POST /users` takes `access: [{ companyId, roleIds }]`; roles must belong to that company, and you must
  administer each company named.
