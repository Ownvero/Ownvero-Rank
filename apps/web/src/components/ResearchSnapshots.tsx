import { useEffect, useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Grid } from '@astryxdesign/core/Grid';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { apiFetch, type ProjectRecord } from '../api.js';
import { useNavigation } from '../navigation.js';
import { LocalRankGridMap } from './LocalRankGridMap.js';

const kinds = {
  links: { label:'Backlink history', note:'Use one row per referring and target URL pair. Include the target HTTP status when known. Mark complete only for a full inventory within this scope.' },
  local: { label:'Local rankings', note:'Include every grid point per business and query. Leave rank blank for unobserved points. Enter decimal coordinates, device, search engine and language.' },
  products: { label:'Product offers', note:'Use one row per SKU and variant. Enter ISO currencies, decimal prices and in_stock, out_of_stock, preorder or backorder. Leave missing page evidence blank.' },
};
type Kind = keyof typeof kinds;
type Summary = { id:string; kind:Kind; day:string; cohort:string; source:string; coverage:string; count:number; digest:string; createdAt:string };
type Listing = {items:Summary[]; columns:string[]; canEdit:boolean};
type Observation = Record<string,string>;
type Finding = {current:Observation|null; previous:Observation|null; state:string; sharedUrl?:boolean};
type Result = {snapshot:Summary; prior:Summary|null; comparable:boolean; rows:Finding[]; metrics?:Record<string,number>};
type Props = {project:ProjectRecord; filters:Record<string,unknown>; change:(patch:Record<string,string>)=>void; refresh:()=>Promise<void>};
const human = (s:string) => s.replaceAll('_',' ');
const errorText = (e:unknown) => e instanceof Error ? e.message : 'Could not load this inventory.';
function download(file: Blob, filename:string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = filename;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}

export function ResearchSnapshots(props:Props) {
  const kind = Object.hasOwn(kinds,String(props.filters.dataset)) ? props.filters.dataset as Kind : 'links';
  return <Stack gap={4}>
    <Stack direction="horizontal" align="end" justify="between" wrap="wrap" gap={3}>
      <Stack gap={1}>
        <Text size="lg" weight="semibold">Compare inventories</Text>
        <Text size="sm" color="secondary">Imported observations stay separate from live provider results.</Text>
      </Stack>
      <Selector label="Evidence type" value={kind} presentation="adaptive"
        onChange={v=>{if (v) props.change({dataset:v,snapshot:''});}}
        options={Object.entries(kinds).map(([value,k])=>({value,label:k.label}))}/>
    </Stack>
    <Divider/>
    <Inventory {...props} key={kind} kind={kind}/>
  </Stack>;
}

