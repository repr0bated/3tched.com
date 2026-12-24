/** Sign-up calls to the op-web host serving this page. Same origin, no credential, nothing persisted. */
export interface SignUpStatus {
  /** Mail and container provisioning are both ready, so a sign-up can be finished. */
  open: boolean;
  /** The operator chose to store addresses (`OP_PRIVACY_EMAIL_RETENTION=store`). */
  emailKept: boolean;
}

export async function readSignUpStatus(signal?: AbortSignal): Promise<SignUpStatus> {
  const response = await fetch('/api/privacy/status', { signal, cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error('Sign-up status is unavailable.');
  const body: unknown = await response.json();
  const { signup_open: open, email_kept: emailKept } = (body ?? {}) as Record<string, unknown>;
  if (typeof open !== 'boolean' || typeof emailKept !== 'boolean') throw new Error('Sign-up status is unavailable.');
  return { open, emailKept };
}

/** Asks for the magic link. Throws with the server's own reason when no link was sent. */
export async function requestLink(email: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/privacy/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      body: JSON.stringify({ email })
    });
  } catch {
    throw new Error('We could not reach the server. Check your connection and try again.');
  }
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
  throw new Error(typeof body?.message === 'string' ? body.message : 'We could not send your link. Try again in a minute.');
}
