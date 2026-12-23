"""Read-only browser journey against a disposable demo bootstrapped by e2e_browser_check.py."""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
if urlparse(base).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("Use an isolated local demo without provider credentials.")
out = Path(os.getenv("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/visibility"))
out.mkdir(parents=True, exist_ok=True)
url = base + "/?tenant=tenant_demo&project=proj_demo_drainage&section=visibility&range=all&source=demo_seed"

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "15000")))
    expect.set_options(timeout=12000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)

    def block_probe(route):
        errors.append("Unexpected probe submission")
        route.abort()

    # Even a configured provider or a regression in the form cannot trigger a probe here.
    page.route("**/visibility/probe**", block_probe)

    def button(label):
        return page.get_by_role("button", name=label, exact=True).first

    def visible(text):
        expect(page.get_by_text(text, exact=False).first).to_be_visible()

    def shot(name):
        page.evaluate("document.fonts.ready")
        main = page.locator("#astryx-app-shell-main")
        assert main.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "Workspace overflow"
        page.screenshot(path=str(out / (name + ".png")), animations="disabled")

    def dismiss():
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)

    try:
        login = page.request.post(base + "/api/auth/login", data={
            "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026",
        }, headers={"x-requested-with": "ownvero-rank"})
        assert login.ok, login.status
        page.goto(url)
        visible("Raw evidence inspector")
        visible("3 of 8 citations")
        shot("visibility-monitor")
        trigger = button("Review gaps (2)")
        trigger.focus()
        expect(trigger).to_be_focused()
        page.keyboard.press("Enter")
        visible("2 matching records")
        button("Inspect Perplexity answer").press("Enter")
        visible("Saved response")
        button("Compare with Claude").press("Enter")
        visible("0 shared URLs")
        params = parse_qs(urlparse(page.url).query)
        assert params["answer"] == ["obs_drain_2"] and params["compare"] == ["obs_drain_5"]
        page.reload()
        visible("0 shared URLs")
        visible("TradeReviews and Rapidflow publish")
        visible("CityPipe and TradeReviews provide")
        expect(page.get_by_role("link", name="https://www.rapidflow.example/drainage/cctv-drain-surveys")).to_be_visible()
        shot("visibility-compare")
        dismiss()
        print("PASS keyboard gap investigation, exact URLs, comparison and reload")

        page.goto(url + "&tab=competitors")
        button("View answers for CityPipe").click()
        visible("2 matching records · CityPipe")
        page.goto(url + "&tab=citations")
        button("View answers for rapidflow.example").click()
        visible("1 matching record · rapidflow.example")
        button("Inspect Perplexity answer").click()
        visible("Record obs_drain_2")
        dismiss()
        print("PASS competitor and domain drilldowns")

        page.set_viewport_size({"width": 390, "height": 844})
        page.evaluate("localStorage.setItem('ownvero-rank.appearance', 'dark')")
        page.goto(url)
        button("Compare answers").click()
        visible("0 shared URLs")
        shot("visibility-mobile-compare")
        dismiss()
        button("Run live probe").click()
        visible("Provider key required")
        page.get_by_label("Buyer prompt", exact=True).fill("How much does a survey cost?")
        expect(button("Run live grounded probe")).to_be_disabled()
        button("Paste observed consumer answer").click()
        replay = page.get_by_label("Observed AI answer text", exact=True)
        replay.fill("   ")
        expect(button("Extract mentions & citations")).to_be_disabled()
        replay.fill("Source https://harbourline.example/guides/surveys")
        expect(button("Extract mentions & citations")).to_be_enabled()
        shot("visibility-mobile-import")
        print("PASS mobile comparison, missing provider and paste validation without submission")
        assert not errors, errors
    finally:
        browser.close()
