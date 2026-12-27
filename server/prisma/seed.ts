import { prisma } from "../src/config/prisma.js";

const teams = [
  {
    id: "team-mumbai-mavericks",
    name: "Mumbai Mavericks",
    abbreviation: "MM",
    players: [
      { name: "Aarav Mehta", canBowl: false },
      { name: "Vihaan Desai", canBowl: false },
      { name: "Kabir Shah", canBowl: true },
      { name: "Ishaan Rao", canBowl: false },
      { name: "Reyansh Kulkarni", canBowl: false },
      { name: "Aditya Nair", canBowl: true },
      { name: "Rohan Iyer", canBowl: true },
      { name: "Dev Malhotra", canBowl: true },
      { name: "Arjun Bhat", canBowl: true },
      { name: "Nikhil Joshi", canBowl: true },
      { name: "Samar Kapoor", canBowl: true },
    ],
  },
  {
    id: "team-delhi-titans",
    name: "Delhi Titans",
    abbreviation: "DT",
    players: [
      { name: "Ayaan Khanna", canBowl: false },
      { name: "Yuvaan Sethi", canBowl: false },
      { name: "Dhruv Bansal", canBowl: true },
      { name: "Kian Oberoi", canBowl: false },
      { name: "Manav Arora", canBowl: false },
      { name: "Ritvik Anand", canBowl: true },
      { name: "Shaurya Gill", canBowl: true },
      { name: "Parth Verma", canBowl: true },
      { name: "Neil Chawla", canBowl: true },
      { name: "Vivaan Suri", canBowl: true },
      { name: "Abeer Dutta", canBowl: true },
    ],
  },
];

async function seed(): Promise<void> {
  const summary = await prisma.$transaction(async (transaction) => {
    const seededTeams = new Map<string, { id: string }>();

    for (const team of teams) {
      const savedTeam = await transaction.team.upsert({
        where: { abbreviation: team.abbreviation },
        create: {
          id: team.id,
          name: team.name,
          abbreviation: team.abbreviation,
        },
        update: {},
      });

      seededTeams.set(team.abbreviation, savedTeam);

      for (const [index, player] of team.players.entries()) {
        await transaction.player.upsert({
          where: {
            teamId_battingOrder: {
              teamId: savedTeam.id,
              battingOrder: index + 1,
            },
          },
          create: {
            id: `player-${team.abbreviation.toLowerCase()}-${String(index + 1).padStart(2, "0")}`,
            name: player.name,
            teamId: savedTeam.id,
            battingOrder: index + 1,
            canBowl: player.canBowl,
          },
          update: {},
        });
      }
    }

    const mumbai = seededTeams.get("MM");
    const delhi = seededTeams.get("DT");

    if (!mumbai || !delhi) {
      throw new Error("Seed teams were not created");
    }

    const batters = await transaction.player.findMany({
      where: { teamId: mumbai.id },
      orderBy: { battingOrder: "asc" },
      take: 2,
    });
    const firstBowler = await transaction.player.findFirst({
      where: { teamId: delhi.id, canBowl: true },
      orderBy: { battingOrder: "asc" },
    });

    if (batters.length !== 2 || !firstBowler) {
      throw new Error("Seed teams need two batters and an eligible bowler");
    }

    const match = await transaction.match.upsert({
      where: { id: "demo" },
      create: {
        id: "demo",
        teamAId: mumbai.id,
        teamBId: delhi.id,
        status: "LIVE",
        currentSeq: 0,
        oversPerInnings: 20,
      },
      update: {},
    });

    const matchRun = await transaction.matchRun.upsert({
      where: {
        matchId_runNumber: { matchId: match.id, runNumber: 1 },
      },
      create: {
        matchId: match.id,
        runNumber: 1,
        status: "LIVE",
      },
      update: {},
    });

    const innings = await transaction.innings.upsert({
      where: {
        matchRunId_inningsNumber: {
          matchRunId: matchRun.id,
          inningsNumber: 1,
        },
      },
      create: {
        matchId: match.id,
        matchRunId: matchRun.id,
        inningsNumber: 1,
        battingTeamId: mumbai.id,
        bowlingTeamId: delhi.id,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        strikerId: batters[0].id,
        nonStrikerId: batters[1].id,
        bowlerId: firstBowler.id,
        nextBatterIndex: 2,
        status: "LIVE",
      },
      update: {},
    });

    await transaction.over.upsert({
      where: {
        inningsId_overNumber: { inningsId: innings.id, overNumber: 1 },
      },
      create: {
        inningsId: innings.id,
        matchId: match.id,
        overNumber: 1,
        totalRuns: 0,
        legalBalls: 0,
        status: "UPCOMING",
      },
      update: {},
    });

    const [
      teamCount,
      playerCount,
      matchCount,
      matchRunCount,
      inningsCount,
      overCount,
      ballCount,
    ] = await Promise.all([
      transaction.team.count(),
      transaction.player.count(),
      transaction.match.count(),
      transaction.matchRun.count(),
      transaction.innings.count(),
      transaction.over.count(),
      transaction.ball.count(),
    ]);

    return {
      teamCount,
      playerCount,
      matchCount,
      matchRunCount,
      inningsCount,
      overCount,
      ballCount,
    };
  });

  console.log("Demo seed summary:", summary);
}

seed()
  .catch((error: unknown) => {
    console.error("Demo seed failed", error instanceof Error ? error.name : "UnknownError");
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
