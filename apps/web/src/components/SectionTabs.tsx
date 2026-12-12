import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { useMedia } from '../navigation.js';

export function SectionTabs({ value, label, options, onChange }: {
  value: string; label: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const compact = useMedia('(max-width: 70rem)');
  return compact
    ? <Selector label={label} isLabelHidden value={value} options={options} presentation="adaptive"
        onChange={v => { if (typeof v === 'string') onChange(v); }} />
    : <SegmentedControl label={label} value={value} onChange={v => onChange(String(v))}>
        {options.map(option => <SegmentedControlItem key={option.value} {...option} />)}
      </SegmentedControl>;
}
