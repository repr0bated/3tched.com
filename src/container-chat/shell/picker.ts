import { createContext } from 'svelte';
import { z } from 'zod';
import type { Session } from '../app/session';

export const [getPickerSession, setPickerSession] = createContext<() => Session>();
/** Called after a confirmed mode or model pick, so a dropdown host can collapse. */
export const [getPickerDone, setPickerDone] = createContext<() => void>();
const label = z.string().trim().min(1);
const controls = z.array(z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('mode'), source: z.literal('modes'), label }),
  z.strictObject({ field: z.literal('provider'), source: z.literal('providers'), label,
    binding: z.literal('agents.<alias>.model_provider'), description: label }),
  z.strictObject({ field: z.literal('model'), source: z.literal('models'), label,
    binding: z.literal('providers.models.<type>.<alias>.model'), description: label })
])).length(3).refine(items => new Set(items.map(item => item.field)).size === 3);

export const pickerProps = z.strictObject({ controls });
export type PickerProps = z.infer<typeof pickerProps>;
const purpose = pickerProps.extend({
  picker: z.literal(4),
  actions: z.strictObject({
    context: z.literal('project.get_context'), mode: z.literal('project.select_context'),
    options: z.literal('threetched.PickerOptions'), models: z.literal('threetched.PickerModels'),
    selection: z.literal('threetched.PickerSelection'), select: z.literal('threetched.PickerSelect')
  })
});
export type PickerSurface = z.infer<typeof purpose>;
const schema = z.object({ fields: z.object({ ui_surfaces: z.object({ default: z.array(z.object({
  path: z.string(), name: z.string(), schema: z.string(), purpose: z.string()
})) }) }) });

export function parseSurface(value: unknown): PickerSurface | string {
  const surfaces = schema.safeParse(value).data?.fields.ui_surfaces.default.filter(s =>
    s.path === '/chat' && s.name === 'chat.picker' && s.schema === 'threetched.chat.picker');
  if (surfaces?.length !== 1) return 'Missing or ambiguous sealed chat picker.';
  try {
    return purpose.parse(JSON.parse(surfaces[0].purpose));
  } catch {
    return 'Invalid or unsupported chat picker. A version 4 declaration is required.';
  }
}
