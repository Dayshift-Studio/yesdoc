#!/usr/bin/env python3
"""Rehearse a supplied Convex ZIP against an ephemeral loopback deployment.

Run with Python 3.9+, installed workspace dependencies and a trusted absolute
--backend path to convex-local-backend. Never point at a configured deployment.
The source ZIP is read-only and remains the operator's responsibility.
"""

import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import zipfile
from contextlib import contextmanager

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"

# Keep the register out of the document index. A whole missing register would
# still have a valid empty chain, so compare its counts to the input too.
CHECK_STORE = """
import { ConvexHttpClient } from "convex/browser";
import { checkLog } from "@yesdoc/core";
import { ConvexStore } from "./apps/cloud/src/convex-store.ts";
import { readFileSync } from "node:fs";
const store = new ConvexStore(new ConvexHttpClient(process.env.CONVEX_URL,
    { logger: false }), process.env.YESDOC_STORE_KEY);
// ConvexStore checks SHA-256 on reassembly, including multi-piece attachments.
for (const hash of JSON.parse(readFileSync(0, "utf8"))) {
    if (!(await store.getBlob(hash))) process.exit(2);
}
const lines = await store.readLog("host:pilot:founding-v1");
if (!checkLog(lines).ok) process.exit(2);
const seen = new Set();
let pilot = 0, waitlist = 0;
for (const line of lines) {
    const {account} = line.data;
    if (seen.has(account) || !(await store.accounts().get(account))) process.exit(2);
    seen.add(account);
    if (line.kind === "pilot.requested") pilot++;
    else if (line.kind === "pilot.waitlisted") waitlist++;
    else process.exit(2);
}
console.log(JSON.stringify({pilot, waitlist}));
"""


def inventory(path, original_tables=None):
    """Compare every table as a multiset, including metadata and blob pieces."""
    rows, files = {}, {}
    pilot = {"pilot": 0, "waitlist": 0}
    blobs, events, seals = {}, [], []
    with zipfile.ZipFile(path) as archive:
        if len(set(archive.namelist())) != len(archive.namelist()):
            raise ValueError()
        for name in archive.namelist():
            if name.endswith("/documents.jsonl"):
                table = name.rsplit("/", 1)[0]
                digests = []
                with archive.open(name) as stream:
                    for line in stream:
                        row = json.loads(line)
                        # A newer schema adds empty tables to the system catalog.
                        # Keep every original mapping and compare every data row.
                        if (table == "_tables" and original_tables is not None
                                and row["name"] not in original_tables
                                and row["name"] in ("sealTerms", "sealReservations", "usageDays", "hostPayReminders")):
                            continue
                        normalized = json.dumps(row, sort_keys=True, separators=(",", ":"))
                        digests.append(hashlib.sha256(normalized.encode()).digest())
                        if table == "log" and row["docId"] == "host:pilot:founding-v1":
                            slot = {"pilot.requested": "pilot", "pilot.waitlisted": "waitlist"}
                            pilot[slot[row["kind"]]] += 1
                        elif table == "log":
                            sealed = json.loads(row["data"]).get("sealed")
                            if sealed is not None:
                                events.append((row["docId"], sealed))
                        elif table == "seals":
                            seals.append((row["docId"], row["sha256"]))
                        elif table == "blobs":
                            blobs.setdefault(row["sha256"], []).append((row["part"], row["parts"]))
                rows[table] = sorted(digests)
            elif name.startswith("_storage/") and not name.endswith(("/", "/generated_schema.jsonl")):
                digest = hashlib.sha256()
                with archive.open(name) as stream:
                    for block in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(block)
                files[name] = digest.digest()
    if not rows or len(rows.get("_storage", [])) != len(files):
        raise ValueError()
    # Each sealed event writes one seal index row in the same transaction.
    if sorted(events) != sorted(seals) or any(sha not in blobs for _, sha in seals):
        raise ValueError()
    for pieces in blobs.values():
        if sorted(pieces) != [(i, len(pieces)) for i in range(len(pieces))]:
            raise ValueError()
    return rows, files, pilot, sorted(blobs)


def run(args, cwd, env, data=None):
    # CLI exceptions can contain links, secrets, or an offending database row.
    return subprocess.run(args, cwd=cwd, env=env, input=data or b"", capture_output=True,
                          timeout=600, check=True).stdout


def ready(port, instance):
    connection = http.client.HTTPConnection(HOST, port, timeout=1)
    try:
        connection.request("GET", "/instance_name")
        response = connection.getresponse()
        return response.status == 200 and response.read() == instance.encode()
    except OSError:
        return False
    finally:
        connection.close()


