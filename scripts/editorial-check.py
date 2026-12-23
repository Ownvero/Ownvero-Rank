"""Use only with the disposable, seeded loopback demo created by e2e_browser_check.py."""
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

base = os.environ.get("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
if urlparse(base).hostname not in {"127.0.0.1", "localhost", "::1"}:
    raise SystemExit("Requires a disposable loopback demo.")
out = Path(os.environ.get("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/editorial"))
out.mkdir(parents=True, exist_ok=True)
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": "tenant_demo"}
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None)
    page = browser.new_page(viewport={"width": 1440, "height": 970})
    page.set_default_timeout(30000)
    expect.set_options(timeout=30000)
    page.on("pageerror", lambda err: errors.append(str(err)))
    auth = page.request.post(base + "/api/auth/login", headers=headers, data={
        "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026",
    })
    assert auth.ok, auth.status
    title = "Inspection checklist " + uuid4().hex[:6]
    endpoint = base + "/api/projects/proj_demo_drainage/content"
    result = page.request.post(endpoint, headers=headers, data={
        "title": title, "targetQuery": "inspection checklist", "bodyMarkdown": "First draft.",
    })
    assert result.ok, result.status
    doc = result.json()["document"]
    for version, text in enumerate(["Second draft.", "Ready for review."], 1):
        saved = page.request.patch(endpoint + "/" + doc["id"], headers=headers, data={
            "bodyMarkdown": text, "expectedVersion": version,
        })
        assert saved.ok, saved.status

    def button(name):
        return page.get_by_role("button", name=name, exact=True).first

    def capture(name):
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), name
        page.screenshot(path=str(out / (name + ".png")))

    page.goto(base + "/?tenant=tenant_demo&project=proj_demo_drainage&section=content&focus=" + doc["id"], wait_until="networkidle")
    expect(page.get_by_label("Document title")).to_have_value(title)
    button("Plan dates").click()
    page.get_by_role("button", name="Assigned editor").click()
    page.get_by_role("option", name="QA Owner").click()
    for name, day in [("Review deadline", "2028-02-29"), ("Planned publication", "2028-03-07")]:
        field = page.get_by_label(name, exact=True)
        field.fill(day)
        field.press("Enter")
    with page.expect_response(lambda r: r.url.endswith("/plan")) as plan:
        button("Save plan").click()
    assert plan.value.ok, plan.value.status
    assert plan.value.json()["plan"]["dueOn"] == "2028-02-29"
    page.get_by_text("Editorial calendar", exact=True).click()
    page.reload(wait_until="networkidle")
    expect(page.get_by_role("row").filter(has_text=title).get_by_text("29 Feb 2028", exact=True)).to_be_visible()
    capture("editorial-agenda")
    button("Open " + title).click()
    page.get_by_text("Diff", exact=True).click()
    page.get_by_role("combobox", name="Previous revisions").click()
    page.get_by_role("option", name="v1 · " + title).click()
    expect(page.get_by_text("− First draft.", exact=True)).to_be_visible()
    expect(page.get_by_text("+ Ready for review.", exact=True)).to_be_visible()
    capture("editorial-compare")
    button("Dark").click()
    page.set_viewport_size({"width": 390, "height": 844})
    page.get_by_text("Editorial calendar", exact=True).click()
    expect(page.get_by_role("row").filter(has_text=title).get_by_text("29 Feb 2028", exact=True)).to_be_visible()
    capture("editorial-agenda-phone")
    assert not errors, errors
    browser.close()
    print("PASS assigned editor, planned dates after reload, revision selection and narrow dark agenda")
