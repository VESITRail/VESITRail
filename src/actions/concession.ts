"use server";

import {
	Result,
	success,
	failure,
	AuthError,
	authError,
	databaseError,
	DatabaseError,
	validationError,
	ValidationError
} from "@/lib/result";
import {
	Station,
	ConcessionClass,
	ConcessionPeriod,
	ConcessionApplication,
	ConcessionApplicationTypeType,
	ConcessionApplicationStatusType
} from "@/generated/zod";
import {
	type ConcessionBlocker,
	getConcessionEligibility,
	getIssueDateCorrectionError
} from "@/lib/concession-eligibility";
import {
	selectAcademicSemester,
	getCollegeCalendarDate,
	isWithinAcademicSemesterWindow,
	getAcademicSemesterApplicationOpening
} from "@/lib/academic-semester-window";
import {
	type ConcessionSubmission,
	ConcessionSubmissionSchema,
	ConcessionApplicationIdSchema
} from "@/lib/validations/student/concession-submission";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getPaginationMeta } from "@/lib/pagination";
import { calculateBookletStatus } from "@/lib/utils";
import type { Prisma } from "@/generated/prisma/client";
import { lockConcessionBooklets } from "@/lib/booklet-lock";
import { deriveCertificateNumber } from "@/lib/booklet-serial";
import { requireAdmin, requireStudent } from "@/lib/auth-guard";
import { sendConcessionNotification } from "@/lib/notifications";
import { LATEST_APPLICATION_ORDER } from "@/lib/application-order";
import { lockStudentSubmission, SUBMISSION_LOCK_NAMESPACE } from "@/lib/advisory-lock";
import { parseConcessionIssueDate } from "@/lib/validations/admin/concession-issue-date";

export type Concession =
	| (Pick<
			ConcessionApplication,
			| "id"
			| "status"
			| "shortId"
			| "issuedAt"
			| "createdAt"
			| "reviewedAt"
			| "applicationType"
			| "rejectionReason"
			| "submissionCount"
	  > & {
			previousApplication?: Concession;
			station: Pick<Station, "id" | "code" | "name">;
			concessionClass: Pick<ConcessionClass, "id" | "code" | "name">;
			concessionPeriod: Pick<ConcessionPeriod, "id" | "name" | "duration">;
	  })
	| null;

const studentConcessionSelect = {
	id: true,
	status: true,
	shortId: true,
	issuedAt: true,
	createdAt: true,
	reviewedAt: true,
	applicationType: true,
	rejectionReason: true,
	submissionCount: true,
	station: { select: { id: true, code: true, name: true } },
	concessionClass: { select: { id: true, code: true, name: true } },
	concessionPeriod: { select: { id: true, name: true, duration: true } }
} satisfies Prisma.ConcessionApplicationSelect;

const studentConcessionWithPreviousSelect = {
	...studentConcessionSelect,
	previousApplication: { select: studentConcessionSelect }
} satisfies Prisma.ConcessionApplicationSelect;

export type PaginationParams = {
	page: number;
	pageSize: number;
	typeFilter?: ConcessionApplicationTypeType | "all";
	statusFilter?: ConcessionApplicationStatusType | "all";
};

export type PaginatedResult<T> = {
	data: T[];
	totalCount: number;
	totalPages: number;
	currentPage: number;
	hasNextPage: boolean;
	hasPreviousPage: boolean;
};

export const getConcessions = async (
	params: PaginationParams
): Promise<Result<PaginatedResult<Concession>, AuthError | DatabaseError>> => {
	const studentResult = await requireStudent();
	if (!studentResult.isSuccess) return studentResult;

	try {
		const targetStudentId = studentResult.data.studentId;
		const whereClause: Prisma.ConcessionApplicationWhereInput = { studentId: targetStudentId };

		if (params.statusFilter && params.statusFilter !== "all") {
			whereClause.status = params.statusFilter;
		}

		if (params.typeFilter && params.typeFilter !== "all") {
			whereClause.applicationType = params.typeFilter;
		}

		const totalCount = await prisma.concessionApplication.count({
			where: whereClause
		});

		const skip = (params.page - 1) * params.pageSize;
		const { totalPages, hasNextPage, hasPreviousPage } = getPaginationMeta(totalCount, params.page, params.pageSize);

		const concessions = await prisma.concessionApplication.findMany({
			skip,
			where: whereClause,
			take: params.pageSize,
			orderBy: LATEST_APPLICATION_ORDER,
			select: studentConcessionWithPreviousSelect
		});

		const result: PaginatedResult<Concession> = {
			totalCount,
			totalPages,
			hasNextPage,
			hasPreviousPage,
			data: concessions,
			currentPage: params.page
		};

		return success(result);
	} catch (error) {
		console.error("Error while fetching concessions:", error);
		return failure(databaseError("Failed to fetch concessions"));
	}
};

export const getLastApplication = async (): Promise<Result<Concession, AuthError | DatabaseError>> => {
	const studentResult = await requireStudent();
	if (!studentResult.isSuccess) return studentResult;

	try {
		const targetStudentId = studentResult.data.studentId;

		const lastApplication = await prisma.concessionApplication.findFirst({
			orderBy: LATEST_APPLICATION_ORDER,
			where: { studentId: targetStudentId },
			select: studentConcessionSelect
		});

		if (lastApplication?.status !== "Rejected") {
			return success(lastApplication);
		}

		const latestIssuedApplication = await prisma.concessionApplication.findFirst({
			orderBy: LATEST_APPLICATION_ORDER,
			where: { studentId: targetStudentId, status: "Issued", id: { not: lastApplication.id } },
			select: studentConcessionSelect
		});

		return success({ ...lastApplication, previousApplication: latestIssuedApplication });
	} catch (error) {
		console.error("Error while fetching application:", error);
		return failure(databaseError("Failed to fetch application"));
	}
};

async function readAcademicSemesterWindow(db: Prisma.TransactionClient, now: Date) {
	const semesters = await db.academicSemester.findMany({
		where: { endDate: { gte: getCollegeCalendarDate(now) } },
		select: { id: true, startDate: true, endDate: true, academicYearStart: true, term: true }
	});
	return selectAcademicSemester(semesters, now);
}

