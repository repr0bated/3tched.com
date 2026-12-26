import { expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../test/native';
import { Session } from '../app/session';
import type { ChatMode } from '../../chat/chat-mode';
import Desktop from './Desktop.svelte';

it('styles only ordinary AI SDK replies, even when the same session enters and leaves UI Generator', async () => {
  let mode: ChatMode = 'personal';
  const saved: unknown[] = [];
  const element = { type: 'Heading', props: { level: 'h2', text: 'Recent calls' }, children: [] };
  const spec = { root: 'title', elements: { title: element } };
  let end!: () => void;
  const untilClosed = new Promise<void>(resolve => { end = resolve; });
  const session = new Session({
    async callMethod(_plugin, method, args) {
      switch (method) {
        case 'get_context': return { outcome: 'completed', result: { mode, allowed_modes: ['personal', 'ui_render'] } };
        case 'list_components': return { outcome: 'completed', result: {
          components: [{ name: 'Heading', props_schema: { type: 'object' } }]
        } };
        case 'list_candidates': return { outcome: 'completed', result: { candidates: [], total: 0 } };
        case 'save_candidate': {
          const candidate = args as { name: string; spec: unknown };
          saved.push(candidate.spec);
          return { outcome: 'completed', result: {
            candidate: { name: candidate.name, candidate_id: 'reply', content_hash: 'hash' }
          } };
        }
        default: throw new Error(`Unexpected call: ${method}`);
      }
    }
  }, async function* () {
    yield { kind: 'heartbeat', catalog_hash: 'catalog', plugin_id: '', object_path: '', state_generation: 1n };
    await untilClosed;
  });
  const feed = session.run();
  const posted: unknown[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    posted.push(JSON.parse(String(init.body)));
    const chunks = [
      { type: 'start' },
      ...[{ path: '/root', value: spec.root }, { path: '/elements/title', value: element }].map(patch => ({
        type: 'data-spec', data: { type: 'patch', patch: { op: 'add', ...patch } }
      })),
      { type: 'finish', messageMetadata: { status: 'complete' } }
    ];
    return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } });
  });
  try {
    render(Desktop, { session, openChat: true });
    const input = await screen.findByRole('textbox', { name: 'Message' });
    const send = async (count: number) => {
      fireEvent.input(input, { target: { value: 'Show recent calls' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(saved).toHaveLength(count));
      expect(saved[count - 1]).toEqual(spec);
      expect(posted[count - 1]).toMatchObject({
        mode, messages: [{ role: 'user', parts: [{ type: 'text', text: 'Show recent calls' }] }]
      });
    };
    const view = () => screen.getByRole('region', { name: 'Canvas' });
    await send(1);
    expect(view()).toHaveClass('forma-chat');
    const tools = screen.getByRole('button', { name: 'Gallery & tools' });
    expect(tools).toHaveAttribute('aria-expanded', 'false');
    const drawer = document.getElementById(tools.getAttribute('aria-controls')!);
    expect(drawer).not.toContainElement(view());
    expect(screen.getByRole('heading', { name: 'Recent calls' })).toBeVisible();
    mode = 'ui_render';
    await act(() => session.readContext());
    expect(view()).not.toHaveClass('forma-chat');
    await send(2);
    expect(view()).not.toHaveClass('forma-chat');
    mode = 'personal';
    await act(() => session.readContext());
    expect(view()).not.toHaveClass('forma-chat');
    await send(3);
    expect(view()).toHaveClass('forma-chat');
  } finally {
    cleanup();
    end();
    vi.unstubAllGlobals();
    await feed;
  }
});
