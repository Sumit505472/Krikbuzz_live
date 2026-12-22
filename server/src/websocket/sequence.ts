import { setImmediate as yieldTurn, setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { readHighWaterMark, type ReplayReader } from "./replay.js";
import type { BallFrame, ConnectionMetadata, ReplayLimits } from "./types.js";

// REPLAYING owns the cursor until the drain synchronously hands it back to LIVE.
// lastSentSeq records an enqueue at this server, never a client acknowledgement.
export class DeliverySequence implements ConnectionMetadata {
  mode: ConnectionMetadata["mode"] = "REPLAYING";
  lastSentSeq: number;
  readonly pending = new Map<number, BallFrame>();
  pendingBytes = 0;
  private targetSeq: number;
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
      if (this.open) this.mode = "LIVE";
    } catch (error) {
      if (!this.open) return;
      const name = error instanceof Error ? error.name : "UnknownError";
      console.error(`[WS] Replay failed match=${this.matchId} after=${this.lastSentSeq} (${name})`);
      this.close(1013, "History unavailable. Retry from last processed seq");
    }
  }
}
