import fs from "fs";
import { MusicDucker } from "./music-ducker";
import path from "path";
import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import { getAudioDurationInSeconds } from "get-audio-duration";
import { webAudioBridge } from "./web-audio-bridge";
import { fetchMusicLyrics, RemoteMusicTrack } from "../cloud-api/music-api";
import { lyricAtPosition, ffmpegPosition, TimedLyricLine } from "./music-lyrics";

// Lazy imports to avoid circular dependencies
const lazyAudio = () => require("./audio") as { releaseAudioPlayer: () => Promise<void>; restoreAudioPlayer: () => void };
const lazyDisplay = () => require("./display") as { display: (s: Record<string, any>) => void };

type Track = {
  filePath: string;
  title: string;
  normalizedTitle: string;
  remote?: boolean;
  durationMs?: number;
  lyrics?: TimedLyricLine[];
};

type MatchResult = {
  track: Track;
  score: number;
};

const DEFAULT_EXTENSIONS = ["mp3", "wav", "flac", "m4a", "aac", "ogg"];
const DEFAULT_MIN_SCORE = 0.35;
const DEFAULT_RESCAN_SECONDS = 30;

const stripFileExtension = (name: string): string => {
  const ext = path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
};

const normalizeForSearch = (value: string): string => {
  return value
    .toLowerCase()
    .replace(/[\-_\.]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
};

const levenshteinDistance = (a: string, b: string): number => {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const dp: number[][] = Array.from({ length: a.length + 1 }, () => []);
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
};

const normalizedSimilarity = (a: string, b: string): number => {
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - levenshteinDistance(a, b) / maxLen);
};

const scoreTrack = (normalizedQuery: string, track: Track): number => {
  if (!normalizedQuery) return 0;
  const title = track.normalizedTitle;
  if (!title) return 0;
  if (title === normalizedQuery) return 1;
  if (title.includes(normalizedQuery)) {
    const penalty = Math.min(0.2, (title.length - normalizedQuery.length) / 200);
    return Math.max(0, 0.92 - penalty);
  }
  const queryTokens = normalizedQuery.split(" ").filter(Boolean);
  if (queryTokens.length > 0) {
    const tokenHits = queryTokens.filter((token) => title.includes(token)).length;
    const tokenRate = tokenHits / queryTokens.length;
    if (tokenRate >= 0.66) return 0.7 + tokenRate * 0.2;
  }
  return normalizedSimilarity(normalizedQuery, title);
};

const safeSplitCsv = (value: string | undefined): string[] => {
  return (value || "").split(",").map((s) => s.trim()).filter(Boolean);
};

const parseExtensions = (value: string | undefined): Set<string> => {
  const extList = safeSplitCsv(value).map((v) => v.toLowerCase().replace(/^\./, ""));
  return new Set(extList.length > 0 ? extList : DEFAULT_EXTENSIONS);
};

const parseDirectories = (value: string | undefined): string[] => {
  return safeSplitCsv(value).map((dir) => path.resolve(dir));
};

class LocalMusicPlayer {
  private static readonly MAX_PLAYBACK_RETRIES = 10;
  private static readonly RETRY_DELAY_MS = 1000;

  private tracks: Track[] = [];
  private currentProcess: ChildProcessWithoutNullStreams | null = null;
  private currentTrack: Track | null = null;
  private preloadPromise: Promise<void> | null = null;
  private isPlaying: boolean = false;
  private paused = false;
  private conversation = false;
  private ducker = new MusicDucker();
  private resumeRevision = 0;
  private pausedPositionMs = 0;
  private continuousPlay: boolean = false; // Whether to auto-play next track
  private pendingTrack: Track | null = null;
  private pendingContinuous: boolean = false;
  private playbackGeneration: number = 0;
  private playbackRetries: number = 0;
  private trackChangeCallback: ((title: string) => void) | null = null;
  private playbackEndCallback: (() => void) | null = null;
  private progressTimer: ReturnType<typeof setInterval> | null = null;
  private playbackStartTime: number = 0;
  private currentTrackDurationMs: number = 0;
  private preparationGeneration = 0;
  private lyricsController?: AbortController;
  private remotePositionMs = 0;
  private lastRemoteDisplayAt = 0;
  private lastLyricText: string | null = null;
  private lyricTextShown = false;

