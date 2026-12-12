import { useEffect, useState, useId } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowUpRight, Circle, Minus } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Icon } from '@astryxdesign/core/Icon';
import { Selector } from '@astryxdesign/core/Selector';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Theme } from '@astryxdesign/core/theme';
import type { EvidenceSource } from '@signal/contracts';
import { summarizeVisibilityObservations } from '@signal/contracts/statistics';
import { themes, defaultThemeSlug } from '../astryx-themes';
import { apiFetch, type OverviewResponse } from '../api.js';
import { percentage, dateLabel } from '../evidence.js';
import { useNavigation } from '../navigation.js';
import { EngineVisibilityChart } from './SignalPrimitives.js';
import type { SearchPerformanceSummary } from './SearchPerformance.js';

type Answers = OverviewResponse['observations'];
type Sample = {date:string; primary:number|null; secondary:number|null; count?:number};
const shortDate = (s:string) => new Date(s).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const accent = 'var(--color-text-accent)';
const muted = 'var(--color-text-secondary)';
const tick = {fontSize:11,fill:muted};

export function answerSeries(answers:Answers, mentions:boolean):Sample[] {
  const dates = new Map<string,{count:number; hits:number; recommendations:number}>();
  for (const a of answers) {
    const day = new Date(a.observedAt).toISOString().slice(0,10);
    const row = dates.get(day) ?? {count:0,hits:0,recommendations:0};
    row.count++;
    row.hits+=Number(mentions?a.mentioned:a.cited);
    row.recommendations+=Number(a.recommended);
    dates.set(day,row);
  }
  return [...dates].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({
    date,count:d.count,primary:percentage(d.hits,d.count),secondary:percentage(d.recommendations,d.count),
  }));
}

// Give gaps their actual duration. No interpolated answers, carry-forward or implied zero days.
export function calendar(points:Sample[]) {
  const last=points.at(-1);
  if (!last || !points[0]) return [];
  const end=Date.parse(last.date);
  const days=Math.min(90,1+Math.round((end-Date.parse(points[0].date))/86400000));
  const lookup=new Map(points.map(p=>[p.date,p]));
  return Array.from({length:days},(_,i)=>{
    const date=new Date(end-(days-i-1)*86400000).toISOString().slice(0,10);
    return lookup.get(date)??{date,primary:null,secondary:null};
  });
}

