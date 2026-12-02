import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.url(),
});

const globalForPrisma = globalThis as typeof globalThis & {
  prisma?: PrismaClient;
};

function createClient(): PrismaClient {
  const env = envSchema.parse(process.env);
  const adapter = new PrismaPg({
    connectionString: env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis: 30000,
  });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
