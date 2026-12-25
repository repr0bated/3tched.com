import { defineRegistry } from '@json-render/svelte';
import { xfceCatalog } from './xfce-catalog';
import DesktopWorkspace from './components/DesktopWorkspace.svelte';
import DesktopPanel from './components/DesktopPanel.svelte';
import DesktopWindow from './components/DesktopWindow.svelte';
import TerminalPane from './components/TerminalPane.svelte';
import JsonWindowSurface from './components/JsonWindowSurface.svelte';
import PixelViewport from './components/PixelViewport.svelte';

export const { registry: xfceRegistry } = defineRegistry(xfceCatalog, {
  components: {
    DesktopWorkspace,
    DesktopPanel,
    DesktopWindow,
    TerminalPane,
    JsonWindowSurface,
    PixelViewport
  }
});
