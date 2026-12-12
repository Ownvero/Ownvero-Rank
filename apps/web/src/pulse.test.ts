import { expect, it } from 'vitest';
import { answerSeries, calendar } from './pulse.js';
const yes = {cited:true,mentioned:true,recommended:false};
it('uses UTC observation dates, unchanged denominators and explicit gaps',()=>{
  const answers=[
    {...yes, observedAt:'2026-02-03T00:30:00+01:00'},
    {...yes, observedAt:'2026-01-31T10:00:00Z',cited:false},
    {...yes, observedAt:'2026-02-02T23:30:00Z',cited:false,recommended:true},
  ];
  expect(calendar(answerSeries(answers,false))).toEqual([
    {date:'2026-01-31',primary:0,secondary:0,count:1},
    {date:'2026-02-01',primary:null,secondary:null},
    {date:'2026-02-02',primary:50,secondary:50,count:2},
  ]);
  expect(answerSeries(answers,true)[1]?.primary).toBe(100);
});
it('bounds sparse all-time series and leaves missing dates empty',()=>{
  expect(calendar([])).toEqual([]);
  const data=calendar([{date:'2001-01-01',primary:3,secondary:null},{date:'2026-03-01',primary:4,secondary:null}]);
  expect(data).toHaveLength(90);
  expect(data.filter(d=>d.primary!=null)).toEqual([{date:'2026-03-01',primary:4,secondary:null}]);
});
