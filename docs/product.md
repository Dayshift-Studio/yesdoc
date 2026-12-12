# How YesDoc works

YesDoc gives a business and its client one link to review the work, agree on the price, sign and keep track of later changes.

## From draft to signed copy

1. **The sender drafts and reviews.** Start from a description, build a proposal or upload an existing PDF. With a form, check the people, signing order and each field before sending.
2. **The client reviews.** They can choose the options offered, see the total and request a change. The sender can revise the terms or decline. A pending verified request pauses signing for its requester, who can also withdraw it.
3. **Each signer approves a specific version.** YesDoc freezes the choices and prepares the PDF. A new version requires a new review and signature even on a remembered browser. Both sides can download the sealed copy.
4. **The sender records later activity.** A business can issue an invoice and record a payment it received. The agreement shows the balance and links to the relevant records. A signed change order has its own sealed PDF, and the previous version stays available.

For an agreement already signed in person, the business can record the signed pages. The certificate says who recorded the paper signing.

## What happens when the price changes

In the [home repair demo](https://yesdoc.app/#try), the client requests a wider gate before signing. The revised price is $5,050. A 25% deposit of $1,262.50 leaves $3,787.50 to pay.

Later, the sender proposes $500 for shed removal. The original agreement stands until all required signers sign the change order. Once approved, the new total is $5,550. The existing receipt still credits $1,262.50, leaving $4,287.50.

The demo simulates the reply, initials and payment. It sends no messages, collects no money and creates no signed record. You can separately [inspect a fictional sealed PDF](https://yesdoc.app/static/sample.pdf) and [check its seal](https://yesdoc.app/check?sample=1). That fixed example uses the original 36-inch gate.

## What assistants can do

The sender connector at `/mcp` can draft, check and propose terms, send an authorized agreement and report its status. The reader connector at `/mcp/reader` can compare choices, try answers and leave private notes. People make the final signing decision. See the [connector guide](../README.md#the-readers-own-assistant) for how suggestions and verified requests differ.

## Open and hosted

Dayshift Studio runs [yesdoc.app](https://yesdoc.app/). The core is licensed under AGPL-3.0-only. The schema and checker use MIT. See [hosting](hosting.md) to run a separate installation.
