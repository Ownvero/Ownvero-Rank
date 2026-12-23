"""Run on an isolated loopback demo after e2e_browser_check.py, with no keys or worker."""
import csv
import io
import json
import os
import re
import uuid
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import expect, sync_playwright

base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
if urlparse(base).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("This journey mutates a disposable local demo only.")
out = Path(os.environ.get("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/screenshots_v3"))
out.mkdir(parents=True, exist_ok=True)
suffix = uuid.uuid4().hex[:8]
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": "tenant_demo"}
errors, checks = [], []


def passed(name):
    checks.append(name)
    print("PASS", name, flush=True)


def download_rows(button):
    with page.expect_download() as event:
        button.click()
    path = event.value.path()
    return list(csv.reader(io.StringIO(path.read_text(encoding="utf-8-sig"))))


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "7000")))
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    nav = page.get_by_role("navigation", name="Side navigation")

    def go(name):
        nav.get_by_text(name, exact=True).click()

    def button(name):
        return page.get_by_role("button", name=name, exact=True).first

    def visible(text):
        page.get_by_text(text, exact=False).first.wait_for()

    def capture(name):
        page.screenshot(path=str(out / (name+".png")))

    try:
        response = page.request.post(base+"/api/auth/login", data={
            "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026"
        }, headers=headers)
        assert response.ok, response.status
        page.goto(base+"/?tenant=tenant_demo&project=proj_demo_drainage&section=overview", wait_until="networkidle")
        visible("AI citation rate")
        button("Compare projects").click()
        visible("Project portfolio")
        capture("13_portfolio")
        page.go_back()
        visible("AI citation rate")
        assert "panel=" not in page.url
        button("Inspect").click()
        visible("Suggested action")
        assert "opportunity=" in page.url
        page.keyboard.press("Escape")
        expect(button("Close priority")).to_be_hidden()
        passed("portfolio, Back and priority drawer")
        page.keyboard.press("Control+k")
        page.get_by_text("Go to", exact=True).first.wait_for()
        page.keyboard.insert_text("Research")
        expect(page.get_by_text("Go to", exact=True)).to_have_count(1)
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Enter")
        field = page.get_by_placeholder("Term, topic or URL")
        field.fill("cctv")
        keyword = page.get_by_role("link", name=re.compile("cctv", re.I)).first
        keyword.wait_for()
        passed("command palette and filter")
        button("Columns").click()
        page.get_by_role("checkbox", name="CPC").click()
        button("Done").click()
        view = "Inspection " + suffix
        button("Save view").click()
        page.get_by_label("View name").fill(view)
        button("Save").click()
        nav.get_by_text(view, exact=True).wait_for()
        go("Overview")
        visible("AI citation rate")
        go(view)
        page.reload(wait_until="networkidle")
        expect(field).to_have_value("cctv")
        assert "columns" in parse_qs(urlparse(page.url).query)
        keyword.click()
        button("Review SERP").wait_for()
        capture("14_keyword")
        page.keyboard.press("Escape")
        expect(button("Review SERP")).to_be_hidden()
        passed("saved columns and keyword evidence survive navigation")
        page.get_by_role("checkbox", name=re.compile("cctv", re.I)).first.click()
        subset = download_rows(button("Export selection"))
        full = download_rows(button("Export CSV"))
        assert len(subset) == 2 and "cctv" in str(subset[1]).lower() and subset[1] in full[1:]
        assert all("cctv" in str(row).lower() for row in full[1:])
        page.get_by_placeholder("New topic cluster").fill("Inspection")
        button("Move to cluster").click()
        visible("Moved 1 to Inspection.")
        passed("selected and filtered CSV contents and cluster update")
        go("Website")
        page.get_by_label("Seed URL").fill("https://harbourline.example/qa-" + suffix)
        button("Queue crawl").click()
        button("Cancel crawl").click()
        button("Confirm cancellation").click()
        visible("Crawl cancelled.")
        passed("queue and cancel before worker execution")
        page.get_by_text("Page audits & Lighthouse", exact=True).click()
        page.get_by_role("button", name=re.compile(r"^Inspect \(")).first.click()
        button("Close inspection").click()
        passed("audit inspection")
        response = page.request.post(base+"/api/projects/proj_demo_drainage/visibility/probe",
            data={"query": "best drain survey", "engine": "perplexity"}, headers=headers)
        assert response.status == 409 and response.json()["code"] == "PROVIDER_UNAVAILABLE"
        passed("missing provider rejected by authenticated API")
        go("Content")
        button("New draft").click()
        title = "Pipe inspection " + suffix
        page.get_by_label("Document title").fill(title)
        page.get_by_label("Target query").fill("pipe inspection")
        body = page.get_by_label("Structured content body (Markdown)")
        body.fill("Inspect the pipe.")
        page.once("dialog", lambda dialog: dialog.dismiss())
        go("Overview")
        expect(body).to_have_value("Inspect the pipe.")
        button("Create v1 draft").click()
        visible("Created v1.")
        body.fill("Inspect the pipe carefully.")
        visible("Saved v2.")
        page.get_by_text("Diff", exact=True).click()
        capture("15_revisions")
        page.once("dialog", lambda dialog: dialog.accept())
        button("Restore v1 as new draft").click()
        visible("Saved v3 from v1.")
        expect(body).to_have_value("Inspect the pipe.")
        passed("navigation guard, autosave, diff and non-destructive restore")
        page.get_by_label("Verified source evidence").fill("Survey checklist specifies a pipe inspection.")
        button("Save & submit version-bound approval").click()
        visible("Saved v4 and requested approval")
        page.get_by_role("button", name=re.compile("^Notifications")).first.click()
        button("Review approval").click()
        item = page.locator("#astryx-app-shell-main").get_by_text('Publish "' + title + '" (v4)', exact=True)
        item.wait_for()
        card = item.locator('xpath=ancestor::*[.//button[normalize-space(.)="Approve"]][1]')
        with page.expect_response(lambda r: r.url.endswith("/decide")) as decision:
            card.get_by_role("button", name="Approve", exact=True).click()
        result = decision.value.json()
        assert decision.value.ok and result["publishResult"]["published"] is False
        assert result["approval"]["contentVersion"] == 4
        repeat = page.request.post(decision.value.url, data={"decision":"approved"}, headers=headers)
        assert repeat.status == 409
        passed("notifications, local v4 approval, no outbound publication and replay rejected")
        go("Reports")
        button("Schedule weekly report").click()
        visible("Scheduled a weekly HTML report")
        go("Automation")
        page.get_by_text(re.compile(r"^Schedules \(")).first.click()
        visible("Every 168h")
        row = page.get_by_text("report generate", exact=True).first.locator('xpath=ancestor::*[.//button[normalize-space(.)="Pause"] or .//button[normalize-space(.)="Resume"]][1]')
        row.get_by_role("button", name="Pause").click()
        row.get_by_role("button", name="Resume").wait_for()
        page.once("dialog", lambda dialog: dialog.accept())
        row.get_by_role("button", name="Delete").click()
        expect(row).to_have_count(0)
        passed("create weekly HTML schedule, pause and confirm removal")
        page.get_by_text(re.compile(r"^Approvals \(")).first.click()
        item.wait_for()
        nav.get_by_role("button", name="Dark", exact=True).click()
        page.set_viewport_size({"width":390, "height":844})
        page.reload(wait_until="networkidle")
        item.wait_for()
        assert page.evaluate("localStorage.getItem('ownvero-rank.appearance')") == "dark"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        passed("mobile approval history and dark preference after reload")
        print(json.dumps({"checks":len(checks), "errors":errors}))
        assert not errors, errors
    except Exception:
        capture("v2_failure")
        print(page.locator("body").inner_text()[-1100:], flush=True)
        raise
    finally:
        browser.close()
