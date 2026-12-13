import { expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { galleryFor } from './gallery';
import { Session } from './session';
import type { Door } from '../door/types';

const sessionFor = (callMethod: Door['callMethod']) => new Session({ callMethod }, async function* () {});

it('saves the actual view as data even when a label contains a script terminator or markup', async () => {
  const title = '</script><img src=x onerror=alert(1)> {danger}';
  const spec = { root: 'title', elements: { title: { type: 'Heading', props: { text: title, level: 'h1' } } } };
  const gallery = galleryFor(sessionFor(async (_plugin, method, args) => {
    if (method !== 'save_candidate') throw new Error(method);
    const { svelte_source, compiled_output, ...rest } = args as Record<string, string>;
    expect(rest).toEqual({ name: title, description: '', spec });
    expect(svelte_source).not.toContain('</script><img');
    expect(compiled_output).toBe(compile(svelte_source, { filename: 'Candidate.svelte', generate: 'client' }).js.code.replaceAll('\t', '  ').trim());
    return { outcome: 'completed', result: { candidate: { ...rest, candidate_id: 'private', content_hash: 'hash' } } };
  }));
  expect((await gallery.saveCandidate(spec)).candidate_id).toBe('private');
});

it('does not report publication after an unknown receipt or a different catalog readback', async () => {
  for (const outcome of ['outcome_unknown', 'completed']) {
    let writes = 0;
    const gallery = galleryFor(sessionFor(async (_plugin, method, args) => {
      const entry = { entry_id: 'entry', name: 'Report', status: 'active', from_candidate_id: 'own', content_hash: 'reviewed' };
      if (method === 'promote_candidate') {
        expect(args).toEqual({ candidate_id: 'own' });
        writes++;
        return { outcome, result: { entry } };
      }
      if (method !== 'get_catalog_entry') throw new Error(method);
      return { outcome: 'completed', result: { entry: { ...entry, content_hash: 'other' } } };
    }));
    await expect(gallery.promoteCandidate({ candidate_id: 'own', content_hash: 'reviewed' })).rejects.toThrow(/confirm/i);
    expect(writes).toBe(1);
  }
});
