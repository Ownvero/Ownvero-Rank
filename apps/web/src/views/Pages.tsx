import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Search, ListChecks } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Stack } from '@astryxdesign/core/Stack';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import type { PageSegment, PageRecord, PageInventory, PageInvestigation } from '@ownvero-rank/contracts';
import { apiFetch, type OverviewResponse } from '../api.js';
import { evidenceSource, sources, money, dateLabel } from '../evidence.js';
import { routeQuery, useMedia, useNavigation } from '../navigation.js';

/** When a precomputed inventory is still being prepared or refreshed, how long to wait before asking again. */
export function refreshDelay(inventory: PageInventory | undefined): number | null {
  const state = inventory?.freshness?.state;
  if (state === 'building') return Math.max(1000, inventory?.freshness?.retryAfterMs ?? 2000);
  if (state === 'stale') return 4000;
  return null;
}
const isBuilding = (inventory: PageInventory | undefined) => inventory?.freshness?.state === 'building';

const segmentLabels = {all:'All pages',fix:'Audit issues',near:'Positions 4–10',declining:'Rank declines',cited:'Cited in AI',converting:'Conversions',unreviewed:'No audit',coverage:'Conversions without an audit',attention:'Conversions with issues or rank losses'};
const order = {attention:'Needs attention',clicks:'Imported clicks',revenue:'Conversion value',cited:'AI citations',readiness:'Lowest readiness',url:'URL'};
const number=(v:number|null)=>v==null?'—':v.toLocaleString('en-GB');
export function pagePath(url:string,domain:string) {
  try {const u=new URL(url); return (u.hostname===domain?'':u.hostname)+u.pathname+u.search+u.hash;}catch{return url;}
}
function Detail({item, data, onReview, busy}:{
  item:PageInvestigation;data:OverviewResponse;onReview:()=>void;busy:boolean;
}) {
  const {go,route}=useNavigation();
  const {page:p,advice}=item;
  const source=evidenceSource(data,route.filters.source);
  return <Stack gap={4}>
    <Stack gap={1}>
      {p.title&&<Text size="lg" weight="semibold">{p.title}</Text>}
      <Text size="sm" color="secondary" wordBreak="break-word">{p.url}</Text>
      <Text size="sm" color="secondary">{sources.find(s=>s.value===source)?.label} · {route.range==='all'?'All time':'Last '+parseInt(route.range,10)+' days'}</Text>
    </Stack>
    <Card variant="muted" padding={4}><Stack gap={2}>
      <Text weight="semibold">{advice.title}</Text><Text size="sm">{advice.reason} {advice.next}</Text>
      <Text size="sm" color="secondary">Check afterwards · {advice.verify}</Text>
      {p.task?<Button label="Open active review" variant="primary" onClick={()=>go('opportunities',{opportunity:p.task})}/>:
        item.canEdit&&<Button label="Start my review" icon={<Icon icon={ListChecks} size="sm"/>} variant="primary" isLoading={busy} onClick={onReview}/>}
      {!p.task&&item.canEdit&&<Text size="xsm" color="secondary">Adds this page and a snapshot of its evidence to your opportunities.</Text>}
    </Stack></Card>
    <Grid columns={2} gap={3}>{[
      ['Tracked keywords',number(p.terms)],['Citing answers',number(p.citations)],
      ['Referring domains',number(p.domains)],['Conversion value',p.revenue==null?'—':money(p.revenue,data.project.currency)],
    ].map(([label,value])=><Stack key={label} gap={0.5}><Text size="sm" color="secondary">{label}</Text><Text size="lg" weight="semibold" hasTabularNumbers>{value}</Text></Stack>)}</Grid>
    <Divider/>
    <Text weight="semibold">Technical evidence</Text>
    {p.auditId?<Stack gap={2}>
      <Text size="sm">HTTP {p.status} · Readiness {p.readiness}/100 · {p.audited&&dateLabel(p.audited)}</Text>
      {item.issues.map((issue,i)=><Stack key={i} gap={1}>
        <Text size="sm" weight="medium">{issue.severity} · {issue.message || issue.code}</Text>
        <Text size="sm" color="secondary" wordBreak="break-word">{issue.recommendation}</Text>
      </Stack>)}
      <Button label="Inspect audit" variant="secondary" onClick={()=>go('website',{tab:'audits',audit:p.auditId})}/>
    </Stack>:<Text size="sm" color="secondary">No audit for this exact URL and period.</Text>}
    <Divider/>
    <Text weight="semibold">Organic search</Text>
    {!item.terms.length&&!item.searches.length&&<Text size="sm" color="secondary">No tracked terms or matching imports.</Text>}
    {item.terms.map(t=><Stack key={t.id} direction="horizontal" wrap="wrap" align="center" justify="between" gap={1}>
      <Button variant="ghost" size="sm" label={t.term} onClick={()=>go('research',{keywordId:t.id})}/>
      <Text size="sm" hasTabularNumbers>{t.previous?'#'+t.previous+' → ':''}{t.rank?'#'+t.rank:'No rank'}</Text>
    </Stack>)}
    {!!item.searches.length&&<>
      <Text size="sm" color="secondary">Search Console import{item.latestImport?' through '+dateLabel(item.latestImport):''} · {number(p.clicks)} clicks on {number(p.impressions)} impressions</Text>
      {item.searches.map(t=><Text key={t.query} size="sm" wordBreak="break-word">{t.query} · {number(t.clicks)} clicks</Text>)}
      {p.url.length<=512&&<Button label="Review search history" variant="secondary" onClick={()=>go('research',{tab:'performance',dimension:'page',term:p.url,period:route.range})}/>}
    </>}
    <Divider/>
    <Text weight="semibold">Citing answers</Text>
    {!item.answers.length&&<Text color="secondary" size="sm">No matching citations in the selected answers.</Text>}
    {item.answers.map(a=><Stack key={a.id} gap={1}>
      <Text size="sm" wordBreak="break-word">{a.query}</Text>
      <Stack align="start"><Button label={a.engine.replaceAll('_',' ')+' · '+dateLabel(a.date)} icon={<Icon icon={ArrowUpRight} size="sm"/>}
        size="sm" variant="ghost" onClick={()=>go('visibility',{answer:a.id,source})}/></Stack>
    </Stack>)}
    {!!item.sources.length&&<><Divider/><Text weight="semibold">Active backlinks</Text>
      {item.sources.map((l,i)=><Text key={i} size="sm" wordBreak="break-word">{l.domain} · {l.anchor||'No anchor text'}</Text>)}</>}
    {!!item.events.length&&<><Divider/><Text weight="semibold">Recorded conversions</Text>
      {item.events.map((v,i)=><Text key={i} size="sm">{dateLabel(v.date)} · {v.channel.replaceAll('_',' ')} · {money(v.value,data.project.currency)}</Text>)}</>}
    <Text size="sm" color="secondary">Up to 20 tracked terms and 15 rows per other evidence type. A shared page URL does not establish which visit caused a conversion.</Text>
  </Stack>;
}

