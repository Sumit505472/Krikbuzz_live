export interface BowlingPlayer {
  readonly id: string;
  readonly canBowl: boolean;
}

export interface SelectNextBowlerOptions {
  eligiblePlayers: readonly BowlingPlayer[];
  previousBowlerId: string | null;
  completedOversPerBowler: ReadonlyMap<string, number>;
  maxInningsOvers: number;
  rng?: () => number;
}

interface BowlerCapacity {
  player: BowlingPlayer;
  remainingOvers: number;
}

const INNINGS_OVERS_PER_BOWLER_QUOTA = 5;

function validateRng(rng: () => number): number {
  const value = rng();

  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError("RNG must return a finite number in [0, 1)");
  }

  return value;
}

function canAllocateRemainingOvers(
  capacities: readonly BowlerCapacity[],
  oversToAllocate: number,
  previousBowlerId: string | null,
): boolean {
  const remaining = capacities.map(({ player, remainingOvers }) => ({
    player,
    remainingOvers,
  }));
  let previousId = previousBowlerId;

  for (let over = 0; over < oversToAllocate; over += 1) {
    let selected: (typeof remaining)[number] | undefined;

    for (const candidate of remaining) {
      if (
        candidate.remainingOvers > 0 &&
        candidate.player.id !== previousId &&
        (!selected || candidate.remainingOvers > selected.remainingOvers)
      ) {
        selected = candidate;
      }
    }

    if (!selected) {
      return false;
    }

    selected.remainingOvers -= 1;
    previousId = selected.player.id;
  }

  return true;
}

/**
 * Select only at over boundaries. The caller must retain the selected ID
 * throughout the active over and pass it as previousBowlerId at the next one.
 *
 * A bowler may deliver at most ceil(maxInningsOvers / 5) overs; this rounds
 * the one-fifth allocation limit up for shortened innings.
 */
export function selectNextBowler({
  eligiblePlayers,
  previousBowlerId,
  completedOversPerBowler,
  maxInningsOvers,
  rng = Math.random,
}: SelectNextBowlerOptions): BowlingPlayer {
  if (
    !Number.isSafeInteger(maxInningsOvers) ||
    maxInningsOvers <= 0
  ) {
    throw new RangeError("Maximum innings overs must be a positive safe integer");
  }

  const playerById = new Map<string, BowlingPlayer>();

  for (const player of eligiblePlayers) {
    if (
      typeof player.id !== "string" ||
      player.id.length === 0 ||
      typeof player.canBowl !== "boolean" ||
      playerById.has(player.id)
    ) {
      throw new TypeError("Bowling players must have unique IDs and a canBowl flag");
    }

    playerById.set(player.id, player);
  }

  const maxOversPerBowler = Math.ceil(
    maxInningsOvers / INNINGS_OVERS_PER_BOWLER_QUOTA,
  );
  const completedOvers = new Map<string, number>();
  let totalCompletedOvers = 0;

  for (const [playerId, overs] of completedOversPerBowler) {
    const player = playerById.get(playerId);

    if (!player) {
      throw new RangeError(`Completed overs reference unknown bowler ${playerId}`);
    }
    if (!Number.isSafeInteger(overs) || overs < 0) {
      throw new RangeError("Completed overs per bowler must be non-negative integers");
    }
    if (overs > maxOversPerBowler) {
      throw new RangeError(`${playerId} has exceeded the per-bowler overs limit`);
    }

    completedOvers.set(playerId, overs);
    totalCompletedOvers += overs;
  }

  if (totalCompletedOvers > maxInningsOvers) {
    throw new RangeError("Completed overs exceed the innings limit");
  }

  const remainingOversInnings = maxInningsOvers - totalCompletedOvers;

  if (remainingOversInnings === 0) {
    throw new RangeError("No innings overs remain to allocate");
  }

  const capacities: BowlerCapacity[] = eligiblePlayers
    .filter((player) => player.canBowl)
    .map((player) => ({
      player,
      remainingOvers:
        maxOversPerBowler - (completedOvers.get(player.id) ?? 0),
    }));

  if (capacities.length === 0) {
    throw new RangeError("No eligible bowling players are available");
  }

  const totalRemainingCapacity = capacities.reduce(
    (total, bowler) => total + bowler.remainingOvers,
    0,
  );

  if (totalRemainingCapacity < remainingOversInnings) {
    throw new RangeError(
      `Bowling allocation is impossible: ${remainingOversInnings} overs remain but only ${totalRemainingCapacity} can be assigned`,
    );
  }

  const feasibleCandidates = capacities.filter((candidate) => {
    if (
      candidate.remainingOvers === 0 ||
      candidate.player.id === previousBowlerId
    ) {
      return false;
    }

    const capacityAfterSelection = capacities.map((bowler) => ({
      player: bowler.player,
      remainingOvers:
        bowler.remainingOvers -
        Number(bowler.player.id === candidate.player.id),
    }));

    return canAllocateRemainingOvers(
      capacityAfterSelection,
      remainingOversInnings - 1,
      candidate.player.id,
    );
  });

  if (feasibleCandidates.length === 0) {
    throw new RangeError(
      "No bowler can be selected without making the remaining allocation impossible",
    );
  }

  const selectedIndex = Math.floor(
    validateRng(rng) * feasibleCandidates.length,
  );

  return feasibleCandidates[selectedIndex].player;
}
