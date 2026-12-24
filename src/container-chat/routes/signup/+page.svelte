<script lang="ts">
  import { JsonUIProvider, Renderer } from '@json-render/svelte';
  import { registry, spec } from '../../signup/page';
  import '../../comic/comic.css';
</script>

<svelte:head>
  <title>Sign up · 3tched</title>
  <meta name="description" content="Sign up for 3tched with an email address and nothing else." />
</svelte:head>

<main>
  <JsonUIProvider initialState={{}}>
    <Renderer {spec} {registry} />
  </JsonUIProvider>
</main>

<style>
  main { box-sizing: border-box; max-width: 40rem; margin: 0 auto; padding: 2rem 1rem; }
</style>
