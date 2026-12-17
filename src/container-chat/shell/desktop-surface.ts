import { z } from 'zod';

const propsSchema = z.strictObject({
  type: z.literal('object'),
  additionalProperties: z.literal(false),
  properties: z.strictObject({})
});

const member = z.strictObject({
  name: z.literal('DesktopFrame'),
  category: z.literal('host'),
  props: z.array(z.string()).length(0),
  props_schema: propsSchema,
  slots: z.array(z.string()).length(0),
  events: z.array(z.string()).length(0),
  description: z.string().trim().min(1)
});

const purpose = z.strictObject({ desktop: z.literal(1), member });
export type DesktopMember = z.infer<typeof member>;

const schema = z.object({ fields: z.object({ ui_surfaces: z.object({ default: z.array(z.object({
  path: z.string(), name: z.string(), schema: z.string(), purpose: z.string()
})) }) }) });

/** The one sealed desktop catalog member, or null when the blob does not declare it. */
export function parseDesktopMember(value: unknown): DesktopMember | null {
  const surfaces = schema.safeParse(value).data?.fields.ui_surfaces.default.filter(s =>
    s.path === '/canvas' && s.name === 'browser.desktop' && s.schema === 'browser_desktop.frame');
  if (surfaces?.length !== 1) return null;
  try {
    return purpose.parse(JSON.parse(surfaces[0].purpose)).member;
  } catch {
    return null;
  }
}
