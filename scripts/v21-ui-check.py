"""Ownvero Rank V2.1 workspace panels: browser journey on a disposable loopback demo.

Run after e2e_browser_check.py (which creates the QA owner) against an empty demo database with no
worker, no provider keys and no tunnel. It opens every V2.1 panel by deep link, performs local
actions only (no sibling product, OAuth provider or marketplace is contacted), and checks that
failures surface as honest states rather than silent success.
"""
import json
import os
import re
import uuid
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4199").rstrip("/")
if urlparse(base).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("This journey mutates a disposable local demo only.")
out = Path(os.environ.get("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/screenshots_v21"))
out.mkdir(parents=True, exist_ok=True)
axe_path = os.getenv("AXE_PATH")
suffix = uuid.uuid4().hex[:6]
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": "tenant_demo"}
errors, checks, axe_results = [], [], {}
PROJECT = "proj_demo_drainage"


def passed(name):
    checks.append(name)
    print("PASS", name, flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    page = context.new_page()
    page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "15000")))
    page.on("pageerror", lambda err: errors.append("pageerror: " + str(err)))

    def on_console(msg):
        # A failed fetch the panel reports as a banner is expected for deliberately rejected inputs
        # (for example 400/409 responses); every other console error fails the journey.
        if msg.type == "error" and not re.search(r"Failed to load resource: the server responded with a status of (400|404|409|502)", msg.text):
            errors.append("console: " + msg.text)

    page.on("console", on_console)

    def open_tab(section, **filters):
        q = "&".join(f"{k}={v}" for k, v in filters.items())
        page.goto(f"{base}/?tenant=tenant_demo&project={PROJECT}&section={section}" + ("&" + q if q else ""), wait_until="networkidle")

    def heading(text):
        loc = page.get_by_role("heading", name=text, exact=True).first
        loc.wait_for()
        return loc

    def button(name, scope=None):
        return (scope or page).get_by_role("button", name=name, exact=True).first

    def notice(text_re, scope=None):
        (scope or page).get_by_text(re.compile(text_re)).first.wait_for()

    def no_load_errors(where):
        page.wait_for_load_state("networkidle")
        bad = page.get_by_text("Could not load this panel", exact=True)
        if bad.count():
            raise AssertionError(f"{where}: a panel failed to load: " + page.locator("body").inner_text()[:600])

    def no_overflow(where):
        width = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert width <= 1, f"{where}: horizontal overflow {width}px"

    def run_axe(name):
        if not axe_path:
            return
        page.add_script_tag(path=axe_path)
        res = page.evaluate("async () => { const r = await axe.run(document, { resultTypes: ['violations'] }); return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })); }")
        axe_results[name] = res
        serious = [v for v in res if v["impact"] in ("serious", "critical")]
        assert not serious, f"{name}: axe serious/critical violations {serious}"

    def capture(name):
        page.screenshot(path=str(out / (name + ".png")), full_page=True)

    try:
        response = page.request.post(base + "/api/auth/login", data={"email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026"}, headers=headers)
        assert response.ok, response.status

        # Overview: KPI boards, knowledge graph and portfolio margins behind a deep-linkable panel.
        open_tab("overview", panel="kpi")
        heading("Executive KPI builder")
        heading("Strategy knowledge graph")
        heading("Portfolio intelligence")
        no_load_errors("overview kpi")
        page.get_by_label("Board name").fill("Board " + suffix)
        button("Save KPI board").click()
        notice(f'KPI board "Board {suffix}" saved')
        button("Rebuild graph").click()
        notice(r"Knowledge graph rebuilt|nodes")
        run_axe("overview-kpi")
        capture("v21_01_overview_kpi")
        page.reload(wait_until="networkidle")
        heading("Executive KPI builder")
        page.get_by_text("Board " + suffix).first.wait_for()
        passed("overview KPI board saved, graph rebuilt, panel survives reload")

        # Research: rank history + cannibalisation, authority + outreach.
        open_tab("research", tab="depth")
        heading("Keyword cannibalisation")
        heading("Rank history by device and location")
        no_load_errors("research depth")
        run_axe("research-depth")
        capture("v21_02_research_depth")
        open_tab("research", tab="authority")
        heading("Backlink graph")
        heading("Link intersect")
        heading("Unlinked brand mentions in AI answers")
        heading("Digital PR prospects")
        no_load_errors("research authority")
        page.get_by_label("Competitor referring domains").fill(f"rival-{suffix}.example: news-{suffix}.example, blog-{suffix}.example\nother-{suffix}.example: news-{suffix}.example")
        button("Find gaps").click()
        notice(r"gap|domain|prospect")
        run_axe("research-authority")
        capture("v21_03_research_authority")
        passed("research depth and authority tabs load and link intersect runs")

        # Visibility: facts & surfaces, local listings & reviews.
        open_tab("visibility", tab="evidence")
        heading("Prompt-clustered visibility")
        heading("Approved facts vs AI answers")
        heading("Answer surfaces: query fan-out & shopping")
        heading("Self-hosted model check")
        no_load_errors("visibility evidence")
        run_axe("visibility-evidence")
        capture("v21_04_visibility_evidence")
        open_tab("visibility", tab="local")
        heading("Listing consistency (NAP)")
        heading("Review inbox")
        no_load_errors("visibility local")
        page.get_by_label("Business address").fill("1 High Street, Leeds LS1 1AA")
        page.get_by_label("Business phone").fill("0113 496 0000")
        page.get_by_label("Directory", exact=True).fill("Local directory " + suffix)
        page.get_by_label("Listing URL").fill(f"https://directory.example/listing-{suffix}")
        page.get_by_label("Name shown").fill("Demo Drainage Ltd")
        page.get_by_label("Address shown").fill("1 High St, Leeds")
        page.get_by_label("Phone shown").fill("0113 496 0000")
        button("Check listing").click()
        notice(r"Listing (differs|is missing|matches)")
        run_axe("visibility-local")
        capture("v21_05_visibility_local")
        passed("visibility evidence and local tabs load; NAP listing checked")

        # Website: rendered crawl & architecture, catalogue (no store credential -> honest refusal).
        open_tab("website", tab="rendered")
        heading("Rendered page check")
        heading("Site architecture, hreflang & near duplicates")
        heading("Saved HTML tools")
        no_load_errors("website rendered")
        run_axe("website-rendered")
        capture("v21_06_website_rendered")
        open_tab("website", tab="catalogue")
        heading("Ecommerce catalogue")
        no_load_errors("website catalogue")
        capture("v21_07_website_catalogue")
        passed("website rendered and catalogue tabs load")

        # Content: editorial review, comment pinned to version, coverage check.
        open_tab("content", tab="review")
        heading("Editorial review")
        no_load_errors("content review")
        if page.get_by_text("No content documents").count() == 0:
            page.get_by_label(re.compile(r"Comment on v\d+")).fill("Check the pricing claim " + suffix)
            button("Add comment").click()
            notice("Comment added")
            page.get_by_text("Check the pricing claim " + suffix).first.wait_for()
            button("Resolve").click()
            notice("Comment resolved")
            page.get_by_label("Competitor pages you reviewed").fill("https://rival.example/a | pricing, installation | How long does it take?")
            button("Check this draft").click()
            notice(r"Draft covers \d+ of \d+ competitor topics")
            passed("editorial comment added and resolved; competitor coverage computed")
        else:
            passed("editorial review shows empty state without documents")
        run_axe("content-review")
        capture("v21_08_content_review")

        # Opportunities: closure verification renders only with actionable items.
        open_tab("opportunities")
        page.get_by_role("heading", name="Evidence-backed opportunity centre").wait_for()
        no_load_errors("opportunities")
        capture("v21_09_opportunities")
        passed("opportunities load with closure verification panel")

        # Reports: template create + generate PDF download; agency billing profile + time log.
        open_tab("reports")
        heading("Report templates")
        heading("Agency profitability")
        no_load_errors("reports")
        page.get_by_label("Template name").fill("Monthly " + suffix)
        button("Save template").click()
        notice("Report template saved")
        page.get_by_text("Monthly " + suffix).first.wait_for()
        row = page.get_by_role("row").filter(has_text="Monthly " + suffix)
        with page.expect_download() as dl:
            row.get_by_role("button", name="Generate").click()
        pdf = Path(dl.value.path()).read_bytes()
        assert pdf[:5] == b"%PDF-", "generated template report is not a PDF"
        notice("generated and downloaded")
        page.get_by_label("Monthly retainer").fill("2500.00")
        page.get_by_label("Hourly cost").fill("45.00")
        button("Save billing profile").click()
        notice("Billing profile saved")
        page.get_by_label("Minutes").fill("90")
        button("Log time").click()
        notice("Time logged")
        expect(page.get_by_label("Minutes")).to_have_value("")
        expect(page.get_by_role("row").filter(has_text="Harbourline Drainage")).to_contain_text("£2,500.00")
        run_axe("reports")
        capture("v21_10_reports")
        passed(f"report template saved and PDF generated ({len(pdf)} bytes); billing profile and time log update margin")

        # Settings: connected products. OAuth without a client fails closed; sibling delegation without
        # configuration is refused with no outbound request; receipts list renders.
        open_tab("settings", tab="connected")
        heading("Search & analytics connections (OAuth)")
        heading("Ownvero CRM (optional)")
        heading("Ownvero Automate delegation (optional)")
        heading("Daily first-party series")
        heading("Integration delivery receipts")
        no_load_errors("settings connected")
        button("Connect").click()
        page.get_by_text("Action failed").first.wait_for()
        assert page.get_by_text("Open provider consent screen").count() == 0
        page.get_by_label("Webhook URL").fill("https://workforce.example/api/webhook")
        page.get_by_label("Assignment ID").fill(str(uuid.uuid4()))
        page.get_by_label("Objective").fill("Refresh the drainage pricing page")
        button("Delegate").click()
        notice(r"Not connected yet\. Generate an Ownvero Automate signing secret")
        page.get_by_label("Paste CSV export").fill("day,dimension,sessions\n2026-12-01,organic,120\n2026-12-02,organic,\nbad,organic,1")
        page.get_by_text("1 rows skipped").first.wait_for()
        button("Import 2 rows").click()
        notice("2 daily rows stored as imported")
        page.get_by_role("cell", name="2026-12-01").first.wait_for()
        run_axe("settings-connected")
        capture("v21_11_settings_connected")
        passed("OAuth fails closed without client, delegation refused when unconfigured, daily import labelled imported")

        # Responsive + dark: each V2.1 surface at phone width without horizontal overflow.
        page.set_viewport_size({"width": 390, "height": 844})
        for section, filt, title in [
            ("overview", {"panel": "kpi"}, "Executive KPI builder"),
            ("research", {"tab": "authority"}, "Digital PR prospects"),
            ("visibility", {"tab": "local"}, "Review inbox"),
            ("website", {"tab": "rendered"}, "Rendered page check"),
            ("content", {"tab": "review"}, "Editorial review"),
            ("reports", {}, "Agency profitability"),
            ("settings", {"tab": "connected"}, "Integration delivery receipts"),
        ]:
            open_tab(section, **filt)
            heading(title)
            no_overflow(f"{section} at 390px")
        capture("v21_12_mobile_settings_connected")
        page.set_viewport_size({"width": 768, "height": 1024})
        open_tab("reports")
        heading("Report templates")
        no_overflow("reports at 768px")
        capture("v21_13_tablet_reports")
        passed("V2.1 surfaces at 390px and 768px without horizontal overflow")

        page.set_viewport_size({"width": 1440, "height": 900})
        page.emulate_media(color_scheme="dark")
        open_tab("settings", tab="connected")
        heading("Integration delivery receipts")
        run_axe("settings-connected-dark")
        capture("v21_14_dark_settings_connected")
        page.emulate_media(color_scheme="light")
        passed("dark colour scheme renders V2.1 settings panel")

        # Keyboard: tab order reaches the KPI board form and Enter activates the save button.
        open_tab("overview", panel="kpi")
        heading("Executive KPI builder")
        page.get_by_label("Board name").focus()
        page.keyboard.insert_text("Keyboard " + suffix)
        save = button("Save KPI board")
        save.focus()
        page.keyboard.press("Enter")
        notice(f'KPI board "Keyboard {suffix}" saved')
        passed("keyboard focus and activation on KPI builder")
    except Exception as exc:  # noqa: BLE001
        errors.append("failure: " + repr(exc))
        try:
            capture("v21_failure")
        except Exception:  # noqa: BLE001
            pass
    finally:
        browser.close()

summary = {"checks": len(checks), "passedChecks": checks, "errors": errors, "axe": axe_results}
(out / "v21-ui-check.json").write_text(json.dumps(summary, indent=2))
print(json.dumps({"checks": len(checks), "errors": errors}))
if errors:
    raise SystemExit(1)
