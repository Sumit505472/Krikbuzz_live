import { Client } from "pg";
import { env } from "../config/env.js";

export type OwnershipLostHandler = (error: Error) => void;

export interface SimulatorOwnership {
  isOwned(): boolean;
  onLost(handler: OwnershipLostHandler): () => void;
  release(): Promise<void>;
}

class PostgresSimulatorOwnership implements SimulatorOwnership {
  private owned = false;
  private connectionLost = false;
  private closing = false;
  private releasePromise: Promise<void> | undefined;
  private readonly lostHandlers = new Set<OwnershipLostHandler>();

  constructor(
    private readonly client: Client,
    private readonly lockKey: string,
  ) {
    client.on("error", this.handleConnectionError);
    client.on("end", this.handleConnectionEnd);
  }

  markAcquired(): boolean {
    if (this.connectionLost || this.closing) {
      return false;
    }
    this.owned = true;
    return true;
  }

  isOwned(): boolean {
    return this.owned;
  }

  onLost(handler: OwnershipLostHandler): () => void {
    this.lostHandlers.add(handler);
    if (this.connectionLost) {
      handler(new Error("Dedicated PostgreSQL ownership connection was lost"));
    }
    return () => this.lostHandlers.delete(handler);
  }

  release(): Promise<void> {
    this.releasePromise ??= this.releaseLock();
    return this.releasePromise;
  }

  private readonly handleConnectionError = (error: Error): void => {
    this.markLost(error);
  };

  private readonly handleConnectionEnd = (): void => {
    this.markLost(
      new Error("Dedicated PostgreSQL ownership connection ended unexpectedly"),
    );
  };

  private markLost(error: Error): void {
    if (this.closing || this.connectionLost) {
      return;
    }

    this.connectionLost = true;
    const hadOwnership = this.owned;
    this.owned = false;
    if (hadOwnership) {
      for (const handler of this.lostHandlers) {
        handler(error);
      }
    }
  }

  private async releaseLock(): Promise<void> {
    this.closing = true;
    const shouldUnlock = this.owned;
    this.owned = false;
    let releaseError: unknown;

    if (shouldUnlock) {
      try {
        const result = await this.client.query<{ unlocked: boolean }>(
          "SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS unlocked",
          [this.lockKey],
        );
        if (result.rows[0]?.unlocked !== true) {
          releaseError = new Error("Simulator advisory lock was not held");
        }
      } catch (error) {
        releaseError = error;
      }
    }

    try {
      await this.client.end();
    } catch (error) {
      releaseError ??= error;
    }

    if (releaseError !== undefined) {
      throw releaseError;
    }
  }
}

export async function acquireSimulatorOwnership(
  matchId: string,
  connectionString: string = env.DATABASE_URL,
): Promise<SimulatorOwnership | null> {
  if (matchId.trim().length === 0) {
    throw new TypeError("Simulator match ID must not be empty");
  }

  const client = new Client({ connectionString });
  const lockKey = `krikbuzz-live:simulator:${matchId}`;
  const ownership = new PostgresSimulatorOwnership(client, lockKey);
  let acquired: boolean;

  try {
    await client.connect();
    const result = await client.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS acquired",
      [lockKey],
    );
    acquired = result.rows[0]?.acquired === true;
  } catch (error) {
    await ownership.release();
    throw error;
  }

  if (!acquired) {
    await ownership.release();
    return null;
  }

  if (!ownership.markAcquired()) {
    await ownership.release();
    throw new Error("Dedicated PostgreSQL connection was lost during lock acquisition");
  }

  return ownership;
}
