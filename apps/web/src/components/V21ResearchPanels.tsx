import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { apiFetch } from '../api.js';

type CannibRow = {
  id: string;
  query: string;
  totalClicks: number;
  totalImpressions: number;
  competingUrlCount: number;
  topUrls: string;
};

type ProspectRow = {
  id: string;
  kind: string;
  referringDomain: string;
  targetUrl: string;
  status: string;
};

type DomainGraphRow = {
  domain: string;
  activeLinks: number;
  dofollowLinks: number;
  maxDomainRank: number | null;
  uniqueTargets: number;
};

type NapRow = {
  id: string;
  directory: string;
  status: string;
  observedName: string | null;
  observedPhone: string | null;
};

type ReviewRow = {
  id: string;
  locationName: string;
  reviewerName: string;
  rating: number;
  reviewText: string;
  replyStatus: string;
  draftReply: string | null;
};

type EcommerceRow = {
  id: string;
  platform: string;
  sku: string;
  title: string;
  priceAmount: number;
  currency: string;
  availability: string;
};

export function V21ResearchPanels({
  projectId,
  canEdit,
}: {
  projectId: string;
  canEdit: boolean;
}) {
  const [cannib, setCannib] = useState<CannibRow[]>([]);
  const [blSummary, setBlSummary] = useState<{ totalActiveLinks: number; referringDomains: number; dofollowRatioPct: number | null } | null>(null);
  const [blDomains, setBlDomains] = useState<DomainGraphRow[]>([]);
  const [prospects, setProspects] = useState<ProspectRow[]>([]);
  const [nap, setNap] = useState<NapRow[]>([]);
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [products, setProducts] = useState<EcommerceRow[]>([]);

  const [newProspectDomain, setNewProspectDomain] = useState('');
  const [newProspectTarget, setNewProspectTarget] = useState('');
  const [prospectraEndpoint, setProspectraEndpoint] = useState('');
  const [napDir, setNapDir] = useState('');
  const [napName, setNapName] = useState('');
  const [napPhone, setNapPhone] = useState('');
  const [syncPlatform, setSyncPlatform] = useState<'shopify' | 'woocommerce'>('shopify');
  const [storeBaseUrl, setStoreBaseUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ status: 'info' | 'error'; text: string } | null>(null);

  const loadAll = async () => {
    const pid = encodeURIComponent(projectId);
    const [cRes, bgRes, prRes, napRes, revRes, ecRes] = await Promise.allSettled([
      apiFetch<{ candidates?: Array<{ query: string; totalClicks: number; totalImpressions: number; urls: Array<{ url: string }> }> }>(`/api/projects/${pid}/research/cannibalisation`),
      apiFetch<{ summary: { totalActiveLinks: number; referringDomains: number; dofollowRatioPct: number | null }; topReferringDomains: DomainGraphRow[] }>(`/api/projects/${pid}/authority/backlink-graph`),
      apiFetch<{ prospects: ProspectRow[] }>(`/api/projects/${pid}/authority/prospects`),
      apiFetch<{ listings: NapRow[] }>(`/api/projects/${pid}/local/nap`),
      apiFetch<{ reviews: ReviewRow[] }>(`/api/projects/${pid}/local/reviews`),
      apiFetch<{ products: EcommerceRow[] }>(`/api/projects/${pid}/ecommerce/products`),
    ]);
    if (cRes.status === 'fulfilled') {
      setCannib(
        (cRes.value.candidates ?? []).slice(0, 20).map((c, idx) => ({
          id: `can_${idx}`,
          query: c.query,
          totalClicks: c.totalClicks,
          totalImpressions: c.totalImpressions,
          competingUrlCount: c.urls.length,
          topUrls: c.urls.slice(0, 2).map((u) => u.url).join(' · '),
        })),
      );
    }
    if (bgRes.status === 'fulfilled') {
      setBlSummary(bgRes.value.summary);
      setBlDomains(bgRes.value.topReferringDomains.slice(0, 15));
    }
    if (prRes.status === 'fulfilled') setProspects(prRes.value.prospects);
    if (napRes.status === 'fulfilled') setNap(napRes.value.listings);
    if (revRes.status === 'fulfilled') setReviews(revRes.value.reviews);
    if (ecRes.status === 'fulfilled') setProducts(ecRes.value.products);
  };

  useEffect(() => {
    void loadAll();
  }, [projectId]);

  async function addProspect() {
    if (!newProspectDomain.trim() || !newProspectTarget.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/authority/prospects`, {
        method: 'POST',
        body: JSON.stringify({
          kind: 'unlinked_mention',
          referringDomain: newProspectDomain.trim(),
          targetUrl: newProspectTarget.trim(),
        }),
      });
      setNewProspectDomain('');
      setNewProspectTarget('');
      await loadAll();
      setNotice({ status: 'info', text: 'Outreach prospect recorded for human review.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to add prospect.' });
    } finally {
      setBusy(false);
    }
  }

  async function approveProspect(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/authority/prospects/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
      });
      await loadAll();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Unable to approve prospect.' });
    } finally {
      setBusy(false);
    }
  }

  async function handoffProspectra(id: string) {
    if (!prospectraEndpoint.trim()) {
      setNotice({ status: 'error', text: 'Enter the PROSPECTRA HTTPS endpoint URL first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/integrations/prospectra/handoff`, {
        method: 'POST',
        body: JSON.stringify({ prospectId: id, endpointUrl: prospectraEndpoint.trim() }),
      });
      await loadAll();
      setNotice({ status: 'info', text: 'Approved prospect handed off to PROSPECTRA with signed receipt.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'PROSPECTRA handoff failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function addNapListing() {
    if (!napDir.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/local/nap`, {
        method: 'POST',
        body: JSON.stringify({
          directory: napDir.trim(),
          observedName: napName.trim() || undefined,
          observedPhone: napPhone.trim() || undefined,
        }),
      });
      setNapDir('');
      setNapName('');
      setNapPhone('');
      await loadAll();
      setNotice({ status: 'info', text: 'NAP listing audited against canonical business facts.' });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'NAP check failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function approveReview(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${encodeURIComponent(projectId)}/local/reviews/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
      });
      await loadAll();
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Review approval failed.' });
    } finally {
      setBusy(false);
    }
  }

  async function syncCatalogue() {
    if (!storeBaseUrl.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ syncedCount: number }>(`/api/projects/${encodeURIComponent(projectId)}/ecommerce/sync-catalogue`, {
        method: 'POST',
        body: JSON.stringify({ platform: syncPlatform, storeBaseUrl: storeBaseUrl.trim() }),
      });
      await loadAll();
      setNotice({ status: 'info', text: `Synchronised ${res.syncedCount} products from ${syncPlatform}.` });
    } catch (err) {
      setNotice({ status: 'error', text: err instanceof Error ? err.message : 'Catalogue sync failed.' });
    } finally {
      setBusy(false);
    }
  }

  const cannibCols: TableColumn<CannibRow>[] = [
    { key: 'query', header: 'Query', renderCell: (r) => <Text size="sm" weight="medium">{r.query}</Text> },
    { key: 'urls', header: 'Competing URLs', align: 'end', renderCell: (r) => <Text size="sm">{r.competingUrlCount}</Text> },
    { key: 'clicks', header: 'Clicks', align: 'end', renderCell: (r) => <Text size="sm">{r.totalClicks}</Text> },
    { key: 'top', header: 'Top URLs', renderCell: (r) => <Text size="xsm" color="secondary">{r.topUrls}</Text> },
  ];

  const domainCols: TableColumn<DomainGraphRow>[] = [
    { key: 'domain', header: 'Referring domain', renderCell: (r) => <Text size="sm" weight="medium">{r.domain}</Text> },
    { key: 'active', header: 'Links', align: 'end', renderCell: (r) => <Text size="sm">{r.activeLinks}</Text> },
    { key: 'dofollow', header: 'Dofollow', align: 'end', renderCell: (r) => <Text size="sm">{r.dofollowLinks}</Text> },
    { key: 'da', header: 'Domain rank (provider)', align: 'end', renderCell: (r) => <Text size="sm">{r.maxDomainRank ?? '—'}</Text> },
  ];

  const prospectCols: TableColumn<ProspectRow>[] = [
    { key: 'domain', header: 'Domain', renderCell: (r) => <Text size="sm" weight="medium">{r.referringDomain}</Text> },
    { key: 'kind', header: 'Kind', renderCell: (r) => <Token size="sm" label={r.kind.replaceAll('_', ' ')} /> },
    { key: 'status', header: 'Status', renderCell: (r) => <Token size="sm" color={r.status === 'approved' ? 'green' : 'default'} label={r.status} /> },
    {
      key: 'act',
      header: 'Actions',
      align: 'end',
      renderCell: (r) =>
        canEdit ? (
          <Stack direction="horizontal" gap={1} justify="end">
            {r.status !== 'approved' && r.status !== 'sent_manual' && (
              <Button size="sm" variant="ghost" label="Approve" isDisabled={busy} onClick={() => void approveProspect(r.id)} />
            )}
            {r.status === 'approved' && (
              <Button size="sm" variant="secondary" label="PROSPECTRA handoff" isDisabled={busy} onClick={() => void handoffProspectra(r.id)} />
            )}
          </Stack>
        ) : (
          <Text size="xsm" color="secondary">Read-only</Text>
        ),
    },
  ];

  const napCols: TableColumn<NapRow>[] = [
    { key: 'dir', header: 'Directory', renderCell: (r) => <Text size="sm" weight="medium">{r.directory}</Text> },
    { key: 'name', header: 'Observed name', renderCell: (r) => <Text size="sm">{r.observedName ?? '—'}</Text> },
    { key: 'phone', header: 'Phone', renderCell: (r) => <Text size="sm">{r.observedPhone ?? '—'}</Text> },
    { key: 'status', header: 'Consistency', renderCell: (r) => <Token size="sm" color={r.status === 'consistent' ? 'green' : 'red'} label={r.status} /> },
  ];

  const prodCols: TableColumn<EcommerceRow>[] = [
    { key: 'sku', header: 'SKU', renderCell: (r) => <Text size="sm" weight="medium">{r.sku}</Text> },
    { key: 'title', header: 'Product', renderCell: (r) => <Text size="sm">{r.title}</Text> },
    { key: 'price', header: 'Price', align: 'end', renderCell: (r) => <Text size="sm">{r.currency} {r.priceAmount.toFixed(2)}</Text> },
    { key: 'stock', header: 'Availability', renderCell: (r) => <Token size="sm" color={r.availability === 'in_stock' ? 'green' : 'yellow'} label={r.availability.replaceAll('_', ' ')} /> },
  ];

  return (
    <Stack gap={4}>
      {notice && <Banner status={notice.status} title={notice.status === 'error' ? 'Research error' : 'Updated'} description={notice.text} />}

      <Card padding={4}>
        <Stack gap={3}>
          <Text size="base" weight="semibold">Canonical-aware keyword cannibalisation</Text>
          {cannib.length > 0 ? (
            <Table idKey="id" density="compact" data={cannib} columns={cannibCols} />
          ) : (
            <Text size="sm" color="secondary">No multi-URL canonical cannibalisation conflicts detected in imported search performance.</Text>
          )}
        </Stack>
      </Card>

      <Card padding={4}>
        <Stack gap={3}>
          <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={2}>
            <Stack gap={1}>
              <Text size="base" weight="semibold">Backlink graph, authority & PROSPECTRA outreach pipeline</Text>
              <Text size="sm" color="secondary">Human approval is mandatory before any prospect handoff to PROSPECTRA.</Text>
            </Stack>
            {blSummary && (
              <Stack direction="horizontal" gap={1.5} wrap="wrap">
                <Token size="sm" label={`${blSummary.referringDomains} domains`} />
                <Token size="sm" label={`${blSummary.totalActiveLinks} active links`} />
                <Token size="sm" label={`Dofollow: ${blSummary.dofollowRatioPct ?? '—'}%`} />
              </Stack>
            )}
          </Stack>
          {blDomains.length > 0 && <Table idKey="domain" density="compact" data={blDomains} columns={domainCols} />}
          {canEdit && (
            <>
              <Divider />
              <Grid columns={{ minWidth: 160, max: 4 }} gap={2} align="end">
                <TextInput label="Referring domain" value={newProspectDomain} onChange={setNewProspectDomain} placeholder="trade-news.example" />
                <TextInput label="Target URL" value={newProspectTarget} onChange={setNewProspectTarget} placeholder="https://example.co.uk/guide" />
                <TextInput label="PROSPECTRA HTTPS endpoint" value={prospectraEndpoint} onChange={setProspectraEndpoint} placeholder="https://prospectra.internal/handoff" />
                <Button label="Add prospect" variant="secondary" isDisabled={busy || !newProspectDomain.trim() || !newProspectTarget.trim()} onClick={() => void addProspect()} />
              </Grid>
            </>
          )}
          {prospects.length > 0 && <Table idKey="id" density="compact" data={prospects} columns={prospectCols} />}
        </Stack>
      </Card>

      <Card padding={4}>
        <Stack gap={3}>
          <Text size="base" weight="semibold">Local NAP consistency, review inbox & ecommerce sync</Text>
          {canEdit && (
            <Grid columns={{ minWidth: 150, max: 4 }} gap={2} align="end">
              <TextInput label="Directory" value={napDir} onChange={setNapDir} placeholder="Apple Maps / Yelp" />
              <TextInput label="Observed name" value={napName} onChange={setNapName} placeholder="Harbourline Drainage" />
              <TextInput label="Observed phone" value={napPhone} onChange={setNapPhone} placeholder="0161 555 0199" />
              <Button label="Audit NAP" variant="secondary" isDisabled={busy || !napDir.trim()} onClick={() => void addNapListing()} />
            </Grid>
          )}
          {nap.length > 0 && <Table idKey="id" density="compact" data={nap} columns={napCols} />}
          {reviews.length > 0 && (
            <Stack gap={2}>
              <Text size="sm" weight="semibold">Approval-gated review inbox ({reviews.length})</Text>
              {reviews.slice(0, 5).map((rev) => (
                <Card key={rev.id} padding={2}>
                  <Stack direction="horizontal" justify="between" align="center" gap={2} wrap="wrap">
                    <Stack gap={0.5}>
                      <Text size="sm" weight="medium">{rev.reviewerName} · {rev.rating}/5 ({rev.locationName})</Text>
                      <Text size="xsm" color="secondary">{rev.reviewText}</Text>
                    </Stack>
                    <Stack direction="horizontal" gap={1} align="center">
                      <Token size="sm" label={rev.replyStatus} />
                      {canEdit && rev.replyStatus === 'drafted' && (
                        <Button size="sm" variant="secondary" label="Approve reply" isDisabled={busy} onClick={() => void approveReview(rev.id)} />
                      )}
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
          <Divider />
          {canEdit && (
            <Grid columns={{ minWidth: 160, max: 3 }} gap={2} align="end">
              <Selector
                label="Ecommerce platform"
                value={syncPlatform}
                onChange={(v) => { if (v === 'shopify' || v === 'woocommerce') setSyncPlatform(v); }}
                options={[
                  { value: 'shopify', label: 'Shopify Admin REST' },
                  { value: 'woocommerce', label: 'WooCommerce REST' },
                ]}
              />
              <TextInput label="Store HTTPS URL" value={storeBaseUrl} onChange={setStoreBaseUrl} placeholder="https://shop.example.co.uk" />
              <Button label="Sync catalogue" variant="secondary" isDisabled={busy || !storeBaseUrl.trim()} onClick={() => void syncCatalogue()} />
            </Grid>
          )}
          {products.length > 0 && <Table idKey="id" density="compact" data={products.slice(0, 15)} columns={prodCols} />}
        </Stack>
      </Card>
    </Stack>
  );
}
