<script lang="ts">
  import { onMount } from 'svelte';
  import type { BaseComponentProps } from '@json-render/svelte';
  import { readSignUpStatus, requestLink, type SignUpStatus } from './api';

  let { props }: BaseComponentProps<{ label: string; submit: string }> = $props();
  let status = $state<SignUpStatus>();
  let unavailable = $state(false);
  let email = $state('');
  let busy = $state(false);
  let sent = $state(false);
  let error = $state('');

  onMount(() => {
    const abort = new AbortController();
    readSignUpStatus(abort.signal).then(
      (value) => (status = value),
      () => { if (!abort.signal.aborted) unavailable = true; }
    );
    return () => abort.abort();
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      await requestLink(email.trim());
      sent = true;
      // The page holds the address no longer than the request does.
      email = '';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'We could not send your link. Try again in a minute.';
    } finally {
      busy = false;
    }
  }
</script>

<div class="signup">
  {#if status}
    <!-- What the page promises is what this server is set to do. -->
    <section class="panel promise" aria-labelledby="signup-promise">
      {#if status.emailKept}
        <h2 id="signup-promise" class="display">This server keeps your email</h2>
        <p>Its operator has chosen to save the address on your account.</p>
      {:else}
        <h2 id="signup-promise" class="display">We do not store your email</h2>
        <p>We use it once, to send your link. It is never saved to our database or written to our logs.</p>
        <p>That also means we can't look you up by email, so signing up again makes a new, separate account.</p>
      {/if}
    </section>
  {/if}

  <div role="status">
    {#if unavailable}
      <p>We could not check whether sign-up is open. Reload the page to try again.</p>
    {:else if !status}
      <p>Checking whether sign-up is open…</p>
    {:else if !status.open}
      <p>Sign-up is not open on this server yet.</p>
    {:else if sent}
      <p class="sent">Check your inbox for the link. It works once and expires in 15 minutes.</p>
    {/if}
  </div>

  {#if status?.open && !sent}
    <form onsubmit={submit}>
      <label for="signup-email">{props.label}</label>
      <input
        id="signup-email" name="email" type="email" bind:value={email} required maxlength="254"
        autocomplete="email" autocapitalize="none" spellcheck="false" disabled={busy}
        aria-describedby={error ? 'signup-promise signup-error' : 'signup-promise'} aria-invalid={error ? 'true' : undefined}
      />
      <button type="submit" class="display" disabled={busy}>{busy ? 'Sending…' : props.submit}</button>
      {#if error}<p id="signup-error" role="alert">{error}</p>{/if}
    </form>
  {/if}
</div>

<style>
  .signup { display: grid; gap: 1rem; }
  .promise { background: var(--pop-yellow); }
  h2 { margin: 0; font-size: 1.8rem; }
  p { margin: 0.4rem 0 0; line-height: 1.45; }
  form { display: grid; gap: 0.5rem; }
  label, .sent, [role='alert'] { font-weight: 700; }
  input { box-sizing: border-box; width: 100%; min-width: 0; border: 3px solid var(--ink); padding: 0.6rem; font: inherit; background: var(--paper); color: var(--ink); }
  button { justify-self: start; border: var(--outline); background: var(--pop-red); color: var(--paper); padding: 0.5rem 1rem; font-size: 1.1rem; box-shadow: 4px 4px 0 var(--ink); cursor: pointer; }
  button:disabled { background: var(--paper); color: var(--ink); opacity: 0.6; cursor: not-allowed; }
</style>
