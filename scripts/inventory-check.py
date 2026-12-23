"""Run after demo bootstrap on a disposable loopback server. No paid calls or remote writes."""
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

base = os.getenv("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197")
if urlparse(base).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("Use an isolated local demo.")
out = Path(os.getenv("OWNVERO_RANK_SCREENSHOT_DIR", "test-results/inventories"))
out.mkdir(parents=True, exist_ok=True)
headers = {"x-ownvero-rank-tenant": "tenant_demo", "x-requested-with": "ownvero-rank"}
start = base + "/?tenant=tenant_demo&project=proj_demo_drainage&section=research&tab=snapshots"
scope = "Inventory test " + uuid4().hex[:8]
columns = "source_url,target_url,anchor,rel,http_status"
link = "https://ref.example/path,https://target.example/service,=SUM(1),nofollow,"
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.set_default_timeout(60000)
    expect.set_options(timeout=60000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    login = page.request.post(base+"/api/auth/login", data={
        "email": "qa@ownvero-rank.test", "password": "ownvero-rank-qa-password-2026"}, headers=headers)
    assert login.ok

    def button(name):
        return page.get_by_role("button", name=name, exact=True).first

    def check(name):
        page.evaluate("document.fonts.ready")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), name
        page.screenshot(path=str(out / (name + ".png")))
        if os.getenv("AXE_PATH"):
            page.add_script_tag(path=os.environ["AXE_PATH"])
            violations = page.evaluate("""async() => (await axe.run(document,{runOnly:{type:'tag',
              values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>v.id)""")
            assert not violations, (name, violations)

    page.goto(start, wait_until="networkidle")
    page.get_by_text("Import backlink history", exact=True).or_(button("Import snapshot")).first.wait_for()
    if button("Import snapshot").is_visible():
        button("Import snapshot").click()
    page.get_by_label("Data source", exact=True).fill("Fictional fixture")
    page.get_by_label("Scope and filters", exact=True).fill(scope)
    page.get_by_label("Observation date", exact=True).fill("2025-02-04")
    page.get_by_label("CSV with header", exact=True).fill(columns+"\n"+link+"404")
    page.get_by_text("This export covers the complete scope", exact=True).click()
    expect(button("Save inventory")).to_be_disabled()
    page.get_by_text("I have permission to store and export these observations", exact=True).click()
    button("Save inventory").click()
    expect(page.get_by_role("cell",name="Broken",exact=True)).to_be_visible()
    page.reload(wait_until="networkidle")
    button("Inspect").wait_for()
    check("inventory-links")
    with page.expect_download() as evt:
        button("Export XLSX").click()
    path = out / "observations.xlsx"
    evt.value.save_as(path)
    with ZipFile(path) as z:
        root = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        assert not root.findall(".//{*}f")
        xml = "".join(z.read(p).decode() for p in z.namelist() if p.endswith(".xml"))
        assert "=SUM(1)" in xml and scope in xml
    button("Inspect").click()
    page.set_viewport_size({"width":390,"height":844})
    expect(page.get_by_text("2025-02-04 · 404", exact=True)).to_be_visible()
    check("inventory-evidence-mobile")
    button("Start review").click()
    button("Verify latest inventory").wait_for()
    first_url = page.url
    assert "opportunity=" in first_url
    followup = page.request.post(base+"/api/projects/proj_demo_drainage/research/snapshots",headers=headers,
        data={"kind":"links","source":"Fictional fixture","cohort":scope,"day":"2025-02-05",
              "coverage":"complete","authorised":True,"csv":columns+"\n"+link+"200"})
    assert followup.status == 201
    with page.expect_response(lambda r:r.url.endswith("/verify")) as verify:
        button("Verify latest inventory").click()
    assert verify.value.json()["status"] == "verified"
    page.reload(wait_until="networkidle")
    expect(page.get_by_role("dialog").get_by_text("verified",exact=True).first).to_be_visible()
    page.set_viewport_size({"width":1440,"height":900})
    check("inventory-verification")
    assert not errors,errors
    print("PASS authorised import, workbook text, phone inspection, review, follow-up and verified reload")
    browser.close()
