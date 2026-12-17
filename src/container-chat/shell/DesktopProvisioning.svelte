<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getProvisioning, planDigest, type DesktopMode, type ProvisioningProps, type ProvisionReview } from '../app/provisioning';

  let { props }: BaseComponentProps<ProvisioningProps> = $props();
  const api = getProvisioning()();
  const labels = { off: 'Off (no graphics)', on_demand: 'On demand' };
  let requested = $state<DesktopMode>();
  let digest = $state('');
  let review = $state.raw<ProvisionReview>();
  let busy = $state(false);
  let finished = $state(false);
  let status = $state('');
  let error = $state('');
  const locked = $derived(busy || finished || !!review);
  const valid = $derived(planDigest.safeParse(digest).success);

  async function prepare(event: SubmitEvent) {
    event.preventDefault();
    if (locked || !valid) return;
    busy = true;
    error = '';
    status = 'Checking the existing workspace…';
    try {
      review = await api.review(digest, requested);
    } catch {
      error = 'Provisioning could not be prepared. Check the authorized plan and review again.';
    } finally {
      status = '';
      busy = false;
    }
  }

  async function confirm() {
    if (!review || busy) return;
    const pending = review;
    busy = true;
    status = 'Rechecking the plan and submitting only if unchanged…';
    try {
      const result = await pending.confirm();
      if (result === 'refused') {
        status = '';
        error = 'Provisioning was refused. Check the authorized plan and review again.';
      } else {
        finished = true;
        digest = '';
        if (result === 'unconfirmed') {
          status = '';
          error = 'Provisioning was not confirmed. Check the receipt with the operator before retrying.';
        } else {
          status = result.replayed
            ? `Previously provisioned at revision ${result.revision}. Initial Desktop: ${labels[pending.mode]}. Current settings may differ.`
            : `Provisioned at revision ${result.revision}. Desktop: ${labels[pending.mode]}.`;
        }
      }
    } catch {
      status = '';
      error = 'The workspace or its preparation could not be verified. Check the plan and review again.';
    } finally {
      review = undefined;
      busy = false;
    }
  }
</script>

<section class="panel" aria-label="Provision my workspace">
  <h2 class="display">Provision my workspace</h2>
  {#if !finished}
    <form onsubmit={prepare}>
      <fieldset disabled={locked}>
        <legend>Desktop</legend>
        {#each props.desktop_mode.enum as option (option)}
          <label><input type="radio" name="provision-desktop" value={option}
            checked={(requested ?? props.desktop_mode.default) === option}
            onchange={() => requested = option} /> {labels[option]}</label>
        {/each}
      </fieldset>
      <p>On demand allows a later desktop request. It does not start graphics or grant access.</p>
      <label class="plan">Authorized plan SHA-256
        <input bind:value={digest} type="text" autocomplete="off" autocapitalize="none" spellcheck="false"
          required disabled={locked} aria-describedby="plan-help" />
      </label>
      <p id="plan-help">Enter the 64 lowercase hexadecimal characters supplied by your authorized operator.</p>
      {#if review}
        <p role="status">Effective Desktop: {labels[review.mode]}</p>
        <p>Attach the existing workspace using the plan above at revision {review.revision}?</p>
        <button type="button" disabled={busy} onclick={confirm}>Confirm provisioning</button>
        <button type="button" disabled={busy} onclick={() => { review = undefined; digest = ''; }}>Cancel</button>
      {:else}
        <button type="submit" disabled={busy || !valid}>Review provisioning</button>
      {/if}
    </form>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <p role="status">{status}</p>
</section>

<style>
  section { margin-bottom: 1.25rem; }
  h2 { margin: 0 0 .5rem; }
  p { margin: .55rem 0; }
  legend, label, [role='alert'], [role='status'] { font-weight: 700; }
  fieldset { display: flex; flex-wrap: wrap; gap: .5rem 1rem; border: 2px solid var(--ink); min-width: 0; }
  fieldset label { display: flex; align-items: center; min-height: 2rem; }
  .plan { display: grid; gap: .25rem; }
  .plan input { box-sizing: border-box; width: min(100%, 69ch); min-width: 0; font: 1rem monospace; padding: .4rem; border: 2px solid var(--ink); }
  button { padding: .45rem .7rem; border: 2px solid var(--ink); background: var(--pop-yellow); color: var(--ink); font-weight: 700; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
</style>
