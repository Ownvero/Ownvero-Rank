import type { OverviewResponse } from './api.js';
import { percentage } from './evidence.js';

type Answers = Pick<OverviewResponse['observations'][number], 'observedAt' | 'mentioned' | 'recommended' | 'cited'>[];
type Sample = {date:string; primary:number|null; secondary:number|null; count?:number};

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
