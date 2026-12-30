import { SPEECH_LOCALE, getLanguage } from '../../shared/i18n';

export interface ASRResult {
  text: string;
  isFinal: boolean;
  /** seconds of speech captured so far (sent with the order) */
  seconds: number;
}

/** Browser speech services: the browser hears and speaks, the server counts what it costs (brief §10). */
export class VoiceService {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private recognition: any = null;
  private listening = false;
  private current: SpeechSynthesisUtterance | null = null;
  private startedAt = 0;
  private onResult: ((r: ASRResult) => void) | null = null;
  private onError: ((error: string) => void) | null = null;
  private onEnd: (() => void) | null = null;

  constructor() {
    if (typeof window === 'undefined') return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SpeechRecognition = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    this.recognition = new SpeechRecognition();
    this.recognition.continuous = false;
    this.recognition.interimResults = true;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.recognition.onresult = (event: any) => {
      let interim = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) final += event.results[i][0].transcript;
        else interim += event.results[i][0].transcript;
      }
      const seconds = (performance.now() - this.startedAt) / 1000;
      if (final) this.onResult?.({ text: final.trim(), isFinal: true, seconds });
      else if (interim) this.onResult?.({ text: interim.trim(), isFinal: false, seconds });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.recognition.onerror = (event: any) => this.onError?.(String(event.error || 'error'));
    this.recognition.onend = () => {
      this.listening = false;
      this.onEnd?.();
    };
  }

  canSpeak(): boolean {
    return typeof window !== 'undefined' && !!window.speechSynthesis;
  }

  isSupported(): boolean {
    return !!this.recognition;
  }

  isListening(): boolean {
    return this.listening;
  }

  startListening(onResult: (r: ASRResult) => void, onError?: (e: string) => void, onEnd?: () => void) {
    if (!this.recognition || this.listening) return;
    this.onResult = onResult;
    this.onError = onError || null;
    this.onEnd = onEnd || null;
    try {
      this.recognition.lang = SPEECH_LOCALE[getLanguage()];
      this.recognition.start();
      this.listening = true;
      this.startedAt = performance.now();
    } catch (e) {
      console.warn('Speech recognition start failed:', e);
    }
  }

  stopListening() {
    if (!this.recognition || !this.listening) return;
    try {
      this.recognition.stop();
    } catch {
      /* ignore */
    }
    this.listening = false;
  }

  speak(text: string, onEnd?: () => void): boolean {
    if (typeof window === 'undefined' || !window.speechSynthesis) return false;
    this.stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(text);
    const lang = getLanguage();
    utterance.lang = SPEECH_LOCALE[lang];
    utterance.rate = 1.08;
    utterance.pitch = 0.95;
    const voice = window.speechSynthesis.getVoices().find(v => v.lang.toLowerCase().startsWith(lang));
    if (voice) utterance.voice = voice;
    // an interrupted phrase reports its end after the next one has begun: only the current one counts
    this.current = utterance;
    const done = () => {
      if (this.current !== utterance) return;
      this.current = null;
      onEnd?.();
    };
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
    return true;
  }

  stopSpeaking() {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    // cancelling an idle synthesizer can be heard as a click
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
  }
}

export const voiceService = new VoiceService();
