# Recipient requests in chat

## What the reader sees

A received link opens with one `read_agreement` call. An assistant can flag a mismatch if the reader has already mentioned a relevant detail. For example, the reader told ChatGPT about a 42-inch mower and Meridian quoted a 36-inch gate. With no such context, the assistant should simply describe the gate. Keep private reasoning out of the request.

For “Could you quote a 48-inch gate?” the assistant calls `write_out_change` with the link, message and optional line ID. Omit `wanted` for a price inquiry. Include it for an exact proposed edit, which lets the business accept those specific terms. Eligible choices already in the agreement take the preview path.

The request card shows the message, destination, change summary and visibility. The reader can edit, review and press **Approve & send**. ChatGPT may ask for an additional confirmation. A shared request and its reply are visible to everyone with the agreement link. For a private signer request, use **Request a change** on the YesDoc page.

A card sends through the host's `ask_sender` tool. Reuse the original request ID and revision on retry. Re-reading the original link shows the numbered request in `yourPersonAsked`. A reply can arrive before the business revises the agreement. Check the actual revision before describing a price as agreed. The reader opens **Continue to sign** to verify and sign on YesDoc. Keep codes out of chat.

**Check for updates** works on a sent request. While visible the card can also check after 15, 30, 60, 90 and 120 seconds between reads. It stops on a revision, completion, a denied or failed read, teardown or the fifth check. The card waits for a click before expanding the updated agreement.

## Scope

Background notifications are a separate release. Do not promise updates after the chat closes. The reader can ask for a fresh read of the same link at any time. This release has no Convex schema, authentication or scheduled job changes.

## Staging acceptance

1. Refresh the private plugin's MCP scan. Confirm `write_out_change` has optional `wanted` and an agreement resource. Check that `ask_sender` supports the app, `requestId` and `baseRevision`. Verify a bare link never writes notes. Use a fresh conversation and fictional data on separate sender and recipient accounts.
2. Check the price inquiry, an exact edit, a canceled approval and a lost receipt. Verify one shared request after retry. Edit a different revision before approval and confirm the stale draft is refused.
3. Reply in words. Check that the original total stands. Revise the quote and verify the new total, changes, signing handoff and sealed copy on the same link.
4. Keep public release separate from the private rehearsal. Follow [release checks](launch-checks.md) and the platform's current rescan and review requirements.
