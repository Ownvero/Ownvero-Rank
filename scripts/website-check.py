"""Audit two imported HTML fixtures on a disposable, loopback-only Ownvero Rank demo."""
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
origin = urlparse(base)
if (origin.scheme not in ("http", "https") or origin.hostname not in ("localhost", "127.0.0.1", "::1")
        or origin.username or origin.password or origin.path or origin.query or origin.fragment):
    raise SystemExit("Use a disposable local Ownvero Rank server with a loopback origin.")
project = "proj_demo_drainage"
tenant = "tenant_demo"
start = base + "/?tenant=" + tenant + "&project=" + project + "&section=website"
endpoint = base + "/api/projects/" + project + "/audits"
target = "https://harbourline.example/website-qa/" + uuid4().hex[:10]
fixtures = [
    "<main>Page for a technical inspection.</main>",
    "<title>Drainage survey guide for property owners</title><main><h1>Drainage survey</h1>Page for a technical inspection.</main>",
]
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": tenant}
seen, errors = [], []
out = Path(os.getenv("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/screenshots_v3"))
out.mkdir(parents=True, exist_ok=True)


def local_only(route):
    request = route.request
    if request.url.startswith(base + "/") and request.method == "GET":
        route.continue_()
    elif (request.url == endpoint and request.method == "POST"
          and request.headers.get("x-ownvero-rank-tenant") == tenant and len(seen) < len(fixtures)
          and request.post_data_json == {"url": target, "html": fixtures[len(seen)]}):
        seen.append("import")
        route.continue_()
    else:
        errors.append("Unexpected browser request blocked")
        route.abort()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    page.set_default_timeout(10000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", local_only)
    try:
        login = page.request.post(base + "/api/auth/login", data={
            "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026",
        }, headers=headers, max_redirects=0)
        assert login.ok, "Run the loopback owner bootstrap journey first."
        projects = page.request.get(base + "/api/projects", headers=headers, max_redirects=0)
        assert projects.ok and any(p["id"] == project and p["dataOrigin"] == "demo_seed"
                                   for p in projects.json()["projects"]), "Expected a disposable seeded project."

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        page.goto(start, wait_until="networkidle")
        budget = page.get_by_label("Max pages (1–100,000)", exact=True)
        budget.fill("100001")
        expect(button("Queue crawl")).to_be_disabled()
        budget.fill("100000")
        expect(button("Queue crawl")).to_be_enabled()
        expect(button("Run now")).to_be_disabled()
        expect(page.get_by_text("Use the queue for more than 25 pages.", exact=False)).to_be_visible()
        budget.fill("25")
        expect(button("Run now")).to_be_enabled()
        button("Audit pasted HTML").click()
        page.get_by_label("Page URL", exact=True).fill(target)
        for index, html in enumerate(fixtures):
            page.get_by_label("HTML snapshot", exact=True).fill(html)
            with page.expect_response(lambda response: response.url == endpoint and response.request.method == "POST") as event:
                button("Audit HTML snapshot").click()
            assert event.value.status == 201
            record = event.value.json()["audit"]
            assert record["dataOrigin"] == "imported" and record["url"] == target
            drawer = page.get_by_role("dialog", name="Page inspection")
            expect(drawer.get_by_text(target, exact=True)).to_be_visible()
            assert parse_qs(urlparse(page.url).query)["audit"] == [record["id"]]
            if index == 0:
                expect(drawer.get_by_text("Missing H1 heading", exact=True)).to_be_visible()
                button("Check URL again").click()
                expect(page.get_by_label("Page URL", exact=True)).to_have_value(target)
            else:
                expect(drawer.get_by_text("Resolved", exact=True)).to_have_count(2)
                expect(drawer.get_by_text("Unchanged", exact=True).first).to_be_visible()
                page.reload(wait_until="networkidle")
                expect(drawer.get_by_text("Resolved", exact=True)).to_have_count(2)
                page.screenshot(path=str(out / "website-audit-comparison.png"))
                button("Preview SEO changes").click()
                sitemap = drawer.get_by_label("Single URL sitemap")
                assert sitemap.is_editable() is False and "<loc>" + target + "</loc>" in sitemap.input_value()
                assert drawer.get_by_label("Robots.txt addition").input_value() == "Sitemap: https://harbourline.example/sitemap.xml"
                schema = json.loads(drawer.get_by_label("WebPage JSON-LD").input_value())
                assert schema["url"] == target and schema["name"] == "Drainage survey guide for property owners"
                page.screenshot(path=str(out / "website-change-previews.png"))
                button("Close inspection").click()
        page.goto(start, wait_until="networkidle")
        if page.get_by_text("Recent page findings", exact=True).count():
            page.get_by_placeholder("Issue, severity or URL").fill("META_DESCRIPTION_MISSING")
            page.get_by_role("table").get_by_role("button").first.click()
            expect(page.get_by_text("How to verify", exact=True)).to_be_visible()
            page.keyboard.press("Escape")
            expect(button("Close issue")).to_be_hidden()
        page.set_viewport_size({"width": 390, "height": 844})
        page.reload(wait_until="networkidle")
        expect(button("Audit pasted HTML")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert len(seen) == 2 and not errors, errors
        print(json.dumps({"source": "imported", "snapshots": len(seen), "resolved_rules": 2,
                          "deep_link": "passed", "previews": 3, "queue_budget": "passed", "mobile_width": 390, "errors": errors}))
    finally:
        browser.close()
