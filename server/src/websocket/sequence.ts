import { setImmediate as yieldTurn, setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { readHighWaterMark, type ReplayReader } from "./replay.js";
import type { BallFrame, ConnectionMetadata, LeaderboardFrame, ReplayLimits } from "./types.js";

// REPLAYING owns the cursor until the drain synchronously hands it back to LIVE.
// lastSentSeq records an enqueue at this server, never a client acknowledgement.
export class DeliverySequence implements ConnectionMetadata {
  mode: ConnectionMetadata["mode"] = "REPLAYING";
  lastSentSeq: number;
  readonly pending = new Map<number, BallFrame>();
  pendingBytes = 0;
  private targetSeq: number;
  private lastRunId?: string;
  private leaderboardThrough = 0;
  private pendingLeaderboard?: LeaderboardFrame;
  private readonly pendingChat: { payload: string; bytes: number }[] = [];
  private chatBytes = 0;
  private readonly pendingCommentary: { payload: string; bytes: number }[] = [];
  private commentaryBytes = 0;
  private readonly pendingSummary: { payload: string; bytes: number }[] = [];
  private summaryBytes = 0;
  private readonly cancellation = new AbortController();

  constructor(
    private readonly socket: WebSocket,
    readonly matchId: string,
    readonly since: number,
    private readonly limits: ReplayLimits,
    private readonly readPage: ReplayReader,
  ) {
    this.lastSentSeq = this.targetSeq = since;
  }

  start(): void {
    void this.drain(true);
  }

  cancel(): void {
    this.mode = "CLOSED";
    this.cancellation.abort();
    this.pending.clear();
    this.pendingChat.length = 0;
    this.chatBytes = 0;
    this.pendingCommentary.length = 0;
    this.commentaryBytes = 0;
    this.pendingSummary.length = 0;
    this.summaryBytes = 0;
    this.pendingLeaderboard = undefined;
    this.pendingBytes = 0;
  }

  private get open(): boolean {
    return this.mode !== "CLOSED" && this.socket.readyState === WebSocket.OPEN;
  }

  private close(code: number, reason: string): void {
    if (!this.open) return;
    this.cancel();
    this.socket.close(code, reason);
    // A blocked transport may never complete the close handshake.
    const timer = setTimeout(() => this.socket.terminate(), 1_000);
    timer.unref();
    this.socket.once("close", () => clearTimeout(timer));
  }

  receive(frame: BallFrame): void {
    if (!this.open || frame.seq <= this.lastSentSeq || this.pending.has(frame.seq)) return;

    if (this.mode === "LIVE" && frame.seq === this.lastSentSeq + 1 &&
        this.socket.bufferedAmount < this.limits.maxBufferedBytes) {
      this.enqueue(frame);
      this.flushLeaderboard();
      return;
    }

    if (this.pending.size >= this.limits.maxPendingEvents ||
        this.pendingBytes + frame.bytes > this.limits.maxPendingBytes) {
      this.close(1013, "Pending buffer full. Retry from last processed seq");
      return;
    }
    this.pending.set(frame.seq, frame);
    this.pendingBytes += frame.bytes;
    this.recoverThrough(frame.seq);
  }

  // Keep at most one replaceable snapshot. Only balls and reconciliation
  // may move the replay target or lastSentSeq.
  receiveLeaderboard(frame: LeaderboardFrame): void {
    if (!this.open || frame.throughSeq <= this.leaderboardThrough || frame.throughSeq < this.since) return;
    this.leaderboardThrough = frame.throughSeq;
    this.pendingLeaderboard = frame;
    this.flushLeaderboard();
  }

  private flushLeaderboard(): void {
    const frame = this.pendingLeaderboard;
    if (!frame || !this.open || this.mode !== "LIVE" || frame.throughSeq > this.lastSentSeq) return;
    this.pendingLeaderboard = undefined;
    if (this.lastRunId && this.lastRunId !== frame.matchRunId) return;
    // A congested client can recover standings over REST. Prioritize the ball stream.
    if (this.socket.bufferedAmount >= this.limits.maxBufferedBytes) return;
    try {
      this.socket.send(frame.payload, (error) => {
        if (error) this.close(1013, "Write failed. Retry from last processed seq");
      });
    } catch {
      this.close(1013, "Write failed. Retry from last processed seq");
    }
  }

  // Chat has its own bounded queue. Never displace a ball or restart replay for chat.
  receiveChat(payload: string, bytes: number): void {
    if (!this.open) return;
    if (this.mode === "REPLAYING") {
      if (this.pendingChat.length < this.limits.maxPendingEvents &&
          this.chatBytes + bytes <= this.limits.maxPendingBytes) {
        this.pendingChat.push({ payload, bytes });
        this.chatBytes += bytes;
      }
      return;
    }
    // Slow clients can merge history by message ID over REST.
    if (this.socket.bufferedAmount + bytes > this.limits.maxBufferedBytes) return;
    try {
      this.socket.send(payload, (error) => {
        if (error) console.warn("[WS] Chat write failed");
      });
    } catch {
      console.warn("[WS] Chat write failed");
    }
  }

  receiveCommentary(payload: string, bytes: number): void {
    if (!this.open) return;
    if (this.mode === "REPLAYING") {
      if (this.pendingCommentary.length < this.limits.maxPendingEvents &&
          this.commentaryBytes + bytes <= this.limits.maxPendingBytes) {
        this.pendingCommentary.push({ payload, bytes });
        this.commentaryBytes += bytes;
      }
      return;
    }
    if (this.socket.bufferedAmount + bytes > this.limits.maxBufferedBytes) return;
    try {
      this.socket.send(payload, (error) => {
        if (error) console.warn("[WS] Commentary write failed");
      });
    } catch {
      console.warn("[WS] Commentary write failed");
    }
  }

  receiveSummary(payload: string, bytes: number): void {
    if (!this.open) return;
    if (this.mode === "REPLAYING") {
      if (this.pendingSummary.length < this.limits.maxPendingEvents &&
          this.summaryBytes + bytes <= this.limits.maxPendingBytes) {
        this.pendingSummary.push({ payload, bytes });
        this.summaryBytes += bytes;
      }
      return;
    }
    if (this.socket.bufferedAmount + bytes > this.limits.maxBufferedBytes) return;
    try {
      this.socket.send(payload, (error) => {
        if (error) console.warn("[WS] Summary write failed");
      });
    } catch {
      console.warn("[WS] Summary write failed");
    }
  }

  recoverThrough(seq: number): void {
    if (!this.open || seq <= this.lastSentSeq) return;
    this.targetSeq = Math.max(this.targetSeq, seq);
    if (this.mode === "LIVE") {
      this.mode = "REPLAYING";
      void this.drain(false);
    }
  }

  private enqueue(frame: BallFrame): void {
    if (frame.seq !== this.lastSentSeq + 1) throw new Error("Non-contiguous ball history");
    try {
      this.socket.send(frame.payload, (error) => {
        if (error) this.close(1013, "Write failed. Retry from last processed seq");
      });
    } catch {
      this.close(1013, "Write failed. Retry from last processed seq");
      return;
    }
    this.lastSentSeq = frame.seq;
    this.lastRunId = frame.matchRunId;
    const duplicate = this.pending.get(frame.seq);
    if (duplicate) {
      this.pending.delete(frame.seq);
      this.pendingBytes -= duplicate.bytes;
    }
  }

  private async waitForCapacity(): Promise<void> {
    const deadline = performance.now() + this.limits.backpressureTimeoutMs;
    while (this.open && this.socket.bufferedAmount >= this.limits.maxBufferedBytes) {
      if (performance.now() >= deadline) {
        this.close(1013, "Slow connection. Retry from last processed seq");
        return;
      }
      await delay(10, undefined, { signal: this.cancellation.signal });
    }
  }

  private async replayThrough(boundary: number): Promise<void> {
    // Only the dashboard opts in. Ordinary replay clients still receive
    // exactly the same ordered ball frames, with no control messages.
    if (this.open && this.lastSentSeq < boundary && this.socket.protocol === "krikbuzz.live.v1") {
      this.socket.send(JSON.stringify({ type: "replay", throughSeq: boundary }));
    }
    while (this.open && this.lastSentSeq < boundary) {
      const page = await this.readPage(this.matchId, this.lastSentSeq, boundary);
      if (!this.open) return;
      if (!page.length) throw new Error("Missing committed ball");
      for (const frame of page) {
        if (this.socket.bufferedAmount >= this.limits.maxBufferedBytes) {
          await this.waitForCapacity();
        }
        if (!this.open) return;
        this.enqueue(frame);
      }
      if (this.lastSentSeq < boundary) {
        await yieldTurn(undefined, { signal: this.cancellation.signal });
      }
    }
  }

  private async drain(initial: boolean): Promise<void> {
    try {
      if (initial) {
        // Membership is already visible to Redis before this snapshot starts.
        const highWaterMark = await readHighWaterMark(this.matchId);
        if (!this.open) return;
        if (this.since > highWaterMark) {
          this.close(1008, "Cursor ahead of match. Reconnect with since=0");
          return;
        }
        await this.replayThrough(highWaterMark);
      }

      let flushed = 0;
      while (this.open && this.lastSentSeq < this.targetSeq) {
        const next = this.pending.get(this.lastSentSeq + 1);
        if (!next) {
          // Fetch one fixed range. Redis and reconciliation may extend targetSeq
          // during the await, but cannot start a competing cursor writer.
          const end = this.targetSeq - (this.pending.has(this.targetSeq) ? 1 : 0);
          await this.replayThrough(end);
          continue;
        }
        if (this.socket.bufferedAmount >= this.limits.maxBufferedBytes) {
          await this.waitForCapacity();
        }
        if (!this.open) return;
        this.enqueue(next);
        if (++flushed === this.limits.batchSize) {
          flushed = 0;
          await yieldTurn(undefined, { signal: this.cancellation.signal });
        }
      }
      // No await between the last target check and switching to normal fan-out.
      if (this.open) {
        this.mode = "LIVE";
        this.flushLeaderboard();
        for (const frame of this.pendingChat) this.receiveChat(frame.payload, frame.bytes);
        this.pendingChat.length = 0;
        this.chatBytes = 0;
        for (const frame of this.pendingCommentary) this.receiveCommentary(frame.payload, frame.bytes);
        this.pendingCommentary.length = 0;
        this.commentaryBytes = 0;
        for (const frame of this.pendingSummary) this.receiveSummary(frame.payload, frame.bytes);
        this.pendingSummary.length = 0;
        this.summaryBytes = 0;
      }
    } catch (error) {
      if (!this.open) return;
      const name = error instanceof Error ? error.name : "UnknownError";
      console.error(`[WS] Replay failed match=${this.matchId} after=${this.lastSentSeq} (${name})`);
      this.close(1013, "History unavailable. Retry from last processed seq");
    }
  }
}