async function readConcessionApplicationState(db: Prisma.TransactionClient, studentId: string) {
	const now = new Date();
	const { semester: applicableSemester, upcomingSemester: nextSemester } = await readAcademicSemesterWindow(db, now);

	const latestApplication = await db.concessionApplication.findFirst({
		where: { studentId },
		orderBy: LATEST_APPLICATION_ORDER,
		select: { id: true, status: true, rejectionReason: true }
	});

	const upcomingSemester = nextSemester
		? {
				academicYearStart: nextSemester.academicYearStart,
				term: nextSemester.term,
				openingDate: getAcademicSemesterApplicationOpening(nextSemester.startDate)
			}
		: null;
	const semester = applicableSemester;
	const applications = await db.concessionApplication.findMany({
		where: {
			studentId,
			OR: [{ status: { in: ["Pending", "Approved", "Issued"] } }, ...(semester ? [{ semesterId: semester.id }] : [])]
		},
		orderBy: LATEST_APPLICATION_ORDER,
		select: { ...studentConcessionSelect, semesterId: true }
	});

	const eligibility = getConcessionEligibility(applications, semester?.id ?? null, now);
	const applicationType: ConcessionApplicationTypeType = eligibility.previousPass ? "Renewal" : "New";

	return {
		...eligibility,
		semester,
		applicationType,
		upcomingSemester,
		latestApplication
	};
}

export type ConcessionApplicationState = Awaited<ReturnType<typeof readConcessionApplicationState>>;

export const getConcessionApplicationState = async (): Promise<
	Result<ConcessionApplicationState, AuthError | DatabaseError>
> => {
	const studentResult = await requireStudent();
	if (!studentResult.isSuccess) return studentResult;

	try {
		const state = await prisma.$transaction((tx) => readConcessionApplicationState(tx, studentResult.data.studentId), {
			isolationLevel: "RepeatableRead"
		});
		return success(state);
	} catch (error) {
		console.error("Error while fetching concession application state:", error);
		return failure(databaseError("Failed to fetch application status"));
	}
};

export type AdminApplicationParams = {
	page: number;
	pageSize: number;
	searchQuery?: string;
	typeFilter?: ConcessionApplicationTypeType | "all";
	statusFilter?: ConcessionApplicationStatusType | "all";
};

export type AdminApplication = Pick<
	ConcessionApplication,
	| "id"
	| "status"
	| "shortId"
	| "issuedAt"
	| "createdAt"
	| "reviewedAt"
	| "pageOffset"
	| "applicationType"
	| "rejectionReason"
	| "submissionCount"
	| "concessionBookletId"
> & {
	concessionBooklet?: {
		id: string;
		bookletNumber: number;
		serialEndNumber: string;
		serialStartNumber: string;
	} | null;
	student: {
		userId: string;
		firstName: string;
		lastName: string | null;
		middleName: string | null;
		mobileNumber: string | null;
		user: {
			email: string;
		};
	};
	station: Pick<Station, "id" | "code" | "name">;
	concessionClass: Pick<ConcessionClass, "id" | "code" | "name">;
	concessionPeriod: Pick<ConcessionPeriod, "id" | "name" | "duration">;
	reviewedBy?: {
		user: {
			name: string | null;
		};
	} | null;
};

