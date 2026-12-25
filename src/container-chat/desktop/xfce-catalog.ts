import { applySpecPatch, defineCatalog, type JsonPatch, type Spec } from '@json-render/core';
import { schema } from '@json-render/svelte';
import { z } from 'zod';
import type { DesktopJsonPatch } from './wire';

const workspaceItem = z.object({
  id: z.number(),
  name: z.string(),
  active: z.boolean()
});

const panelWindowItem = z.object({
  id: z.string(),
  title: z.string(),
  focused: z.boolean(),
  minimized: z.boolean()
});

const launcherItem = z.object({
  id: z.string(),
  label: z.string()
});

export const xfceCatalog = defineCatalog(schema, {
  components: {
    DesktopWorkspace: {
      props: z.object({
        display: z.string(),
        width: z.number(),
        height: z.number(),
        activeWorkspace: z.number(),
        workspaces: z.array(workspaceItem),
        windowCount: z.number()
      }),
      slots: ['default'],
      description: 'Root XFCE desktop workspace canvas hosting the panel and application windows.'
    },
    DesktopPanel: {
      props: z.object({
        host: z.string(),
        display: z.string(),
        activeWorkspace: z.number(),
        workspaces: z.array(workspaceItem),
        windows: z.array(panelWindowItem),
        launchers: z.array(launcherItem)
      }),
      description: 'XFCE top panel with workspace switcher, app launchers, and open window buttons.'
    },
    DesktopWindow: {
      props: z.object({
        windowId: z.string(),
        title: z.string(),
        wmClass: z.string(),
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
        focused: z.boolean(),
        minimized: z.boolean(),
        workspace: z.number(),
        kind: z.enum(['terminal', 'x11'])
      }),
      slots: ['default'],
      description: 'An XFCE desktop window with titlebar chrome, focus/minimize/close controls, and a child content slot.'
    },
    TerminalPane: {
      props: z.object({
        cwd: z.string(),
        output: z.string(),
        lastExit: z.number().nullable(),
        running: z.boolean()
      }),
      description: 'Interactive terminal pane executing commands inside Gnoppix with live streaming output.'
    },
    JsonWindowSurface: {
      props: z.object({
        windowId: z.string(),
        title: z.string(),
        wmClass: z.string(),
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
        focused: z.boolean(),
        minimized: z.boolean(),
        workspace: z.number()
      }),
      description: 'Svelte/json-render window surface used by default when an X11 window does not require raw pixel snapshots.'
    },
    PixelViewport: {
      props: z.object({
        windowId: z.string(),
        width: z.number(),
        height: z.number(),
        imageUrl: z.string().nullable(),
        capturedAt: z.string().nullable()
      }),
      description: 'Hybrid graphical X11 window viewport showing live window snapshots inside a DesktopWindow.'
    }
  },
  actions: {
    focusWindow: {
      params: z.object({ windowId: z.string() }),
      description: 'Focus and raise a desktop window by ID.'
    },
    closeWindow: {
      params: z.object({ windowId: z.string() }),
      description: 'Close a desktop window by ID.'
    },
    minimizeWindow: {
      params: z.object({ windowId: z.string() }),
      description: 'Toggle minimized state for a desktop window.'
    },
    switchWorkspace: {
      params: z.object({ workspaceId: z.number() }),
      description: 'Switch the active XFCE workspace.'
    },
    launchApp: {
      params: z.object({ app: z.string() }),
      description: 'Launch an allowlisted desktop application inside Gnoppix.'
    },
    runCommand: {
      params: z.object({ cmd: z.string(), cwd: z.string().nullable() }),
      description: 'Run a shell command in the Gnoppix TerminalPane.'
    },
    refreshPixelViewport: {
      params: z.object({ windowId: z.string() }),
      description: 'Capture a fresh X11 snapshot for a graphical window PixelViewport.'
    }
  }
});

/** Apply incoming RFC 6902 JSON Patch frames progressively onto a flat @json-render/core Spec. */
export function applyDesktopPatches(current: Spec | null, patches: readonly DesktopJsonPatch[]): Spec {
  const next: Spec = current
    ? { root: current.root, elements: { ...current.elements }, ...(current.state ? { state: { ...current.state } } : {}) }
    : { root: '', elements: {} };
  for (const patch of patches) {
    applySpecPatch(next, patch as JsonPatch);
  }
  return { root: next.root, elements: { ...next.elements }, ...(next.state ? { state: next.state } : {}) };
}
