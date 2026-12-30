#!/usr/bin/env python3
"""Redacted, offline high-confidence scan of Git blobs and working-tree text.
Not a substitute for GitHub secret scanning or a maintained scanner.
"""
import re
import subprocess
from pathlib import Path

PATTERNS = {
    "private key": rb"-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----",
    "GitHub token": rb"\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})\b",
    "AWS access key": rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b",
    "Google API key": rb"\bAIza[A-Za-z0-9_-]{35}\b",
    "Stripe secret": rb"\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b",
    "Slack token": rb"\bxox[baprs]-[A-Za-z0-9-]{15,}\b",
    "OpenAI-style token": rb"\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b",
    "credential URL": rb"\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|https)://[^\s:/@]{1,100}:[^\s/@]{3,150}@",
}
# Script patterns contain escaped metacharacters, not test secrets.
SECRET_PATH = re.compile(r"(^|/)(?:\.env(?:\.[^/]+)?|[^/]+\.(?:pem|key|p12|pfx|sqlite3?|db))$", re.I)
MAX_BYTES = 8 * 1024 * 1024

def git(*args):
    return subprocess.check_output(["git", *args])

def matches(data):
    if b"\x00" in data[:4096]:
        return []
    return [name for name, rule in PATTERNS.items() if re.search(rule, data)]

def main():
    objects = {}
    for line in git("rev-list", "--objects", "--all").splitlines():
        sha, _, filename = line.partition(b" ")
        if filename:
            objects[sha] = filename.decode("utf-8", errors="replace")
    checks = subprocess.run(
        ["git", "cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
        input=b"\n".join(objects)+b"\n", capture_output=True, check=True,
    ).stdout.splitlines()
    found = set()
    scanned = skipped = 0
    for row in checks:
        sha, kind, size = row.split()
        if kind != b"blob":
            continue
        path = objects[sha]
        if SECRET_PATH.search(path) and not path.endswith(".env.example"):
            found.add(("sensitive filename", path, sha[:12].decode()))
        if int(size)>MAX_BYTES:
            skipped += 1
            continue
        data = git("cat-file", "blob", sha.decode())
        scanned += 1
        for name in matches(data):
            found.add((name, path, sha[:12].decode()))
    # Include tracked files and nonignored additions in the current working tree.
    for raw in git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split(b"\0"):
        if not raw:
            continue
        path = Path(raw.decode("utf-8", errors="replace"))
        if not path.is_file() or path.is_symlink():
            continue
        name = path.as_posix()
        if SECRET_PATH.search(name) and not name.endswith(".env.example"):
            found.add(("sensitive filename", name, "working tree"))
        if path.stat().st_size <= MAX_BYTES:
            for rule in matches(path.read_bytes()):
                found.add((rule, name, "working tree"))
    for rule, path, location in sorted(found):
        print(f"{rule}: {path} ({location}; value redacted)")
    print(f"Scanned {scanned} reachable Git blobs; {skipped} over size limit; {len(found)} candidate matches.")
    return bool(found)

if __name__ == "__main__":
    raise SystemExit(main())
