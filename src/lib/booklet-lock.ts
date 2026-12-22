import { Prisma } from "@/generated/prisma/client";

export async function lockConcessionBooklets(tx: Prisma.TransactionClient, bookletIds: string[]) {
	await tx.$queryRaw`SELECT id FROM "ConcessionBooklet" WHERE id IN (${Prisma.join(bookletIds)}) ORDER BY id FOR UPDATE`;
}
