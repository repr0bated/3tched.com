import { describe, expect, it } from 'vitest';
import type { Receipt } from '../door/types';
import { describePlayerResult, distinctLabels, parseChoices, playerCode } from './players';

const id = '6f1c2c8e-6b1d-4c35-9a4e-0d6b6b2a9f10';
const other = '7a2d3c9f-7c2e-4d46-8b5f-1e7c7c3b0a21';
const all = new Set(['list', 'status', 'pause', 'play', 'raise', 'launch']);
const instance = { kind: 'instance', id };
const state = (playback: string) => ({ instance, playback, can_control: true, can_play: true, can_pause: true, can_raise: false });

describe('native players', () => {
  it('projects only listed choices and only permitted actions', () => {
    const result = { choices: [
      { label: 'Rhythmbox', target: instance, actions: ['status', 'pause', 'play'] },
      { label: 'VLC', target: { kind: 'launch', id: other }, actions: ['launch'] }
    ] };
    const readOnly = parseChoices(result, new Set(['list', 'status']));
    expect(readOnly.map(choice => choice.actions)).toEqual([['status'], []]);
    expect(parseChoices(result, all)[1].actions).toEqual(['launch']);
    for (const bad of [
      { choices: [{ label: 'X', target: instance, actions: ['status'], exec: 'vlc' }] },
      { choices: [{ label: 'X', target: { kind: 'instance', id: id.toUpperCase() }, actions: ['status'] }] },
      { choices: [{ label: 'X', target: { kind: 'launch', id }, actions: ['play'] }] },
      { choices: [{ label: 'X', target: instance, actions: ['play', 'play'] }] },
      { choices: [{ label: 'X', target: instance, actions: ['open_uri'] }] },
      { choices: Array.from({ length: 65 }, () => ({ label: 'X', target: instance, actions: ['status'] })) }
    ]) {
      expect(() => parseChoices(bad, all)).toThrow();
    }
  });

  it('tells same-named players apart', () => {
    const choices = parseChoices({ choices: [
      { label: 'Player', target: instance, actions: ['status'] },
      { label: 'Player', target: { kind: 'instance', id: other }, actions: ['status'] }
    ] }, all);
    expect(distinctLabels(choices)).toEqual(['Player (1)', 'Player (2)']);
  });

  it('maps receipts to distinct closed codes and never to success by default', () => {
    const refused = (message: string): Receipt => ({ outcome: 'refused', error: { message } } as Receipt);
    expect(playerCode({ outcome: 'completed', success: true } as Receipt)).toBeUndefined();
    expect(playerCode(refused('busy'))).toBe('busy');
    expect(playerCode(refused('stale_target'))).toBe('stale_target');
    expect(playerCode(refused('desktop_unavailable'))).toBe('desktop_unavailable');
    expect(playerCode({ outcome: 'outcome_unknown', error: { message: 'method_outcome_unknown' } } as Receipt)).toBe('outcome_unknown');
    expect(playerCode(refused('org.freedesktop.DBus.Error.Failed'))).toBe('provider_rejected');
  });

  it('reports only what was observed', () => {
    expect(describePlayerResult('status', state('paused'))).toBe('It is paused.');
    expect(describePlayerResult('pause', { disposition: 'already_requested_state', observed: state('paused') }))
      .toBe('It was already paused, so nothing was sent.');
    expect(describePlayerResult('play', { disposition: 'accepted', observed: state('playing') })).toBe('Sent. It is now playing.');
    expect(describePlayerResult('raise', { instance, disposition: 'accepted', activation: 'unconfirmed' })).toMatch(/not confirmed/u);
    expect(() => describePlayerResult('pause', { disposition: 'toggled', observed: state('paused') })).toThrow();
  });
});
