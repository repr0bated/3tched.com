import { expect, it } from 'vitest';
import { referenceSpec } from './references';

it('keeps reference-only labels, empty tables and nested resource details in the attached canvas', async () => {
  const { elements } = await referenceSpec('blobs');
  expect(elements.header.props.text).toBe('Sealed Blobs');
  expect(elements.reference.props.description).toMatch(/illustrative data only/i);
  expect(elements['section-1']).toMatchObject({ type: 'Table', props: { columns: ['Plugin', 'Schema hash', 'Version', 'Methods'], rows: [] } });
  expect(elements['section-2'].props.rows).toContainEqual(['Methods / Properties', 'Schema-derived fields']);
});

it('does not turn a coming-soon reference into a working page or load arbitrary files', async () => {
  const { elements } = await referenceSpec('dreams');
  expect(elements['section-0'].props.description).toContain('no page implementation');
  await expect(referenceSpec('../manifest')).rejects.toThrow(/reference/i);
});
