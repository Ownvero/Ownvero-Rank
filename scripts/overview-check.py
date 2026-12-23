"""Run the read-only Overview journey on a local seeded QA instance after bootstrap.

Use Playwright Python with installed Chrome. Set AXE_PATH to a local axe.min.js.
OWNVERO_RANK_WEB_URL, OWNVERO_RANK_SCREENSHOT_DIR and CHROME_PATH override the defaults.
"""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright


base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197").rstrip("/")
origin = urlparse(base)
if (origin.scheme not in ("http", "https") or origin.hostname not in ("localhost", "127.0.0.1", "::1")
        or origin.username or origin.password or origin.path or origin.query or origin.fragment):
    raise SystemExit("Use a disposable local Ownvero Rank server with a loopback origin.")
axe = Path(os.getenv("AXE_PATH", ""))
if not axe.is_file():
    raise SystemExit("Set AXE_PATH to the local axe-core axe.min.js.")
out = Path(os.getenv("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/overview"))
out.mkdir(parents=True, exist_ok=True)
tenant, project = "tenant_demo", "proj_demo_drainage"
start = f"{base}/?tenant={tenant}&project={project}&section=overview&range=30d&source=demo_seed"
headers = {"x-requested-with": "ownvero-rank", "x-ownvero-rank-tenant": tenant}
path = "/services/no-dig-drain-relining"
target = "https://harbourline.example" + path
key = hashlib.sha256(target.encode()).hexdigest()
checks, errors = [], []


def local_only(route):
    if route.request.method == "GET" and route.request.url.startswith(base + "/"):
        route.continue_()
    else:
        errors.append("Unexpected request blocked")
        route.abort()


def button(name):
    return page.get_by_role("button", name=name, exact=True)


def combo(name):
    return page.get_by_role("combobox", name=name, exact=True)


def choose(name, option, capture=None):
    field = combo(name)
    field.click()
    item = page.get_by_role("option", name=option, exact=True)
    expect(item).to_be_visible()
    if capture:
        inspect(capture)
    item.click()
    expect(field).to_have_text(option)


def routed(**filters):
    query = parse_qs(urlparse(page.url).query)
    for name, value in filters.items():
        assert query.get(name) == [value], (name, value, query)


def inspect(name, theme="light"):
    page.mouse.move(1, 1)
    page.evaluate("document.fonts.ready")
    # Wait for finite shell and drawer transitions before measuring contrast or bounds.
    page.evaluate("""async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.allSettled(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime < 1500)
          .map(a => a.finished));
    }""")
    page.screenshot(path=str(out / ("overview-" + name + ".png")), animations="disabled")
    state = page.evaluate("""() => {
        const main = document.querySelector('#astryx-app-shell-main');
        const drawer = document.querySelector('[role=dialog]');
        const nav = document.querySelector('nav[aria-label="Side navigation"]');
        const bounds = nav?.getBoundingClientRect();
        const clipped = bounds?.width ? [...nav.querySelectorAll('button,[role=combobox]')].filter(el => {
            const rect = el.getBoundingClientRect();
            return rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
        }).length : 0;
        return {
          viewport: innerWidth,
          theme: main.closest('[data-theme]')?.dataset.theme,
          clipped,
          overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth,
            main.scrollWidth - main.clientWidth, drawer ? drawer.scrollWidth - drawer.clientWidth : 0)
        };
    }""")
    violations = page.evaluate("""async () => (await axe.run(document, {
      runOnly: {type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}
    })).violations.map(v => ({rule:v.id,impact:v.impact,count:v.nodes.length,
        example:v.nodes[0].html.slice(0,250),reason:v.nodes[0].failureSummary.slice(0,350)}))""")
    checks.append(dict(state=name, **state, violations=violations))
    (out / "overview-checks.json").write_text(json.dumps(dict(checks=checks, errors=errors), indent=2))
    print(name, state, [(v["rule"], v["count"]) for v in violations], flush=True)
    assert state["theme"] == theme, state


def read_latest():
    response = page.request.get(f"{base}/api/projects/{project}/overview?view=workspace",
                                headers=headers, max_redirects=0)
    assert response.ok, response.status
    data = response.json()
    assert data["project"]["dataOrigin"] == "demo_seed"
    now = datetime.now(timezone.utc)
    dates = []
    for row in data["observations"]:
        observed = datetime.fromisoformat(row["observedAt"].replace("Z", "+00:00"))
        if (row["dataOrigin"] == "demo_seed" and row["engine"] not in ("google_organic", "bing_organic")
                and now - timedelta(days=30) <= observed <= now):
            dates.append(observed.astimezone(timezone.utc).date())
    latest = max(dates)
    count = dates.count(latest)
    short = f"{latest.day} {latest.strftime('%b')}"
    summary = short + " · " + str(count) + (" answer" if count == 1 else " answers")
    expect(page.get_by_text(summary, exact=True)).to_be_visible()
    expect(page.locator("svg").get_by_text(short, exact=True)).to_be_visible()
    print("Latest sampled date", summary, flush=True)
    return summary


