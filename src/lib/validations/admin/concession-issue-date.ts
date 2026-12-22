import { z } from "zod";
import { fromZonedTime } from "date-fns-tz";
import { COLLEGE_TIME_ZONE } from "@/lib/academic-semester-window";

const isoDate = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const localDateTime = z.iso.datetime({ local: true });

export function parseConcessionIssueDate(value: unknown): Date | null {
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
	if (typeof value !== "string") return null;

	const text = value.trim();
	if (text.startsWith("0000-")) return null;

	if (isoDate.safeParse(text).success) return fromZonedTime(`${text}T00:00:00.000`, COLLEGE_TIME_ZONE);
	if (instant.safeParse(text).success) return new Date(text);
	if (localDateTime.safeParse(text).success) return fromZonedTime(text, COLLEGE_TIME_ZONE);

	return null;
}