export const getAllApplications = async (
	params: AdminApplicationParams
): Promise<Result<PaginatedResult<AdminApplication>, AuthError | DatabaseError>> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	try {
		const whereClause: Prisma.ConcessionApplicationWhereInput = {};

		if (params.statusFilter && params.statusFilter !== "all") {
			whereClause.status = params.statusFilter;
		}

		if (params.typeFilter && params.typeFilter !== "all") {
			whereClause.applicationType = params.typeFilter;
		}

		let searchedShortId: number | null = null;

		if (params.searchQuery && params.searchQuery.trim()) {
			const searchTerm = params.searchQuery.trim();
			const normalizedTerm = searchTerm.replace(/^#\s*/, "");
			const isNumericId = /^\d+$/.test(normalizedTerm);
			const words = searchTerm.split(/\s+/).filter(Boolean);
			const cleanDigits = searchTerm.replace(/\D/g, "");
			const normalizedDigits =
				cleanDigits.length === 12 && cleanDigits.startsWith("91") ? cleanDigits.slice(2) : cleanDigits;
			const isFullMobileNumber = normalizedDigits.length === 10;

			const orConditions: Prisma.ConcessionApplicationWhereInput[] = [
				{ station: { name: { contains: searchTerm, mode: "insensitive" } } },
				{ station: { code: { contains: searchTerm, mode: "insensitive" } } },
				{ student: { lastName: { contains: searchTerm, mode: "insensitive" } } },
				{ student: { firstName: { contains: searchTerm, mode: "insensitive" } } },
				{ student: { middleName: { contains: searchTerm, mode: "insensitive" } } },
				{ concessionClass: { name: { contains: searchTerm, mode: "insensitive" } } },
				{ concessionClass: { code: { contains: searchTerm, mode: "insensitive" } } },
				{ concessionPeriod: { name: { contains: searchTerm, mode: "insensitive" } } },
				{ student: { user: { name: { contains: searchTerm, mode: "insensitive" } } } },
				{ student: { user: { email: { contains: searchTerm, mode: "insensitive" } } } },
				{ student: { class: { code: { contains: searchTerm, mode: "insensitive" } } } }
			];

			if (isNumericId && !isFullMobileNumber) {
				const shortIdNum = parseInt(normalizedTerm, 10);
				if (shortIdNum > 0 && shortIdNum <= 2147483647) {
					searchedShortId = shortIdNum;
					orConditions.push({ shortId: shortIdNum });
				}
			}

			if (isFullMobileNumber) {
				orConditions.push({
					student: {
						mobileNumber: { contains: normalizedDigits, mode: "insensitive" }
					}
				});
			}

			if (words.length > 1) {
				orConditions.push({
					student: {
						AND: words.map((word) => ({
							OR: [
								{ lastName: { contains: word, mode: "insensitive" } },
								{ firstName: { contains: word, mode: "insensitive" } },
								{ middleName: { contains: word, mode: "insensitive" } },
								{ user: { name: { contains: word, mode: "insensitive" } } }
							]
						}))
					}
				});

				orConditions.push({
					AND: words.map((rawWord) => {
						const word = rawWord.replace(/[(),]/g, "").trim() || rawWord;
						const wordNormalized = word.replace(/^#\s*/, "");
						const wordDigits = word.replace(/\D/g, "");
						const isWordNumeric = /^\d+$/.test(wordNormalized);

						const fieldConditions: Prisma.ConcessionApplicationWhereInput[] = [
							{ station: { name: { contains: word, mode: "insensitive" } } },
							{ station: { code: { contains: word, mode: "insensitive" } } },
							{ student: { lastName: { contains: word, mode: "insensitive" } } },
							{ student: { firstName: { contains: word, mode: "insensitive" } } },
							{ student: { middleName: { contains: word, mode: "insensitive" } } },
							{ concessionClass: { name: { contains: word, mode: "insensitive" } } },
							{ concessionClass: { code: { contains: word, mode: "insensitive" } } },
							{ concessionPeriod: { name: { contains: word, mode: "insensitive" } } },
							{ student: { user: { name: { contains: word, mode: "insensitive" } } } },
							{ student: { user: { email: { contains: word, mode: "insensitive" } } } },
							{ student: { class: { code: { contains: word, mode: "insensitive" } } } }
						];

						if (isWordNumeric) {
							const wordShortId = parseInt(wordNormalized, 10);
							if (wordShortId > 0 && wordShortId <= 2147483647) {
								fieldConditions.push({ shortId: wordShortId });
							}
						}

						if (wordDigits.length === 10) {
							fieldConditions.push({
								student: {
									mobileNumber: { contains: wordDigits, mode: "insensitive" }
								}
							});
						}

						return { OR: fieldConditions };
					})
				});
			}

			whereClause.OR = orConditions;
		}

		const applications = await prisma.concessionApplication.findMany({
			where: whereClause,
			select: {
				id: true,
				status: true,
				shortId: true,
				issuedAt: true,
				createdAt: true,
				reviewedAt: true,
				pageOffset: true,
				applicationType: true,
				rejectionReason: true,
				submissionCount: true,
				concessionBookletId: true,
				student: {
					select: {
						userId: true,
						lastName: true,
						firstName: true,
						middleName: true,
						mobileNumber: true,
						user: {
							select: {
								email: true
							}
						}
					}
				},
				station: {
					select: {
						id: true,
						code: true,
						name: true
					}
				},
				concessionClass: {
					select: {
						id: true,
						code: true,
						name: true
					}
				},
				concessionPeriod: {
					select: {
						id: true,
						name: true,
						duration: true
					}
				},
				concessionBooklet: {
					select: {
						id: true,
						bookletNumber: true,
						serialEndNumber: true,
						serialStartNumber: true
					}
				},
				reviewedBy: {
					select: {
						user: {
							select: {
								name: true
							}
						}
					}
				}
			}
		});

		const totalCount = applications.length;

		const getStatusRank = (status: ConcessionApplicationStatusType): number => {
			switch (status) {
				case "Pending":
					return 1;
				case "Approved":
					return 2;
				case "Issued":
					return 3;
				case "Rejected":
					return 4;
				default:
					return 5;
			}
		};

		const sortedApplications = applications.sort((a, b) => {
			if (searchedShortId !== null) {
				const aIsExact = a.shortId === searchedShortId;
				const bIsExact = b.shortId === searchedShortId;
				if (aIsExact && !bIsExact) return -1;
				if (!aIsExact && bIsExact) return 1;
			}

			const rankA = getStatusRank(a.status);
			const rankB = getStatusRank(b.status);

			if (rankA !== rankB) {
				return rankA - rankB;
			}

			const timeA = new Date(a.createdAt).getTime();
			const timeB = new Date(b.createdAt).getTime();

			if (a.status === "Pending") {
				if (timeA !== timeB) {
					return timeA - timeB;
				}
				return a.shortId - b.shortId;
			}

			if (timeA !== timeB) {
				return timeB - timeA;
			}

			return b.shortId - a.shortId;
		});

		const skip = (params.page - 1) * params.pageSize;
		const { totalPages, hasNextPage, hasPreviousPage } = getPaginationMeta(totalCount, params.page, params.pageSize);

		const paginatedApplications = sortedApplications.slice(skip, skip + params.pageSize);

		const result: PaginatedResult<AdminApplication> = {
			totalCount,
			totalPages,
			hasNextPage,
			hasPreviousPage,
			currentPage: params.page,
			data: paginatedApplications
		};

		return success(result);
	} catch (error) {
		console.error("Error while fetching applications:", error);
		return failure(databaseError("Failed to fetch applications"));
	}
};

class SemesterWindowChangedError extends Error {}

async function lockConcessionReferences(
	tx: Prisma.TransactionClient,
	stationId: string,
	concessionClassId: string,
	concessionPeriodId: string
) {
	await tx.$queryRaw`SELECT id FROM "Station" WHERE id = ${stationId} FOR SHARE`;
	await tx.$queryRaw`SELECT id FROM "ConcessionClass" WHERE id = ${concessionClassId} FOR SHARE`;
	await tx.$queryRaw`SELECT id FROM "ConcessionPeriod" WHERE id = ${concessionPeriodId} FOR SHARE`;
}

async function submitStudentConcession(
	data: ConcessionSubmission,
	correction?: { applicationId: string }
): Promise<Result<Concession, AuthError | DatabaseError | ValidationError>> {
	const studentResult = await requireStudent();
	if (!studentResult.isSuccess) return studentResult;

	const parsed = ConcessionSubmissionSchema.safeParse(data);
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		return failure(validationError(issue.message, issue.path[0]?.toString()));
	}

	const correctionId = correction ? ConcessionApplicationIdSchema.safeParse(correction.applicationId) : null;
	if (correctionId && !correctionId.success) {
		return failure(validationError("Application not found", "applicationId"));
	}

	const studentId = studentResult.data.studentId;
	const applicationId = correctionId?.data;
	const { stationId, concessionClassId, concessionPeriodId, expectedSemesterId } = parsed.data;

	try {
		const submission = await prisma.$transaction(
			async (tx): Promise<Result<Concession, AuthError | ValidationError>> => {
				await lockStudentSubmission(tx, SUBMISSION_LOCK_NAMESPACE.concession, studentId);
				await tx.$queryRaw`SELECT "userId" FROM "Student" WHERE "userId" = ${studentId} FOR SHARE`;
				await lockConcessionReferences(tx, stationId, concessionClassId, concessionPeriodId);

				const student = await tx.student.findUnique({
					where: { userId: studentId },
					select: { status: true, station: { select: { id: true, isActive: true } } }
				});
				if (student?.status !== "Approved") {
					return failure(authError("Student account is not approved", "FORBIDDEN"));
				}

				if (applicationId) {
					const requested = await tx.concessionApplication.findUnique({
						where: { id: applicationId },
						select: { studentId: true, status: true }
					});
					if (!requested) return failure(validationError("Application not found", "applicationId"));
					if (requested.studentId !== studentId) {
						return failure(authError("Unauthorized access to application", "FORBIDDEN"));
					}
					if (requested.status !== "Rejected") {
						return failure(validationError("Only rejected applications can be resubmitted", "status"));
					}
				}

				await tx.$executeRaw`LOCK TABLE "AcademicSemester" IN SHARE MODE`;
				const state = await readConcessionApplicationState(tx, studentId);
				if (!state.semester) {
					return failure(validationError("Concession applications are closed for the semester break", "semesterId"));
				}

				if (expectedSemesterId !== state.semester.id) {
					return failure(
						validationError("The application semester has changed. Review the current form and try again", "semesterId")
					);
				}

				if (applicationId && state.correction?.id !== applicationId) {
					return failure(
						validationError("This rejected application is no longer eligible for resubmission", "applicationId")
					);
				}

				if (state.blocker) {
					const messages: Record<ConcessionBlocker["status"], string> = {
						Pending: "You already have a concession application under review",
						ActivePass: "Cannot apply while your current concession pass is still active",
						UnverifiedPass: "Your issued application needs verification. Please contact support",
						Approved: "You already have an approved concession application waiting to be issued at the counter"
					};
					return failure(validationError(messages[state.blocker.status], "status"));
				}

				if (!applicationId && state.correction) {
					return failure(
						validationError("Your application status has changed. Review the current form and try again", "status")
					);
				}

				if (student.station.id !== stationId || !student.station.isActive) {
					return failure(
						validationError("Selected station is currently unavailable for your student profile", "stationId")
					);
				}

				const concessionClass = await tx.concessionClass.findFirst({
					select: { id: true },
					where: { id: concessionClassId, isActive: true }
				});

				if (!concessionClass) {
					return failure(validationError("Selected concession class is currently unavailable", "concessionClassId"));
				}

				const concessionPeriod = await tx.concessionPeriod.findFirst({
					select: { id: true },
					where: { id: concessionPeriodId, isActive: true }
				});

				if (!concessionPeriod) {
					return failure(validationError("Selected concession period is currently unavailable", "concessionPeriodId"));
				}

				if (state.previousPass) {
					const conflictingRenewal = await tx.concessionApplication.findUnique({
						where: { previousApplicationId: state.previousPass.id },
						select: { id: true }
					});
					if (conflictingRenewal && conflictingRenewal.id !== state.correction?.id) {
						return failure(
							validationError(
								"An existing renewal relationship conflicts with this application. Please contact support",
								"previousApplicationId"
							)
						);
					}
				}

				const details = {
					stationId,
					concessionClassId,
					concessionPeriodId,
					status: "Pending" as const,
					applicationType: state.applicationType,
					previousApplicationId: state.previousPass?.id ?? null
				};
				const application = state.correction
					? await tx.concessionApplication.update({
							where: { id: state.correction.id, studentId, status: "Rejected", semesterId: state.semester.id },
							data: {
								...details,
								issuedAt: null,
								reviewedAt: null,
								reviewedById: null,
								rejectionReason: null,
								submissionCount: { increment: 1 }
							},
							select: studentConcessionWithPreviousSelect
						})
					: await tx.concessionApplication.create({
							data: { ...details, studentId, semesterId: state.semester.id, submissionCount: 1 },
							select: studentConcessionWithPreviousSelect
						});

				if (!isWithinAcademicSemesterWindow(state.semester, new Date())) {
					throw new SemesterWindowChangedError(
						"The application semester has changed. Review the current form and try again"
					);
				}
				return success(application);
			}
		);

		if (submission.isSuccess) revalidatePath("/dashboard/student");

		return submission;
	} catch (error) {
		if (error instanceof SemesterWindowChangedError) {
			return failure(validationError(error.message, "semesterId"));
		}
		if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
			return failure(
				validationError("Your application status has changed. Review the current form and try again", "status")
			);
		}
		console.error("Error while saving concession application:", error);
		return failure(databaseError("Failed to save application"));
	}
}

