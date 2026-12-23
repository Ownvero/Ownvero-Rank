"""Run after scripts/e2e_browser_check.py on a disposable local demo with no worker.
Creates one zero-budget QA project per run. Exercises CSV, comparisons and evidence.
"""
import csv
from datetime import date, timedelta
import io
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
if urlparse(base).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("The Search Console journey requires an isolated loopback demo.")
out = Path(os.getenv("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/screenshots_v3"))
out.mkdir(parents=True, exist_ok=True)
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": "tenant_demo"}
columns = ["date", "query", "page", "clicks", "impressions", "position"]
domain = "search-qa.example"
query = "drain inspection, cost"
landing = "https://" + domain + "/inspection"
errors, checks = [], []


def passed(name):
    checks.append(name)
    print("PASS", name, flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    page = browser.new_page(viewport={"width": 1440, "height": 956})
    timeout_ms = int(os.environ.get("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "9000"))
    page.set_default_timeout(timeout_ms)
    if "OWNVERO_RANK_BROWSER_TIMEOUT_MS" in os.environ:
        expect.set_options(timeout=timeout_ms)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda entry: errors.append(entry.text) if entry.type == "error" else None)

    def button(label):
        return page.get_by_role("button", name=label, exact=True).first

    def visible(text):
        page.get_by_text(text, exact=False).first.wait_for()

    def capture(name):
        page.evaluate("""async () => {
            await document.fonts.ready
            await Promise.allSettled(document.getAnimations()
              .filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished))
        }""")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert page.evaluate("""[...document.querySelectorAll('[role=dialog]')].every(el =>
            el.getBoundingClientRect().right <= innerWidth + 1)""")
        if os.getenv("AXE_PATH"):
            page.add_script_tag(path=os.environ["AXE_PATH"])
            violations = page.evaluate("""async () => (await axe.run(document, {runOnly: {type:'tag',
              values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}))
              .violations.map(v=>[v.id,v.impact,v.nodes.length])""")
            print(name, "axe", violations, flush=True)
            assert not [v for v in violations if v[1] == "critical"]
        page.screenshot(path=str(out / (name + ".png")))

    try:
        response = page.request.post(base + "/api/auth/login", data={
            "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026"
        }, headers=headers)
        assert response.ok, response.status
        project_name = "Search QA " + uuid4().hex[:8]
        created = page.request.post(base + "/api/projects", headers=headers, data={
            "name": project_name, "primaryDomain": domain, "monthlyBudgetCents": 0,
        })
        assert created.status == 201, created.text()
        project = created.json()["project"]["id"]
        endpoint = base + "/api/projects/" + project + "/search-performance"
        url = base + "/?tenant=tenant_demo&project=" + project + "&section=research&range=7d"
        page.goto(url, wait_until="networkidle")
        page.get_by_text("Search performance", exact=True).first.click()
        visible("No daily search data")
        button("Import CSV").click()
        with page.expect_download() as download:
            template = page.get_by_role("link", name="Download template", exact=True)
            assert template.get_attribute("href") == "/templates/search-console-daily.csv"
            template.click()
        header = download.value.path().read_text(encoding="utf-8-sig")
        assert list(csv.reader(io.StringIO(header))) == [columns]
        assert download.value.suggested_filename == "search-console-daily.csv"
        passed("empty project and downloadable schema")

        data = io.StringIO()
        writer = csv.writer(data)
        data.write(header.rstrip("\r\n") + "\r\n")
        for i in range(1, 15):
            day = "2025-03-%02d" % i
            writer.writerow([day, query, landing, 10 if i <= 7 else [3, 1, 4, 2, 3, 1, 0][i - 8], 100, 4.2])
            writer.writerow([day, query, landing + "/prices", 1, 20, 9])
            writer.writerow([day, "pipe repairs", landing + "/repair", 4, 30, 3.5])
        page.locator('input[type="file"]').set_input_files({
            "name": download.value.suggested_filename, "mimeType": "text/csv", "buffer": data.getvalue().encode("utf-8"),
        })
        button("Import rows").click()
        visible("42 added or updated")
        visible("2 matching queries")
        summary = page.request.get(endpoint + "/summary?range=7d", headers=headers).json()
        assert summary["source"] == "gsc_csv" and summary["dataOrigin"] == "imported"
        assert summary["comparable"] and len(summary["trend"]) == 7
        assert summary["current"]["clicks"] == 49 and summary["previous"]["clicks"] == 105
        assert summary["current"]["impressions"] == 1050
        button("Import CSV").click()
        page.get_by_label("Or paste CSV").fill(data.getvalue())
        button("Import rows").click()
        visible("42 unchanged")
        passed("42 daily rows, adjacent periods, trend and idempotent reimport")
        capture("search-performance")
        page.set_viewport_size({"width": 768, "height": 1024})
        capture("search-performance-tablet")
        page.set_viewport_size({"width": 1440, "height": 956})

        for index, focus in enumerate(["Biggest declines", "CTR opportunities", "Page overlap"]):
            page.get_by_text(["Most clicks", "Biggest declines", "CTR opportunities"][index], exact=True).first.click()
            with page.expect_response(lambda r: r.url == endpoint and r.request.method == "POST") as sent:
                page.get_by_text(focus, exact=True).last.click()
            rows = sent.value.json()["rows"]
            assert len(rows) == 1 and rows[0]["label"] == query
            assert rows[0]["clicks"] == 21 and rows[0]["prior"]["clicks"] == 77
            assert rows[0]["sharedDays"] == 7
            visible("1 matching query")
        passed("declines, weighted CTR and recurring page overlap")

        button("Inspect").click()
        visible("Overlap alone")
        visible("Imported Search Console rows · 28")
        visible(landing + "/prices")
        capture("search-evidence")
        button("Next").click()
        visible("2025-03-01 · Prior")
        page.keyboard.press("Escape")
        expect(page.get_by_text("Search evidence", exact=True).first).to_be_hidden()
        passed("query evidence, split landing pages and prior-period rows")

        page.get_by_text("Queries", exact=True).first.click()
        page.get_by_text("Landing pages", exact=True).last.click()
        page.get_by_role("searchbox", name="Filter landing pages", exact=True).fill("/prices")
        visible("1 matching page")
        page.set_viewport_size({"width": 390, "height": 844})
        page.evaluate("localStorage.setItem('ownvero-rank.appearance','dark')")
        page.reload(wait_until="networkidle")
        expect(page.get_by_role("searchbox", name="Filter landing pages", exact=True)).to_have_value("/prices")
        visible("1 matching page")
        visible(landing + "/prices")
        capture("search-performance-mobile")
        button("Inspect").scroll_into_view_if_needed()
        capture("search-filter-mobile")
        button("Inspect").click()
        visible("Imported Search Console rows · 14")
        visible(query)
        capture("search-evidence-mobile")
        passed("saved URL filters, mobile dark mode and reverse page-to-query evidence")
        # Verify a new observation changes the latest column without rewriting the original.
        def audit(html):
            response = page.request.post(base + "/api/projects/" + project + "/audits",
                                         data={"url": landing, "html": html}, headers=headers)
            assert response.status == 201, response.status

        page.set_viewport_size({"width": 1440, "height": 960})
        page.evaluate("localStorage.setItem('ownvero-rank.appearance','light')")
        audit("<main>Page for a technical inspection.</main>")
        page.goto(url.replace("section=research", "section=overview") + "&source=imported", wait_until="networkidle")
        expect(page.get_by_role("combobox", name="Chart metric")).to_have_text("Search clicks")
        visible("14 Mar 2025 · imported")
        visible("49 clicks in period")
        capture("imported-overview")
        page.get_by_role("link", name="/inspection", exact=True).click()
        visible("14 clicks on 700 impressions")
        button("Start my review").click()
        priority = page.get_by_role("dialog", name="Priority details")
        visible("Same audit in both columns")

        def row(label):
            return priority.get_by_role("row").filter(has=page.get_by_text(label, exact=True))

        prior = row("Issues").inner_text().split()[-1]
        audit("<title>Drainage survey guide for property owners</title>"
              "<main><h1>Drainage survey</h1>Page for a technical inspection.</main>")
        page.reload(wait_until="networkidle")
        expect(priority.get_by_text("When the review started", exact=True)).to_be_visible()
        expect(row("Import through").get_by_text("14 Mar 2025", exact=True)).to_have_count(2)
        expect(row("Imported clicks").get_by_text("14", exact=True)).to_have_count(2)
        cells = row("Issues").inner_text().split()
        assert cells[-2] == prior and int(cells[-1]) < int(prior)
        print("Issues", prior, "to", cells[-1], "with the original snapshot intact")
        row("Issues").scroll_into_view_if_needed()
        capture("review-comparison")
        passed("imported search to page review, changed audit and original evidence after reload")
        # Alternate weekly levels, then a sharp drop. Every date is present.
        history = io.StringIO()
        writer = csv.writer(history)
        writer.writerow(columns)
        for i in range(112):
            day = date(2026, 1, 1) + timedelta(days=i)
            clicks = 3 if i >= 105 else 10 + (i // 7) % 2
            writer.writerow([day, query, landing + "/guide", clicks, 100, 4.2])
        imported = page.request.post(endpoint + "/import", data={"csv": history.getvalue()}, headers=headers)
        assert imported.status == 201, imported.text()
        page.goto(url.replace("section=research", "section=overview") + "&source=imported", wait_until="networkidle")
        button("Compare projects").click()
        button("Organic search").click()
        page.get_by_role("searchbox", name="Filter projects").fill(project_name)
        visible("1 project in view")
        page.get_by_text("Clicks", exact=True).first.click()
        page.get_by_text("Impressions", exact=True).last.click()
        page.reload(wait_until="networkidle")
        visible("1 project in view")
        visible("700")
        capture("organic-portfolio")
        page.get_by_role("link", name=project_name).click()
        visible("1 matching query")
        capture("organic-report")
        page.go_back(wait_until="networkidle")
        button("Back to project").click()
        visible("21 clicks fell below")
        button("Check weekly outlook").click()
        visible("70 estimated clicks")
        visible("3 of 4 test weeks")
        visible("2026-04-23")
        capture("search-outlook")
        page.set_viewport_size({"width": 390, "height": 844})
        page.evaluate("localStorage.setItem('ownvero-rank.appearance','dark')")
        page.reload(wait_until="networkidle")
        visible("70 estimated clicks")
        capture("search-outlook-mobile")
        button("Inspect weekly losses").click()
        visible("1 matching page")
        visible("Biggest declines")
        page.get_by_text("Biggest declines", exact=True).first.click()
        page.get_by_text("Sustained declines", exact=True).last.click()
        visible("77 → 70 → 21")
        button("Inspect").click()
        visible("Imported Search Console rows · 21")
        visible("−49 from CTR")
        capture("decline-mobile")
        page.get_by_role("link", name="Investigate this page").click()
        visible("21 clicks on 700 impressions")
        button("Start my review").click()
        visible("When the review started")
        passed("weekly alert, time-ordered evidence, mobile outlook and three-period page review")
        print(json.dumps({"checks": len(checks), "errors": errors}))
        assert not errors, errors
    except Exception:
        print(page.locator("body").inner_text()[-1100:])
        raise
    finally:
        browser.close()
