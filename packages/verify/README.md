# @yesdoc/verify

Checks a sealed PDF without asking the server that sealed it. It runs in the browser with WebCrypto, has no dependencies, and is MIT licensed so any site can embed it.

```ts
import { verifyPdf } from "@yesdoc/verify";

const result = await verifyPdf(new Uint8Array(await file.arrayBuffer()));

result.status; // "intact" | "appended" | "broken" | "unsealed"
result.sha256; // the whole file, for a host's check page to look up
```

For each seal it:

1. reads the `/ByteRange` and checks it starts at byte 0, stays inside the file, and that its gap holds only the seal's hex;
2. hashes the bytes the range covers and compares that with the digest inside the seal;
3. checks the seal's signature over that digest with the certificate the seal carries (RSA);
4. checks that the last seal reaches the end of the file, so nothing was added after it.

| Status | Meaning |
| --- | --- |
| `intact` | The file is byte for byte what the holder of the seal's certificate sealed. |
| `appended` | The seals check out, but bytes were added after the last one. |
| `broken` | A seal is present but fails a check. Each signature's `problems` says why. |
| `unsealed` | No seal was found. |

## What a pass does not say

`intact` means **tamper-evident**, nothing more. Each yesdoc install makes its own certificate, so the checker cannot say who sealed the file. Compare `certificate.sha256` with the certificate the install publishes, or ask the install's check page about `sha256`. The `/M` time is what the sealer wrote, not proof. A timestamp token, when present, is reported but its own signature is not checked here.
