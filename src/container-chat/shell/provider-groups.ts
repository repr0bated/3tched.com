import type { PickerProvider } from '../../chat/native-routing';

interface Route { key: string; label: string; provider: string; model: string }
interface ProviderGroup { key: string; label: string; models: Route[] }

const displayNames: Record<string, string> = {
  opencode: 'OpenCode', openai: 'OpenAI', openai_api: 'OpenAI API',
  openrouter: 'OpenRouter', huggingface: 'Hugging Face'
};
function display(name: string) {
  if (Object.hasOwn(displayNames, name)) return displayNames[name];
  return name.replaceAll('_', ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
}

/** Group for display only. Never reconstruct a writable ref from a label or model ID. */
export function providerGroups(profiles: PickerProvider[]): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const { ref, models } of profiles) {
    const [family, alias] = ref.split('.');
    // Custom is the gateway driver, not a provider. Its configured aliases
    // identify separate backends, e.g. custom.salad_personal and custom.ollama.
    const key = family === 'custom' ? ref : family;
    const name = family === 'custom' ? alias.replace(/_(personal|project|control_plane|ui_render|accountability|notebook_lm)$/, '') : family;
    let group = groups.get(key);
    if (!group) {
      group = { key, label: display(name), models: [] };
      groups.set(key, group);
    }
    for (const model of models) {
      group.models.push({ key: `${ref}:${model}`, label: model, provider: ref, model });
    }
  }
  const providers = [...groups.values()];
  const labels = new Set<string>();
  const duplicates = new Set<string>();
  for (const { label } of providers) {
    if (labels.has(label)) duplicates.add(label);
    labels.add(label);
  }
  for (const group of providers) {
    if (duplicates.has(group.label)) group.label += ` (${group.key})`;
    const count = new Map<string, number>();
    for (const { model } of group.models) count.set(model, (count.get(model) ?? 0) + 1);
    for (const route of group.models) {
      if (count.get(route.model)! > 1) route.label += ` — ${display(route.provider.split('.')[1])}`;
    }
    group.models.sort((a, b) => a.label.localeCompare(b.label));
  }
  return providers.sort((a, b) => a.label.localeCompare(b.label));
}