export function PerformancePulse({data,answers,source,total}:{data:OverviewResponse;answers:Answers;source:EvidenceSource;total?:number}) {
  const {go,route,filter}=useNavigation();
  const [report,setReport]=useState<SearchPerformanceSummary>();
  const [failed,setFailed]=useState(false);
  const id=useId();
  const range=route.range;
  const project=data.project.id;
  useEffect(()=>{
    const abort=new AbortController();
    setReport(undefined);setFailed(false);
    if(source!=='demo_seed') void apiFetch<SearchPerformanceSummary>('/api/projects/'+encodeURIComponent(project)+'/search-performance/summary?range='+range,{signal:abort.signal})
      .then(r=>{if(!abort.signal.aborted)setReport(r);})
      .catch(()=>{if(!abort.signal.aborted)setFailed(true);});
    return ()=>abort.abort();
  },[project,source,range,data]);
  const imported=source!=='demo_seed'&&report?.current;
  const options=[
    {label:'Citations',value:'citations'},{label:'Mentions',value:'mentions'},{label:'By engine',value:'engine'},
    ...imported?[{label:'Search clicks',value:'clicks'},{label:'Impressions',value:'impressions'}]:[],
  ];
  const metric=options.find(o=>o.value===route.filters.metric)?.value??(imported?'clicks':'citations');
  const byEngine=metric==='engine';
  const organic=metric==='clicks'||metric==='impressions';
  const main=options.find(o=>o.value===metric)!.label;
  const samples=organic&&report?report.trend.map(t=>({date:t.date,primary:t[metric==='clicks'?'clicks':'impressions'],secondary:null})):
    answerSeries(answers,metric==='mentions');
  const points=calendar(samples);
  const covered=points.filter(p=>p.primary!=null);
  const latest=covered.at(-1);
  const end=latest?shortDate(latest.date):'';
  const fmt=(n:number)=>organic?n.toLocaleString('en-GB'):n+'%';
  const investigate=()=>organic?go('research',{tab:'performance',period:range}):go('visibility',{source});
  return <Theme theme={themes[defaultThemeSlug]} mode="dark">
    <Card height="100%" padding={5}><Stack gap={3} height="100%" justify="between">
      <Stack direction="horizontal" gap={2} wrap="wrap" justify="between" align="center">
        <Text as="h2" size="lg" weight="semibold">{organic?'Search performance':'AI visibility'}</Text>
        <Selector isLabelHidden size="sm" label="Chart metric" value={metric} options={options}
          onChange={v=>filter({metric:v,chart:''},true)}/>
      </Stack>
      {byEngine?<EngineVisibilityChart data={summarizeVisibilityObservations(answers).byEngine} observations={answers} onInspect={investigate} embedded/>:
        !latest?<Stack gap={3} align="start">
          <Text size="xl" weight="medium">No answers in this selection</Text>
          <Text color="secondary" size="sm">Add a response or change the date range and evidence source to see how often engines cite this website.</Text>
          <Button label="Open visibility" variant="primary" onClick={investigate}/>
        </Stack>:<>
          <Stack direction="horizontal" align="center" gap={3} wrap="wrap" justify="between">
            <Stack direction="horizontal" gap={2} align="center">
              <Text size="2xl" weight="semibold" hasTabularNumbers>{fmt(latest.primary!)}</Text>
              <Text size="sm" color="secondary">{end}{organic?' · imported':' · '+latest.count+(latest.count===1?' answer':' answers')}</Text>
            </Stack>
            <Stack direction="horizontal" gap={3} wrap="wrap">
              <Stack direction="horizontal" gap={1} align="center">
                <Icon icon={Circle} color="accent" size="xsm"/><Text size="sm" color="accent" weight="medium">{main}</Text>
              </Stack>
              {!organic&&<Stack direction="horizontal" gap={1} align="center">
                <Icon icon={Minus} color="secondary" size="xsm"/><Text size="sm" color="secondary">Recommendations</Text>
              </Stack>}
            </Stack>
          </Stack>
          <Stack height={192} width="100%">
            <ResponsiveContainer height="100%" width="100%">
              <ComposedChart data={points} margin={{top:10,right:25,bottom:0,left:0}}>
                <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={accent} stopOpacity={0.4}/>
                  <stop offset="100%" stopColor={accent} stopOpacity={0.02}/>
                </linearGradient></defs>
                <CartesianGrid vertical={false} strokeDasharray="3 5" stroke="var(--color-border)"/>
                <XAxis dataKey="date" tickFormatter={shortDate} tick={tick} tickMargin={8} minTickGap={30} axisLine={false} tickLine={false}/>
                <YAxis domain={organic?[0,'auto']:[0,100]} ticks={organic?undefined:[0,25,50,75,100]} allowDecimals={false}
                  tickFormatter={fmt} tick={tick} width={organic?62:38} axisLine={false} tickLine={false}/>
                <Tooltip labelFormatter={(label,payload)=>dateLabel(String(label))+(organic?'':' · n='+(payload[0]?.payload.count??0))}
                  formatter={(value:number)=>fmt(value)}
                  contentStyle={{background:'var(--color-background-popover)',borderColor:'var(--color-border)',borderRadius:'var(--radius-element)'}}/>
                <Area dataKey="primary" name={main} type="linear" fill={'url(#'+id+')'} stroke={accent} strokeWidth={3}
                  dot={{r:points.length>30?2:4,strokeWidth:2,fill:'var(--color-background-card)'}} isAnimationActive={false}/>
                {!organic&&<Line dataKey="secondary" name="Recommendations" type="linear" stroke={muted} strokeWidth={2}
                  strokeDasharray="5 5" dot={{r:2,fill:muted}} isAnimationActive={false}/>}
              </ComposedChart>
            </ResponsiveContainer>
          </Stack>
          <Stack direction="horizontal" wrap="wrap" align="center" justify="between" gap={1}>
            <Text size="sm" color="secondary">{organic?'Search Console CSV':answers.length+' of '+(total??answers.length)+' answers · UTC'} · {covered.length} {covered.length===1?'date':'dates'}{points.length===90?' in latest 90 days':''}</Text>
            <Button label={organic?'Explore queries':'Inspect answers'} size="sm" variant="ghost" icon={<Icon icon={ArrowUpRight} size="sm"/>} onClick={investigate}/>
          </Stack>
        </>}
      {failed&&<Text color="secondary" size="sm">Search Console summary unavailable. Refresh to retry.</Text>}
    </Stack></Card>
  </Theme>;
}
