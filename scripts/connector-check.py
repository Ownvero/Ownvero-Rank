"""Check a disposable demo with a local fixture. No provider requests or external writes."""
import os
from uuid import uuid4
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

base = os.getenv('OWNVERO_RANK_WEB_URL', 'http://127.0.0.1:4197')
parsed = urlparse(base)
if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', 'localhost', '::1') or any(
    [parsed.path, parsed.username, parsed.password, parsed.query, parsed.fragment]
):
    raise SystemExit('Use the local demo origin only.')
out = Path(os.getenv('OWNVERO_RANK_VISUAL_DIR', 'test-results/connectors'))
out.mkdir(parents=True, exist_ok=True)
project = 'proj_demo_drainage'
headers = {'x-ownvero-rank-tenant': 'tenant_demo', 'x-requested-with': 'ownvero-rank'}
settings = base + '/?tenant=tenant_demo&project=' + project + '&section=settings'
api = base + '/api/projects/' + project
endpoint = 'https://example.invalid/ownvero-rank-fixture'

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME_PATH') or None)
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.set_default_timeout(60000)
    # Ignore Vite hot reloads when the local workspace is being edited during this journey.
    page.route_web_socket('**/*', lambda ws: None)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    login = page.request.post(base + '/api/auth/login', headers=headers, max_redirects=0, data={
        'email': 'qa@ownvero-rank.test', 'password': 'ownvero-rank-qa-password-2026',
    })
    assert login.ok, 'Run the owner bootstrap journey first'
    def status(pid):
        res = page.request.get(base + '/api/integrations/status?projectId=' + pid, headers=headers, max_redirects=0)
        assert res.ok
        return next(row for row in res.json()['integrations'] if row['provider'] == 'wordpress')

    assert not status(project)['updatedAt'] and not status('proj_demo_crm')['updatedAt'], 'Test requires empty WordPress vault'
    page.goto(settings, wait_until='networkidle')
    page.get_by_text('Encrypted BYOK credential vault', exact=False).first.wait_for()
    page.evaluate('document.fonts.ready')
    page.screenshot(path=str(out / 'credential-scope.png'))
    page.get_by_role('combobox', name='Provider', exact=True).click()
    page.get_by_role('option', name='WordPress REST Publishing').click()
    page.get_by_label('Approved HTTPS destination').fill(endpoint)
    page.get_by_label('API key or credential').fill('fixture:placeholder')
    page.get_by_role('button', name='Save credential', exact=True).click()
    page.get_by_text('Encrypted and saved wordpress', exact=False).first.wait_for()
    assert status(project)['projectId'] == project
    assert not status('proj_demo_crm')['configured']
    page.once('dialog', lambda dialog: dialog.accept()
              if dialog.message.startswith('Revoke the wordpress credential for this project?') else dialog.dismiss())
    page.get_by_role('button', name='Revoke', exact=True).click()
    page.get_by_text('Revoked encrypted credential for wordpress', exact=False).first.wait_for()
    assert not status(project)['configured']
    page.evaluate("localStorage.setItem('ownvero-rank.appearance','dark')")
    page.set_viewport_size({'width': 390, 'height': 844})
    page.goto(settings, wait_until='networkidle')
    page.get_by_text('Encrypted BYOK credential vault', exact=False).first.wait_for()
    page.get_by_role('combobox', name='Provider', exact=True).click()
    page.get_by_role('option', name='WordPress REST Publishing').click()
    page.get_by_label('Approved HTTPS destination').fill(endpoint)
    page.evaluate('document.fonts.ready')
    main = page.locator('#astryx-app-shell-main')
    assert main.evaluate('e => e.clientWidth > 300 && e.scrollWidth <= e.clientWidth + 1')
    page.screenshot(path=str(out / 'credential-destination-phone.png'))
    # Create only a local proposal. No publishing key is present.
    connector = page.request.post(api + '/connectors', headers=headers, data={
        'name': 'Fixture only', 'kind': 'wordpress', 'config': {'siteUrl': endpoint},
    }).json()['connector']
    doc = page.request.post(api + '/content', headers=headers, data={
        'title': 'Fixture survey ' + uuid4().hex[:8], 'targetQuery': 'survey', 'bodyMarkdown': 'Previous revision.',
    }).json()['document']
    proposal = page.request.patch(api + '/content/' + doc['id'], headers=headers, data={
        'expectedVersion': 1, 'bodyMarkdown': 'Inspect the pipe.', 'submitForApproval': True,
        'sourceEvidenceText': 'Fixture survey documents a pipe inspection.', 'connectorId': connector['id'],
    }).json()['approval']
    page.set_viewport_size({'width': 1440, 'height': 900})
    page.goto(settings.replace('section=settings', 'section=automation&tab=approvals'), wait_until='networkidle')
    title = page.get_by_text(proposal['title'], exact=True)
    card = title.locator('xpath=ancestor::*[.//button][1]')
    card.get_by_role('button', name='Review revision and sources', exact=True).click()
    assert page.get_by_label('Source evidence', exact=True).input_value() == 'Fixture survey documents a pipe inspection.'
    assert page.get_by_label('Proposed revision', exact=True).input_value() == 'Inspect the pipe.'
    page.screenshot(path=str(out / 'publication-review.png'))
    assert page.request.post(base + '/api/approvals/' + proposal['id'] + '/decide',
                             headers=headers, data={'decision': 'rejected', 'notes': 'Fixture complete'}).ok
    assert page.request.delete(api + '/connectors/' + connector['id'], headers=headers).ok
    assert not errors, errors
    browser.close()
    print('PASS scoped key storage and revocation, destination input on phone, exact revision and source review')
