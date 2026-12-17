import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Node built-in instead of dotenv; .env may be absent on a fresh clone (postinstall generate).
if (existsSync(".env")) process.loadEnvFile();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