export const submitConcessionApplication = async (data: ConcessionSubmission) => submitStudentConcession(data);

export const submitConcessionResubmission = async (applicationId: string, data: ConcessionSubmission) =>
	submitStudentConcession(data, { applicationId });

async function findConcessionForUpdate(tx: Prisma.TransactionClient, applicationId: string) {
	const owner = await tx.concessionApplication.findUnique({
		select: { studentId: true },
		where: { id: applicationId }
	});
	if (!owner) return null;

	await lockStudentSubmission(tx, SUBMISSION_LOCK_NAMESPACE.concession, owner.studentId);
	await tx.$queryRaw`SELECT "userId" FROM "Student" WHERE "userId" = ${owner.studentId} FOR SHARE`;
	return tx.concessionApplication.findUnique({ where: { id: applicationId } });
}

export const reviewConcessionApplication = async (
	applicationId: string,
	status: "Approved" | "Rejected",
	rejectionReason?: string
): Promise<Result<ConcessionApplication, DatabaseError | ValidationError | AuthError>> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	if (status !== "Approved" && status !== "Rejected") {
		return failure(validationError("Select Approval or Rejection to review this application", "status"));
	}

	if (status === "Rejected" && (typeof rejectionReason !== "string" || !rejectionReason.trim())) {
		return failure(validationError("Rejection reason is required when rejecting", "rejectionReason"));
	}

	try {
		const result = await prisma.$transaction(async (tx) => {
			const application = await findConcessionForUpdate(tx, applicationId);

			if (!application) {
				return failure(validationError("Application not found", "applicationId"));
			}

			if (status === "Approved" && application.status !== "Pending") {
				return failure(validationError("Application has already been reviewed", "status"));
			}

			if (status === "Rejected") {
				if (application.status === "Rejected") {
					return failure(validationError("Application is already rejected", "status"));
				}
				if (!["Pending", "Approved", "Issued"].includes(application.status)) {
					return failure(validationError("Cannot reject application with current status", "status"));
				}
			}

			if (status === "Rejected" && application.status === "Issued") {
				const dependent = await tx.concessionApplication.findUnique({
					where: { previousApplicationId: application.id },
					select: { id: true }
				});
				if (dependent) {
					return failure(
						validationError("Cannot reject an issued concession that is referenced by a renewal application", "status")
					);
				}
			}

			const bookletId = application.concessionBookletId;
			if (status === "Rejected" && bookletId) await lockConcessionBooklets(tx, [bookletId]);

			const updated = await tx.concessionApplication.update({
				where: { id: applicationId, status: application.status },
				data: {
					status,
					reviewedAt: new Date(),
					reviewedById: adminResult.data.userId,
					rejectionReason: status === "Rejected" ? rejectionReason?.trim() : null,
					...(status === "Rejected" && bookletId
						? {
								issuedAt: null,
								pageOffset: null,
								concessionBookletId: null
							}
						: {})
				}
			});

			if (status === "Rejected" && bookletId) {
				const remainingApps = await tx.concessionApplication.findMany({
					where: {
						pageOffset: { not: null },
						id: { not: applicationId },
						concessionBookletId: bookletId
					},
					select: { pageOffset: true }
				});

				const booklet = await tx.concessionBooklet.findUnique({
					where: { id: bookletId },
					select: { totalPages: true, status: true }
				});

				if (booklet) {
					const remainingOffsets = remainingApps.map((a) => a.pageOffset!);
					const maxOffset = remainingOffsets.length > 0 ? Math.max(...remainingOffsets) : -1;
					const newBookletStatus = calculateBookletStatus(
						remainingOffsets.length,
						booklet.totalPages,
						false,
						maxOffset
					);

					if (newBookletStatus !== booklet.status) {
						await tx.concessionBooklet.update({
							where: { id: bookletId },
							data: {
								status: newBookletStatus
							}
						});
					}
				}
			}

			return success({ updated, bookletId });
		});

		if (!result.isSuccess) return result;
		const { updated, bookletId } = result.data;

		sendConcessionNotification(
			updated.studentId,
			applicationId,
			status === "Approved",
			updated.applicationType,
			updated.rejectionReason ?? undefined
		).catch((error) => {
			console.error("Failed to send concession notification:", error);
		});

		revalidatePath("/dashboard/admin");
		revalidatePath("/dashboard/admin/booklets");
		if (bookletId) {
			revalidatePath(`/dashboard/admin/booklets/${bookletId}`);
		}

		return success(updated);
	} catch (error) {
		if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
			return failure(validationError("Application has already been reviewed", "status"));
		}

		console.error("Error reviewing concession application:", error);
		return failure(databaseError("Failed to review application"));
	}
};

