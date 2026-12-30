"""Exercise the backup inventory in memory, without a backend or a customer ZIP."""
import io
import json
from pathlib import Path
import runpy
import unittest
import zipfile

inventory = runpy.run_path(str(Path(__file__).with_name("rehearse-convex.py")))["inventory"]


def event(doc, kind, digest, n=2, **fields):
    data = dict(fields, n=n, sealed=digest)
    return {"docId": doc, "kind": kind, "data": json.dumps(data)}


def examine(copies, seals=("partial", "complete", "receipt"), blobs=("partial", "complete", "receipt")):
    stream = io.BytesIO()
    # Table exports need not put an agreement before its delivery history.
    tables = {
        "log": [*copies, event("job", "signature", "partial"),
                event("job", "signed", "complete"), event("job", "step.paid", "receipt")],
        "seals": [{"docId": "job", "sha256": digest, "n": 2} for digest in seals],
        "blobs": [{"sha256": digest, "part": 0, "parts": 1} for digest in blobs],
    }
    with zipfile.ZipFile(stream, "w") as archive:
        for name, rows in tables.items():
            archive.writestr(name + "/documents.jsonl", "\n".join(map(json.dumps, rows)))
    return inventory(stream)


class DeliveryInventory(unittest.TestCase):
    def test_multiple_recipients_and_retries_reference_one_signed_file(self):
        copies = [event("host:copies:job", kind, "complete", slot=slot) for kind, slot in [
            ("accepted", "from"), ("unconfirmed", "s0"), ("retry", "s0"), ("accepted", "s0"), ("handoff", "s1"),
        ]]
        rows, _, _, blobs = examine(copies)
        self.assertEqual(len(rows["log"]), 8)
        self.assertEqual(len(rows["seals"]), 3)
        self.assertEqual(blobs, ["complete", "partial", "receipt"])
        self.assertEqual(examine([])[-1], blobs)

    def test_copies_must_match_the_completed_agreement_and_version(self):
        for doc, n, digest in [("wrong", 2, "complete"), ("job", 1, "complete"),
                               ("job", 2, "partial"), ("job", 2, "receipt"), ("job", 2, "missing")]:
            with self.subTest(doc=doc, n=n, digest=digest), self.assertRaises(ValueError):
                examine([event("host:copies:" + doc, "accepted", digest, n, slot="s0")])

    def test_delivery_does_not_excuse_a_missing_file_or_missing_or_duplicate_seal(self):
        copies = [event("host:copies:job", "accepted", "complete", slot="s0")]
        for missing in ("seals", "blobs"):
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                examine(copies, **{missing: ("partial", "receipt")})
        with self.assertRaises(ValueError):
            examine(copies, seals=("partial", "complete", "complete", "receipt"))
