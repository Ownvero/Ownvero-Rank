"""Exercise client code issue, isolation and revocation on a disposable local QA installation."""
import json
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

base = os.getenv('OWNVERO_RANK_WEB_URL', 'http://127.0.0.1:4197').rstrip('/')
origin = urlparse(base)
if (origin.scheme not in ('http', 'https') or origin.hostname not in ('localhost', '127.0.0.1', '::1')
        or origin.username or origin.password or origin.path or origin.query or origin.fragment):
    raise SystemExit('Use a disposable local Ownvero Rank server with a loopback origin.')
out = Path(os.getenv('OWNVERO_RANK_SCREENSHOT_DIR', 'test-results/client'))
out.mkdir(parents=True, exist_ok=True)
axe = Path(os.environ['AXE_PATH'])
headers = {'x-requested-with': 'ownvero-rank', 'x-ownvero-rank-tenant': 'tenant_demo'}
grants = base + '/api/projects/proj_demo_drainage/client-grants'
errors = []
checks = []


def capture(page, state):
    page.evaluate('document.fonts.ready')
    page.screenshot(path=str(out / f'{state}.png'), animations='disabled')
    violations = page.evaluate("""async () => (await axe.run(document, {
      runOnly: {type:'tag', values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}
    })).violations.map(v => ({rule:v.id,count:v.nodes.length,reason:v.nodes[0].failureSummary.slice(0,250)}))""")
    overflow = page.evaluate('document.documentElement.scrollWidth - innerWidth')
    checks.append({'state': state, 'overflow': overflow, 'violations': violations})
    print(checks[-1], flush=True)


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.getenv('CHROME_PATH') or None)
    admin = browser.new_page(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
    admin.set_default_timeout(90000)
    admin.on('pageerror', lambda error: errors.append(str(error)))
    login = admin.request.post(base + '/api/auth/login', headers=headers, max_redirects=0, data={
        'email': 'qa@ownvero-rank.test', 'password': 'ownvero-rank-qa-password-2026',
    })
    assert login.ok, 'Run the local QA bootstrap journey first.'
    admin.goto(base + '/?tenant=tenant_demo&project=proj_demo_drainage&section=settings&tab=members')
    try:
        admin.get_by_label('Private label').wait_for()
    except Exception:
        print('Could not load settings', errors)
        raise
    admin.add_script_tag(path=str(axe))
    capture(admin, 'client-manager')
    admin.get_by_label('Private label').fill('QA report')
    with admin.expect_response(lambda r: r.url == grants and r.request.method == 'POST') as response:
        admin.get_by_role('button', name='Create client code').click()
    grant_id = response.value.json()['id']
    try:
        code = admin.get_by_label('Access code', exact=True).input_value()
        address = admin.get_by_label('Report address').input_value()
        assert address == base + '/?client=report'
        admin.get_by_role('button', name='Hide code').click()
        for width, scheme in ((1440, 'light'), (390, 'dark')):
            client = browser.new_page(viewport={'width': width, 'height': 900}, color_scheme=scheme, reduced_motion='reduce')
            client.set_default_timeout(90000)
            client.on('pageerror', lambda error: errors.append(str(error)))
            client.goto(address)
            client.add_script_tag(path=str(axe))
            client.get_by_label('Access code').fill(code)
            client.get_by_role('button', name='Open report').click()
            client.get_by_text('Fictional demo data').wait_for()
            expect(client.get_by_text('harbourline.example')).to_be_visible()
            expect(client.get_by_text('Brand citations')).to_be_visible()
            assert not client.context.cookies()
            assert code not in client.url and code not in client.evaluate('JSON.stringify(localStorage)')
            capture(client, f'client-{scheme}-{width}')
            client.get_by_role('button', name='Close report').click()
        assert admin.request.get(grants, headers=headers).json()['grants'][0]['id'] == grant_id
        with admin.expect_response(lambda r: r.url == grants + '/' + grant_id and r.request.method == 'DELETE'):
            admin.get_by_role('button', name='Revoke code').first.click()
        client.get_by_label('Access code').fill(code)
        client.get_by_role('button', name='Open report').click()
        client.get_by_text('Unable to open report').wait_for()
        expect(client.get_by_text('harbourline.example')).to_have_count(0)
        capture(client, 'client-revoked')
    finally:
        admin.request.delete(grants + '/' + grant_id, headers=headers, max_redirects=0)
        browser.close()
    (out / 'client-checks.json').write_text(json.dumps(dict(checks=checks, errors=errors), indent=2))
    assert not errors and all(item['overflow'] <= 0 and not item['violations'] for item in checks), errors