function ConversionLinks({inventory,open}:{inventory:PageInventory;open:(segment:PageSegment)=>void}) {
  const {route}=useNavigation();
  const {coverage,attention}=inventory.counts;
  if (!coverage && !attention) return null;
  return <Stack direction="horizontal" wrap="wrap" gap={3} align="center">
    {([['attention',attention],['coverage',coverage]] as const).map(([key,count])=>count>0&&
      <Link size="sm" key={key} weight="medium" href={routeQuery({section:'pages',tenant:route.tenant,project:route.project,range:inventory.range,
        filters:{source:inventory.source,segment:key,sort:'revenue',q:route.section==='pages'?route.filters.q:undefined}})}
        onClick={e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();open(key);}}>
        {count} converting {count===1?'page':'pages'} {key==='attention'?'with issues or rank losses':'without an audit'}
      </Link>)}
  </Stack>;
}

export function Pages({data,onRefresh}:{data:OverviewResponse;onRefresh:()=>Promise<void>}) {
  const {route,filter,go}=useNavigation();
  const source=evidenceSource(data,route.filters.source);
  const small=useMedia('(max-width: 55rem)');
  const medium=useMedia('(max-width: 79rem)');
  const key=String(route.filters.pageKey??'');
  const q=String(route.filters.q??'').slice(0,160);
  const sort=Object.hasOwn(order,String(route.filters.sort))?String(route.filters.sort):'attention';
  const segment:PageSegment=Object.hasOwn(segmentLabels,String(route.filters.segment))?route.filters.segment as PageSegment:'all';
  const page=/^[1-9]\d{0,5}$/.test(String(route.filters.page))?String(route.filters.page):'1';
  const [inventory,setInventory]=useState<PageInventory>();
  const [item,setItem]=useState<PageInvestigation>();
  const [problem,setProblem]=useState('');
  const [detailError,setDetailError]=useState('');
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(0);
  const api='/api/projects/'+encodeURIComponent(data.project.id)+'/pages';
  const scope='?'+new URLSearchParams({source,range:route.range});
  const list=api+scope+'&'+new URLSearchParams({q,segment,sort,page});
  const detail=api+'/'+encodeURIComponent(key);
  const shownList=useRef('');
  useEffect(()=>{
    const abort=new AbortController();
    // A background refresh of the same list keeps the current table on screen.
    if(shownList.current!==list){setInventory(undefined);shownList.current=list;}
    setProblem('');
    let again:ReturnType<typeof setTimeout>|undefined;
    const timer=setTimeout(()=>void apiFetch<PageInventory>(list,{signal:abort.signal})
      .then(v=>{
        if(abort.signal.aborted)return;
        setInventory(v);
        const delay=refreshDelay(v);
        if(delay!==null)again=setTimeout(()=>setRetry(r=>r+1),delay);
      })
      .catch(e=>{if(!abort.signal.aborted)setProblem(e.message);}),130);
    return ()=>{abort.abort();clearTimeout(timer);if(again)clearTimeout(again);};
  },[list,retry,data]);
  useEffect(()=>{
    setItem(undefined);setDetailError('');
    if(!key)return;
    const abort=new AbortController();
    void apiFetch<PageInvestigation>(detail+scope,{signal:abort.signal}).then(v=>{if(!abort.signal.aborted)setItem(v);})
      .catch(e=>{if(!abort.signal.aborted)setDetailError(e.message);});
    return ()=>abort.abort();
  },[detail,scope,data]);
  async function review(){
    if(busy||!key||item?.page.key!==key)return;
    setBusy(true);setDetailError('');
    const location=window.location.href;
    try{
      const task=await apiFetch<{id:string}>(detail+'/review'+scope,{method:'POST'});
      await onRefresh();
      if(window.location.href===location)go('opportunities',{opportunity:task.id});
    }catch(e){setDetailError(e instanceof Error?e.message:'Unable to start the review.');}
    finally{setBusy(false);}
  }
  function change(patch:Record<string,string>){filter({page:'',pageKey:'',...patch});}
  const cols:TableColumn<PageRecord>[]=[
    {key:'url',header:'Page',width:proportional(3,{minWidth:small?144:245}),renderCell:p=>
      <Stack gap={1}>
        <Link weight="semibold" size="sm" href={routeQuery({...route,filters:{...route.filters,pageKey:p.key}})}
          onClick={event=>{if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;event.preventDefault();filter({pageKey:p.key},true);}}>
          <Text size="sm" color="inherit" weight="medium" maxLines={2} wordBreak="break-word">{pagePath(p.url,data.project.primaryDomain)}</Text>
        </Link>
        <Text size="xsm" color="secondary" maxLines={1}>{p.task?'In review':p.title||(!p.auditId?'No matching audit':'Untitled page')}</Text>
      </Stack>},
    {key:'readiness',header:'Ready',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{p.readiness==null?'—':p.readiness+'/100'}</Text>},
    {key:'issues',header:'Issues',align:'end',renderCell:p=><Text size="sm" weight={p.issues?'semibold':'normal'} hasTabularNumbers>{number(p.issues)}</Text>},
    {key:'bestRank',header:'Best rank',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{p.bestRank?'#'+p.bestRank:'—'}</Text>},
    {key:'terms',header:'Terms',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.terms)}</Text>},
    {key:'citations',header:'Cited',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.citations)}</Text>},
    {key:'domains',header:'Domains',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.domains)}</Text>},
    {key:'clicks',header:'Clicks',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.clicks)}</Text>},
    {key:'revenue',header:'Value',align:'end',renderCell:p=><Text size="sm" weight="medium" hasTabularNumbers>{p.revenue==null?'—':money(p.revenue,data.project.currency)}</Text>},
  ];
  const shown=cols.filter(c=>small?['url','issues','citations'].includes(c.key):medium?!['terms','domains','bestRank'].includes(c.key):true)
    .filter(c=>c.key!=='clicks'||inventory?.latestImport);
  const totalPages=inventory?Math.max(1,Math.ceil(inventory.total/inventory.size)):1;
  return <Stack gap={4}>
    <Stack direction="horizontal" justify="between" align="center" wrap="wrap" gap={3}>
      <Stack gap={1}>
        <Text as="h2" size="xl" weight="semibold">Page intelligence</Text>
        <Text size="sm" color="secondary">Select a URL to trace its rankings, audit findings, citations and recorded sales.</Text>
      </Stack>
      <Selector label="Evidence source" isLabelHidden options={sources} value={source} onChange={v=>{if(v)change({source:v});}}/>
    </Stack>
    <Card padding={4}><Grid columns={small?2:4} gap={3}>
      {(['all','declining','cited','converting'] as const).map(k=><Stack key={k} align="start" gap={1}>
        <Text size="2xl" weight="semibold" hasTabularNumbers>{inventory&&!isBuilding(inventory)?number(inventory.counts[k]):'—'}</Text>
        <Button label={k==='all'?'Matching pages':k==='converting'?'With conversions':segmentLabels[k]} variant={segment===k?'secondary':'ghost'} size="sm"
          onClick={()=>change({segment:k})}/>
      </Stack>)}
    </Grid></Card>
    {inventory&&!isBuilding(inventory)&&<ConversionLinks inventory={inventory} open={k=>change({segment:k,sort:'revenue'})}/>}
    <Grid columns={{minWidth:218,max:3}} gap={3} align="end">
      <TextInput label="Find pages" placeholder="URL or title" value={q} type="search" hasClear startIcon={<Icon icon={Search} size="sm"/>} onChange={v=>change({q:v.slice(0,160)})}/>
      <Selector label="Filter by" value={segment} options={Object.entries(segmentLabels).map(([value,label])=>({value,label}))}
        onChange={v=>{if(v)change({segment:v});}}/>
      <Selector label="Order by" value={sort} options={Object.entries(order).map(([value,label])=>({value,label}))} onChange={v=>{if(v)change({sort:v});}}/>
    </Grid>
    {problem?<Banner status="error" title="Unable to read pages" description={problem} endContent={<Button label="Retry" onClick={()=>setRetry(retry+1)}/>}/>:
      !inventory?<Skeleton height={180}/>:isBuilding(inventory)?<Stack gap={3}>
        <Banner status="info" title="Preparing the page inventory" description="Ownvero Rank is combining audits, rankings, citations and sales for every URL. Large sites take a few seconds; this view updates by itself."/>
        <Skeleton height={180}/>
      </Stack>:<>
        {inventory.freshness?.state==='stale'&&<Banner status="info" title="Updating with new evidence"
          description={'Showing the inventory as it stood at '+new Date(inventory.asOf).toLocaleTimeString()+'. New evidence is being added and this view refreshes by itself.'}/>}
        <Table columns={shown} data={inventory.rows} idKey="key" hasHover
          emptyState={<EmptyState title="No matching pages" description="Change the period or source, or run an audit to start collecting page evidence."
            actions={<Button label="Page audits" onClick={()=>go('website',{tab:'audits'})}/>}/>}/>
        <Stack direction="horizontal" justify="between" wrap="wrap" align="center" gap={2}>
          <Text size="sm" color="secondary">{number(inventory.total)} {inventory.total===1?'page':'pages'} · Exact URL matches</Text>
          {(totalPages>1||inventory.page>1)&&<Stack direction="horizontal" align="center" gap={2}>
            <Button label="Previous" size="sm" isDisabled={inventory.page===1} onClick={()=>filter({page:String(inventory.page-1)})}/>
            <Text size="sm">{inventory.page} / {totalPages}</Text>
            <Button label="Next" size="sm" isDisabled={inventory.page>=totalPages} onClick={()=>filter({page:String(inventory.page+1)})}/>
          </Stack>}
        </Stack>
        <Text size="sm" color="secondary">Audits, citing answers and conversions use the selected dates. Keyword ranks and active referring domains are current snapshots.
          {inventory.latestImport?' Clicks use a separate Search Console import ending '+dateLabel(inventory.latestImport)+'.':''} A dash means no matching record. Counts cover stored evidence only.</Text>
        {sort==='attention'&&<Text size="sm" color="secondary">Needs attention puts audit issues on converting, cited, declining or near-top pages first, followed by rank losses, positions 4–10, issue count and clicks.</Text>}
      </>}
    <Drawer label="Page evidence" isOpen={!!key} onOpenChange={open=>{if(!open)filter({pageKey:''});}}>
      <Layout header={<DrawerHeader title="Page evidence" onOpenChange={()=>filter({pageKey:''})}/>} content={<LayoutContent><Stack gap={3}>
        {detailError&&<Banner title="Page notice" status="error" description={detailError}/>}
        {item?.page.key===key?<Detail item={item} data={data} onReview={()=>void review()} busy={busy}/>:!detailError&&<Skeleton height={190}/>}
      </Stack></LayoutContent>}/>
    </Drawer>
  </Stack>;
}

