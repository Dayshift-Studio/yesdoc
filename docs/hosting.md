# Hosting the demo host

See the [pilot release checks](launch-checks.md) for recovery checks, delivery alerts and the operator report.

Dayshift Studio runs [yesdoc.app](https://yesdoc.app/) on [Convex and Vercel](../apps/cloud/README.md). The following instructions cover a separate installation on **one machine with a persistent disk**.

`apps/demo` is one Node process with one folder of state (`YESDOC_HOME`: the seal key and `yesdoc.sqlite`). Any host that gives it a disk that persists will do. The repo carries a `Dockerfile` and a `fly.toml` for Fly, which is where Dayshift Studio runs its other services that need a disk.

For a separate Fly installation, copy `fly.toml`, choose your own app name and set `YESDOC_PUBLIC_URL`, `YESDOC_SEALED_BY` and `YESDOC_MAIL_FROM` for that installation. With the app name in your copy of `fly.toml`, run:

```sh
fly apps create <your-app-name>
fly secrets set YESDOC_BUSINESS_KEY=... YESDOC_RESEND_API_KEY=...
fly deploy                       # makes the yesdoc_data disk on the first run
fly certs add <your-signing-domain>
```

Point your signing domain at the app using the DNS records Fly supplies, and verify your sending domain with your mail provider.

- **Public links.** The install uses `YESDOC_PUBLIC_URL` for signer links and the PDF check page. The schema retains its canonical identifier at `https://yesdoc.dev/schema/v1.json`. With `YESDOC_OPEN_SEND=1`, the homepage offers a sample and assistants can start a send without an account.
- **One machine only.** The database is a file on one disk. Don't scale the app past one machine.
- **Back up the disk.** Losing it loses the seal key, the log and every sealed PDF the host kept. `fly.toml` keeps 14 days of snapshots.
- **No mailer, no start.** Without `YESDOC_RESEND_API_KEY` (or SMTP settings) the server refuses to start, unless demo mode is on. Never turn demo mode on for a real install.
- **Hear about bounces.** In Resend, add a webhook to `https://<your-domain>/api/resend/webhook` for `email.bounced`, `email.failed` and `email.suppressed`, and set its signing secret as `RESEND_WEBHOOK_SECRET`. The sender is then told when a signing email comes back. Without it a mistyped address goes unnoticed. This works on the hosted (Vercel) build.
- **Before the first real document,** open one sealed sample in Adobe Reader (rule 4 in `plan.md`), and look at the PDF preview on the sign step in a real browser and on a phone.
