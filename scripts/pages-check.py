"""Inspect Harbourline and start one local demo review. Reruns reuse the active review.

After owner bootstrap, run with Playwright Python and installed Google Chrome.
OWNVERO_RANK_WEB_URL, OWNVERO_RANK_SCREENSHOT_DIR and CHROME_PATH override the defaults.
"""
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright


base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
origin = urlparse(base)
if (origin.scheme not in ("http", "https") or origin.hostname not in ("localhost", "127.0.0.1", "::1")
        or origin.username or origin.password or origin.path or origin.query or origin.fragment):
    raise SystemExit("Use a disposable local Ownvero Rank server with a loopback origin.")
out = Path(os.getenv("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/pages-journey"))
out.mkdir(parents=True, exist_ok=True)
tenant, project = "tenant_demo", "proj_demo_drainage"
path = "/services/no-dig-drain-relining"
target = "https://harbourline.example" + path
key = hashlib.sha256(target.encode()).hexdigest()
scope = "?source=demo_seed&range=30d"
start = f"{base}/?tenant={tenant}&project={project}&section=pages&source=demo_seed&range=30d"
api = f"{base}/api/projects/{project}"
detail = api + "/pages/" + key
review = detail + "/review" + scope
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": tenant}
expected = {"url": target, "terms": 2, "citations": 2, "revenue": 185000,
            "conversions": 1, "readiness": 89, "bestRank": 2, "issues": 0}
errors, writes = [], []


def local_only(route):
    request = route.request
    if request.method == "GET" and request.url.startswith(base + "/"):
        route.continue_()
    elif (request.method == "POST" and request.url == review and not writes
          and request.headers.get("x-ownvero-rank-tenant") == tenant and not request.post_data):
        writes.append("review")
        route.continue_()
    else:
        errors.append("Blocked unexpected request")
        route.abort()


def capture(name):
    page.evaluate("document.fonts.ready")
    page.screenshot(path=str(out / (name + ".png")), animations="disabled")
    assert page.evaluate("""() => {
        const main = document.querySelector('#astryx-app-shell-main');
        const dialog = document.querySelector('[role=dialog]');
        return document.documentElement.scrollWidth <= innerWidth &&
          main.scrollWidth <= main.clientWidth + 1 && (!dialog ||
            (dialog.scrollWidth <= dialog.clientWidth + 1 && dialog.getBoundingClientRect().right <= innerWidth + 1));
    }"""), "Horizontal overflow on " + name


def tab_to(control):
    expect(control).to_be_visible()
    for _ in range(15):
        if control.evaluate("el => document.activeElement === el"):
            return
        page.keyboard.press("Tab")
    expect(control).to_be_focused()


def get_json(url):
    response = page.request.get(url, headers=headers, max_redirects=0)
    assert response.ok, response.status
    return response.json()


def verify_review(task):
    page.wait_for_url(lambda url: parse_qs(urlparse(url).query).get("opportunity") == [task])
    assert parse_qs(urlparse(page.url).query)["section"] == ["opportunities"]
    records = get_json(api + "/overview?view=workspace")["opportunities"]
    active = [row for row in records if row.get("targetUrl") == target
              and row["status"] in ("in_progress", "open", "approved", "awaiting_approval")
              and any(ref["type"] == "page_review" and ref["ref"] == "demo_seed"
                      for ref in row.get("evidenceRefs") or [])]
    assert len(active) == 1
    item = active[0]
    assert item["id"] == task and item["status"] == "in_progress"
    assert any(ref["type"] == "assignment" and ref["ref"] for ref in item["evidenceRefs"])
    snapshot, = [ref for ref in item["evidenceRefs"] if ref["type"] == "page_review"]
    assert snapshot["ref"] == "demo_seed"
    saved = json.loads(snapshot["detail"])
    assert saved["range"] == "30d" and expected.items() <= saved["page"].items()
    expect(priority.get_by_text(item["title"], exact=True).first).to_be_visible()
    expect(priority.get_by_text(re.compile("^in progress$", re.I)).first).to_be_visible()
    expect(priority.get_by_text("Page review evidence", exact=True)).to_be_visible()
    for label, value in [("Readiness", "89"), ("Citing answers", "2"), ("Conversions", "1"), ("Value", "£1,850")]:
        comparison = priority.get_by_role("row").filter(has=page.get_by_text(label, exact=True))
        expect(comparison.get_by_text(value, exact=True)).to_have_count(2)


