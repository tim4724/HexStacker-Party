'use strict';

// Music player — loops an audio track at a constant rate.
// Track: "Lunar Joyride" by FoxSynergy (CC-BY 3.0)

const MASTER_VOLUME = 0.50;

class Music {
  constructor(muted = false) {
    this.ctx = null;
    this.playing = false;
    this.muted = muted;
    this.masterGain = null;
    this.source = null;
    this.buffer = null;
    this.generation = 0;
    this._loaded = false;
    this._paused = false;
  }

  init() {
    if (this.ctx) return;
    try {
      // 'playback' asks for a larger output buffer (~4x interactive here):
      // music keeps playing through render-deadline misses under CPU load.
      // The countdown beeps share the context and inherit ~16ms extra
      // latency — imperceptible against the visual tick.
      this.ctx = new AudioContext({ latencyHint: 'playback' });
    } catch (e) {
      console.warn('Failed to create AudioContext:', e);
      return;
    }

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : MASTER_VOLUME;
    this.masterGain.connect(this.ctx.destination);

    // When the browser unblocks audio (e.g. Firefox tab permission change),
    // the context may transition to 'running' on its own, or it may just
    // allow future resume() calls to succeed.  Handle both cases.
    this.ctx.addEventListener('statechange', () => {
      if (this.ctx.state === 'running') {
        this._removeRetryListeners();
        if (this.playing && !this.source && this.buffer) {
          this._startSource();
        }
      }
    });

    this._loadTrack();
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.ctx) return;
    this._loadTrack();
    const now = this.ctx.currentTime;
    const gain = this.masterGain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(muted ? 0 : MASTER_VOLUME, now + 0.05);
  }

  async _loadTrack() {
    // Keep audio initialization on the user gesture, but skip the download
    // and decoded buffer until sound is enabled, even if a game has started.
    if (this.muted || this._loaded) return;
    this._loaded = true;
    try {
      const response = await fetch('shared/music/lunar-joyride.mp3');
      const arrayBuffer = await response.arrayBuffer();
      this.buffer = await this.ctx.decodeAudioData(arrayBuffer);
      // If start() was called before load finished, begin now
      if (this.playing && !this.source) {
        this._startSource();
      }
    } catch (e) {
      console.warn('Failed to load music:', e);
      this._loaded = false;
    }
  }

  _startSource() {
    if (!this.buffer) return;
    this._stopSource();

    const source = this.ctx.createBufferSource();
    source.buffer = this.buffer;
    source.loop = true;
    source.connect(this.masterGain);
    source.start(0);
    this.source = source;
    if (this.ctx.state === 'running') {
      this._removeRetryListeners();
    }
  }

  _addRetryListeners() {
    if (this._retryResume) return;
    this._retryResume = () => {
      if (this.ctx && this.ctx.state === 'suspended' && this.playing) {
        this.ctx.resume().catch(() => {});
      }
    };
    document.addEventListener('click', this._retryResume, { passive: true });
    document.addEventListener('keydown', this._retryResume, { passive: true });
  }

  _removeRetryListeners() {
    if (this._retryResume) {
      document.removeEventListener('click', this._retryResume);
      document.removeEventListener('keydown', this._retryResume);
      this._retryResume = null;
    }
  }

  _stopSource() {
    if (!this.source) return;
    try { this.source.stop(); } catch (e) { /* already stopped */ }
    this.source.disconnect();
    this.source = null;
  }

  start() {
    this.init();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(e => console.warn('AudioContext resume failed:', e));
      // Firefox doesn't auto-resume suspended contexts when the user changes
      // the autoplay permission — it just allows future resume() calls.
      // Retry resume on any user interaction so audio starts without a reload.
      this._addRetryListeners();
    }

    this.generation++;
    this.playing = true;
    this._paused = false;

    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : MASTER_VOLUME, this.ctx.currentTime);

    if (this.buffer) {
      this._startSource();
    } else {
      this._loadTrack();
    }
  }

  stop() {
    this.playing = false;
    this._paused = false;
    this._removeRetryListeners();
    const gen = ++this.generation;

    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(0, now + 0.4);
    }

    setTimeout(() => {
      if (this.generation !== gen) return;
      this._stopSource();
    }, 450);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this._paused = true;
    this._removeRetryListeners();
    const gen = ++this.generation;

    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(0, now + 0.3);

      setTimeout(() => {
        if (this.generation !== gen) return;
        this.ctx.suspend().catch(() => {});
      }, 350);
    }
  }

  resume() {
    if (this.playing) return;
    if (!this._paused) return;
    if (!this.ctx) return;

    this.generation++;
    this.playing = true;
    this._paused = false;

    // Decoding may have finished during a pause, before the context
    // suspended. In that case there may be no statechange on resume.
    if (this.buffer && !this.source) this._startSource();
    this.ctx.resume().then(() => {
      const targetVolume = this.muted ? 0 : MASTER_VOLUME;
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(targetVolume, this.ctx.currentTime + 0.3);
    }).catch(e => console.warn('AudioContext resume failed:', e));

    if (this.ctx.state === 'suspended') {
      this._addRetryListeners();
    }
  }
}

window.Music = Music;