function Inventory({kind,project,filters,change,refresh}:Props & {kind:Kind}) {
  const {go} = useNavigation();
  const base = '/api/projects/'+encodeURIComponent(project.id)+'/research/snapshots';
  const [listing,setListing] = useState<Listing>();
  const [result,setResult] = useState<Result>();
  const [editing,setEditing] = useState(false);
  const [source,setSource] = useState('');
  const [cohort,setCohort] = useState('');
  const [day,setDay] = useState('');
  const [complete,setComplete] = useState(false);
  const [authorised,setAuthorised] = useState(false);
  const [csv,setCsv] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [revision,update] = useState(0);
  const [focus,setFocus] = useState<number>();
  const [page,setPage] = useState(0);
  const [query,setQuery] = useState('');
  const [state,setState] = useState('');
  const selected = typeof filters.snapshot === 'string' && filters.snapshot || listing?.items[0]?.id;
  useEffect(()=>{
    let active = true;
    apiFetch<Listing>(base+'?kind='+kind).then(data=>{if(active) setListing(data);})
      .catch(e=>{if(active) setError(errorText(e));});
    return ()=>{active=false;};
  },[base,kind,revision]);
  useEffect(()=>{
    let active = true;
    setPage(0); setQuery(''); setState(''); setFocus(undefined); setResult(undefined);
    if (selected) apiFetch<Result>(base+'/'+encodeURIComponent(selected)).then(data=>{
      if (!active) return;
      if (data.snapshot.kind !== kind) throw new Error('Choose an inventory from this evidence type.');
      setResult(data);
    }).catch(e=>{if(active) setError(errorText(e));});
    return ()=>{active=false;};
  },[selected,base,kind,revision]);
  const current = result?.snapshot.id === selected ? result : undefined;
  const item = focus === undefined ? undefined : current?.rows[focus];
  const header = listing?.columns.join(',') || '';
  const run = async (f:()=>Promise<void>) => {
    setError(''); setBusy(true);
    try { await f(); } catch(e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  async function save() {
    const saved = await apiFetch<{id:string}>(base,{method:'POST',body:JSON.stringify({
      source,day,cohort,csv,kind,authorised,coverage:complete?'complete':'sample',
    })});
    setCsv(''); setDay(''); setAuthorised(false); setComplete(false); setEditing(false);
    change({snapshot:saved.id}); update(x=>x+1);
  }
  async function exportFile() {
    const res = await fetch(base+'/'+encodeURIComponent(selected!)+'/export.xlsx',{
      credentials:'same-origin',headers:{'x-ownvero-rank-tenant':project.tenantId},
    });
    if (!res.ok || !res.headers.get('content-type')?.includes('spreadsheetml.sheet')) throw new Error('Workbook unavailable. Check project access and export limits.');
    download(await res.blob(),kind+'-'+current!.snapshot.day+'.xlsx');
  }
  const visible = (current?.rows || []).map((r,index)=>({...r,index,record:(r.current ?? r.previous)!}))
    .filter(r=>(!state || r.state===state) && (!query || Object.values(r.record).some(s=>s.toLowerCase().includes(query.toLowerCase()))));
  const columns:TableColumn<typeof visible[number]>[] = [
    {key:'subject',header:kind==='links'?'Referring URL':kind==='local'?'Business and query':'SKU and variant', renderCell:r=>
      <Text size="sm" wordBreak="break-word">{kind==='links'?r.record.source_url:kind==='local'?
        [r.record.business,r.record.query].join(' · '):[r.record.sku,r.record.variant].filter(Boolean).join(' · ')}</Text>},
    {key:'context',header:kind==='links'?'Target':kind==='local'?'Location and point':'Feed → page',renderCell:({record:r})=>
      <Text size="sm" hasTabularNumbers wordBreak="break-word">{kind==='links'?r.target_url:kind==='local'?
        [r.location,r.latitude,r.longitude].join(' · '):[r.currency,r.feed_price,'→',r.page_currency,r.page_price||'—'].join(' ')}</Text>},
    {key:'metric',header:kind==='local'?'Prior → rank':kind==='links'?'Prior → HTTP':'Page stock',renderCell:r=>
      <Text size="sm" hasTabularNumbers>{kind==='products'?human(r.record.page_availability||'—'):
        [r.previous?.[kind==='local'?'rank':'http_status']||'—',r.current?.[kind==='local'?'rank':'http_status']||'—'].join(' → ')}</Text>},
    {key:'state',header:'Finding',renderCell:r=><Text size="sm" weight="medium">{r.state}{r.sharedUrl?' · Shared URL':''}</Text>},
    {key:'evidence',header:'Details',renderCell:r=><Button label="Inspect" size="sm" variant="ghost" onClick={()=>{setError('');setFocus(r.index);}}/>},
  ];
  const size = 20;
  const notice = error && <Banner status="error" title="Inventory unavailable" description={error}/>;
  return <Stack gap={4}>
    {!item && notice}
    {!listing && !error && <Text>Loading inventories…</Text>}
    {listing && <>
      <Stack direction="horizontal" wrap="wrap" gap={2} align="end">
        {!!listing.items.length && <Selector label="Observation" presentation="adaptive" value={selected}
          options={listing.items.map(i=>({value:i.id,label:[i.day,i.source,i.cohort].join(' · ')}))}
          onChange={v=>{if(v){setError('');change({snapshot:v});}}}/>}
        {listing.canEdit && !!listing.items.length && <Button label={editing?'Hide import':'Import snapshot'} onClick={()=>setEditing(!editing)} />}
        {current && <Button label="Export XLSX" isDisabled={busy} onClick={()=>void run(exportFile)}/>}
      </Stack>
      {!listing.items.length && !listing.canEdit && <Text>No inventories yet. An analyst can import an authorised CSV.</Text>}
      {listing.canEdit && (editing || !listing.items.length) && <Stack gap={3}>
        <Text weight="medium">Import {kinds[kind].label.toLowerCase()}</Text>
        <Text size="sm" color="secondary">{kinds[kind].note}</Text>
        <Grid columns={{minWidth:180,max:3}} gap={3}>
          <TextInput label="Data source" value={source} onChange={setSource} placeholder="Export provider"/>
          <TextInput label="Scope and filters" value={cohort} onChange={setCohort} placeholder="Use the same scope each time"/>
          <TextInput label="Observation date" value={day} onChange={setDay} placeholder="YYYY-MM-DD"/>
        </Grid>
        <Stack direction="horizontal" align="center" wrap="wrap" gap={2}>
          <Button size="sm" label="Download CSV header" onClick={()=>download(new Blob([header+'\r\n'],{type:'text/csv'}),kind+'.csv')}/>
          <Text size="sm" wordBreak="break-word">{header}</Text>
        </Stack>
        <TextArea label="CSV with header" value={csv} onChange={setCsv} rows={4} description="Up to 5,000 rows. Keep private credentials and personal data out of imports."/>
        <CheckboxInput label="This export covers the complete scope" value={complete} onChange={setComplete}/>
        <CheckboxInput label="I have permission to store and export these observations" value={authorised} onChange={setAuthorised}/>
        <Stack align="start"><Button label="Save inventory" variant="primary" isDisabled={busy||!authorised||!source.trim()||!cohort.trim()||!day||!csv}
          onClick={()=>void run(save)}/></Stack>
      </Stack>}
      {selected && !current && !error && <Text>Reading observations…</Text>}
      {current && <>
        <Stack gap={1}>
          <Text weight="medium" hasTabularNumbers>{current.snapshot.count} records · {current.snapshot.coverage} · {current.snapshot.day}
            {current.prior?' compared with '+current.prior.day:' · First observation in this series'}</Text>
          {kind==='links' && <Text size="sm" color="secondary">{current.comparable?'Gains and losses apply only within these two complete inventories.':'Two complete inventories are needed to infer gains and losses.'}</Text>}
          {kind==='local' && <Text size="sm">{current.metrics?.topThree} of {current.metrics?.observed} reported ranks in the top three · {current.metrics?.missing} without a rank</Text>}
          {kind==='products' && <Text size="sm">{current.metrics?.sharedUrls} landing URLs shared by multiple offers · A shared URL may be intentional for variants.</Text>}
        </Stack>
        <Grid columns={{minWidth:170,max:2}} gap={3}>
          <TextInput type="search" label="Filter observations" value={query} onChange={v=>{setPage(0);setQuery(v);}}/>
          <Selector label="Finding" value={state||'all'} onChange={v=>{setPage(0);setState(v==='all'?'':v||'');}} presentation="adaptive"
            options={[{value:'all',label:'All findings'},...[...new Set(current.rows.map(r=>r.state))].map(value=>({value,label:value}))]}/>
        </Grid>
        {kind === 'local' && visible.length > 0 && (
          <LocalRankGridMap
            points={visible.map((r) => ({
              index: r.index,
              business: r.record.business || 'Business',
              query: r.record.query || '',
              location: r.record.location || '',
              lat: Number.parseFloat(r.record.latitude || ''),
              lng: Number.parseFloat(r.record.longitude || ''),
              rank: r.current?.rank ? Number.parseInt(r.current.rank, 10) : null,
              priorRank: r.previous?.rank ? Number.parseInt(r.previous.rank, 10) : null,
              state: r.state,
            }))}
            onSelect={(idx) => { setError(''); setFocus(idx); }}
          />
        )}
        <Stack isScrollable><Table idKey="index" density="compact" data={visible.slice(page*size,page*size+size)} columns={columns}/></Stack>
        <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
          <Text size="sm">{visible.length} matching · Page {page+1} of {Math.max(1,Math.ceil(visible.length/size))}</Text>
          <Button label="Previous" size="sm" isDisabled={!page} onClick={()=>setPage(page-1)}/>
          <Button label="Next" size="sm" isDisabled={(page+1)*size>=visible.length} onClick={()=>setPage(page+1)}/>
        </Stack>
      </>}
      {item && current && <Drawer isOpen label="Observation evidence" onOpenChange={()=>setFocus(undefined)}>
        <Layout header={<DrawerHeader title="Observation evidence" onOpenChange={()=>setFocus(undefined)}/>}
          content={<LayoutContent><Stack gap={3}>
            <Text weight="semibold">{item.state}</Text>
            <Text size="sm" wordBreak="break-word">{current.snapshot.source} · {current.snapshot.cohort} · Imported {current.snapshot.createdAt}</Text>
            {listing.columns.map(col=><Stack gap={1} key={col}>
              <Text weight="medium" size="sm">{human(col)}</Text>
              <Text size="sm" wordBreak="break-word">{current.snapshot.day} · {item.current?.[col]||'—'}</Text>
              {current.prior && <Text size="sm" color="secondary" wordBreak="break-word">{current.prior.day} · {item.previous?.[col]||'—'}</Text>}
            </Stack>)}
            {notice}
            {listing.canEdit && <Button label="Start review" variant="primary" isDisabled={busy} onClick={()=>void run(async()=>{
              const response = await apiFetch<{id:string}>(base+'/'+current.snapshot.id+'/review',{method:'POST',body:JSON.stringify({index:focus,priorId:current.prior?.id||null})});
              await refresh();
              go('opportunities',{opportunity:response.id});
            })}/>}
          </Stack></LayoutContent>}/>
      </Drawer>}
    </>}
  </Stack>;
}
