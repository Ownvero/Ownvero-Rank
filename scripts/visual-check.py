"""Inspect a disposable QA demo. Run after the owner bootstrap journey."""
import os, json, time, sys
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

OUT = Path(os.environ.get("OWNVERO_RANK_VISUAL_DIR", "test-results/v2"))
OUT.mkdir(parents=True, exist_ok=True)
base = os.environ.get("OWNVERO_RANK_WEB_URL", "http://127.0.0.1:4197")
if urlparse(base).hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("Run against the loopback demo only.")
url = base + "/?tenant=tenant_demo&project=proj_demo_drainage&section="
axe = os.getenv("AXE_PATH")
if not axe or not Path(axe).is_file():
    raise SystemExit("Set AXE_PATH to the local axe-core axe.min.js for the accessibility gate.")
records = []
errors = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROME_PATH") or None)
    page = browser.new_page()
    page.set_default_timeout(int(os.getenv("OWNVERO_RANK_BROWSER_TIMEOUT_MS", "20000")))
    auth = page.request.post(base+"/api/auth/login",data={"email":"qa@ownvero-rank.test","password":"ownvero-rank-qa-password-2026"},headers={"x-requested-with":"ownvero-rank"})
    assert auth.ok, auth.status
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console",lambda msg: errors.append(msg.text) if msg.type=="error" else None)
    page.goto(url+"overview")
    for mode in ["light","dark"]:
        page.evaluate("mode => localStorage.setItem('ownvero-rank.appearance',mode)",mode)
        for width, height in [(1920,1080),(1440,900),(1280,850),(768,1024),(390,844)]:
            page.set_viewport_size({"width":width,"height":height})
            sections = ["overview","research","pages","visibility","website","opportunities","content","automation","reports","settings","onboarding"]
            for section in sections:
                started=time.monotonic()
                page.goto(url + section,wait_until="networkidle")
                page.locator('#astryx-app-shell-main').first.wait_for()
                # A lazy-loaded route and its skeleton share a shell. Wait for the
                # section content before checking geometry, theme and accessibility.
                page.wait_for_function("""() => (document.querySelector('#astryx-app-shell-main')?.innerText.trim().length || 0) > 80""")
                if section=="overview": page.get_by_text("AI citation rate",exact=True).wait_for()
                if section=="pages": page.get_by_role("table").first.wait_for()
                if section=="overview": page.get_by_role("table").first.wait_for()
                if section=="research": page.get_by_text("matching ·", exact=False).first.wait_for()
                # Network idle can precede a deferred section rendering its controls.
                if section=="automation":
                    page.get_by_role("button", name="Execute task", exact=True).wait_for()
                if section=="onboarding":
                    cancel = page.get_by_role("button", name="Cancel", exact=True)
                    cancel.wait_for()
                    assert cancel.evaluate("""el => [el,...el.querySelectorAll('*')].every(
                        part => !part.clientWidth || part.scrollWidth <= part.clientWidth+1)"""), "Cancel label clipped"
                page.evaluate("document.fonts.ready")
                name = f"{section}-{width}-{mode}"
                page.screenshot(path=str(OUT / (name + ".png")))
                geometry=page.evaluate("""() => {
                  const main = document.querySelector('#astryx-app-shell-main');
                  return {
                  viewport:innerWidth,
                  extra:Math.max(0, document.documentElement.scrollWidth - innerWidth,main.scrollWidth - main.clientWidth),
                  theme:document.documentElement.dataset.theme || document.querySelector('[data-theme]')?.dataset.theme,
                  outside:[...main.querySelectorAll('button,input,textarea,[role=combobox]')].filter(el=>{
                    const rect=el.getBoundingClientRect();
                    if(!rect.width || rect.right<=innerWidth+1) return false;
                    for(let p=el.parentElement; p && p!==main;p=p.parentElement)
                      if(['auto','scroll'].includes(getComputedStyle(p).overflowX) && p.scrollWidth>p.clientWidth) return false;
                    return true;
                  }).slice(0,10).map(el=>el.getAttribute('aria-label')||el.textContent.slice(0,40))
                }}""")
                details = []
                elapsed = None
                if axe:
                    page.add_script_tag(path=axe)
                    start=time.monotonic()
                    details=page.evaluate("""async()=> (await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>({rule:v.id,impact:v.impact,count:v.nodes.length,example:v.nodes[0].html.slice(0,250),reason:v.nodes[0].failureSummary.slice(0,260)}))""")
                    elapsed=round((time.monotonic()-start)*1000)
                records.append(dict(screen=name,geometry=geometry,axeMs=elapsed,violations=details))
                print(name,geometry["extra"],geometry["outside"],[v["rule"] for v in details],flush=True)
                (OUT/"checks.json").write_text(json.dumps(dict(checks=records,errors=errors),indent=2))
                # Respect the normal 300 requests per minute even with a cold workspace reload.
                time.sleep(max(0, 1.85 - (time.monotonic() - started)))
    browser.close()
if len(records) != 110 or errors or any(r["geometry"]["theme"] != r["screen"].split("-")[-1] or r["geometry"]["extra"] or r["geometry"]["outside"] or any(v["impact"]=="critical" for v in r["violations"]) for r in records):
    sys.exit(1)
