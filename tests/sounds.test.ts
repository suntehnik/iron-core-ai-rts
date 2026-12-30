import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let state: 'running' | 'interrupted';
let started: number;
let now: number;

class FakeContext {
  currentTime = 0;
  destination = {};
  get state() {
    return state;
  }
  resume = async () => {};
  private param = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  createGain = () => ({ gain: this.param(), connect() {} });
  createOscillator = () => ({ type: '', frequency: this.param(), connect() {}, start: () => started++, stop() {} });
}

beforeEach(() => {
  vi.resetModules();
  state = 'running';
  started = 0;
  now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sounds around speech', () => {
  const load = async () => {
    vi.stubGlobal('window', { AudioContext: FakeContext, addEventListener() {} });
    return (await import('../src/audio/SoundEffects')).sounds;
  };

  it('does not save up sounds while the browser has stopped the audio', async () => {
    const sounds = await load();
    state = 'interrupted';
    for (let i = 0; i < 20; i++) sounds.playLaser();
    sounds.playBatchReady();
    expect(started).toBe(0);
    state = 'running';
    sounds.playLaser();
    expect(started).toBe(1);
  });

  it('keeps the chime away from a spoken phrase', async () => {
    const sounds = await load();
    sounds.setSpeaking(true);
    sounds.playBatchReady();
    sounds.setSpeaking(false);
    now += 500;
    sounds.playBatchReady();
    expect(started).toBe(0);
    now += 1500;
    sounds.playBatchReady();
    expect(started).toBe(3);
  });

  it('an interrupted phrase does not end the one that replaced it', async () => {
    const said: { onend?: () => void; onerror?: () => void }[] = [];
    const synth = { speaking: false, pending: false, cancel: vi.fn(), getVoices: () => [], speak: (u: object) => said.push(u) };
    vi.stubGlobal('window', { speechSynthesis: synth, addEventListener() {} });
    vi.stubGlobal('SpeechSynthesisUtterance', class {});
    const { voiceService } = await import('../src/audio/VoiceService');
    const ends: string[] = [];
    voiceService.speak('a', () => ends.push('a'));
    expect(synth.cancel).not.toHaveBeenCalled();
    synth.speaking = true;
    voiceService.speak('b', () => ends.push('b'));
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    said[0].onerror!();
    expect(ends).toEqual([]);
    said[1].onend!();
    expect(ends).toEqual(['b']);
  });
});
