# Hosting the demo host

`apps/demo` is one Node process with one folder of state (`YESDOC_HOME`: the seal key and `yesdoc.sqlite`). Any host that gives it a disk that persists will do. The repo carries a `Dockerfile` and a `fly.toml` for Fly, which is where Dayshift Studio runs its other services that need a disk.

Nothing is deployed yet. These are the steps when it is time:

```sh
fly apps create dayshift-yesdoc
fly secrets set YESDOC_BUSINESS_KEY=... YESDOC_RESEND_API_KEY=...
fly deploy                       # makes the yesdoc_data disk on the first run
fly certs add sign.dayshift.studio
```

Then point `sign.dayshift.studio` at the app in DNS (a CNAME to `dayshift-yesdoc.fly.dev`), and check that Resend may send from the address in `YESDOC_MAIL_FROM`.

- **One machine only.** The database is a file on one disk. Don't scale the app past one machine.
- **Back up the disk.** Losing it loses the seal key, the log and every sealed PDF the host kept. `fly.toml` keeps 14 days of snapshots.
- **No mailer, no start.** Without `YESDOC_RESEND_API_KEY` (or SMTP settings) the server refuses to start, unless demo mode is on. Never turn demo mode on for a real install.
- **Before the first real document,** open one sealed sample in Adobe Reader (rule 4 in `plan.md`), and look at the PDF preview on the sign step in a real browser and on a phone.
