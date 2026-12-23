import { getContext, setContext } from 'svelte';

export type DesktopActionDispatcher = (action: string, params: Record<string, unknown>) => void;

const KEY = Symbol('3tched.desktop.action');

export function setDesktopActionDispatcher(dispatch: DesktopActionDispatcher): void {
  setContext(KEY, dispatch);
}

export function getDesktopActionDispatcher(): DesktopActionDispatcher {
  return getContext<DesktopActionDispatcher | undefined>(KEY) ?? (() => {});
}
