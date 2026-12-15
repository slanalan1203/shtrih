import { useEffect, useState, type RefObject } from 'react';

// Require two loud frames and keep the outline through short gaps between syllables.
export class VoiceLevel {
  private floor = 0.002;
  private loud = 0;
  private until = 0;

  sample(rms: number, now: number) {
    const threshold = Math.max(0.012, this.floor * 3);
    if (rms > threshold) {
      this.loud++;
      if (this.loud >= 2) this.until = now + 380;
    } else {
      this.loud = 0;
      if (now >= this.until) this.floor += (Math.min(rms, 0.015) - this.floor) * 0.08;
    }
    return now < this.until;
  }
}

// A passive analyser only. It never routes the microphone to the loudspeaker,
// requests another microphone, records samples, or sends levels to the peer.
export function useSpeaking(track?: MediaStreamTrack | null, level?: RefObject<HTMLSpanElement | null>) {
  const [speaker, setSpeaker] = useState<MediaStreamTrack | null>(null);
  useEffect(() => {
    if (!track || track.readyState !== 'live' || typeof AudioContext === 'undefined') return;
    let context: AudioContext | undefined;
    let input: MediaStreamAudioSourceNode;
    let analyser: AnalyserNode;
    try {
      context = new AudioContext();
      input = context.createMediaStreamSource(new MediaStream([track]));
      analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      input.connect(analyser);
    } catch {
      void context?.close().catch(() => {});
      return;
    }
    const audio = context;
    const samples = new Float32Array(analyser.fftSize);
    const detector = new VoiceLevel();
    const resume = () => {
      if (audio.state !== 'running' && audio.state !== 'closed' && !document.hidden)
        void audio.resume().catch(() => {});
    };
    // Use this same passive analyser for the local settings meter. No extra
    // audio context or React render on every sample.
    const meter = (rms: number) => {
      if (level?.current)
        level.current.style.transform = 'scaleX(' + Math.min(1, Math.sqrt(rms * 5)) + ')';
    };
    const silence = () => {
      meter(0);
      setSpeaker(null);
    };
    const measure = () => {
      if (
        document.hidden ||
        !track.enabled ||
        track.muted ||
        track.readyState !== 'live' ||
        audio.state !== 'running'
      ) {
        silence();
        return;
      }
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
      const rms = Math.sqrt(energy / samples.length);
      meter(rms);
      setSpeaker(detector.sample(rms, performance.now()) ? track : null);
    };
    resume();
    const timer = window.setInterval(measure, 50);
    window.addEventListener('pointerup', resume, true);
    window.addEventListener('keydown', resume, true);
    document.addEventListener('visibilitychange', resume);
    track.addEventListener('mute', silence);
    track.addEventListener('ended', silence);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerup', resume, true);
      window.removeEventListener('keydown', resume, true);
      document.removeEventListener('visibilitychange', resume);
      track.removeEventListener('mute', silence);
      track.removeEventListener('ended', silence);
      input.disconnect();
      analyser.disconnect();
      void audio.close().catch(() => {});
    };
  }, [track, level]);
  return !!track && speaker === track;
}
