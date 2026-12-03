# yesdoc with no disk (Convex and Vercel)

The demo host (`apps/demo`) with nothing kept on the machine it runs on:

- **Convex** keeps everything: versions, the log, sealed PDFs, one-time codes, and the host's lists (documents, proposals, accounts and sign-in links, sends waiting for their sender, notes a reader's assistant left). `convex/schema.ts` is the tables and `convex/store.ts` the functions. `src/convex-store.ts` is the core's `Store` on top of them.
- **Vercel** runs the same app as `apps/demo`, as one function that takes every request. `build.ts` bundles it, with the pages' files read in, into Vercel's Build Output.
- **The seal key** is a secret setting instead of a file.

## Settings

On the Convex deployment: `YESDOC_STORE_KEY` (24 characters or more). Convex functions can be called by anyone who knows the deployment's address, so every function refuses a call without this key.

On Vercel:

| Setting | What it is |
| --- | --- |
| `CONVEX_URL` | The Convex deployment, e.g. `https://happy-otter-123.convex.cloud`. |
| `YESDOC_STORE_KEY` | The same value as on the Convex deployment. |
| `YESDOC_SEAL_PEM` | The seal key and its certificate. Make one with `node --no-warnings apps/cloud/make-seal-key.ts`. |
| `YESDOC_PUBLIC_URL` | Where people reach the install, e.g. `https://yesdoc.dev`. |
| `YESDOC_BUSINESS_KEY` | What the business types to sign in. 12 characters or more. |
| `YESDOC_MAIL_FROM`, `YESDOC_RESEND_API_KEY` | The mailer, as in the main README. |
| `YESDOC_OPEN_SEND=1`, `YESDOC_ACCOUNTS=1`, `YESDOC_CONNECTOR_KEY`, `YESDOC_SEALED_BY`, `YESDOC_TRUST_PROXY=1` | As in the main README. Set `YESDOC_TRUST_PROXY=1` on Vercel. |

## Deploy

```sh
cd apps/cloud
npx convex deploy                         # makes the tables and functions
npx convex env set YESDOC_STORE_KEY ...   # on the production deployment
vercel link                               # once; the project's root directory is apps/cloud
vercel env add ...                        # each setting above, for Production
vercel build --prod && vercel deploy --prebuilt --prod
```

Then add the domain to the Vercel project and point DNS at it.

## What is and isn't checked

`npm test` runs the Convex functions in-process with `convex-test` and holds the store to what the SQLite reference store is held to, then puts a whole document through the signing service on it. That is not a real Convex deployment: the first deploy should send, sign and download one real document before anyone relies on it.

Two limits that come with running as a function:

- Sign-in tries and the "already sending" guard are counted per running copy, not across all of them.
- One Convex document holds at most 1 MiB, so blobs are kept in pieces of 512 KiB.