  beginRemoteSearch(): number {
    this.lyricsController?.abort();
    this.pendingTrack = null;
    return ++this.preparationGeneration;
  }

  prepareRemoteTrack(track: RemoteMusicTrack, generation: number): boolean {
    if (generation !== this.preparationGeneration) return false;
    const pending: Track = {
      filePath: track.url, title: track.title, normalizedTitle: "",
      remote: true, durationMs: track.durationMs,
    };
    this.pendingTrack = pending;
    this.pendingContinuous = false;
    if (track.lyricsUrl) void this.loadLyrics(pending, track.lyricsUrl);
    return true;
  }

  private async loadLyrics(track: Track, url: string): Promise<void> {
    this.lyricsController?.abort();
    const controller = new AbortController();
    this.lyricsController = controller;
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const lyrics = await fetchMusicLyrics(url, controller.signal);
      if (controller.signal.aborted || this.lyricsController !== controller) return;
      track.lyrics = lyrics;
      if (this.currentTrack === track && this.isPlaying) this.updateRemotePosition(this.remotePositionMs, true);
    } catch {
      // Lyrics are optional: a missing lyric service must never stop the song.
    } finally {
      clearTimeout(timeout);
      if (this.lyricsController === controller) this.lyricsController = undefined;
    }
  }

  private updateRemotePosition(positionMs: number, force = false): void {
    const track = this.currentTrack;
    if (!track?.remote || !this.isPlaying) return;
    this.remotePositionMs = positionMs;
    if (this.conversation) return;
    const line = lyricAtPosition(track.lyrics || [], positionMs);
    const text = line?.text || track.title;
    const changed = text !== this.lastLyricText;
    if (!force && !changed && Date.now() - this.lastRemoteDisplayAt < 250) return;
    this.lastRemoteDisplayAt = Date.now();
    this.lastLyricText = text;
    this.lyricTextShown = Boolean(line);
    lazyDisplay().display({
      music_progress: this.currentTrackDurationMs > 0 ? Math.min(1, positionMs / this.currentTrackDurationMs) : 0,
      music_duration_ms: this.currentTrackDurationMs,
      ...(changed ? { text, scroll_speed: 0, scroll_sync: undefined } : {}),
    });
  }

  onTrackChange(callback: ((title: string) => void) | null): void {
    this.trackChangeCallback = callback;
  }

  onPlaybackEnd(callback: (() => void) | null): void {
    this.playbackEndCallback = callback;
  }

  constructor(
    private readonly libraryDirs: string[],
    private readonly extensions: Set<string>,
    private readonly minScore: number,
    private readonly rescanSeconds: number,
    private readonly soundCardIndex: string,
    private readonly alsaOutputDevice?: string,
  ) {}

  private isConfigured(): boolean {
    return this.libraryDirs.length > 0;
  }

  private async scanTracksIteratively(): Promise<void> {
    const foundTracks: Track[] = [];
    const visitedDirs = new Set<string>();
    const visitedFiles = new Set<string>();

    const normalizedRoots = Array.from(new Set(this.libraryDirs.map((dir) => path.resolve(dir))));

    for (const rootDirRaw of normalizedRoots) {
      if (!fs.existsSync(rootDirRaw)) continue;

      let rootDir = rootDirRaw;
      try {
        rootDir = await fs.promises.realpath(rootDirRaw);
      } catch {}
      if (visitedDirs.has(rootDir)) continue;
      visitedDirs.add(rootDir);

      const stack: string[] = [rootDir];
      while (stack.length > 0) {
        const currentDir = stack.pop();
        if (!currentDir) continue;

        let entries: fs.Dirent[] = [];
        try {
          entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
        } catch {
          continue;
        }

        for (const entry of entries) {
          if (entry.name.startsWith(".")) continue;

          const fullPath = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            let normalizedDir = fullPath;
            try {
              normalizedDir = await fs.promises.realpath(fullPath);
            } catch {}
            if (!visitedDirs.has(normalizedDir)) {
              visitedDirs.add(normalizedDir);
              stack.push(normalizedDir);
            }
            continue;
          }

          if (!entry.isFile()) continue;

          const ext = path.extname(entry.name).toLowerCase().replace(/^\./, "");
          if (!this.extensions.has(ext)) continue;

          let normalizedFile = fullPath;
          try {
            normalizedFile = await fs.promises.realpath(fullPath);
          } catch {}
          if (visitedFiles.has(normalizedFile)) continue;
          visitedFiles.add(normalizedFile);

          const title = stripFileExtension(entry.name);
          foundTracks.push({
            filePath: normalizedFile,
            title,
            normalizedTitle: normalizeForSearch(title),
          });
        }
      }
    }

    this.tracks = foundTracks;
  }

  preloadLibrary(): Promise<void> {
    if (!this.preloadPromise) {
      this.preloadPromise = this.scanTracksIteratively()
        .then(() => {
          console.log(`[Music] Indexed ${this.tracks.length} track(s)`);
        })
        .catch((err) => {
          console.error(`[Music] Failed to index: ${err?.message || err}`);
          this.tracks = [];
        });
    }
    return this.preloadPromise;
  }

  private findBestMatch(query: string): MatchResult | null {
    const normalizedQuery = normalizeForSearch(query);
    if (!normalizedQuery) return null;

    let best: MatchResult | null = null;
    for (const track of this.tracks) {
      const score = scoreTrack(normalizedQuery, track);
      if (score < this.minScore) continue;
      if (!best || score > best.score) best = { track, score };
    }
    return best;
  }

  private getRandomTrack(): Track | null {
    if (this.tracks.length === 0) return null;
    const index = Math.floor(Math.random() * this.tracks.length);
    return this.tracks[index];
  }

  private stopProgressTimer(): void {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    // Clear progress bar from display
    try {
      lazyDisplay().display({ music_progress: -1, music_duration_ms: 0,
        ...(this.lyricTextShown ? { text: "", scroll_sync: undefined } : {}) });
    } catch {}
    this.lastLyricText = null;
    this.lyricTextShown = false;
  }

  private resetProgressTimer(): void {
    if (this.currentTrack?.remote) {
      this.remotePositionMs = 0;
      this.updateRemotePosition(0, true);
      return;
    }
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    // Restart the timer from 0 with the same duration
    if (this.currentTrackDurationMs > 0) {
      this.startProgressTimer(this.currentTrackDurationMs);
    }
  }

  private startProgressTimer(durationMs: number, positionMs = 0): void {
    this.stopProgressTimer();
    this.currentTrackDurationMs = durationMs;
    this.playbackStartTime = Date.now() - positionMs;
    // Send initial progress
    try {
      lazyDisplay().display({ music_progress: 0, music_duration_ms: durationMs });
    } catch {}
    this.progressTimer = setInterval(() => {
      if (!this.isPlaying || this.currentTrackDurationMs <= 0) {
        this.stopProgressTimer();
        return;
      }
      if (this.conversation) return;
      const elapsed = Date.now() - this.playbackStartTime;
      const progress = Math.min(1, elapsed / this.currentTrackDurationMs);
      try {
        lazyDisplay().display({ music_progress: progress, music_duration_ms: this.currentTrackDurationMs });
      } catch {}
    }, 1000);
  }

  private async getTrackDurationMs(filePath: string): Promise<number> {
    try {
      const sec = await getAudioDurationInSeconds(filePath);
      return Math.round(sec * 1000);
    } catch {
      return 0;
    }
  }

  private stopCurrentProcess(): void {
    this.playbackGeneration++;
    if (this.currentProcess?.pid) this.ducker.restoreBeforeStop(this.currentProcess.pid);
    this.ducker.clear(); this.conversation = false;

    if (webAudioBridge.isAvailable()) {
      webAudioBridge.stopPlayback();
    }

    if (!this.currentProcess) {
      this.currentTrack = null; this.paused = false;
      return;
    }
    try {
      if (this.paused) this.currentProcess.kill("SIGCONT");
      this.currentProcess.kill("SIGINT");
    } catch {
      try {
        this.currentProcess.kill("SIGTERM");
      } catch {}
    }
    this.currentProcess = null;
    this.currentTrack = null;
    this.paused = false;
  }

  /**
   * Spawn FFmpeg for API streams, mpg123/SoX for local files. On failure, retries
   * the same track up to MAX_PLAYBACK_RETRIES times with a delay.
   * On normal exit, calls onNormalEnd. Stale exits from previous
   * generations are silently ignored.
   */
  private spawnAndPlay(track: Track, gen: number, onNormalEnd: () => void): void {
    const { command, args } = this.buildPlaybackCommand(track.filePath, track.remote);
    const proc = spawn(command, args);
    this.currentProcess = proc;
    let stderr = "";
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (data: string) => { stderr = (stderr + data).slice(-4000); });
    if (track.remote) {
      let pending = "";
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (data: string) => {
        if (gen !== this.playbackGeneration || this.currentProcess !== proc) return;
        pending += data;
        let end: number;
        while ((end = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, end).trim();
          pending = pending.slice(end + 1);
          const position = ffmpegPosition(line);
          if (position !== undefined) this.updateRemotePosition(position);
        }
      });
    }

    proc.on("error", (err) => {
      console.error(`[Music] Playback spawn error: ${err.message}`);
      if (gen === this.playbackGeneration) {
        this.currentProcess = null;
        this.currentTrack = null;
        this.isPlaying = false;
        this.stopProgressTimer();
        lazyAudio().restoreAudioPlayer();
        this.playbackEndCallback?.();
      }
    });

    proc.on("exit", (code, signal) => {
      if (gen !== this.playbackGeneration) return;

      if (this.conversation && (signal || code !== 0)) {
        console.warn("[Music] Background stream failed during conversation; preserving speech.");
        this.currentProcess = null; this.currentTrack = null; this.isPlaying = false;
        this.paused = false; this.conversation = false; this.ducker.clear(); this.stopProgressTimer();
        lazyAudio().restoreAudioPlayer(); return;
      }
      if (signal || code !== 0) {
        console.error(`[Music] Playback failed: code=${code} signal=${signal}${stderr.trim() ? `: ${stderr.trim().slice(-1000)}` : ""}`);
        this.currentProcess = null;
        this.resetProgressTimer();
        if (this.isPlaying && this.playbackRetries < LocalMusicPlayer.MAX_PLAYBACK_RETRIES) {
          this.playbackRetries++;
          console.log(`[Music] Retrying "${track.title}" (attempt ${this.playbackRetries}/${LocalMusicPlayer.MAX_PLAYBACK_RETRIES})...`);
          setTimeout(() => {
            if (gen === this.playbackGeneration && this.isPlaying) {
              this.spawnAndPlay(track, gen, onNormalEnd);
            }
          }, LocalMusicPlayer.RETRY_DELAY_MS);
          return;
        }
      }

      this.playbackRetries = 0;
      this.currentProcess = null;
      this.currentTrack = null;
      if (this.isPlaying) {
        onNormalEnd();
      }
    });

    console.log(`[Music] Playing: ${track.title}`);
    this.trackChangeCallback?.(track.title);
  }

  private buildPlaybackCommand(filePath: string, remote = false): { command: string; args: string[] } {
    const ext = path.extname(filePath).toLowerCase();
    const alsaDevice = this.alsaOutputDevice || (
      this.soundCardIndex === "whisplaysound"
        ? "playback"
        : `plughw:${this.soundCardIndex},0`
    );
    if (remote) {
      return {
        command: "ffmpeg",
        args: ["-nostdin", "-hide_banner", "-loglevel", "warning", "-re",
          "-rw_timeout", "15000000", "-i", filePath, "-vn",
          "-progress", "pipe:1", "-nostats", "-f", "alsa", alsaDevice],
      };
    }
    if (ext === ".mp3") {
      return { command: "mpg123", args: ["-o", "alsa", "-a", alsaDevice, filePath] };
    }
    return {
      command: "sox",
      args: [filePath, "-t", "alsa", alsaDevice],
    };
  }

  private async playViaWeb(filePath: string, onEnded?: () => void): Promise<boolean> {
    if (!webAudioBridge.isAvailable()) return false;

    try {
      const ext = path.extname(filePath).toLowerCase();
      const format = ext === ".mp3" ? "mp3" : "wav";
      const buffer = fs.readFileSync(filePath);
      const fileSizeMB = buffer.length / (1024 * 1024);
      const estimatedDuration = Math.min(600, Math.max(30, fileSizeMB * 40));

      await webAudioBridge.playAudioData(
        { buffer, duration: estimatedDuration * 1000, filePath },
        format as "mp3" | "wav"
      );

      if (onEnded) onEnded();
      return true;
    } catch (err: any) {
      console.error(`[Music] Web playback failed: ${err?.message}`);
      return false;
    }
  }

  private async playNextRandomTrack(): Promise<void> {
    if (!this.isPlaying) return;

    const track = this.getRandomTrack();
    if (!track) return;

    this.stopCurrentProcess();
    this.stopProgressTimer();
    this.currentTrack = track;
    this.playbackRetries = 0;

    const durationMs = track.durationMs ?? await this.getTrackDurationMs(track.filePath);
    if (!this.isPlaying) return;

    // Callback when playback ends - continue with next random track
    const onEnded = () => {
      this.stopProgressTimer();
      if (this.isPlaying) {
        void this.playNextRandomTrack();
      }
    };

    const playedViaWeb = !track.remote && await this.playViaWeb(track.filePath, onEnded);
    if (playedViaWeb) {
      console.log(`[Music] Playing: ${track.title}`);
      this.trackChangeCallback?.(track.title);
      if (durationMs > 0) this.startProgressTimer(durationMs);
      return;
    }

    const gen = this.playbackGeneration;
    this.spawnAndPlay(track, gen, onEnded);
    if (durationMs > 0) this.startProgressTimer(durationMs);
  }

  private async startPlayback(track: Track, continuous: boolean = false): Promise<void> {
    this.stopCurrentProcess();
    const gen = this.playbackGeneration;
    this.stopProgressTimer();
    this.currentTrack = track;
    this.remotePositionMs = 0;
    this.lastRemoteDisplayAt = 0;
    this.isPlaying = true;
    this.continuousPlay = continuous;
    this.playbackRetries = 0;

    const durationMs = track.durationMs ?? await this.getTrackDurationMs(track.filePath);
    if (!this.isPlaying || gen !== this.playbackGeneration) return;

    // Callback when playback ends normally
    const onEnded = () => {
      this.stopProgressTimer();
      if (this.isPlaying && this.continuousPlay) {
        void this.playNextRandomTrack();
      } else {
        this.isPlaying = false;
        lazyAudio().restoreAudioPlayer();
        this.playbackEndCallback?.();
      }
    };

    const playedViaWeb = !track.remote && await this.playViaWeb(track.filePath, onEnded);
    if (playedViaWeb) {
      if (durationMs > 0) this.startProgressTimer(durationMs);
      return;
    }

    // Release the persistent TTS player so ALSA is completely free.
    // Music uses the "dmixed" device (dmix mixer) which can coexist, but
    // releasing first avoids any contention on the underlying hardware.
    await lazyAudio().releaseAudioPlayer();
    if (!this.isPlaying || gen !== this.playbackGeneration) return;

    this.spawnAndPlay(track, gen, onEnded);
    if (track.remote) {
      this.currentTrackDurationMs = durationMs;
      this.updateRemotePosition(0, true);
    } else if (durationMs > 0) this.startProgressTimer(durationMs);
  }

  async playByQuery(query: string, continuous: boolean = false): Promise<{
    ok: boolean;
    message: string;
    trackPath?: string;
    trackTitle?: string;
  }> {
    if (!this.isConfigured()) {
      return { ok: false, message: "Music library not configured." };
    }

    await this.preloadLibrary();
    if (this.tracks.length === 0) {
      return { ok: false, message: "No music files found." };
    }

    const best = this.findBestMatch(query);
    if (!best) {
      return { ok: false, message: `No matching track found for "${query}"` };
    }

    await this.startPlayback(best.track, continuous);

    return {
      ok: true,
      message: `Playing: ${best.track.title}`,
      trackPath: best.track.filePath,
      trackTitle: best.track.title,
    };
  }

  async playRandom(continuous: boolean = true): Promise<{
    ok: boolean;
    message: string;
    trackPath?: string;
    trackTitle?: string;
  }> {
    if (!this.isConfigured()) {
      return { ok: false, message: "Music library not configured." };
    }

    await this.preloadLibrary();
    if (this.tracks.length === 0) {
      return { ok: false, message: "No music files found." };
    }

    const track = this.getRandomTrack();
    if (!track) {
      return { ok: false, message: "Could not select a random track." };
    }

    await this.startPlayback(track, continuous);

    return {
      ok: true,
      message: `Playing: ${track.title}`,
      trackPath: track.filePath,
      trackTitle: track.title,
    };
  }

  async findByQuery(query: string, continuous: boolean = false): Promise<{
    ok: boolean;
    message: string;
    trackPath?: string;
    trackTitle?: string;
  }> {
    if (!this.isConfigured()) {
      return { ok: false, message: "Music library not configured." };
    }

    await this.preloadLibrary();
    if (this.tracks.length === 0) {
      return { ok: false, message: "No music files found." };
    }

    const best = this.findBestMatch(query);
    if (!best) {
      return { ok: false, message: `No matching track found for "${query}"` };
    }

    this.pendingTrack = best.track;
    this.pendingContinuous = continuous;

    return {
      ok: true,
      message: `Playing: ${best.track.title}`,
      trackPath: best.track.filePath,
      trackTitle: best.track.title,
    };
  }

  async findRandom(continuous: boolean = true): Promise<{
    ok: boolean;
    message: string;
    trackPath?: string;
    trackTitle?: string;
  }> {
    if (!this.isConfigured()) {
      return { ok: false, message: "Music library not configured." };
    }

    await this.preloadLibrary();
    if (this.tracks.length === 0) {
      return { ok: false, message: "No music files found." };
    }

    const track = this.getRandomTrack();
    if (!track) {
      return { ok: false, message: "Could not select a random track." };
    }

    this.pendingTrack = track;
    this.pendingContinuous = continuous;

    return {
      ok: true,
      message: `Playing: ${track.title}`,
      trackPath: track.filePath,
      trackTitle: track.title,
    };
  }

  startPendingPlayback(): void {
    if (!this.pendingTrack) { if (this.hasPausedMusic()) void this.resume(); return; }
    const track = this.pendingTrack;
    const continuous = this.pendingContinuous;
    this.pendingTrack = null;
    void this.startPlayback(track, continuous);
  }

  pauseForConversation(): void {
    this.resumeRevision++;
    // Invalidate a late replacement search while retaining an already paused song.
    this.preparationGeneration++;
    this.pendingTrack = null;
    if (this.paused) { this.muteForCapture(); lazyAudio().restoreAudioPlayer(); return; }
    // Native default/pulse output can coexist with TTS. Raw ALSA and browser
    // playback keep their previous stop behavior rather than locking TTS out.
    if (!this.isPlaying || !this.currentProcess || !["default", "pulse"].includes(this.alsaOutputDevice || "")) { this.stop(); return; }
    try {
      if (!this.currentProcess.kill("SIGSTOP")) throw new Error("pause refused");
      this.pausedPositionMs = this.currentTrack?.remote ? this.remotePositionMs : Math.max(0, Date.now()-this.playbackStartTime);
      this.paused = true; this.conversation = true; this.isPlaying = false;
      this.muteForCapture();
      this.stopProgressTimer();
      lazyAudio().restoreAudioPlayer();
      console.log("[Music] Paused for conversation");
    } catch { this.stop(); }
  }

  hasPausedMusic(): boolean { return (this.paused || this.conversation) && Boolean(this.currentProcess && this.currentTrack); }

  private muteForCapture(): void {
    const child = this.currentProcess, revision = this.resumeRevision;
    if (child?.pid) void this.ducker.set(child.pid, 0, () => this.currentProcess === child && this.paused && revision === this.resumeRevision);
  }

  async talkOverMusic(): Promise<void> {
    const child = this.currentProcess, revision = this.resumeRevision, gen = this.playbackGeneration;
    const current = () => this.conversation && this.currentProcess === child && this.resumeRevision === revision && this.playbackGeneration === gen;
    if (!child?.pid || !this.hasPausedMusic()) return;
    const configured = Number(process.env.MUSIC_DUCK_PERCENT ?? 60);
    const percent = Number.isFinite(configured) ? Math.max(0, Math.min(100, configured)) : 60;
    if (!await this.ducker.set(child.pid, percent, current) || !current()) return;
    try {
      const wasPaused = this.paused;
      if (this.paused && !child.kill("SIGCONT")) throw new Error("Cannot resume background music");
      if (wasPaused && !this.currentTrack?.remote) this.playbackStartTime = Date.now()-this.pausedPositionMs;
      this.paused = false; this.isPlaying = true;
      lazyAudio().restoreAudioPlayer();
    } catch { this.stop(); }
  }

  private async resume(): Promise<void> {
    const gen = this.playbackGeneration, child = this.currentProcess, revision = this.resumeRevision;
    await lazyAudio().releaseAudioPlayer();
    const current = () => Boolean(child && this.currentProcess === child && gen === this.playbackGeneration && revision === this.resumeRevision && this.hasPausedMusic());
    if (!current()) return;
    const restored = await this.ducker.restore(current);
    if (!current()) return;
    if (!restored) { console.warn("[Music] Cannot restore music stream volume; stopping it."); this.stop(); this.playbackEndCallback?.(); return; }
    try {
      const position = this.paused ? this.pausedPositionMs : Math.max(0, Date.now()-this.playbackStartTime);
      if (this.paused && !child!.kill("SIGCONT")) throw new Error("resume refused");
      this.paused = false; this.conversation = false; this.isPlaying = true;
      if (this.currentTrack?.remote) this.updateRemotePosition(this.remotePositionMs, true);
      else this.startProgressTimer(this.currentTrackDurationMs, position);
      console.log("[Music] Resumed after conversation");
    } catch { this.stop(); this.playbackEndCallback?.(); }
  }

  stop(): void {
    this.resumeRevision++;
    this.lyricsController?.abort();
    this.lyricsController = undefined;
    this.preparationGeneration++;
    this.isPlaying = false;
    this.pendingTrack = null;
    this.stopProgressTimer();
    this.stopCurrentProcess();
    // Restore the persistent TTS player after releasing
    lazyAudio().restoreAudioPlayer();
    console.log("[Music] Playback stopped");
  }

  isMusicPlaying(): boolean {
    return this.isPlaying;
  }

  getCurrentTrack(): Track | null {
    return this.currentTrack;
  }
}

