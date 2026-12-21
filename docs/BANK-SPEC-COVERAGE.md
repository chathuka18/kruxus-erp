# Bank specification comparison — release 1.5.0

Scope: ERP Bank Reconciliation – Functional & Technical Specification, all four phases as requested. The prior 1.4 release had basic bank imports/matching and closing; it did not satisfy this specification. This release implements the bank-reference, statement-import, reconciliation and governance workflows below. It is not a claim that every production/nonfunctional target is certified.

| Phase | Delivered | Verification |
|---|---|---|
| 1 — references | Separate bank/document references; normalization; method rules; outgoing PAY refs; incoming/outgoing cheque controls; mandate/batch metadata; duplicate blocking and reasoned override; legacy metadata repair; search and payment print references | Real MongoDB tests cover AR/manual-journal rejection, normalization, rollback, duplicate override, cheque leaves and permissions; browser checks required reference before posting |
| 2 — import | CSV/XLSX mappings and preview; MT940/942 and CAMT.053; signed amounts/dates, balance movement, duplicate hashes, retained originals, undo restrictions | Real parser/import tests cover row errors, formats, DD/MM dates, XML entity rejection, duplicates and balances; browser uploads and confirms CSV |
| 3 — engine/workspace | Shared tiered matcher; safe auto thresholds/ambiguity handling; one/many groups; native-currency amounts; date/tolerance controls; two-panel manual matching; suggestions/rejection; quick entries, adjustments, suspense resolution, bank errors, shortcuts, learned aliases/rules | Exact/reference/amount-only ambiguity, 499.50/500.00 net settlement, three-invoice batch, split clearing, FX bank amount, adjustment unmatch and concurrency tested. Browser verifies actual panel/import/match flow |
| 4 — closing/control | Submitted snapshot; independent Finance Manager approval; posting/reversal locks; latest-only reopen; carry-forward; PDF/XLSX statement; exception reports; audited changes; scheduled matching and notification outbox | Real tests cover close/report header, locks, stale submission, reopen, deposits in transit, roles and isolation; browser verifies submission, self-approval rejection and PDF download |

## Interpretation choices

The PDF's transfer-character rule conflicts with its acceptance example containing spaces. Spaces are accepted and normalize away, so TT-INV 1045, tt/inv1045 and TTINV1045 compare equally. Original text is retained. Scores are confidence rules, not a statistical accuracy guarantee. Amount-only matches remain suggestions. Group search is bounded at 20 items and a short computation deadline; ambiguous/incomplete results need manual review. New bank/account settings are versioned and existing ledger currency cannot be relabelled.

## Remaining boundaries

- Actual bank exports, Atlas/Vercel behavior, mail delivery, Node 22 runtime, customer data migration and backup restore were not tested against your accounts. No live database credentials were used.
- Foreign-currency bank amounts and dated exchange rates are supported and tested for allocated settlements. Unallocated FX overpayments are blocked pending a separately reviewed advance workflow. The quick transfer entry does not collect every destination-native-currency detail; use the full bank transfer form with destination amount/FX GL and review both banks. Cross-invoice-currency allocation combinations need additional acceptance tests before business use.
- Legacy import/closing endpoints remain for compatibility. Use the new Bank reconciliation workspace for the new specification workflow. Existing legacy financial documents are not backfilled or silently rewritten.
- The scheduled job and email sender require deployment configuration. Outbox creation is implemented; actual delivery is not demonstrated by local tests.
- The 500-line synthetic exact-reference test measures engine throughput only, not a user's 30-minute reconciliation target. The specification's 85% month-one and 95% tuned matching rates need representative real statements and measured pilot results.
- Audit records are application-managed. This is not external immutable/WORM storage or an independent security/compliance certification. Infrastructure access, backups and operational retention still need controls.
- This is the bank specification update. Earlier manufacturing/GIN/high-value gaps in LAKRASA-REQUIREMENTS-REVIEW.md are not solved by this release.

## Acceptance evidence

See VALIDATION.md for final counts and environment. Tests use disposable data and cover balance/ledger invariants, rollback and competition for one transaction; browser tests use the production frontend and real HTTP API with an explicitly injected database model. They do not establish that every screen or report is error-free. Pilot review remains necessary before using real client financial data.
