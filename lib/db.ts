import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.url(),
  NEXO_DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  NEXO_DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
});

const globalForPrisma = globalThis as typeof globalThis & {
  prisma?: PrismaClient;
};

function createClient(): PrismaClient {
  const env = envSchema.parse(process.env);
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    max: env.NEXO_DB_POOL_MAX,
    connectionTimeoutMillis: env.NEXO_DB_CONNECTION_TIMEOUT_MS,
  });
  return new PrismaClient({
    adapter,
    transactionOptions: { maxWait: 20000, timeout: 60000 },
  });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