let localMusicPlayerInstance: LocalMusicPlayer | null = null;
let localMusicPlayerKey = "";

export const getLocalMusicPlayer = (env: Record<string, string | undefined>): LocalMusicPlayer => {
  const dirs = parseDirectories(env.MUSIC_LIBRARY_DIRS);
  const extensions = parseExtensions(env.MUSIC_FILE_EXTENSIONS);
  const minScoreRaw = parseFloat(env.MUSIC_FUZZY_MIN_SCORE || "");
  const minScore = Number.isFinite(minScoreRaw) ? Math.min(1, Math.max(0, minScoreRaw)) : DEFAULT_MIN_SCORE;
  const rescanRaw = parseInt(env.MUSIC_RESCAN_SECONDS || "", 60);
  const rescanSeconds = Number.isFinite(rescanRaw) && rescanRaw > 0 ? rescanRaw : DEFAULT_RESCAN_SECONDS;
  const soundCardIndex = env.SOUND_CARD_NAME || env.SOUND_CARD_INDEX || "1";
  const alsaOutputDevice = env.ALSA_OUTPUT_DEVICE;

  const key = JSON.stringify({
    dirs,
    extensions: Array.from(extensions.values()).sort(),
    minScore,
    rescanSeconds,
    soundCardIndex,
    alsaOutputDevice,
  });

  if (!localMusicPlayerInstance || key !== localMusicPlayerKey) {
    localMusicPlayerInstance = new LocalMusicPlayer(
      dirs,
      extensions,
      minScore,
      rescanSeconds,
      soundCardIndex,
      alsaOutputDevice,
    );
    localMusicPlayerKey = key;
    void localMusicPlayerInstance.preloadLibrary();
  }

  return localMusicPlayerInstance;
};