export const assignBookletToConcession = async (
	applicationId: string,
	bookletId: string,
	pageOffset: number,
	concessionClassId?: string,
	concessionPeriodId?: string
): Promise<
	Result<
		ConcessionApplication & {
			concessionClass?: Pick<ConcessionClass, "id" | "code" | "name">;
			concessionPeriod?: Pick<ConcessionPeriod, "id" | "name" | "duration">;
		},
		DatabaseError | ValidationError | AuthError
	>
> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	try {
		const verifiedAdminId = adminResult.data.userId;

		const result = await prisma.$transaction(async (tx) => {
			const application = await findConcessionForUpdate(tx, applicationId);

			if (!application) {
				throw new Error("Application not found");
			}

			if (application.status !== "Approved" && application.status !== "Pending") {
				throw new Error("Only approved applications can be assigned a booklet");
			}

			if (application.concessionBookletId) {
				throw new Error("Booklet is already assigned to this application");
			}

			const finalClassId = concessionClassId ?? application.concessionClassId;
			const finalPeriodId = concessionPeriodId ?? application.concessionPeriodId;
			await lockConcessionReferences(tx, application.stationId, finalClassId, finalPeriodId);

			const student = await tx.student.findUnique({
				where: { userId: application.studentId },
				select: { status: true, station: { select: { id: true, isActive: true } } }
			});

			if (student?.status !== "Approved") {
				return failure(validationError("The student's account must be approved before issuance", "status"));
			}

			if (student.station.id !== application.stationId || !student.station.isActive) {
				return failure(
					validationError(
						"The application station must match the student's active verified station before issuance",
						"stationId"
					)
				);
			}

			const concessionClass = await tx.concessionClass.findFirst({
				where: { id: finalClassId, isActive: true },
				select: { id: true }
			});

			if (!concessionClass) {
				return failure(validationError("Selected concession class is currently unavailable", "concessionClassId"));
			}

			const concessionPeriod = await tx.concessionPeriod.findFirst({
				where: { id: finalPeriodId, isActive: true },
				select: { id: true }
			});

			if (!concessionPeriod) {
				return failure(validationError("Selected concession period is currently unavailable", "concessionPeriodId"));
			}

			await tx.$executeRaw`LOCK TABLE "AcademicSemester" IN SHARE MODE`;
			await lockConcessionBooklets(tx, [bookletId]);

			const booklet = await tx.concessionBooklet.findUnique({
				where: { id: bookletId },
				include: {
					applications: {
						select: {
							pageOffset: true
						}
					}
				}
			});

			if (!booklet) {
				throw new Error("Booklet not found");
			}

			if (!["InUse", "Available"].includes(booklet.status)) {
				throw new Error("Booklet is not available for use");
			}

			if (!Number.isInteger(pageOffset) || pageOffset < 0 || pageOffset >= booklet.totalPages) {
				throw new Error(`Page offset must be an integer between 0 and ${booklet.totalPages - 1}`);
			}

			const assignedOffsets = new Set<number>();
			for (const app of booklet.applications) {
				if (app.pageOffset !== null && app.pageOffset !== undefined) {
					assignedOffsets.add(app.pageOffset);
				}
			}

			if (assignedOffsets.has(pageOffset)) {
				throw new Error("Slip number is already assigned in this booklet");
			}

			const issuedAt = new Date();
			const { semester, ambiguous } = await readAcademicSemesterWindow(tx, issuedAt);
			if (!semester) {
				return failure(
					validationError(
						ambiguous
							? "Multiple academic semester application windows are open. Review the semester configuration before issuing"
							: "Concession issuance is closed for the semester break",
						"semesterId"
					)
				);
			}

			const issuedApplications = await tx.concessionApplication.findMany({
				where: {
					status: "Issued",
					id: { not: application.id },
					studentId: application.studentId
				},
				select: {
					id: true,
					status: true,
					shortId: true,
					issuedAt: true,
					createdAt: true,
					reviewedAt: true,
					semesterId: true,
					applicationType: true,
					concessionPeriod: { select: { duration: true } }
				}
			});
			const { blocker, previousPass } = getConcessionEligibility(issuedApplications, semester.id, issuedAt);
			if (blocker) {
				return failure(
					validationError(
						blocker.status === "ActivePass"
							? "Cannot issue while the student's current concession pass is still active"
							: "The student's issued application needs verification before another concession can be issued",
						"status"
					)
				);
			}

			const conflictingRenewal = await tx.concessionApplication.findFirst({
				where: {
					OR: [
						{ previousApplicationId: application.id },
						...(previousPass ? [{ previousApplicationId: previousPass.id, id: { not: application.id } }] : []),
						...(application.previousApplicationId
							? [{ id: application.previousApplicationId, studentId: { not: application.studentId } }]
							: [])
					]
				},
				select: { id: true }
			});
			if (conflictingRenewal) {
				return failure(
					validationError(
						"An existing renewal relationship conflicts with this issuance. Review the student's application history",
						"previousApplicationId"
					)
				);
			}

			const updatedApplication = await tx.concessionApplication.update({
				where: { id: applicationId },
				data: {
					issuedAt,
					status: "Issued",
					pageOffset: pageOffset,
					semesterId: semester.id,
					reviewedById: verifiedAdminId,
					concessionBookletId: bookletId,
					concessionClassId: finalClassId,
					concessionPeriodId: finalPeriodId,
					previousApplicationId: previousPass?.id ?? null,
					applicationType: previousPass ? "Renewal" : "New"
				},
				include: {
					concessionClass: {
						select: { id: true, code: true, name: true }
					},
					concessionPeriod: {
						select: { id: true, name: true, duration: true }
					}
				}
			});

			assignedOffsets.add(pageOffset);
			const maxOffset = Math.max(...Array.from(assignedOffsets));
			const newBookletStatus = calculateBookletStatus(assignedOffsets.size, booklet.totalPages, false, maxOffset);

			await tx.concessionBooklet.update({
				where: { id: bookletId },
				data: {
					status: newBookletStatus
				}
			});

			if (!isWithinAcademicSemesterWindow(semester, new Date())) {
				throw new SemesterWindowChangedError("The issuance semester has changed. Review the application and try again");
			}
			return success(updatedApplication);
		});

		if (!result.isSuccess) return result;
		revalidatePath("/dashboard/admin");
		revalidatePath(`/dashboard/admin/booklets/${bookletId}`);

		return result;
	} catch (error) {
		if (error instanceof SemesterWindowChangedError) {
			return failure(validationError(error.message, "semesterId"));
		}
		console.error("Error assigning booklet to concession:", error);

		if (error instanceof Error) {
			const errorMessage = error.message;

			if (
				errorMessage.includes("already assigned") ||
				errorMessage.includes("already been reviewed") ||
				errorMessage.includes("exhausted") ||
				errorMessage.includes("out of bounds") ||
				errorMessage.includes("not available") ||
				errorMessage.includes("between 0 and")
			) {
				return failure(validationError(errorMessage, "pageOffset"));
			}

			if (errorMessage.includes("not found")) {
				return failure(validationError(errorMessage, "applicationId"));
			}

			if (errorMessage.includes("Only approved")) {
				return failure(validationError(errorMessage, "status"));
			}
		}

		if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
			const errorMessage = `Page offset ${pageOffset} is already assigned in this booklet`;
			return failure(validationError(errorMessage, "pageOffset"));
		}

		return failure(databaseError("Failed to assign booklet"));
	}
};

