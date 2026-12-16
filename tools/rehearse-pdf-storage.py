#!/usr/bin/env python3
"""Create and restore a mixed-storage archive with fictional data on loopback."""
import argparse
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

drill = Path(__file__).resolve().with_name("rehearse-convex.py")
helpers = runpy.run_path(str(drill))
seed = """
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { fileSealKey, SigningService } from "@yesdoc/core";
import { sampleForSelf } from "@yesdoc/demo/src/home-examples.ts";
import { ConvexStore } from "./apps/cloud/src/convex-store.ts";
const client = new ConvexHttpClient(process.env.CONVEX_URL, {logger:false});
const store = pdfStorage => new ConvexStore(client, process.env.YESDOC_STORE_KEY, {pdfStorage});
const host = store(true);
const at = new Date().toISOString();
let code;
const service = new SigningService({
  store:host,sealKey:fileSealKey({dir:process.env.HOME}),
  sender:{send: async msg=>{code=msg.code;}},
});
const {docId}=await service.create(sampleForSelf("fence", at.slice(0,10)));
await host.docIndex().add(docId,at,"office");
const v=await service.freeze(docId, 1, { group:{Scope:"plus"}, on:{extra:true}, ack:{"ack-terms":true}});
const {challengeId}=await service.requestCode(docId,v.n);
const signed=await service.sign(docId,{challengeId,code,typedName:"Erin McLeod",mark:[[[8,8],[172,164],[600,44]]],agree:true});
const deposit=await service.payStep(docId,"deposit",{method:"e-transfer"});
const older=await store(false).putBlob(Buffer.from("%PDF-1.7 prior fixture"));
const upload=Buffer.concat([Buffer.from("%PDF-1.7"),randomBytes(1300000)]);
const hash=await host.putBlob(upload);
const rollback=store(false);
assert.deepEqual(Buffer.from(await rollback.getBlob(hash)),upload);
assert.equal(Buffer.from(await host.getBlob(older)).toString(),"%PDF-1.7 prior fixture");
const final=await rollback.getBlob(signed.sealed), receipt=await rollback.getBlob(deposit.sealed);
assert.equal((await service.check(final)).seal,"intact");
assert.equal((await service.check(receipt)).seal,"intact");
assert.ok((await rollback.usage()).totals.fileBytes>=upload.length+final.length+receipt.length);
"""
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--backend", required=True, type=Path)
args = parser.parse_args()
if not args.backend.is_absolute() or not os.access(args.backend, os.X_OK):
    parser.error("Supply an absolute path to a trusted convex-local-backend executable.")
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix="yesdoc-storage-") as directory:
    tmp = Path(directory)
    archive = tmp / "mixed.zip"
    with helpers["deployment"](tmp, args.backend) as (cli, env):
        cli("dev", "--once", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable")
        cli("env", "set", "YESDOC_STORE_KEY", data=env["YESDOC_STORE_KEY"].encode())
        subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", seed],
                       cwd=helpers["ROOT"], env=env, timeout=120, check=True)
        cli("export", "--include-file-storage", "--path", archive)
    if not helpers["inventory"](archive)[1]:
        raise SystemExit("No file content exported.")
    subprocess.run([sys.executable, "-B", drill, archive, "--backend", args.backend], check=True)
