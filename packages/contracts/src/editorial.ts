import { diffArrays } from 'diff';
import { z } from 'zod';

/** Calendar days are Gregorian UTC dates. No instant or automated dispatch is inferred. */
export const PlanUpdate = z.object({
  expectedVersion: z.number().int().positive().safe(),
  expectedPlanVersion: z.number().int().nonnegative().safe(),
  assigneeId: z.string().min(1).max(128).regex(/^[\w-]+$/).nullable(),
  dueOn: z.string().date().nullable(),
  publishOn: z.string().date().nullable(),
}).strict().refine(plan => !plan.dueOn || !plan.publishOn || plan.dueOn <= plan.publishOn);

export type PlanFields = Pick<z.infer<typeof PlanUpdate>, 'assigneeId' | 'dueOn' | 'publishOn'>;
export type EditorialPlan = PlanFields & {
  version: number;
  contentVersion: number;
  updatedAt: string;
  updatedBy: string;
};
export type Editors = {
  canWrite: boolean;
  editors: Array<{ userId: string; name: string }>;
};

export interface ContentDiffLine {
  type: 'unchanged' | 'added' | 'removed';
  text: string;
}

/** Preserve repeated lines and order. Bound Myers' edit distance on large rewrites.
 * When over budget, show both complete texts as a replacement, never silently
 * deem matching strings unchanged without checking their order and multiplicity.
 */
export function computeLineDiff(beforeText: string, afterText: string): ContentDiffLine[] {
  const before = beforeText.split(/\r?\n/);
  const after = afterText.split(/\r?\n/);
  const edits = diffArrays(before, after, { maxEditLength: 256 });
  if (!edits) return [{ type: 'removed', text: beforeText }, { type: 'added', text: afterText }];
  return edits.flatMap(edit => edit.value.map(text => ({
    type: edit.added ? 'added' as const : edit.removed ? 'removed' as const : 'unchanged' as const, text,
  })));
}