export const approveConcessionWithBooklet = async (
	applicationId: string,
	bookletId: string,
	pageOffset: number,
	concessionClassId?: string,
	concessionPeriodId?: string
): Promise<
	Result<
		ConcessionApplication & {
			concessionClass?: Pick<ConcessionClass, "id" | "code" | "name">;
			concessionPeriod?: Pick<ConcessionPeriod, "id" | "name" | "duration">;
		},
		DatabaseError | ValidationError | AuthError
	>
> => {
	return assignBookletToConcession(applicationId, bookletId, pageOffset, concessionClassId, concessionPeriodId);
};

export const reprintConcessionApplication = async (
	applicationId: string,
	bookletId: string,
	pageOffset: number,
	concessionClassId?: string,
	concessionPeriodId?: string
): Promise<
	Result<
		ConcessionApplication & {
			concessionClass?: Pick<ConcessionClass, "id" | "code" | "name">;
			concessionPeriod?: Pick<ConcessionPeriod, "id" | "name" | "duration">;
		},
		DatabaseError | ValidationError | AuthError
	>
> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	try {
		const verifiedAdminId = adminResult.data.userId;

		const result = await prisma.$transaction(async (tx) => {
			const application = await findConcessionForUpdate(tx, applicationId);

			if (!application) {
				throw new Error("Application not found");
			}

			if (application.status !== "Issued") {
				throw new Error("Only issued applications can be reprinted");
			}

			if (!application.issuedAt && !application.reviewedAt) {
				return failure(validationError("Verify the original issue date before reprinting", "issueDate"));
			}

			if (concessionPeriodId !== undefined && concessionPeriodId !== application.concessionPeriodId) {
				return failure(
					validationError("Reprinting must preserve the original concession period", "concessionPeriodId")
				);
			}

			const oldBookletId = application.concessionBookletId;
			const oldPageOffset = application.pageOffset;

			if (oldBookletId === bookletId && oldPageOffset === pageOffset) {
				throw new Error(
					"Cannot reprint to the same voucher slip in the same booklet. Please select a different slip number or booklet."
				);
			}

			await lockConcessionBooklets(tx, oldBookletId ? [oldBookletId, bookletId] : [bookletId]);
			const targetBooklet = await tx.concessionBooklet.findUnique({
				where: { id: bookletId },
				include: {
					applications: {
						select: {
							id: true,
							pageOffset: true
						}
					}
				}
			});

			if (!targetBooklet) {
				throw new Error("Selected booklet not found");
			}

			if (!["InUse", "Available"].includes(targetBooklet.status)) {
				throw new Error("Selected booklet is not available for use");
			}

			if (!Number.isInteger(pageOffset) || pageOffset < 0 || pageOffset >= targetBooklet.totalPages) {
				throw new Error(`Page offset must be an integer between 0 and ${targetBooklet.totalPages - 1}`);
			}

			const isAlreadyAssigned = targetBooklet.applications.some(
				(app) => app.id !== applicationId && app.pageOffset === pageOffset
			);

			if (isAlreadyAssigned) {
				throw new Error("Slip number is already assigned in this booklet");
			}

			const updatedApplication = await tx.concessionApplication.update({
				where: { id: applicationId },
				data: {
					status: "Issued",
					pageOffset: pageOffset,
					reviewedById: verifiedAdminId,
					concessionBookletId: bookletId,
					...(concessionClassId ? { concessionClassId } : {})
				},
				include: {
					concessionClass: {
						select: { id: true, code: true, name: true }
					},
					concessionPeriod: {
						select: { id: true, name: true, duration: true }
					}
				}
			});

			const targetApps = await tx.concessionApplication.findMany({
				where: { concessionBookletId: bookletId, pageOffset: { not: null } },
				select: { pageOffset: true }
			});

			const targetOffsets = targetApps.map((a) => a.pageOffset!);
			const targetMaxOffset = targetOffsets.length > 0 ? Math.max(...targetOffsets) : -1;

			const newBookletStatus = calculateBookletStatus(
				targetOffsets.length,
				targetBooklet.totalPages,
				false,
				targetMaxOffset
			);

			await tx.concessionBooklet.update({
				where: { id: bookletId },
				data: {
					status: newBookletStatus
				}
			});

			if (oldBookletId && oldBookletId !== bookletId) {
				const oldApps = await tx.concessionApplication.findMany({
					where: { concessionBookletId: oldBookletId, pageOffset: { not: null } },
					select: { pageOffset: true }
				});
				const oldBooklet = await tx.concessionBooklet.findUnique({
					where: { id: oldBookletId },
					select: { totalPages: true }
				});

				if (oldBooklet) {
					const oldOffsets = oldApps.map((a) => a.pageOffset!);
					const oldMaxOffset = oldOffsets.length > 0 ? Math.max(...oldOffsets) : -1;
					const oldBookletStatus = calculateBookletStatus(
						oldOffsets.length,
						oldBooklet.totalPages,
						false,
						oldMaxOffset
					);

					await tx.concessionBooklet.update({
						where: { id: oldBookletId },
						data: {
							status: oldBookletStatus
						}
					});
				}
			}

			return success({ updatedApplication, oldBookletId });
		});

		if (!result.isSuccess) return result;
		revalidatePath("/dashboard/admin");
		revalidatePath("/dashboard/admin/booklets");
		revalidatePath(`/dashboard/admin/booklets/${bookletId}`);
		if (result.data.oldBookletId && result.data.oldBookletId !== bookletId) {
			revalidatePath(`/dashboard/admin/booklets/${result.data.oldBookletId}`);
		}

		return success(result.data.updatedApplication);
	} catch (error) {
		console.error("Error reprinting concession application:", error);

		if (error instanceof Error) {
			const errorMessage = error.message;

			if (
				errorMessage.includes("already assigned") ||
				errorMessage.includes("different slip number") ||
				errorMessage.includes("Cannot reprint") ||
				errorMessage.includes("not available") ||
				errorMessage.includes("between 0 and")
			) {
				return failure(validationError(errorMessage, "pageOffset"));
			}

			if (errorMessage.includes("not found")) {
				return failure(validationError(errorMessage, "applicationId"));
			}

			if (errorMessage.includes("Only issued")) {
				return failure(validationError(errorMessage, "status"));
			}
		}

		if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
			const errorMessage = `Page offset ${pageOffset} is already assigned in this booklet`;
			return failure(validationError(errorMessage, "pageOffset"));
		}

		return failure(databaseError("Failed to reprint concession"));
	}
};

