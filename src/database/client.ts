import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";
import { env } from "../config/env.ts";

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

export const prisma = new PrismaClient({ adapter });


// The whole app shares one client.
//  Every module imports this prisma object 
//  instead of creating its own, 
//  which keeps the number of open database connections 
//  under control.