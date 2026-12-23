import { useMemo, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList';
import { Grid } from '@astryxdesign/core/Grid';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Step, Stepper } from '@astryxdesign/core/Stepper';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ownveroRankApi, type DiscoveryFinding, type OnboardingPayload, type OnboardingResult, type SiteDiscovery } from '../api.js';

const MARKETS = [
  { value: 'UK', label: 'United Kingdom', language: 'en-GB' },
  { value: 'US', label: 'United States', language: 'en-US' },
  { value: 'IE', label: 'Ireland', language: 'en-IE' },
  { value: 'AU', label: 'Australia', language: 'en-AU' },
  { value: 'CA', label: 'Canada', language: 'en-CA' },
  { value: 'DE', label: 'Germany', language: 'de-DE' },
  { value: 'FR', label: 'France', language: 'fr-FR' },
];
const OBJECTIVES = ['More qualified leads', 'More online sales', 'More trial or demo sign-ups', 'Brand visibility in AI answers', 'Local enquiries'];
const MODES: Array<{ value: OnboardingPayload['mode']; label: string; description: string; budgetUsd: number }> = [
  { value: 'essentials', label: 'Essentials', description: 'Free-first. Weekly technical audit and research from your own data. No paid API calls.', budgetUsd: 0 },
  { value: 'professional', label: 'Professional', description: 'Adds weekly AI-answer monitoring for your top 5 buyer questions on connected engines.', budgetUsd: 50 },
  { value: 'autonomous', label: 'Autonomous', description: 'Daily audits and monitoring of your top 10 questions. Changes still require your approval.', budgetUsd: 150 },
];

const sourceLabel: Record<string, string> = {
  'json-ld': 'structured data', meta: 'meta tags', title: 'page title', heading: 'page heading', nav: 'site navigation',
  sitemap: 'sitemap', robots: 'robots.txt', link: 'site link', faq: 'FAQ markup', html: 'page HTML',
};
function evidenceLine(f: DiscoveryFinding<unknown>): string {
  const e = f.evidence[0];
  if (!e) return '';
  let path = e.url;
  try {
    path = new URL(e.url).pathname || '/';
  } catch { /* keep raw */ }
  return `From ${sourceLabel[e.source] ?? e.source} on ${path}: "${e.snippet}"`;
}

type Selection = Record<string, boolean>;
const initialSelection = (items: string[], preselect: (i: number) => boolean) => Object.fromEntries(items.map((v, i) => [v, preselect(i)]));

