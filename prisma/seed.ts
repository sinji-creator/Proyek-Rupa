import { PrismaClient } from '@prisma/client';
import { seedDatabase } from '../lib/prisma-seed';

const prisma = new PrismaClient();

async function main() {
  console.log('Starting database seeding...');
  await seedDatabase(prisma, true);
  console.log('Seeding completed successfully!');
}

main()
  .catch((e) => {
    console.error('Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