export const updateConcessionIssueDate = async (
	applicationId: string,
	issueDate: Date | string
): Promise<
	Result<
		ConcessionApplication & {
			concessionClass?: Pick<ConcessionClass, "id" | "code" | "name">;
			concessionPeriod?: Pick<ConcessionPeriod, "id" | "name" | "duration">;
		},
		DatabaseError | ValidationError | AuthError
	>
> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	try {
		const parsedDate = parseConcessionIssueDate(issueDate);
		if (!parsedDate) {
			return failure(validationError("Invalid issue date provided", "issueDate"));
		}

		const result = await prisma.$transaction(async (tx) => {
			const application = await findConcessionForUpdate(tx, applicationId);

			if (!application) {
				return failure(validationError("Application not found", "applicationId"));
			}

			if (application.status !== "Issued") {
				return failure(validationError("Only issued applications can have their issue date updated", "status"));
			}

			await tx.$executeRaw`LOCK TABLE "AcademicSemester" IN SHARE MODE`;

			const semester = await tx.academicSemester.findUniqueOrThrow({
				where: { id: application.semesterId },
				select: { startDate: true, endDate: true }
			});

			const period = await tx.concessionPeriod.findUniqueOrThrow({
				select: { duration: true },
				where: { id: application.concessionPeriodId }
			});

			const history = await tx.concessionApplication.findMany({
				where: {
					id: { not: application.id },
					OR: [
						{ studentId: application.studentId, status: "Issued" },
						{ previousApplicationId: application.id },
						...(application.previousApplicationId ? [{ id: application.previousApplicationId }] : [])
					]
				},
				select: {
					id: true,
					status: true,
					shortId: true,
					issuedAt: true,
					createdAt: true,
					studentId: true,
					reviewedAt: true,
					semesterId: true,
					applicationType: true,
					previousApplicationId: true,
					concessionPeriod: { select: { duration: true } }
				}
			});
			const correctionError = getIssueDateCorrectionError(
				{ ...application, concessionPeriod: period },
				history,
				semester,
				parsedDate,
				new Date()
			);
			if (correctionError) return failure(validationError(correctionError, "issueDate"));

			const updatedApplication = await tx.concessionApplication.update({
				where: { id: applicationId, status: "Issued" },
				data: {
					issuedAt: parsedDate
				},
				include: {
					concessionClass: {
						select: { id: true, code: true, name: true }
					},
					concessionPeriod: {
						select: { id: true, name: true, duration: true }
					}
				}
			});

			return success(updatedApplication);
		});
		if (!result.isSuccess) return result;
		const updatedApplication = result.data;

		revalidatePath("/dashboard/admin");
		if (updatedApplication.concessionBookletId) {
			revalidatePath(`/dashboard/admin/booklets/${updatedApplication.concessionBookletId}`);
		}
		revalidatePath("/dashboard/student/apply-concession");

		return success(updatedApplication);
	} catch (error) {
		console.error("Error updating concession issue date:", error);
		return failure(databaseError("Failed to update issue date"));
	}
};

