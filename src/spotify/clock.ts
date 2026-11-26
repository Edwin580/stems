/**
 * Playback position of Spotify's embedded player, smoothed for lyrics.
 *
 * The embed reports its position a few times a second (playback_update). The
 * lyrics need it every frame, so between reports the clock runs on its own
 * from the last one, and a new report snaps it back into line.
 */
export class EmbedClock {
  private posSec = 0;
  private atMs = 0;
  private paused = true;
  durationSec = 0;

  /** A playback_update from the embed (`positionMs` and `durationMs` as it sends them). */
  update(positionMs: number, durationMs: number, paused: boolean, nowMs: number) {
    this.posSec = Math.max(0, positionMs / 1000);
    this.durationSec = Math.max(0, durationMs / 1000);
    this.paused = paused;
    this.atMs = nowMs;
  }

  /** Position in seconds at `nowMs`, never past the end. */
  at(nowMs: number): number {
    const t = this.paused ? this.posSec : this.posSec + Math.max(0, nowMs - this.atMs) / 1000;
    return this.durationSec ? Math.min(t, this.durationSec) : t;
  }

  get isPaused(): boolean { return this.paused; }
}
