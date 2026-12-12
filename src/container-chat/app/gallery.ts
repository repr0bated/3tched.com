import { uiGallery } from '../../chat/ui-gallery';
import type { Session } from './session';

/** Reuse the dashboard's gallery contract through the selected container's mount. */
export function galleryFor(session: Session) {
  return uiGallery({
    async call<T>(plugin: string, method: string, args: Record<string, unknown>) {
      const { result } = await session.call(plugin, method, args);
      const body = result as { result?: unknown } | undefined;
      return { result: (body?.result ?? result) as T };
    },
  });
}
