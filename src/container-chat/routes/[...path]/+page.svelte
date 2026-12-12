<script lang="ts">
  import { page } from '$app/state';
  import ContainerChat from '../../ContainerChat.svelte';
</script>

<svelte:head><title>{page.params.path === 'compliance' ? '3tched · Compliance' : '3tched · Container chat'}</title></svelte:head>
<ContainerChat path={page.params.path ?? ''} openChat={page.params.path === 'chat'} />
