import "dotenv/config";
import { defineConfig } from "prisma/config";

// Client generation does not connect to the database, so it must not require
// deployment secrets to be present during `npm install` / `prisma generate`.
const datasourceUrl =
  process.env.DATABASE_URL ??
  "postgresql://user:password@localhost:5432/nexo?sslmode=require";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: datasourceUrl,
  },
  migrations: {
    path: "prisma/migrations",
  },
});