with sync_playwright() as playwright:
    chrome_path = os.getenv("CHROME_PATH")
    browser = playwright.chromium.launch(**({"executable_path": chrome_path} if chrome_path else {"channel": "chrome"}))
    page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block", reduced_motion="reduce")
    page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "10000")))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", local_only)
    try:
        login = page.request.post(base + "/api/auth/login", headers=headers, max_redirects=0, data={
            "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026",
        })
        assert login.ok, "Run the local QA owner bootstrap journey first."
        assert any(p["id"] == project and p["dataOrigin"] == "demo_seed"
                   for p in get_json(base + "/api/projects")["projects"]), "Expected a seeded demo."

        page.goto(start, wait_until="networkidle")
        link = page.get_by_role("link", name=path, exact=True)
        drawer = page.get_by_role("dialog", name="Page evidence")
        priority = page.get_by_role("dialog", name="Priority details")
        reopen = drawer.get_by_role("button", name="Open active review")
        row = page.get_by_role("row").filter(has=link)
        expect(row).to_contain_text("£1,850")
        expect(row).to_contain_text("89/100")
        capture("pages-desktop")
        page.get_by_role("button", name="Cited in AI", exact=True).click()
        search = page.get_by_label("Find pages", exact=True)
        search.fill("no-dig")
        expect(page.get_by_role("table").get_by_role("link")).to_have_count(1)
        tab_to(link)
        with page.expect_response(detail + scope) as event:
            page.keyboard.press("Enter")
        data = event.value.json()
        assert expected.items() <= data["page"].items()
        assert len(data["answers"]) == len(data["terms"]) == 2 and len(data["events"]) == 1
        filters = parse_qs(urlparse(page.url).query)
        assert filters["pageKey"] == [key] and filters["q"] == ["no-dig"] and filters["segment"] == ["cited"]
        expect(drawer.get_by_text(target, exact=True)).to_be_visible()
        expect(drawer.get_by_text("2", exact=True)).to_have_count(2)
        expect(drawer.get_by_text("£1,850", exact=True)).to_be_visible()
        expect(drawer.get_by_text("HTTP 200 · Readiness 89/100")).to_be_visible()
        for term in data["terms"]:
            expect(drawer.get_by_role("button", name=term["term"], exact=True)).to_be_visible()
        assert {a["engine"] for a in data["answers"]} == {"chatgpt", "gemini"}
        expect(drawer.get_by_text("best no-dig drain repair company in Bristol", exact=True)).to_have_count(2)
        for answer in data["answers"]:
            expect(drawer.get_by_role("button", name=re.compile("^" + answer["engine"] + " · "))).to_be_visible()
        task = data["page"]["task"]
        capture("page-evidence-active" if task else "page-evidence-desktop")
        if task:
            tab_to(reopen)
            page.keyboard.press("Enter")
        else:
            tab_to(drawer.get_by_role("button", name="Start my review"))
            with page.expect_response(review) as creation:
                page.keyboard.press("Enter")
            assert creation.value.status == 201 and creation.value.json()["created"]
            task = creation.value.json()["id"]
        print(json.dumps({"review": task, "created": bool(writes)}), flush=True)
        verify_review(task)
        capture("page-review-desktop")
        page.reload(wait_until="networkidle")
        verify_review(task)

        priority.get_by_role("link", name="Reopen in Pages").click()
        expect(reopen).to_be_visible()
        filters = parse_qs(urlparse(page.url).query)
        assert filters["pageKey"] == [key] and filters["source"] == ["demo_seed"] and filters["range"] == ["30d"]
        page.reload(wait_until="networkidle")
        expect(reopen).to_be_visible()
        assert get_json(detail + scope)["page"]["task"] == task
        page.keyboard.press("Escape")
        expect(drawer).to_be_hidden()
        expect(row).to_contain_text("In review")
        assert "pageKey" not in parse_qs(urlparse(page.url).query)

        for width, height in [(768, 1024), (390, 844)]:
            page.set_viewport_size({"width": width, "height": height})
            expect(link).to_be_visible()
            expect(page.get_by_role("columnheader", name="Terms")).to_be_hidden()
            capture(f"pages-{width}")
            link.click()
            expect(reopen).to_be_visible()
            capture(f"page-evidence-{width}")
            if width == 768:
                page.keyboard.press("Escape")
                expect(drawer).to_be_hidden()
        reopen.click()
        verify_review(task)
        capture("page-review-390")
        assert len(writes) == (0 if data["page"]["task"] else 1) and not errors, errors
        print(json.dumps({"browser": browser.version, "viewports": [1440, 768, 390], "review": "in_progress",
                          "reload": "passed", "keyboard": "passed", "errors": errors, **expected}))
    finally:
        browser.close()
