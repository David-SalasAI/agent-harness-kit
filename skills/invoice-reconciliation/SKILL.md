---
name: invoice-reconciliation
description: "Reconcile one supplier invoice against its purchase order and receipts, and identify exceptions for accounts payable."
---

# Invoice reconciliation

Use this for a read-only check of one supplier invoice against one purchase order and its associated goods or service receipts. Start with the invoice and its lines, the current purchase order revision, accepted receipts and returns, any previously billed quantities, and the applicable matching rules and tolerances. Confirm the accounting tenant, legal entity, and read access to the records. Skip if the request requires matching one invoice to multiple orders, posting, approving, or paying it.

1. Record the document and line IDs, revisions, document dates, and extract time. Confirm the supplier, buyer entity, purchase order reference, currency, and units of measure. Use only authorized, documented conversions and compare amounts on a consistent tax basis. Identify any stale, incomplete, or conflicting source before drawing conclusions.
2. Link each invoice line to its order and receipt lines. Compare invoiced quantities with both the quantity still open for billing on the order and the accepted quantity available after confirmed returns and prior billing. Check unit price and extended amounts against the applicable order revision, and account for tax and charges under the matching policy. Check for another invoice with the same supplier and invoice reference in the authorized ledger view. Record the observed values, differences, and any tolerance applied with its policy ID.
3. Across all lines, total quantities against each shared order and receipt line. Count each available unit once. Reconcile the invoice total with line extensions, taxes and charges. Flag a repeated invoice reference, short receipt, unmatched line or missing history. Report an exception for a demonstrated difference outside policy. Hold for unresolved evidence, including possible duplicates. Report a match only when all checks pass. Name accounts payable as review owner and specify which evidence purchasing or receiving must confirm. Leave posting, approval, and payment to the authorized accounting workflow.

Return invoice ID and document references, a line-by-line comparison with dates and tolerances, the overall reconciliation status, and an owner and next action for each open item.

## Worked cases

- On 2027-01-04, invoice I-12 line 1 bills six units at EUR 10.00 each. Order PO-7 revision 2 permits ten at EUR 10.00 and receipt R-2 confirms six accepted units dated 2027-01-03. Receiving records show no returns. Ledger snapshot L-4 shows zero previously billed units and no duplicate reference. With consistent tax treatment and no additional charges under policy AP-3, line 1 and the EUR 60.00 total match. Accounts payable owns the resulting review.
- Invoice I-13 bills eight units on 2027-01-04. Receipt R-3 shows eight accepted on 2027-01-03, and a linked return record RT-2 shows two pending confirmation as of 2027-01-04. Hold the affected line and ask receiving to confirm whether those units were returned. Available quantity is six if the return is confirmed, before any prior billing adjustment. Accounts payable owns the hold.