export const stopMusicPlayback = (): void => {
  localMusicPlayerInstance?.stop();
};

export const pauseMusicForConversation = (): void => { localMusicPlayerInstance?.pauseForConversation(); };
export const talkOverMusic = (): void => { void localMusicPlayerInstance?.talkOverMusic(); };
export const hasPausedMusic = (): boolean => localMusicPlayerInstance?.hasPausedMusic() ?? false;

export const isMusicPlaying = (): boolean => {
  return localMusicPlayerInstance?.isMusicPlaying() ?? false;
};

export const getCurrentTrackTitle = (): string => {
  return localMusicPlayerInstance?.getCurrentTrack()?.title || "";
};

export const startPendingMusicPlayback = (): void => {
  localMusicPlayerInstance?.startPendingPlayback();
};

export const onMusicTrackChange = (callback: ((title: string) => void) | null): void => {
  localMusicPlayerInstance?.onTrackChange(callback);
};

export const onMusicPlaybackEnd = (callback: (() => void) | null): void => {
  localMusicPlayerInstance?.onPlaybackEnd(callback);
};

// Native music playback must not survive chatbot shutdown.
process.once("SIGINT", stopMusicPlayback);
process.once("SIGTERM", stopMusicPlayback);
process.once("exit", stopMusicPlayback);
