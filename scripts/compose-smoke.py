#!/usr/bin/env python3
"""Production-stack smoke journey for an Ownvero Rank Compose installation.

Runs entirely through the nginx web entrypoint, the way a browser would, and
never contacts a real site: the audit uses pasted HTML and the crawl targets a
reserved `.invalid` host, so the worker must claim and settle the job without
any outbound fetch succeeding.

  setup   bootstrap the first owner with the token from the .env file, create a
          project, record evidence, queue a crawl and save credentials to STATE
  verify  sign in with the saved credentials and confirm that the project,
          its evidence and the settled job are still present (after a restart,
          upgrade, restore or rollback)

Usage: compose-smoke.py setup|verify --base http://127.0.0.1:5173 --env .env --state state.json
"""
from __future__ import annotations

import argparse
import json
import secrets
import sys
import time
import urllib.error
import urllib.request

CHECKS: list[dict] = []


def check(name: str, ok: bool, detail: object = None) -> None:
    CHECKS.append({"check": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + (f" · {detail}" if detail is not None else ""), flush=True)


class Client:
    def __init__(self, base: str) -> None:
        self.base = base.rstrip("/")
        self.cookie: str | None = None
        self.tenant: str | None = None

    def call(self, method: str, path: str, body: object = None, *, csrf: bool = True) -> tuple[int, dict, dict]:
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("accept", "application/json")
        if data is not None:
            req.add_header("content-type", "application/json")
        if csrf:
            req.add_header("x-requested-with", "ownvero-rank")
        if self.cookie:
            req.add_header("cookie", self.cookie)
        if self.tenant:
            req.add_header("x-ownvero-rank-tenant", self.tenant)
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                status, headers, raw = res.status, dict(res.headers), res.read()
        except urllib.error.HTTPError as err:
            status, headers, raw = err.code, dict(err.headers), err.read()
        set_cookie = headers.get("Set-Cookie") or headers.get("set-cookie")
        if set_cookie:
            self.cookie = set_cookie.split(";", 1)[0]
        try:
            payload = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            payload = {"raw": raw[:200].decode(errors="replace")}
        return status, payload, headers


def read_env(path: str) -> dict[str, str]:
    out: dict[str, str] = {}
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.rstrip("\n").split("=", 1)
                out[key.strip()] = value
    return out


def wait_for_pages(c: Client, project_id: str, expect_min: int, legacy: bool = False) -> dict:
    deadline = time.time() + 60
    last: dict = {}
    while time.time() < deadline:
        status, body, headers = c.call("GET", f"/api/projects/{project_id}/pages?source=imported")
        last = {"status": status, "freshness": body.get("freshness"), "total": body.get("total")}
        # Releases before V2.1 answer synchronously and carry no freshness field.
        state = "fresh" if legacy and "freshness" not in body else (body.get("freshness") or {}).get("state")
        if status == 200 and state == "fresh" and (body.get("total") or 0) >= expect_min:
            return last
        time.sleep(float(headers.get("Retry-After", "1")))
    return last


def wait_for_job(c: Client, project_id: str, job_id: str) -> dict | None:
    deadline = time.time() + 90
    job = None
    while time.time() < deadline:
        _, body, _ = c.call("GET", f"/api/projects/{project_id}/jobs")
        job = next((j for j in body.get("jobs", []) if j.get("id") == job_id), None)
        if job and job.get("status") in ("succeeded", "failed", "cancelled", "dead"):
            return job
        time.sleep(1)
    return job


def setup(args: argparse.Namespace) -> None:
    env = read_env(args.env)
    c = Client(args.base)
    for path in ("/healthz", "/api/health"):
        req = urllib.request.Request(args.base.rstrip("/") + path)
        with urllib.request.urlopen(req, timeout=10) as res:
            check(f"GET {path}", res.status == 200, res.status)
    status, body, _ = c.call("GET", "/api/auth/status")
    check("setup is open and requires a token", status == 200 and body.get("bootstrapTokenRequired") is True, body)

    email = f"owner-{secrets.token_hex(4)}@ownvero-rank.invalid"
    password = secrets.token_urlsafe(18)
    creds = {"email": email, "name": "Smoke Owner", "password": password, "workspaceName": "Smoke Workspace"}
    status, _, _ = c.call("POST", "/api/auth/bootstrap", {**creds, "bootstrapToken": "wrong-token"})
    check("bootstrap with a wrong token is refused", status == 403, status)
    status, body, _ = c.call("POST", "/api/auth/bootstrap", {**creds, "bootstrapToken": env["OWNVERO_RANK_BOOTSTRAP_TOKEN"]})
    check("first owner bootstrapped", status == 201 and bool(c.cookie), status)
    c.tenant = body["memberships"][0]["tenantId"]
    status, _, _ = c.call("POST", "/api/auth/bootstrap", {**creds, "email": "second@ownvero-rank.invalid", "bootstrapToken": env["OWNVERO_RANK_BOOTSTRAP_TOKEN"]})
    check("a second bootstrap is refused", status in (403, 409), status)

    status, _, _ = c.call("POST", "/api/projects", {"name": "Forged", "primaryDomain": "forged.invalid"}, csrf=False)
    check("cookie-authenticated write without the CSRF header is refused", status == 403, status)
    status, body, _ = c.call("POST", "/api/projects", {"name": "Smoke Project", "primaryDomain": "ownvero-rank-smoke.invalid"})
    check("project created", status == 201, status)
    project_id = body["project"]["id"]

    status, body, _ = c.call("GET", f"/api/projects/{project_id}/pages?source=imported")
    check("empty page inventory answers without blocking", status in (200, 202) and (args.legacy or "freshness" in body), {"status": status, "freshness": body.get("freshness")})

    html = (
        "<!doctype html><html lang=en><head><title>Smoke page</title>"
        "<meta name=description content='Fictional page for the installation smoke test.'>"
        "<link rel=canonical href='https://ownvero-rank-smoke.invalid/'></head>"
        "<body><h1>Smoke page</h1><p>Evidence recorded from pasted HTML.</p></body></html>"
    )
    status, body, _ = c.call("POST", f"/api/projects/{project_id}/audits", {"url": "https://ownvero-rank-smoke.invalid/", "html": html})
    check("pasted-HTML audit recorded", status in (200, 201), status)
    pages = wait_for_pages(c, project_id, 1, args.legacy)
    check("page inventory becomes fresh with the audited page", pages.get("status") == 200 and (pages.get("total") or 0) >= 1, pages)

    status, body, _ = c.call("POST", f"/api/projects/{project_id}/crawls/queue", {"maxPages": 1, "idempotencyKey": "compose-smoke"})
    check("crawl job queued", status in (200, 202), status)
    job_id = body["job"]["id"]
    job = wait_for_job(c, project_id, job_id)
    settled = bool(job) and job.get("status") in ("succeeded", "failed", "dead")
    check("worker claimed and settled the job", settled, job and {k: job.get(k) for k in ("status", "attempts", "lastError")})

    state = {"base": args.base, "email": email, "password": password, "tenantId": c.tenant, "projectId": project_id, "jobId": job_id,
             "jobStatus": job and job.get("status")}
    with open(args.state, "w", encoding="utf-8") as fh:
        json.dump(state, fh, indent=1)


def verify(args: argparse.Namespace) -> None:
    with open(args.state, encoding="utf-8") as fh:
        state = json.load(fh)
    c = Client(args.base)
    status, body, _ = c.call("GET", "/api/auth/status")
    check("setup is closed after bootstrap", status == 200 and body.get("needsBootstrap") is False, body)
    status, body, _ = c.call("POST", "/api/auth/login", {"email": state["email"], "password": state["password"]})
    check("owner signs in", status == 200 and bool(c.cookie), status)
    c.tenant = state["tenantId"]
    status, body, _ = c.call("GET", "/api/projects")
    ids = [p.get("id") for p in body.get("projects", [])]
    check("project survived", state["projectId"] in ids, ids)
    pages = wait_for_pages(c, state["projectId"], 1, args.legacy)
    check("page evidence survived", pages.get("status") == 200 and (pages.get("total") or 0) >= 1, pages)
    _, body, _ = c.call("GET", f"/api/projects/{state['projectId']}/jobs")
    job = next((j for j in body.get("jobs", []) if j.get("id") == state["jobId"]), None)
    check("settled job survived", bool(job) and job.get("status") == state.get("jobStatus"), job and job.get("status"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["setup", "verify"])
    parser.add_argument("--base", default="http://127.0.0.1:5173")
    parser.add_argument("--env", default=".env")
    parser.add_argument("--state", required=True)
    parser.add_argument("--report")
    parser.add_argument("--legacy", action="store_true", help="target a release before V2.1 (no inventory freshness field)")
    args = parser.parse_args()
    try:
        (setup if args.mode == "setup" else verify)(args)
    except Exception as exc:  # report and fail closed
        check("journey completed without an exception", False, repr(exc))
    if args.report:
        with open(args.report, "w", encoding="utf-8") as fh:
            json.dump({"mode": args.mode, "base": args.base, "checks": CHECKS}, fh, indent=1)
    failed = [c for c in CHECKS if not c["ok"]]
    print(f"{len(CHECKS) - len(failed)}/{len(CHECKS)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