with sync_playwright() as playwright:
    chrome = os.getenv("CHROME_PATH")
    browser = playwright.chromium.launch(**({"executable_path": chrome} if chrome else {"channel": "chrome"}))
    page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block",
                            color_scheme="light", reduced_motion="reduce")
    page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "10000")))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", local_only)
    try:
        login = page.request.post(base + "/api/auth/login", headers=headers, max_redirects=0, data={
            "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026",
        })
        assert login.ok, "Run the local QA bootstrap journey first."
        page.goto(start, wait_until="networkidle")
        page.add_script_tag(path=str(axe))
        link = page.get_by_role("link", name=path, exact=True)
        drawer = page.get_by_role("dialog", name="Page evidence")
        side = page.get_by_role("navigation", name="Side navigation")
        expect(link).to_be_visible()
        expect(combo("Chart metric")).to_have_text("Citations")
        latest = read_latest()
        inspect("citations")
        coverage = page.get_by_role("link", name="1 converting page without an audit", exact=True)
        coverage.press("Enter")
        routed(section="pages", segment="coverage", sort="revenue")
        expect(page.get_by_role("table").get_by_role("link")).to_have_text("/guides/collapsed-drain-insurance")
        inspect("coverage")
        page.go_back()
        expect(link).to_be_visible()

        choose("Chart metric", "Mentions", "metric-options")
        routed(metric="mentions")
        expect(page.get_by_text(latest, exact=True)).to_be_visible()
        inspect("mentions")
        choose("Chart metric", "Breakdown")
        expect(combo("Chart grouping")).to_have_text("By engine")
        expect(page.locator("svg").get_by_text("ChatGPT", exact=True)).to_be_visible()
        inspect("engines")
        choose("Chart grouping", "By day", "group-options")
        expect(page.get_by_text("Sampled days only · UTC", exact=True)).to_be_visible()
        routed(metric="engine", chart="daily")
        inspect("daily")
        choose("Chart grouping", "By engine")
        expect(page.get_by_text("Share of answers per engine", exact=True)).to_be_visible()

        choose("Prioritise pages", "Conversion value", "sort-options")
        expect(page.get_by_role("table").get_by_role("link").first).to_have_text("/guides/collapsed-drain-insurance")
        routed(insight="revenue")
        link.scroll_into_view_if_needed()
        inspect("value")
        link.press("Enter")
        expect(drawer.get_by_text(target, exact=True)).to_be_visible()
        routed(section="pages", pageKey=key, sort="revenue", source="demo_seed")
        inspect("page")
        page.go_back()
        expect(drawer).to_be_hidden()
        expect(link).to_be_visible()
        routed(section="overview", metric="engine", chart="engine", insight="revenue")
        expect(combo("Prioritise pages")).to_have_text("Conversion value")
        expect(combo("Chart grouping")).to_have_text("By engine")
        button("Compare projects").scroll_into_view_if_needed()
        inspect("back")

        expanded = side.bounding_box()["width"]
        button("Collapse sidebar").click()
        expect(button("Expand sidebar")).to_be_visible()
        inspect("collapsed")
        assert side.bounding_box()["width"] < expanded
        button("Expand sidebar").click()
        expect(button("Collapse sidebar")).to_be_visible()
        inspect("expanded")
        assert side.bounding_box()["width"] == expanded
        button("Dark").click()
        inspect("dark", "dark")
        button("Light").click()
        inspect("light")

        page.set_viewport_size({"width": 390, "height": 844})
        expect(button("Open navigation")).to_be_visible()
        inspect("phone")
        button("Open navigation").click()
        mobile_nav = page.get_by_role("dialog", name="Navigation")
        expect(mobile_nav.get_by_role("button", name="Pages", exact=True)).to_be_visible()
        inspect("phone-nav")
        page.keyboard.press("Escape")
        expect(mobile_nav).to_be_hidden()
        inspect("phone-closed")
        link.click()
        expect(drawer.get_by_text(target, exact=True)).to_be_visible()
        routed(section="pages", pageKey=key)
        inspect("phone-page")
        page.keyboard.press("Escape")
        expect(drawer).to_be_hidden()
        expect(link).to_be_visible()
        inspect("phone-page-closed")
        assert not errors, errors
        assert not any(c["overflow"] > 1 or c["clipped"] or c["violations"] for c in checks), "See overview-checks.json"
        print(json.dumps({"browser": browser.version, "states": len(checks), "axe": page.evaluate("axe.version"),
                          "latest": latest, "errors": errors}))
    finally:
        browser.close()
