import type { Spec } from '@json-render/svelte';
import { createContext } from 'svelte';
import { compile } from 'svelte/compiler';
import type { SealedComponent } from '../catalog/sealed-catalog';
import { candidateTitle } from '../../chat/ui-gallery';
import type { Session } from './session';
import { ReceiptError } from '../door/types';

export type CandidateSummary = {
  candidate_id: string; name: string; content_hash: string; created_at: string; promoted_entry_id?: string | null;
};
export type Candidate = CandidateSummary & { description: string; spec: Spec; cozo_relations?: Record<string, unknown[]> };
export type EntrySummary = { entry_id: string; name: string; description: string; promoted_at: string; status: string };
type Entry = EntrySummary & { from_candidate_id: string; content_hash: string; spec: Spec };
type Page = { next_before?: string | null; total: number };

function nameOf(spec: Spec) {
  const root = spec.elements[spec.root];
  const heading = Object.values(spec.elements).find(el => el.type === 'Heading');
  for (const text of [root?.props.title, heading?.props.text, root?.props.caption, spec.root]) {
    if (typeof text === 'string' && text.trim()) return candidateTitle(text);
  }
  throw new Error('The canvas has no root.');
}

// Only the application template is compiled. Model text is JSON string data,
// never Svelte markup. Neither saving nor previewing evaluates stored code.
function artifacts(spec: Spec) {
  const data = JSON.stringify(JSON.stringify(spec)).replace(/[<\u007f-\u009f\u2028\u2029]/gu,
    ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const svelte_source = `<script>
  import { JsonUIProvider, Renderer } from '@json-render/svelte';
  let { registry, feeds = {} } = $props();
  const spec = JSON.parse(${data});
</script>
<JsonUIProvider initialState={{ plugins: feeds }}><Renderer {spec} {registry} /></JsonUIProvider>`;
  const output = compile(svelte_source, { filename: 'Candidate.svelte', generate: 'client' });
  // Gallery text accepts LF but not the compiler's indentation tabs.
  return { svelte_source, compiled_output: output.js.code.replaceAll('\t', '  ').trim() };
}

type Review = Pick<Candidate, 'candidate_id' | 'content_hash'>;
export interface Gallery {
  saveCandidate(spec: Spec): Promise<Candidate>;
  listCandidates(before?: string): Promise<Page & { candidates: CandidateSummary[] }>;
  listCatalog(before?: string): Promise<Page & { entries: EntrySummary[] }>;
  getCandidate(item: CandidateSummary): Promise<Candidate>;
  getCatalogEntry(id: string): Promise<Entry>;
  promoteCandidate(candidate: Review): Promise<Entry>;
  deleteCandidate(id: string): Promise<void>;
  retireCatalogEntry(id: string): Promise<void>;
}

/** The mounted container has principal-owned candidates, not dashboard review queues. */
export function galleryFor(session: Session): Gallery {
  async function call<T>(method: string, args: Record<string, unknown>): Promise<T> {
    const receipt = await session.call('json_render', method, args);
    if (receipt.outcome !== 'completed' || receipt.success === false) {
      throw new ReceiptError(receipt, 'Gallery operation not confirmed. Refresh before trying again.');
    }
    const body = receipt.result as { result?: unknown } | undefined;
    return (body?.result ?? body) as T;
  }
  async function getCatalogEntry(entry_id: string) {
    const { entry } = await call<{ entry: Entry }>('get_catalog_entry', { entry_id });
    if (entry?.entry_id !== entry_id || entry.status !== 'active') throw new Error('Active catalog entry not confirmed.');
    return entry;
  }
  return {
    async saveCandidate(spec: Spec) {
      const name = nameOf(spec);
      const { candidate } = await call<{ candidate: Candidate }>('save_candidate', {
        name, description: '', spec, ...artifacts(spec)
      });
      if (!candidate?.candidate_id || !candidate.content_hash || candidate.name !== name) {
        throw new Error('Save not confirmed. Refresh Candidates before trying again.');
      }
      return candidate;
    },
    listCandidates: before => call<Page & { candidates: CandidateSummary[] }>('list_candidates', before ? { before } : {}),
    listCatalog: before => call<Page & { entries: EntrySummary[] }>('list_catalog', before ? { before } : {}),
    async getCandidate(item: CandidateSummary) {
      const { candidate } = await call<{ candidate: Candidate }>('get_candidate', { candidate_id: item.candidate_id });
      if (candidate?.candidate_id !== item.candidate_id || !item.content_hash || candidate.content_hash !== item.content_hash) {
        throw new Error('Candidate changed. Refresh Candidates before reviewing it.');
      }
      return candidate;
    },
    getCatalogEntry,
    async promoteCandidate({ candidate_id, content_hash }: Review) {
      const { entry } = await call<{ entry: Entry }>('promote_candidate', { candidate_id });
      if (!entry?.entry_id || entry.from_candidate_id !== candidate_id || entry.content_hash !== content_hash) {
        throw new Error('Publication not confirmed. Refresh Catalog before trying again.');
      }
      const saved = await getCatalogEntry(entry.entry_id);
      if (saved.from_candidate_id !== candidate_id || saved.content_hash !== content_hash) {
        throw new Error('Published content could not be confirmed. Refresh Catalog.');
      }
      return saved;
    },
    async deleteCandidate(candidate_id: string) {
      const result = await call<{ deleted: boolean }>('delete_candidate', { candidate_id });
      if (result.deleted !== true) throw new Error('Candidate deletion not confirmed. Refresh Candidates.');
    },
    async retireCatalogEntry(entry_id: string) {
      const { entry } = await call<{ entry: Entry }>('retire_catalog_entry', { entry_id });
      if (entry?.entry_id !== entry_id || entry.status !== 'retired') throw new Error('Retirement not confirmed. Refresh Catalog.');
    }
  };
}

export const [getGallery, setGallery] = createContext<() => {
  api: Gallery;
  components: SealedComponent[];
  feeds: Record<string, unknown>;
  canPreview: (spec: Spec) => boolean;
  show: (spec: Spec) => void;
}>();