export function PageHighlights({data}:{data:OverviewResponse}) {
  const {route,go,filter}=useNavigation();
  const source=evidenceSource(data,route.filters.source);
  const compact=useMedia('(max-width: 65rem)');
  const phone=useMedia('(max-width: 40rem)');
  const [inventory,setInventory]=useState<PageInventory>();
  const [failed,setFailed]=useState(false);
  const sort=Object.hasOwn(order,String(route.filters.insight))?String(route.filters.insight):'attention';
  const path='/api/projects/'+encodeURIComponent(data.project.id)+'/pages?'+new URLSearchParams({source,range:route.range,sort});
  const [poll,setPoll]=useState(0);
  const shownPath=useRef('');
  useEffect(()=>{
    const abort=new AbortController();
    if(shownPath.current!==path){setInventory(undefined);shownPath.current=path;}
    setFailed(false);
    let again:ReturnType<typeof setTimeout>|undefined;
    void apiFetch<PageInventory>(path,{signal:abort.signal})
      .then(r=>{
        if(abort.signal.aborted)return;
        setInventory(r);
        const delay=refreshDelay(r);
        if(delay!==null)again=setTimeout(()=>setPoll(n=>n+1),delay);
      })
      .catch(()=>{if(!abort.signal.aborted)setFailed(true);});
    return ()=>{abort.abort();if(again)clearTimeout(again);};
  },[data,path,poll]);
  const columns:TableColumn<PageRecord>[]=[
    {key:'url',header:'Page',width:proportional(3,{minWidth:phone?134:216}),renderCell:p=>
      <Link href={routeQuery({...route,section:'pages',filters:{source,sort,pageKey:p.key}})}
        onClick={e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();go('pages',{source,sort,pageKey:p.key});}}>
        <Text color="inherit" size="sm" weight="medium" wordBreak="break-word" maxLines={2}>{pagePath(p.url,data.project.primaryDomain)}</Text>
      </Link>},
    {key:'issues',header:'Audit issues',align:'end',renderCell:p=><Text size="sm" weight={p.issues?'semibold':'normal'} hasTabularNumbers>{number(p.issues)}</Text>},
    {key:'rank',header:'Best rank',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{p.bestRank?'#'+p.bestRank:'—'}</Text>},
    {key:'terms',header:'Keywords',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.terms)}</Text>},
    {key:'cited',header:'Citing answers',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.citations)}</Text>},
    {key:'clicks',header:'Clicks',align:'end',renderCell:p=><Text size="sm" hasTabularNumbers>{number(p.clicks)}</Text>},
    {key:'revenue',header:'Value',align:'end',renderCell:p=><Text size="sm" weight="medium" hasTabularNumbers>{p.revenue==null?'—':money(p.revenue,data.project.currency)}</Text>},
  ];
  const shown=columns.filter(c=>c.key!=='clicks'||inventory?.latestImport)
    .filter(c=>phone?['url',sort==='revenue'||sort==='clicks'||sort==='cited'?sort:'issues'].includes(c.key):!compact||!['terms','rank'].includes(c.key));
  return <Card padding={4}><Stack gap={3}>
    <Stack direction="horizontal" gap={2} justify="between" align="center" wrap="wrap">
      <Text size="lg" as="h2" weight="semibold">Page performance</Text>
      <Stack direction="horizontal" align="center" gap={2} wrap="wrap">
        <Selector label="Prioritise pages" isLabelHidden size="sm" value={sort} options={Object.entries(order)
          .filter(([key])=>key!=='clicks'||inventory?.latestImport||sort==='clicks').map(([value,label])=>({value,label}))}
          onChange={v=>filter({insight:v})}/>
        <Button label="All pages" variant="ghost" size="sm" icon={<Icon icon={ArrowUpRight} size="sm"/>} onClick={()=>go('pages',{source,sort})}/>
      </Stack>
    </Stack>
    {failed?<Text size="sm">Unable to load page performance. Open All pages to retry.</Text>:!inventory||isBuilding(inventory)?<Skeleton height={120}/>:
      inventory.rows.length?<><ConversionLinks inventory={inventory} open={segment=>go('pages',{source,sort:'revenue',segment})}/><Table columns={shown} data={inventory.rows.slice(0,5)} idKey="key" hasHover/>
        <Text color="secondary" size="sm">Showing {Math.min(inventory.total,5)} of {number(inventory.total)} {inventory.total===1?'page':'pages'} · Ranks use current snapshots. Value is recorded by landing URL.
          {inventory.latestImport?' Clicks use imports through '+dateLabel(inventory.latestImport)+'.':''}</Text></>:
      <Stack direction="horizontal" align="center" justify="between" gap={2} wrap="wrap">
        <Text color="secondary" size="sm">Run a website audit or import search data to investigate your first page.</Text>
        <Button label="Start an audit" size="sm" onClick={()=>go('website',{tab:'audits'})}/>
      </Stack>}
  </Stack></Card>;
}
