import { expect, it } from 'vitest';
import { providerGroups } from './provider-groups';

it('keeps duplicate model routes distinguishable without promoting agent names to providers', () => {
  const groups = providerGroups([
    { ref: 'opencode.go_control_plane', label: 'opencode.go_control_plane', models: ['glm'] },
    { ref: 'opencode.go_accountability', label: 'opencode.go_accountability', models: ['glm'] },
    { ref: 'custom.salad_personal', label: 'custom.salad_personal', models: ['qwen'] }
  ]);
  expect(groups.map(g => g.label)).toEqual(['OpenCode', 'Salad']);
  const [a, b] = groups[0].models;
  expect(a.key).not.toBe(b.key);
  expect(a.label).not.toBe(b.label);
  expect([a.provider, b.provider].sort()).toEqual(['opencode.go_accountability', 'opencode.go_control_plane']);
  expect(groups[1].models[0]).toMatchObject({ label: 'qwen', provider: 'custom.salad_personal' });
});
