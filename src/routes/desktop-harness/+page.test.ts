import { render } from '../../test/native';
import { describe, expect, it } from 'vitest';
import Page from './+page.svelte';

describe('desktop harness', () => {
  it('mounts the fixture through the xfce registry', () => {
    const { container } = render(Page, { props: {} });
    // The assertion is the mounted tree: workspace, panel, window, pane.
    expect(container.querySelector('.xfce-workspace')).not.toBeNull();
    expect(container.querySelector('[aria-label="XFCE Desktop Panel"]')).not.toBeNull();
    expect(container.querySelector('[data-window-id="w1"]')).not.toBeNull();
    expect(container.querySelector('.xfce-window .title-text')?.textContent).toBe('Terminal');
    expect(container.querySelector('.xfce-window .terminal-pane, .xfce-window [class*="terminal"]')).not.toBeNull();
  });
});