@contextmanager
def deployment(tmp, backend):
    cloud = tmp / "apps/cloud"
    # Stage the backend together with its shared TypeScript sources. A list
    # of individual imports silently gets out of date as the store evolves.
    # Never copy a configured deployment, credentials or local environment.
    for source in ("cloud/convex", "demo/src"):
        target = tmp / "apps" / source
        target.mkdir(parents=True, exist_ok=True)
        for path in (ROOT / "apps" / source).glob("*.ts"):
            if path.is_file() and not path.is_symlink():
                shutil.copyfile(path, target / path.name)
    shutil.copyfile(ROOT / "apps/cloud/package.json", cloud / "package.json")
    (tmp / "node_modules").symlink_to(ROOT / "node_modules", target_is_directory=True)
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp), "TMPDIR": str(tmp), "CI": "1"}
    instance = "rehearsal-" + secrets.token_hex(8)
    identity = ["--instance-name", instance, "--instance-secret", secrets.token_hex(32)]
    admin = run([backend, "keygen", "admin-key", *identity], tmp, env).decode().strip()
    with socket.socket() as api, socket.socket() as site:
        api.bind((HOST, 0))
        site.bind((HOST, 0))
        port, proxy = api.getsockname()[1], site.getsockname()[1]
    local = f"http://{HOST}:{port}"
    command = [backend, "--interface", HOST, "--port", str(port), "--site-proxy-port",
               str(proxy), "--disable-beacon", "--control-plane-url", local, *identity,
               "--local-storage", str(tmp / "files"), str(tmp / "db.sqlite3")]
    # The backend also starts a Node worker. Give this rehearsal its own
    # process group so shutdown cannot leave a worker behind or stop a
    # second local deployment running in the same terminal.
    private_group = os.name == "posix"
    process = subprocess.Popen(command, cwd=tmp, env=env, stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               start_new_session=private_group)

    def stop(force=False):
        if private_group:
            try:
                os.killpg(process.pid, signal.SIGKILL if force else signal.SIGTERM)
            except ProcessLookupError:
                pass  # The server and its workers have already exited.
        elif force:
            process.kill()
        else:
            process.terminate()

    try:
        deadline = time.monotonic() + 30
        while not ready(port, instance):
            if process.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError()
            time.sleep(0.1)
        cli_env = dict(env, CONVEX_SELF_HOSTED_URL=local, CONVEX_SELF_HOSTED_ADMIN_KEY=admin,
                       CONVEX_PROVISION_HOST=local)

        def cli(*args, data=None):
            if process.poll() is not None or not ready(port, instance):
                raise RuntimeError()
            run([ROOT / "node_modules/.bin/convex", *args], cloud, cli_env, data)

        yield cli, dict(env, CONVEX_URL=local, YESDOC_STORE_KEY=secrets.token_hex(32))
    finally:
        stop()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            stop(force=True)
            process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--backend", required=True, type=Path)
    args = parser.parse_args()
    if not args.backend.is_absolute() or not os.access(args.backend, os.X_OK):
        parser.error("Use an absolute path to a trusted convex-local-backend executable.")
    os.umask(0o077)
    started = time.monotonic()
    stage = "reading the backup and matching seal references and blob parts"
    try:
        snapshot = args.snapshot.resolve(strict=True)
        rows, files, counts, blobs = inventory(snapshot)
        stage = "starting the isolated backend"
        with tempfile.TemporaryDirectory(prefix="yesdoc-restore-") as directory:
            tmp = Path(directory)
            with deployment(tmp, args.backend) as (cli, env):
                # Let the snapshot establish its original table numbers first.
                # Otherwise new tables in a later schema can take older IDs.
                stage = "importing into the new empty database"
                cli("import", "--format", "zip", snapshot)
                stage = "installing the local schema"
                cli("dev", "--once", "--typecheck", "disable", "--codegen", "disable",
                    "--tail-logs", "disable")
                stage = "setting the disposable store key"
                cli("env", "set", "YESDOC_STORE_KEY", data=env["YESDOC_STORE_KEY"].encode())
                stage = "exporting the restored deployment"
                restored = tmp / "restored.zip"
                cli("export", "--include-file-storage", "--path", restored)
                stage = "comparing all rows, blobs and stored files"
                actual, attachments, _, _ = inventory(restored, rows)
                if files != attachments or any(rows.get(t, []) != actual.get(t, [])
                                                for t in rows.keys() | actual.keys()):
                    raise ValueError()
                stage = "verifying all blob hashes, the pilot chain and account links"
                node = ["node", "--no-warnings"]
                checked = run([*node, "--input-type=module", "-e", CHECK_STORE], ROOT, env,
                              json.dumps(blobs).encode())
                if json.loads(checked) != counts:
                    raise ValueError()
                print(json.dumps({"matchedTables": len(rows), "matchedRows": sum(map(len, rows.values())),
                                  "storageFiles": len(files), "blobParts": len(rows.get("blobs", [])),
                                  "verifiedBlobs": len(blobs),
                                  "indexed": len(rows.get("hostDocs", [])),
                                  "sealRows": len(rows.get("seals", [])), **counts}), flush=True)
                stage = ("checking indexed agreements and signed PDFs" if rows.get("seals")
                         else "checking signed PDFs (no seal rows in backup)")
                report = json.loads(run([*node, "apps/cloud/report.ts", "--cloud",
                                         "--verify-restore"], ROOT, env))
                stage = "reconciling indexed agreement and seal counts"
                if (report["activity"]["indexed"] != len(rows.get("hostDocs", []))
                        or not report["audit"]["sealed"]
                        or report["audit"]["sealed"] != len(rows.get("seals", []))):
                    raise ValueError()
                stage = "cleaning up the local restore"
        print(json.dumps({"verified": True, **report["audit"], "seconds": round(time.monotonic() - started, 1)}))
        return 0
    except (Exception, KeyboardInterrupt):
        print(f"Restore rehearsal failed while {stage}. Private details suppressed.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    sys.exit(main())
