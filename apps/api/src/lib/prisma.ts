import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

// Prisma 7 is Rust-free: the query compiler runs in JS and talks to the database
// through a driver adapter, which is why one must be passed explicitly.
const adapter = new PrismaMariaDb(env.DATABASE_URL);

export const prisma = new PrismaClient({ adapter });

export type { PrismaClient } from "../generated/prisma/client.js";