export function OnboardingView({ onCreated, onCancel }: { onCreated: (projectId: string, result: OnboardingResult) => void; onCancel?: () => void }) {
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState('');
  const [market, setMarket] = useState('UK');
  const [objective, setObjective] = useState(OBJECTIVES[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<SiteDiscovery | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [offerings, setOfferings] = useState<Selection>({});
  const [audiences, setAudiences] = useState<Selection>({});
  const [extraAudience, setExtraAudience] = useState('');
  const [competitors, setCompetitors] = useState<Selection>({});
  const [newCompetitor, setNewCompetitor] = useState({ name: '', domain: '' });
  const [manualCompetitors, setManualCompetitors] = useState<Array<{ name: string; domain: string }>>([]);
  const [keywords, setKeywords] = useState<Selection>({});
  const [prompts, setPrompts] = useState<Selection>({});
  const [mode, setMode] = useState<OnboardingPayload['mode']>('essentials');
  const [budgetUsd, setBudgetUsd] = useState('0');

  const language = MARKETS.find((m) => m.value === market)?.language ?? 'en-GB';

  async function analyse() {
    if (!url.trim()) return setError('Enter your website address.');
    setBusy(true);
    setError(null);
    try {
      const { discovery: d } = await ownveroRankApi.discoverSite(url.trim(), language);
      setDiscovery(d);
      setName(d.identity.name?.value ?? '');
      setDescription(d.identity.description?.value ?? '');
      setOfferings(initialSelection(d.offerings.map((o) => o.value), (i) => d.offerings[i]!.confidence !== 'low'));
      setAudiences(initialSelection(d.audiences.map((a) => a.value), (i) => d.audiences[i]!.confidence !== 'low'));
      setCompetitors(initialSelection(d.competitorCandidates.map((c) => c.value), () => true));
      setKeywords(initialSelection(d.seedKeywords.map((k) => k.term), () => true));
      setPrompts(initialSelection(d.seedPrompts.map((p) => p.text), () => true));
      setStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not analyse that website.');
    } finally {
      setBusy(false);
    }
  }

  const chosen = (sel: Selection) => Object.entries(sel).filter(([, on]) => on).map(([v]) => v);
  const selectedPrompts = useMemo(() => chosen(prompts), [prompts]);

  async function create() {
    if (!discovery || !name.trim()) return setError('Confirm the business name.');
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(budgetUsd) || Number(budgetUsd) > 100_000) {
      return setError('Enter a budget between 0 and 100,000 USD, with up to two decimal places.');
    }
    const paid = mode !== 'essentials' && Number(budgetUsd) > 0 && selectedPrompts.length > 0;
    if (paid && !window.confirm('Approve ' + (mode === 'professional' ? 'weekly' : 'daily') +
      ' monitoring on connected providers with a project budget of USD ' + budgetUsd +
      '? Prompts will be sent to providers. Choose Essentials to create a workspace without paid monitoring.')) return;
    setBusy(true);
    setError(null);
    try {
      const result = await ownveroRankApi.completeOnboarding({
        url: discovery.finalUrl,
        name: name.trim(),
        market,
        language,
        objective,
        mode,
        approvePaidMonitoring: paid,
        monthlyBudgetCents: Math.round((Number(budgetUsd) || 0) * 100),
        description,
        offerings: chosen(offerings),
        audiences: chosen(audiences),
        competitors: [...chosen(competitors).map((n) => ({ name: n, domain: '' })), ...manualCompetitors],
        keywords: chosen(keywords),
        prompts: selectedPrompts,
        pages: discovery.structure.samplePages.slice(0, 9),
      });
      onCreated(result.project.id, result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace creation failed.');
    } finally {
      setBusy(false);
    }
  }

  const checklist = (label: string, items: DiscoveryFinding[] | Array<{ value: string; source: string }>, sel: Selection, set: (s: Selection) => void, description?: string) =>
    items.length ? (
      <CheckboxList label={label} description={description} value={chosen(sel)} onChange={(vals) => set(Object.fromEntries(Object.keys(sel).map((k) => [k, vals.includes(k)])))} density="compact">
        {items.map((it) => {
          const value = it.value;
          const detail = 'evidence' in it ? evidenceLine(it) : `Suggested from ${it.source}`;
          return <CheckboxListItem key={value} value={value} label={value} description={<Text type="supporting" color="secondary">{detail}</Text>} />;
        })}
      </CheckboxList>
    ) : null;

  return (
    <Stack direction="vertical" gap={4}>
      <Stack gap={1}>
        <Stack direction="horizontal" justify="between" align="center" gap={2} wrap="wrap">
          <Heading level={2}>Add a website</Heading>
          {onCancel && <Button label="Cancel" variant="ghost" onClick={onCancel} />}
        </Stack>
        <Text color="secondary">Review what Ownvero Rank finds on your site before creating the project.</Text>
      </Stack>
      <Stepper activeStep={step} label="Onboarding progress">
        <Step step={0} label="Website" description="Address, market and goal" />
        <Step step={1} label="Review" description="Confirm what we found" />
        <Step step={2} label="Plan" description="Monitoring and budget" />
      </Stepper>
      {error && <Banner status="error" title="Something needs attention" description={error} />}

      {step === 0 && (
        <Card padding={5}>
          <Stack direction="vertical" gap={3}>
            <TextInput label="Website address" type="url" placeholder="yourcompany.com" value={url} onChange={setUrl} isRequired />
            <Grid columns={{ minWidth: 240, max: 2 }} gap={3}>
              <Selector label="Primary market" value={market} onChange={(v) => v && setMarket(v)} options={MARKETS.map((m) => ({ value: m.value, label: m.label }))} />
              <Selector label="Business objective" value={objective} onChange={(v) => v && setObjective(v)} options={OBJECTIVES} />
            </Grid>
            <Stack direction="horizontal" justify="end">
              <Button label={busy ? 'Reading homepage, robots.txt and sitemap…' : 'Analyse website'} variant="primary" isLoading={busy} onClick={() => void analyse()} />
            </Stack>
          </Stack>
        </Card>
      )}

      {step === 1 && discovery && (
        <Stack direction="vertical" gap={3}>
          {!discovery.reachable && (
            <Banner status="warning" title="We could not read this website" description="You can still continue by entering the details yourself, or go back and check the address." />
          )}
          {discovery.robots.blockedAiCrawlers.length > 0 && (
            <Banner
              status="warning"
              title={`robots.txt blocks ${discovery.robots.blockedAiCrawlers.join(', ')}`}
              description="These AI crawlers cannot read your site, which limits how AI answers can cite you. This will appear as an opportunity."
            />
          )}
          <Card padding={5}>
            <Stack direction="vertical" gap={3}>
              <Heading level={3}>Business</Heading>
              <TextInput
                label="Business name"
                value={name}
                onChange={setName}
                isRequired
                description={discovery.identity.name ? evidenceLine(discovery.identity.name) : 'Not stated on the site; please enter it.'}
              />
              <TextArea label="What you do" rows={2} value={description} onChange={setDescription} description={discovery.identity.description ? evidenceLine(discovery.identity.description) : 'No description found on the site.'} />
              <Text type="supporting" color="secondary">
                {discovery.structure.pageCount != null ? `${discovery.structure.pageCount.toLocaleString('en-GB')} pages in sitemap` : 'No sitemap found'}
                {discovery.businessTypes.length ? ` · Declared type: ${discovery.businessTypes.map((b) => b.value).join(', ')}` : ''}
                {discovery.pricing.pageUrl ? ' · Public pricing page found' : ''}
              </Text>
            </Stack>
          </Card>
          <Grid columns={{ minWidth: 300, max: 2 }} gap={3}>
            <Card padding={5}>
              <Stack direction="vertical" gap={3}>
                {checklist('Products and services', discovery.offerings, offerings, setOfferings) ?? <Text color="secondary">No products or services were identifiable from the homepage.</Text>}
                {checklist(
                  'Audiences',
                  [
                    ...discovery.audiences.map((a) => ({ value: a.value, source: evidenceLine(a) })),
                    ...Object.keys(audiences)
                      .filter((a) => !discovery.audiences.some((d) => d.value === a))
                      .map((value) => ({ value, source: 'Added by you' })),
                  ],
                  audiences,
                  setAudiences,
                )}
                <Stack direction="horizontal" gap={2} align="end">
                  <TextInput label="Add an audience" value={extraAudience} onChange={setExtraAudience} placeholder="e.g. independent filmmakers" />
                  <Button label="Add" variant="secondary" isDisabled={!extraAudience.trim()} onClick={() => { setAudiences({ ...audiences, [extraAudience.trim()]: true }); setExtraAudience(''); }} />
                </Stack>
              </Stack>
            </Card>
            <Card padding={5}>
              <Stack direction="vertical" gap={3}>
                {checklist('Competitors', discovery.competitorCandidates, competitors, setCompetitors) ?? <Text color="secondary">No competitors are named on your site.</Text>}
                {manualCompetitors.map((c, idx) => (
                  <Stack key={`${c.name}-${idx}`} direction="horizontal" justify="between" align="center" gap={2}>
                    <Text type="supporting">{c.name}{c.domain ? ` · ${c.domain}` : ''} (added by you)</Text>
                    <Button
                      label="Remove"
                      variant="ghost"
                      size="sm"
                      onClick={() => setManualCompetitors(manualCompetitors.filter((_, i) => i !== idx))}
                    />
                  </Stack>
                ))}
                <Grid columns={{ minWidth: 160, max: 2 }} gap={2}>
                  <TextInput label="Competitor name" value={newCompetitor.name} onChange={(v) => setNewCompetitor({ ...newCompetitor, name: v })} />
                  <TextInput label="Website" isOptional value={newCompetitor.domain} onChange={(v) => setNewCompetitor({ ...newCompetitor, domain: v })} />
                </Grid>
                <Stack direction="horizontal" justify="end">
                  <Button label="Add competitor" variant="secondary" isDisabled={!newCompetitor.name.trim()} onClick={() => { setManualCompetitors([...manualCompetitors, { name: newCompetitor.name.trim(), domain: newCompetitor.domain.trim() }]); setNewCompetitor({ name: '', domain: '' }); }} />
                </Stack>
              </Stack>
            </Card>
          </Grid>
          <Grid columns={{ minWidth: 300, max: 2 }} gap={3}>
            <Card padding={5}>
              {checklist('Starter keywords', discovery.seedKeywords.map((k) => ({ value: k.term, source: k.source })), keywords, setKeywords, 'Volumes and difficulty appear once a data provider is connected or you import them.') ?? <Text color="secondary">No starter keywords could be derived. Add keywords later in Research.</Text>}
            </Card>
            <Card padding={5}>
              {checklist('Buyer questions to monitor in AI answers', discovery.seedPrompts.map((p) => ({ value: p.text, source: p.source })), prompts, setPrompts) ?? <Text color="secondary">No buyer questions found. Add them later in Visibility.</Text>}
            </Card>
          </Grid>
          {discovery.gaps.length > 0 && (
            <Card padding={5}>
              <Stack direction="vertical" gap={1}>
                <Heading level={3}>What we could not confirm</Heading>
                {discovery.gaps.map((g) => (
                  <Text key={g} type="supporting" color="secondary">• {g}</Text>
                ))}
              </Stack>
            </Card>
          )}
          <Stack direction="horizontal" justify="between">
            <Button label="Back" variant="ghost" onClick={() => setStep(0)} />
            <Button label="Continue" variant="primary" isDisabled={!name.trim()} onClick={() => setStep(2)} />
          </Stack>
        </Stack>
      )}

      {step === 2 && (
        <Card padding={5}>
          <Stack direction="vertical" gap={4}>
            <RadioList
              label="How much should Ownvero Rank do automatically?"
              value={mode}
              onChange={(v) => {
                const m = MODES.find((x) => x.value === v)!;
                setMode(m.value);
                setBudgetUsd(String(m.budgetUsd));
              }}
            >
              {MODES.map((m) => (
                <RadioListItem key={m.value} value={m.value} label={m.label} description={m.description} />
              ))}
            </RadioList>
            <TextInput
              label="Provider budget (USD)"
              value={budgetUsd}
              onChange={setBudgetUsd}
              description="Ownvero Rank checks the provider budget before each request. Provider invoices can differ from usage estimates."
            />
            {mode !== 'essentials' && (
              <Text type="supporting" color="secondary">
                Monitoring uses connected OpenAI, Anthropic and DataForSEO accounts. Enter zero to skip paid monitoring.
              </Text>
            )}
            <Stack direction="horizontal" justify="between">
              <Button label="Back" variant="ghost" onClick={() => setStep(1)} />
              <Button label={busy ? 'Creating workspace and auditing key pages…' : 'Create workspace'} variant="primary" isLoading={busy} onClick={() => void create()} />
            </Stack>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
