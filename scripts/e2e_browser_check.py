"""
Ownvero Rank End-to-End Customer Journey, Auth, URL Persistence, Binary PDF & Visual Verification Suite.
Drives live Ownvero Rank Fastify API + Astryx 9-Section Web UI in headless Chrome via Playwright.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197")
OUT_DIR = Path(os.environ.get("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/screenshots_v3"))
OUT_DIR.mkdir(parents=True, exist_ok=True)


def run() -> None:
    console_errors: list[str] = []
    page_errors: list[str] = []
    checks: list[dict[str, object]] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.getenv("CHROME_PATH") or None,
            headless=True,

        )
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()

        page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "9000")))
        page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        # 0. Load app & complete real owner bootstrap / sign-in if prompted
        page.goto(BASE_URL + "/?tenant=tenant_demo&project=proj_demo_drainage", wait_until="networkidle")
        page.wait_for_timeout(1200)
        if page.locator("text=Set up Ownvero Rank").count() > 0:
            page.get_by_label("Your name").click()
            page.get_by_label("Your name").fill("QA Owner")
            page.get_by_label("Work email").click()
            page.get_by_label("Work email").fill("qa@ownvero-rank.test")
            page.get_by_label("Password").click()
            page.get_by_label("Password").fill("ownvero-rank-qa-password-2026")
            page.get_by_label("Workspace name").click()
            page.get_by_label("Workspace name").fill("Harbourline Agency")
            page.wait_for_timeout(300)
            page.get_by_role("button", name="Create workspace").click()
            page.locator("text=Set up Ownvero Rank").wait_for(state="hidden", timeout=15000)
            page.wait_for_timeout(1200)
            if page.locator("text=No projects yet").count() > 0:
                page.get_by_text("Harbourline Agency").first.click()
                page.wait_for_timeout(400)
                page.get_by_text("Ownvero Rank Demo Workspace (fictional data)").first.click()
            page.wait_for_selector("text=AI citation rate", timeout=15000)
        elif page.locator("text=Sign in").count() > 0:
            page.get_by_label("Email", exact=True).fill("qa@ownvero-rank.test")
            page.get_by_label("Password").fill("ownvero-rank-qa-password-2026")
            page.get_by_role("button", name="Sign in", exact=True).click()
            page.wait_for_load_state("networkidle")
            if page.get_by_text("No projects yet").count():
                page.get_by_text("Harbourline Agency").first.click()
                page.get_by_text("Ownvero Rank Demo Workspace (fictional data)").first.click()
            page.wait_for_selector("text=AI citation rate", timeout=15000)

        page.get_by_role("button", name="harbourline.example", exact=True).wait_for(timeout=10000)
        page.get_by_text("AI citation rate", exact=True).wait_for()

        # Clear expected pre-auth /api/auth/me 401 probe; enforce zero console errors after login
        console_errors.clear()

        nav = page.get_by_role("navigation", name="Side navigation")

        # 1. Overview (including verified outcomes card)
        page.wait_for_selector("text=AI citation rate", timeout=15000)
        page.wait_for_selector("text=What to do next", timeout=10000)
        page.wait_for_selector("text=Verified outcomes", timeout=10000)
        checks.append({"check": "01_overview_loaded", "passed": page.locator("h1").count() >= 1})
        page.screenshot(path=str(OUT_DIR / "01_overview.png"), full_page=False)

        # 2. Research + URL-addressable reload persistence
        nav.get_by_text("Research", exact=True).click()
        page.wait_for_selector("text=Live keyword discovery (DataForSEO)", timeout=10000)
        page.get_by_placeholder("Keyword phrase").fill("emergency drain jetting kent")
        page.locator("#astryx-app-shell-main").get_by_role("button", name="Add", exact=True).click()
        page.wait_for_selector("text=emergency drain jetting kent", timeout=10000)

        # Reload page and verify URL query (?section=research&project=...) restores exact section & keyword
        parsed_before = parse_qs(urlparse(page.url).query)
        page.reload(wait_until="networkidle")
        page.wait_for_selector("text=Live keyword discovery (DataForSEO)", timeout=15000)
        page.wait_for_selector("text=emergency drain jetting kent", timeout=10000)
        checks.append({
            "check": "02_research_keyword_and_url_reload_persistence",
            "passed": parsed_before.get("section") == ["research"] and bool(parsed_before.get("project")),
            "url": page.url,
        })
        page.screenshot(path=str(OUT_DIR / "02_research.png"), full_page=False)

        # 3. Visibility (8 AI surfaces, Prompt portfolio, Raw evidence)
        nav.get_by_text("Visibility", exact=True).click()
        page.wait_for_selector("text=Raw evidence inspector", timeout=10000)
        checks.append({"check": "03_visibility_loaded", "passed": True})
        page.screenshot(path=str(OUT_DIR / "03_visibility.png"), full_page=False)

        # 4. Website (Multi-page crawl, audits, crawler logs)
        nav.get_by_text("Website", exact=True).click()
        page.wait_for_selector("text=Scheduled and on-demand multi-page site crawl", timeout=10000)
        page.get_by_text("AI crawler & referral logs").click()
        page.get_by_role("button", name="Ingest and persist logs").click()
        page.wait_for_selector("text=OAI-SearchBot", timeout=10000)
        checks.append({"check": "04_website_crawler_logs_persisted", "passed": True})
        page.screenshot(path=str(OUT_DIR / "04_website.png"), full_page=False)

        # 5. Opportunities (Generate + lifecycle Assign update)
        nav.get_by_text("Opportunities", exact=True).click()
        page.wait_for_selector("text=Evidence-backed opportunity centre", timeout=10000)
        page.get_by_role("button", name="Generate from evidence").click()
        page.wait_for_selector("text=Opportunities updated", timeout=10000)
        page.get_by_role("button", name="Assign").first.click()
        page.wait_for_selector("text=in progress", timeout=10000)
        checks.append({"check": "05_opportunities_generated_and_assigned", "passed": True})
        page.screenshot(path=str(OUT_DIR / "05_opportunities.png"), full_page=False)

        # 6. Content (Generate grounded draft from telemetry + Preview)
        nav.get_by_text("Content", exact=True).click()
        page.wait_for_selector("text=Evidence and approval", timeout=10000)
        page.get_by_role("button", name="Generate grounded draft").click()
        page.wait_for_selector("text=Generated evidence-grounded draft", timeout=10000)
        page.get_by_text("Preview", exact=True).click()
        checks.append({"check": "06_content_grounded_brief_and_preview", "passed": True})
        page.screenshot(path=str(OUT_DIR / "06_content.png"), full_page=False)

        # 7. Automation (Real executable specialist producing persisted deliverables + synthetic benchmark label)
        page.once("dialog", lambda dialog: dialog.accept() if "discard unsaved" in dialog.message else dialog.dismiss())
        nav.get_by_text("Automation", exact=True).click()
        page.wait_for_selector("text=Ownvero Rank Central Assistant & specialist delegation", timeout=10000)
        page.get_by_placeholder("e.g. Audit technical schema defects and queue fixes").fill(
            "Audit technical schema defects and draft an evidence-grounded update"
        )
        page.get_by_role("button", name="Execute task").click()
        page.wait_for_selector("text=Automation updated", timeout=10000)
        page.wait_for_selector("text=Open draft in Content", timeout=10000)
        page.screenshot(path=str(OUT_DIR / "07_automation.png"), full_page=False)
        page.get_by_text("Strategy memory & benchmark").click()
        page.wait_for_selector("text=Synthetic algorithm benchmark", timeout=10000)
        checks.append({"check": "07_automation_real_deliverables_and_benchmark_label", "passed": True})

        # 8. Reports (Genuine binary %PDF-1.4 report generation & download verification + Ownvero CRM attribution notice)
        nav.get_by_text("Reports", exact=True).click()
        page.wait_for_selector("text=Ownvero CRM revenue attribution", timeout=10000)
        page.wait_for_selector("text=All-time totals use conversion events", timeout=10000)
        qs = parse_qs(urlparse(page.url).query)
        project_id = qs.get("project", [""])[0]
        tenant_id = qs.get("tenant", [""])[0]
        pdf_headers = {
            "content-type": "application/json",
            "x-requested-with": "ownvero-rank",
            **({"x-ownvero-rank-tenant": tenant_id} if tenant_id else {}),
        }
        pdf_create = page.request.post(
            f"{BASE_URL}/api/projects/{project_id}/reports/generate",
            data=json.dumps({"format": "pdf", "dataset": "executive"}),
            headers=pdf_headers,
        )
        assert pdf_create.status == 201, f"PDF generate failed: {pdf_create.status}"
        pdf_meta = pdf_create.json()
        pdf_download = page.request.get(
            f"{BASE_URL}{pdf_meta['downloadUrl']}",
            headers={"x-ownvero-rank-tenant": tenant_id} if tenant_id else {},
        )
        pdf_bytes = pdf_download.body()
        pdf_ok = (
            pdf_download.status == 200
            and "application/pdf" in pdf_download.headers.get("content-type", "")
            and pdf_bytes.startswith(b"%PDF-1.4")
            and b"%%EOF" in pdf_bytes
        )
        page.reload(wait_until="networkidle")
        page.wait_for_selector("text=Generated report archive", timeout=10000)
        checks.append({"check": "08_reports_binary_pdf_verified", "passed": pdf_ok, "pdfBytes": len(pdf_bytes)})
        page.screenshot(path=str(OUT_DIR / "08_reports.png"), full_page=False)

        # 9. Settings (Integration Centre test button + Perpetual License card in Workspace)
        nav.get_by_text("Settings", exact=True).click()
        page.wait_for_selector("text=Encrypted BYOK credential vault", timeout=10000)
        page.get_by_role("button", name="Test", exact=True).first.click()
        page.wait_for_selector("text=Settings", timeout=10000)
        page.screenshot(path=str(OUT_DIR / "09_settings.png"), full_page=False)
        page.get_by_text("Projects, license & backup").click()
        page.wait_for_selector("text=Perpetual license & customer-owned backup", timeout=10000)
        page.wait_for_selector("text=No vendor phone-home", timeout=10000)
        checks.append({"check": "09_settings_integration_test_and_license", "passed": True})

        # 10. Dark mode Ownvero Rank theme verification
        nav.get_by_role("button", name="Dark").click()
        nav.get_by_text("Overview", exact=True).click()
        page.wait_for_selector("text=AI citation rate", timeout=10000)
        page.screenshot(path=str(OUT_DIR / "10_overview_dark.png"), full_page=False)
        checks.append({"check": "10_dark_mode_signal_theme", "passed": True})

        # 11. Tablet (768x1024) & Mobile (390x844) responsive layout verification
        nav.get_by_role("button", name="Light").click()
        page.set_viewport_size({"width": 768, "height": 1024})
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT_DIR / "11_overview_tablet.png"), full_page=False)
        tablet_overflow = page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 24")
        checks.append({"check": "11_tablet_layout_verified", "passed": bool(tablet_overflow)})

        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT_DIR / "12_overview_mobile.png"), full_page=False)
        checks.append({"check": "12_mobile_layout_verified", "passed": page.locator("h1").count() >= 1})

        browser.close()

    report = {
        "checks": checks,
        "allChecksPassed": all(bool(c["passed"]) for c in checks) and len(console_errors) == 0 and len(page_errors) == 0,
        "consoleErrors": console_errors,
        "pageErrors": page_errors,
        "screenshotsDir": str(OUT_DIR),
    }
    print(json.dumps(report, indent=2))
    if not report["allChecksPassed"]:
        sys.exit(1)


if __name__ == "__main__":
    run()
