// Don't Starve Together Audio Engine:
// 1. Plays REAL DST soundtrack files placed in /audio/ (e.g. /audio/dst-bgm.mp3 or per-season /audio/winter.mp3, autumn.mp3, summer.mp3, spring.mp3)
//    with Web Audio AnalyserNode real-time bass-beat detection driving the 3D campfire & floating notes!
// 2. Provides subtle realistic campfire crackle + tactile character & stage foley (no fake synth melody pretending to be DST OST).

export type BgmTimeOfDay = "day" | "dusk" | "night" | "fullmoon";

export interface BandState {
  seasonId?: string;
  timeOfDay: BgmTimeOfDay;
  stems: Record<string, number>;
  duetBoost: boolean;
  wxOverclock: boolean;
  lowFireHeartbeat: boolean;
  danceMode: boolean;
}

type BeatListener = (step: number, activeStems: string[], beatEnergy: number) => void;

const SEASON_TRACK_URL: Record<string, string> = {
  "finders-feast-2026": "/audio/dst-winter.mp3",
  "hallowed-nights-2026": "/audio/dst-autumn.mp3",
  "midsummer-cawnival-2026": "/audio/dst-summer.mp3",
  "lunar-new-year-2027": "/audio/dst-spring.mp3",
};

class DstSoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private bgmEnabled = true;
  private noiseBuf: AudioBuffer | null = null;
  private ambientTimerId: number | null = null;
  private step = 0;
  private listeners = new Set<BeatListener>();

  // Real HTMLAudioElement + Web Audio Analyser for genuine DST OST tracks
  private audioEl: HTMLAudioElement | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private currentTrackUrl = "";
  private realBgmReady = false;

  private band: BandState = {
    seasonId: "finders-feast-2026",
    timeOfDay: "day",
    stems: {},
    duetBoost: false,
    wxOverclock: false,
    lowFireHeartbeat: false,
    danceMode: false,
  };

  public isMuted(): boolean {
    return this.muted;
  }

  public hasRealBgm(): boolean {
    return this.realBgmReady;
  }

  public isBgmPlaying(): boolean {
    return this.realBgmReady && this.bgmEnabled && !this.muted && Boolean(this.audioEl && !this.audioEl.paused);
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.audioEl) {
      this.audioEl.muted = m;
      if (m) {
        this.audioEl.pause();
      } else if (this.bgmEnabled && this.realBgmReady) {
        void this.audioEl.play().catch(() => {});
      }
    }
    if (m) {
      this.stopAmbientLoop();
    } else if (this.bgmEnabled) {
      this.ensureContext();
      this.startAmbientLoop();
    }
  }

  public setBgmEnabled(enabled: boolean) {
    this.bgmEnabled = enabled;
    if (!enabled) {
      this.stopAmbientLoop();
      this.audioEl?.pause();
    } else if (!this.muted) {
      this.ensureContext();
      this.startAmbientLoop();
      if (this.realBgmReady && this.audioEl) {
        void this.audioEl.play().catch(() => {});
      }
    }
  }

  /** Load a user-selected local audio file directly in the browser (zero upload needed) */
  public loadLocalAudioFile(file: File): boolean {
    if (typeof window === "undefined") return false;
    const objectUrl = URL.createObjectURL(file);
    this.attachAndPlayUrl(objectUrl);
    return true;
  }

  public unlockAndStartBgm() {
    if (this.muted || !this.bgmEnabled) return;
    this.ensureContext();
    this.startAmbientLoop();

    const season = this.band.seasonId ?? "finders-feast-2026";
    const url = SEASON_TRACK_URL[season] ?? "/audio/dst-winter.mp3";
    // Attach and call .play() synchronously inside user gesture for 100% Chrome/Safari/iOS compatibility!
    this.attachAndPlayUrl(url);
  }

  private attachAndPlayUrl(url: string) {
    if (typeof window === "undefined") return;
    const ctx = this.ensureContext();
    if (!this.audioEl) {
      const el = new Audio();
      el.loop = true;
      el.crossOrigin = "anonymous";
      el.volume = 0.55;
      this.audioEl = el;

      if (ctx) {
        try {
          const src = ctx.createMediaElementSource(el);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          src.connect(analyser);
          analyser.connect(ctx.destination);
          this.analyser = analyser;
          this.freqData = new Uint8Array(analyser.frequencyBinCount);
        } catch {
          // fallback without analyser
        }
      }
    }

    if (this.currentTrackUrl !== url) {
      this.currentTrackUrl = url;
      this.audioEl.src = url;
    }
    this.realBgmReady = true;
    this.audioEl.muted = this.muted;
    if (!this.muted && this.bgmEnabled) {
      void this.audioEl.play().catch(() => {});
    }
  }

  public updateBandState(next: Partial<BandState>) {
    const prevSeason = this.band.seasonId;
    this.band = { ...this.band, ...next };

    // Smoothly adapt real BGM volume to Day / Dusk / Night / Full-Moon atmosphere!
    if (this.audioEl && this.realBgmReady) {
      const targetVol = this.band.danceMode
        ? 0.72
        : this.band.timeOfDay === "night"
          ? 0.24
          : this.band.timeOfDay === "dusk"
            ? 0.45
            : 0.58;
      this.audioEl.volume = this.audioEl.volume + (targetVol - this.audioEl.volume) * 0.08;
    }

    // Switch immediately to the new season's real DST festival theme when user rotates the astrolabe!
    if (next.seasonId && next.seasonId !== prevSeason && this.realBgmReady && !this.currentTrackUrl.startsWith("blob:")) {
      const nextUrl = SEASON_TRACK_URL[next.seasonId] ?? "/audio/dst-winter.mp3";
      this.attachAndPlayUrl(nextUrl);
    }
  }

  public onBeat(fn: BeatListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) {
      return this.noiseBuf;
    }
    const len = Math.floor(ctx.sampleRate * 1.2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuf = buf;
    return buf;
  }

  private startAmbientLoop() {
    if (this.ambientTimerId !== null || typeof window === "undefined") return;
    const tick = () => {
      if (this.muted || !this.bgmEnabled) {
        this.ambientTimerId = null;
        return;
      }
      this.tickAmbienceAndBeats();
      this.ambientTimerId = window.setTimeout(tick, 220);
    };
    this.ambientTimerId = window.setTimeout(tick, 140);
  }

  private stopAmbientLoop() {
    if (this.ambientTimerId !== null && typeof window !== "undefined") {
      window.clearTimeout(this.ambientTimerId);
      this.ambientTimerId = null;
    }
  }

  private tickAmbienceAndBeats() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || this.muted || !this.bgmEnabled) return;

    const s = this.step % 16;
    const tod = this.band.timeOfDay;

    // 1. Realistic subtle Campfire Crackle micro-pops
    if (Math.random() < (tod === "night" ? 0.55 : 0.28)) {
      this.playNoise({
        startFreq: 2600 + Math.random() * 2200,
        endFreq: 900,
        dur: 0.032 + Math.random() * 0.028,
        gain: tod === "night" ? 0.02 : 0.011,
        q: 3.4,
      });
    }

    // 2. Night low-fire Charlie heartbeat warning
    if (tod === "night" && this.band.lowFireHeartbeat && (s % 4 === 0 || s % 4 === 1)) {
      this.playTone({
        type: "sine",
        freq: s % 4 === 0 ? 72 : 62,
        endFreq: 38,
        dur: 0.16,
        gain: s % 4 === 0 ? 0.085 : 0.055,
      });
    }

    // 3. Real-time Bass Energy from genuine DST BGM track (drives campfire pulse & floating notes!)
    let beatEnergy = 0;
    const activeStems: string[] = [];
    if (this.analyser && this.freqData && this.isBgmPlaying()) {
      this.analyser.getByteFrequencyData(this.freqData);
      let lowSum = 0;
      for (let i = 0; i < 8; i++) lowSum += this.freqData[i];
      beatEnergy = Math.min(1, lowSum / (8 * 190));

      if (beatEnergy > 0.38) {
        Object.entries(this.band.stems).forEach(([id, weight]) => {
          if (weight > 0.35) activeStems.push(id);
        });
      }
    } else if (this.band.danceMode && s % 2 === 0) {
      beatEnergy = 0.7;
      Object.keys(this.band.stems).forEach((id) => activeStems.push(id));
    }

    this.listeners.forEach((fn) => fn(s, activeStems, beatEnergy));
    this.step += 1;
  }

  private playTone(opts: {
    type: OscillatorType;
    freq: number;
    endFreq?: number;
    delay?: number;
    dur: number;
    gain: number;
    filterFreq?: number;
    q?: number;
  }) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), t0 + opts.dur);
    }

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + Math.min(0.025, opts.dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);

    if (opts.filterFreq) {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.setValueAtTime(opts.filterFreq, t0);
      f.Q.value = opts.q ?? 2.2;
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + opts.dur + 0.02);
  }

  private playNoise(opts: {
    startFreq: number;
    endFreq: number;
    dur: number;
    gain: number;
    delay?: number;
    q?: number;
  }) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(opts.startFreq, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), t0 + opts.dur);
    filter.Q.value = opts.q ?? 1.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + opts.dur * 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + opts.dur + 0.02);
  }

  public playCharacter(id: string, isNight = false) {
    this.unlockAndStartBgm();
    if (this.muted) return;
    switch (id) {
      case "wilson":
        this.playTone({ type: "sawtooth", freq: 349, endFreq: 370, dur: 0.13, gain: 0.08, filterFreq: 980, q: 2.8 });
        this.playTone({ type: "sawtooth", freq: 440, endFreq: 415, delay: 0.11, dur: 0.16, gain: 0.075, filterFreq: 1120, q: 2.6 });
        break;
      case "willow":
        this.playTone({ type: "sine", freq: 659, endFreq: 784, dur: 0.12, gain: 0.09 });
        this.playTone({ type: "triangle", freq: 880, endFreq: 987, delay: 0.1, dur: 0.15, gain: 0.075 });
        break;
      case "wendy":
        this.playTone({ type: "sine", freq: 494, endFreq: 466, dur: 0.22, gain: 0.08 });
        this.playTone({ type: "sine", freq: 392, endFreq: 370, delay: 0.16, dur: 0.28, gain: 0.065 });
        break;
      case "maxwell":
        this.playTone({ type: "sawtooth", freq: 146.8, dur: 0.34, gain: 0.065, filterFreq: 420, q: 1.8 });
        this.playTone({ type: "sawtooth", freq: 220, delay: 0.03, dur: 0.32, gain: 0.05, filterFreq: 560, q: 1.8 });
        this.playTone({ type: "triangle", freq: 174.6, delay: 0.06, dur: 0.3, gain: 0.055 });
        break;
      case "wx78":
        this.playTone({ type: "square", freq: 520, endFreq: 940, dur: 0.07, gain: 0.055 });
        this.playTone({ type: "square", freq: 310, endFreq: 760, delay: 0.07, dur: 0.08, gain: 0.05 });
        this.playNoise({ startFreq: 3400, endFreq: 900, dur: 0.16, gain: 0.06, delay: 0.04, q: 3.0 });
        break;
      case "chester":
        this.playTone({ type: "sine", freq: 260, endFreq: 420, dur: 0.1, gain: 0.09 });
        this.playTone({ type: "sine", freq: 320, endFreq: 510, delay: 0.1, dur: 0.11, gain: 0.08 });
        break;
      case "bernie":
        this.playTone({ type: "triangle", freq: 720, endFreq: 980, dur: 0.09, gain: 0.07 });
        this.playTone({ type: "sine", freq: 130, endFreq: 65, delay: 0.06, dur: 0.18, gain: 0.12 });
        break;
      case "abigail":
        this.playTone({ type: "sine", freq: 880, endFreq: 932, dur: 0.42, gain: 0.06 });
        this.playTone({ type: "sine", freq: 1318, endFreq: 1244, delay: 0.08, dur: 0.48, gain: 0.045 });
        break;
      case "glommer":
        this.playTone({ type: "triangle", freq: 294, endFreq: 330, dur: 0.14, gain: 0.085 });
        this.playTone({ type: "sine", freq: 392, endFreq: 349, delay: 0.12, dur: 0.2, gain: 0.07 });
        break;
      case "pigking":
        if (isNight) {
          this.playTone({ type: "sine", freq: 110, endFreq: 82, dur: 0.36, gain: 0.08 });
        } else {
          this.playTone({ type: "sawtooth", freq: 155, endFreq: 120, dur: 0.14, gain: 0.075, filterFreq: 380 });
          this.playTone({ type: "sawtooth", freq: 185, endFreq: 135, delay: 0.12, dur: 0.16, gain: 0.075, filterFreq: 420 });
          [1760, 2093, 2349, 2637].forEach((f, i) => {
            this.playTone({ type: "sine", freq: f, delay: 0.1 + i * 0.055, dur: 0.22, gain: 0.045 });
          });
        }
        break;
      case "deerclops":
        this.playTone({ type: "sawtooth", freq: 125, endFreq: 48, dur: 0.52, gain: 0.14, filterFreq: 260, q: 1.5 });
        this.playNoise({ startFreq: 2200, endFreq: 420, dur: 0.42, gain: 0.09, q: 1.2 });
        break;
      case "wolfgang":
        // Deep mighty Tuba ("oom-pah")
        this.playTone({ type: "sawtooth", freq: 110, endFreq: 98, dur: 0.18, gain: 0.11, filterFreq: 320, q: 1.8 });
        this.playTone({ type: "sawtooth", freq: 146.8, endFreq: 130.8, delay: 0.14, dur: 0.2, gain: 0.1, filterFreq: 380, q: 1.8 });
        break;
      case "wigfrid":
        // Dramatic Valkyrie Opera Horn fanfare
        this.playTone({ type: "sawtooth", freq: 440, endFreq: 554.4, dur: 0.16, gain: 0.085, filterFreq: 1250, q: 2.4 });
        this.playTone({ type: "sawtooth", freq: 659.2, delay: 0.12, dur: 0.28, gain: 0.09, filterFreq: 1450, q: 2.2 });
        break;
      case "webber":
        // Dual-voice playful boy + spider synth chime
        this.playTone({ type: "triangle", freq: 587.3, endFreq: 740, dur: 0.1, gain: 0.08 });
        this.playTone({ type: "square", freq: 293.7, endFreq: 370, delay: 0.04, dur: 0.12, gain: 0.04, filterFreq: 900 });
        break;
      case "woodie":
        // Warm lumberjack Cello bow
        this.playTone({ type: "sawtooth", freq: 196, endFreq: 220, dur: 0.26, gain: 0.085, filterFreq: 620, q: 2.0 });
        this.playTone({ type: "triangle", freq: 246.9, delay: 0.12, dur: 0.22, gain: 0.065 });
        break;
      case "wickerbottom":
        // Crisp scholarly Oboe reed
        this.playTone({ type: "sawtooth", freq: 523.2, endFreq: 493.9, dur: 0.14, gain: 0.065, filterFreq: 1650, q: 3.4 });
        this.playTone({ type: "sawtooth", freq: 440, delay: 0.11, dur: 0.18, gain: 0.06, filterFreq: 1500, q: 3.2 });
        break;
      case "wes":
        // Silent mime: tiny playful balloon air puff
        this.playNoise({ startFreq: 1400, endFreq: 2400, dur: 0.08, gain: 0.035, q: 4.0 });
        break;
      case "winona":
        // Crisp Clarinet + subtle metallic wrench clink
        this.playTone({ type: "triangle", freq: 392, endFreq: 440, dur: 0.14, gain: 0.08, filterFreq: 1100, q: 2.2 });
        this.playTone({ type: "sine", freq: 2100, endFreq: 1850, delay: 0.09, dur: 0.09, gain: 0.04 });
        break;
      case "warly":
        // Warm French Accordion fifth
        this.playTone({ type: "sawtooth", freq: 329.6, dur: 0.22, gain: 0.06, filterFreq: 980, q: 1.8 });
        this.playTone({ type: "sawtooth", freq: 493.9, delay: 0.05, dur: 0.2, gain: 0.05, filterFreq: 1200, q: 1.8 });
        break;
      case "wortox":
        // Mischievous soul-hopping Piccolo + shimmer
        this.playTone({ type: "sine", freq: 784, endFreq: 1046.5, dur: 0.11, gain: 0.075 });
        this.playTone({ type: "triangle", freq: 1174.6, endFreq: 880, delay: 0.09, dur: 0.14, gain: 0.065 });
        break;
      case "wormwood":
        // Playful wooden Didgeridoo / Bamboo Flute
        this.playTone({ type: "triangle", freq: 220, endFreq: 261.6, dur: 0.18, gain: 0.085 });
        this.playTone({ type: "sine", freq: 523.2, endFreq: 587.3, delay: 0.1, dur: 0.14, gain: 0.06 });
        break;
      case "wurt":
        // Bubbly Merm croak-banjo pluck
        this.playTone({ type: "triangle", freq: 349.2, endFreq: 523.2, dur: 0.11, gain: 0.085 });
        this.playTone({ type: "triangle", freq: 440, endFreq: 659.2, delay: 0.09, dur: 0.12, gain: 0.08 });
        break;
      case "walter":
        // Cheerful Scout Bugle call
        this.playTone({ type: "sawtooth", freq: 392, dur: 0.11, gain: 0.07, filterFreq: 1200, q: 2.4 });
        this.playTone({ type: "sawtooth", freq: 523.2, delay: 0.1, dur: 0.16, gain: 0.075, filterFreq: 1350, q: 2.4 });
        break;
      case "wanda":
        // Pocket-watch tick-tock + temporal harp chime
        this.playTone({ type: "square", freq: 1480, dur: 0.03, gain: 0.04 });
        this.playTone({ type: "square", freq: 1180, delay: 0.08, dur: 0.03, gain: 0.035 });
        this.playTone({ type: "sine", freq: 987.8, endFreq: 1318.5, delay: 0.12, dur: 0.28, gain: 0.06 });
        break;
      default:
        this.paperPop();
    }
  }

  public fireworksFanfare() {
    this.unlockAndStartBgm();
    this.playNoise({ startFreq: 400, endFreq: 2600, dur: 0.35, gain: 0.11, q: 0.9 });
    [587.3, 698.5, 880, 1174.6].forEach((f, i) => {
      this.playTone({ type: "triangle", freq: f, delay: 0.06 + i * 0.07, dur: 0.32, gain: 0.07 });
    });
  }

  public lunarSurgeChime() {
    this.unlockAndStartBgm();
    [523.2, 659.2, 783.9, 1046.5, 1318.5].forEach((f, i) => {
      this.playTone({ type: "sine", freq: f, delay: i * 0.06, dur: 0.65, gain: 0.055 });
    });
  }

  public pageTurn() {
    this.unlockAndStartBgm();
    this.playNoise({ startFreq: 520, endFreq: 2400, dur: 0.24, gain: 0.08, q: 0.9 });
    this.playNoise({ startFreq: 1900, endFreq: 380, dur: 0.28, gain: 0.075, delay: 0.18, q: 1.1 });
    this.playTone({ type: "sine", freq: 120, endFreq: 68, delay: 0.38, dur: 0.12, gain: 0.065 });
  }

  public stokeFire() {
    this.unlockAndStartBgm();
    this.playTone({ type: "sine", freq: 145, endFreq: 52, dur: 0.3, gain: 0.13 });
    this.playNoise({ startFreq: 320, endFreq: 1800, dur: 0.34, gain: 0.09, q: 1.0 });
    this.playNoise({ startFreq: 3200, endFreq: 1400, dur: 0.18, gain: 0.045, delay: 0.08, q: 2.5 });
  }

  public banishShadow() {
    this.unlockAndStartBgm();
    this.playNoise({ startFreq: 1800, endFreq: 220, dur: 0.36, gain: 0.09, q: 2.2 });
    this.playTone({ type: "triangle", freq: 290, endFreq: 95, dur: 0.32, gain: 0.08 });
  }

  public treeShake() {
    this.unlockAndStartBgm();
    this.playNoise({ startFreq: 900, endFreq: 2600, dur: 0.18, gain: 0.055, q: 1.3 });
    this.playNoise({ startFreq: 2200, endFreq: 700, dur: 0.2, gain: 0.045, delay: 0.12, q: 1.5 });
  }

  public paperPop() {
    this.unlockAndStartBgm();
    this.playTone({ type: "triangle", freq: 280, endFreq: 520, dur: 0.075, gain: 0.065 });
  }

  public clockChime(mode: BgmTimeOfDay) {
    this.unlockAndStartBgm();
    if (mode === "day") {
      this.playTone({ type: "sine", freq: 523.2, dur: 0.22, gain: 0.065 });
      this.playTone({ type: "sine", freq: 659.2, delay: 0.09, dur: 0.28, gain: 0.065 });
    } else if (mode === "dusk") {
      this.playTone({ type: "sine", freq: 440, dur: 0.25, gain: 0.065 });
      this.playTone({ type: "sine", freq: 349.2, delay: 0.1, dur: 0.3, gain: 0.06 });
    } else if (mode === "night") {
      this.playTone({ type: "triangle", freq: 220, endFreq: 185, dur: 0.36, gain: 0.08 });
      this.playNoise({ startFreq: 680, endFreq: 240, dur: 0.3, gain: 0.045, q: 1.8 });
    } else {
      this.playTone({ type: "sine", freq: 784, dur: 0.32, gain: 0.06 });
      this.playTone({ type: "sine", freq: 1174.6, delay: 0.08, dur: 0.42, gain: 0.055 });
    }
  }
}

export const dstAudio = new DstSoundEngine();
