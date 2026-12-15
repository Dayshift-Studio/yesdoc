# Keeping job records

Sign in as the sender. Choose **Download job records** on a signed agreement or download a month of activity from **Bookkeeping**. Anyone with a copy can read the data in it. Store the files privately and give a bookkeeper only the records they need.

## Job ZIP

- `agreements/version-N.pdf` is the exact completed PDF for each signed version, including signed change orders. An unsigned proposal does not replace the last signed version.
- `undone/version-N.pdf` preserves an earlier signature withdrawn under the retired agent signing feature. The manifest records the withdrawal time in `undoneAt`. Keep this file for history only. A job needs a completed signature before you can download it.
- `source/version-N-reviewed.pdf` contains the pages before signing. If the business filled in an uploaded form, `source/version-N-uploaded.pdf` also preserves the original bytes. When the two files match, the archive stores one copy.
- `invoices/` and `receipts/` hold the issued PDFs. Filenames use the job’s internal sequence. Match the invoice number or file fingerprint in `manifest.json` to `ledger.csv`. A void keeps the original invoice. Refunds have ledger entries. Some older payments lack a receipt.
- `manifest.json` lists the current version, changes, priced totals in cents, file SHA-256 values and certificate fingerprints. `ledger.csv` covers all dates for this job.

The export checks the stored event chain, signed version fingerprints, PDF bytes and embedded seals. The manifest and CSV are unsigned summaries. The package omits pending signatures, private requests, the raw audit log and the live access link. Existing PDFs retain their original contents, including names and any notes printed on them. Use a PDF signature reader or [the local verifier](../packages/verify/README.md) to check the sealed copies. Keep a trusted copy of the certificate fingerprint separately. File integrity alone cannot establish a signer’s identity.

## Tax and numbering

**Bookkeeping** saves editable defaults for trade quotes and the manual proposal form. Check the supplier, rate and registration before sending. Uploaded forms retain their own tax language. A job with a payment schedule uses its scheduled receipts. For standalone invoicing, leave the payment schedule blank. New hosted invoices reserve consecutive numbers by sender account. A failed issue can leave a gap. Keep the PDF even if you later void it.

For a single-rate priced agreement, the PDF and CSV allocate tax already in the signed price across invoices or direct payments, rounding cumulative amounts in cents. An invoice payment inherits its invoice's allocation. Never add the tax on invoices to the tax on payments as if they were two sales. A scheduled receipt shows the share of the signed price for reconciliation. It cannot determine whether money was a true deposit or progress payment, when a deposit was applied, or the tax reporting period. Have the bookkeeper confirm those events under [CRA GST/HST guidance](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4022/general-information-gst-hst-registrants.html). Check [Alberta construction billing requirements](alberta-contractor-review.md) separately.

## Monthly CSV

The CSV uses UTF-8 and quotes every cell. Each transaction gets a stable **Event ID**. Use it to reconcile overlapping downloads. **Job ID** stays the same after a signed change. Legacy invoice numbers repeat across jobs, so pair them with the job ID.

**Date** uses Edmonton time for invoices, voids and invoice payments. Schedule payments and refunds use the recorded payment day, including backdated entries. **Recorded UTC** gives the time of entry. If an older entry has a missing or impossible payment day, the export uses the day of entry in Edmonton and flags the row in **Warning**. Check that day against your records before closing the month. Re-export the affected month after recording a late payment.

**Version** is the signed agreement in force when recorded. **Invoice version** identifies the agreement under which the invoice was issued.

| Column | How to read it |
| --- | --- |
| Invoiced | Positive for issuance and negative for a void. |
| Received | Payments less refunds. Keep this separate from invoiced amounts. |
| Held in trust | Money held for the customer, less amounts returned from trust. A legacy wire refund on a step funded entirely by trust reduces this column. |
| Unallocated refund | A negative amount when older records leave the source uncertain. The row leaves Received, Held in trust and Payment tax blank. Reconcile this amount with the business and trust statements before totaling either column. |
| Warning | A date or refund that needs review. These warnings also appear in the job ZIP ledger. |
| Invoice tax and Payment tax | Tax already included in the corresponding amount. Blank means unavailable or inapplicable. A known zero appears as 0.00. |
| Method and Source | A recorded payment and a processor confirmation have different sources. Blank means no method was recorded. |

Group amounts by currency. Values use decimal currency units. Text that could start a spreadsheet formula has a leading apostrophe. Agreement titles and customer names come from the signed version. The monthly report verifies log chains and the versions used for its rows. It does not download or verify every PDF.

If an older refund could have come from either source, the business can record another refund only against the amount confirmed for each source. For example, after $100 in trust, $100 with the business and a $40 refund of unclear origin, each source has at least $60 left. The remaining $40 of credit stays unallocated. Check the ledger against both statements and keep the reconciliation with the job records. The form cannot reassign a historical refund.

## Limits

Bookkeeping checks 40 jobs per request and assembles one monthly CSV in your browser after every batch succeeds. A failed or cancelled request stops the download. Each batch allows up to 4,400,000 bytes and 25,000 events. The direct CSV link without JavaScript accepts up to 400 jobs in one scan. For longer histories, open Bookkeeping with JavaScript enabled.

The limit per job is 5,000 events. A ZIP can contain up to 250 entries and 4,400,000 bytes. For a large month, download individual job archives and filter their ledgers by date. For a large job, download the individual signed versions, invoices and receipts from its history and keep the original uploaded documents separately. If verification fails, preserve existing copies and contact support before relying on the affected records.