export const getConcessionApplicationDetails = async (
	applicationId: string
): Promise<
	Result<
		AdminApplication & {
			rejectionReason: string | null;
			submissionCount: number;
		},
		AuthError | DatabaseError | ValidationError
	>
> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	try {
		const application = await prisma.concessionApplication.findUnique({
			where: { id: applicationId },
			select: {
				id: true,
				status: true,
				shortId: true,
				issuedAt: true,
				createdAt: true,
				reviewedAt: true,
				pageOffset: true,
				applicationType: true,
				rejectionReason: true,
				submissionCount: true,
				concessionBookletId: true,
				concessionBooklet: {
					select: {
						id: true,
						bookletNumber: true,
						serialEndNumber: true,
						serialStartNumber: true
					}
				},
				student: {
					select: {
						userId: true,
						lastName: true,
						firstName: true,
						middleName: true,
						mobileNumber: true,
						user: {
							select: {
								email: true
							}
						}
					}
				},
				station: {
					select: {
						id: true,
						code: true,
						name: true
					}
				},
				concessionClass: {
					select: {
						id: true,
						code: true,
						name: true
					}
				},
				concessionPeriod: {
					select: {
						id: true,
						name: true,
						duration: true
					}
				},
				reviewedBy: {
					select: {
						user: {
							select: {
								name: true
							}
						}
					}
				}
			}
		});

		if (!application) {
			return failure(validationError("Application not found", "applicationId"));
		}

		return success(application);
	} catch (error) {
		console.error("Error fetching application details:", error);
		return failure(databaseError("Failed to fetch application details"));
	}
};

export type StudentConcessionHistoryItem = Pick<
	ConcessionApplication,
	| "id"
	| "status"
	| "shortId"
	| "issuedAt"
	| "createdAt"
	| "reviewedAt"
	| "pageOffset"
	| "applicationType"
	| "rejectionReason"
	| "submissionCount"
> & {
	derivedCertificateNo?: string;
	station: Pick<Station, "id" | "code" | "name">;
	concessionClass: Pick<ConcessionClass, "id" | "code" | "name">;
	concessionPeriod: Pick<ConcessionPeriod, "id" | "name" | "duration">;
	concessionBooklet?: {
		serialStartNumber: string;
	} | null;
	reviewedBy?: {
		user: {
			name: string | null;
		};
	} | null;
};

export const getStudentConcessionHistory = async (
	studentUserId: string
): Promise<Result<StudentConcessionHistoryItem[], AuthError | DatabaseError | ValidationError>> => {
	const adminResult = await requireAdmin();
	if (!adminResult.isSuccess) return adminResult;

	try {
		const applications = await prisma.concessionApplication.findMany({
			orderBy: LATEST_APPLICATION_ORDER,
			where: { studentId: studentUserId },
			select: {
				id: true,
				status: true,
				shortId: true,
				issuedAt: true,
				createdAt: true,
				reviewedAt: true,
				pageOffset: true,
				applicationType: true,
				rejectionReason: true,
				submissionCount: true,
				station: {
					select: {
						id: true,
						code: true,
						name: true
					}
				},
				concessionClass: {
					select: {
						id: true,
						code: true,
						name: true
					}
				},
				concessionPeriod: {
					select: {
						id: true,
						name: true,
						duration: true
					}
				},
				concessionBooklet: {
					select: {
						serialStartNumber: true
					}
				},
				reviewedBy: {
					select: {
						user: {
							select: {
								name: true
							}
						}
					}
				}
			}
		});

		const itemsWithCertificate: StudentConcessionHistoryItem[] = applications.map((app) => {
			let derivedCertificateNo: string | undefined;

			if (app.concessionBooklet && app.pageOffset !== null && app.pageOffset !== undefined) {
				derivedCertificateNo =
					deriveCertificateNumber(app.concessionBooklet.serialStartNumber, app.pageOffset) ?? undefined;
			}

			return {
				...app,
				derivedCertificateNo
			};
		});

		return success(itemsWithCertificate);
	} catch (error) {
		console.error("Error fetching student concession history:", error);
		return failure(databaseError("Failed to fetch student concession history"));
	}
};
