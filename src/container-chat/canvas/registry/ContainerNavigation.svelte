<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  let { props }: BaseComponentProps<{ current: 'workspace' | 'compliance' }> = $props();
</script>

<nav class="identity-pages" aria-label="Identity pages">
  <a href="/" aria-current={props.current === 'workspace' ? 'page' : undefined}>Workspace</a>
  <a href="/compliance" aria-current={props.current === 'compliance' ? 'page' : undefined}>Compliance</a>
</nav>

<style>
  .identity-pages {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: 0.5rem 1.25rem;
    border-bottom: var(--outline);
    background: var(--paper);
  }
  a {
    border: 3px solid var(--ink);
    background: var(--paper);
    color: var(--ink);
    font-family: var(--font-display);
    padding: 0.25rem 0.7rem;
    text-decoration: none;
    box-shadow: 3px 3px 0 var(--ink);
  }
  a[aria-current='page'] {
    background: var(--pop-blue);
    color: var(--paper);
  }
  a:focus-visible {
    outline: 4px solid var(--pop-yellow);
    outline-offset: 3px;
  }
</style>
