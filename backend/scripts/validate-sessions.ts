import { PrismaClient } from '@prisma/client';
import { DataQualityEngine } from '../src/services/data-quality/engine';

const prisma = new PrismaClient();

async function main() {
  const engine = new DataQualityEngine();
  const sessions = await prisma.tradingSession.findMany({
    where: { status: 'PENDING' },
    include: { instrument: true },
  });

  for (const s of sessions) {
    const report = await engine.validateSession(s.id);
    console.log(
      JSON.stringify({
        instrument: s.instrument.symbol,
        date: s.date.toISOString().slice(0, 10),
        score: Number(report.score),
        status: report.status,
        missing: report.missingTimestamps.length,
        duplicates: report.duplicateTimestamps.length,
      })
    );
  }
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());