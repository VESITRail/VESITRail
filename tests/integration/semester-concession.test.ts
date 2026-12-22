import {
	SEED,
	getTestPrisma,
	authenticateAs,
	cleanAllTables,
	unauthenticate,
	createTestAdmin,
	createTestBooklet,
	createTestStudent,
	seedReferenceData,
	createTestSemester,
	createTestApplication
} from "./helpers";
import {
	getConcessions,
	assignBookletToConcession,
	updateConcessionIssueDate,
	reviewConcessionApplication,
	submitConcessionApplication,
	approveConcessionWithBooklet,
	submitConcessionResubmission,
	getConcessionApplicationState,
	reprintConcessionApplication
} from "@/actions/concession";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

describe("Semester-aware concession applications", () => {
	const { prisma, pool } = getTestPrisma();
	const details = {
		stationId: SEED.stations[0].id,
		concessionClassId: SEED.concessionClasses[0].id,
		concessionPeriodId: SEED.concessionPeriods[0].id
	};
	let studentId: string;

	beforeAll(async () => {
		await cleanAllTables(prisma);
		await seedReferenceData(prisma);
	});

	beforeEach(async () => {
		unauthenticate();
		const { user } = await createTestStudent(prisma);
		studentId = user.id;
	});

	afterEach(async () => {
		vi.useRealTimers();
		unauthenticate();
		await prisma.concessionApplication.deleteMany();
		await prisma.academicSemester.deleteMany();
	});

	afterAll(async () => {
		await cleanAllTables(prisma);
		await prisma.$disconnect();
		await pool.end();
	});

	it.each([
		{ startOffset: 8, endOffset: 80, open: false },
		{ startOffset: 7, endOffset: 80, open: true },
		{ startOffset: 0, endOffset: 80, open: true },
		{ startOffset: -80, endOffset: 0, open: true },
		{ startOffset: -80, endOffset: -1, open: false }
	])("enforces the application window with start offset $startOffset and end offset $endOffset", async (scenario) => {
		const semester = await createTestSemester(prisma, scenario);
		await authenticateAs(studentId);

		const state = await getConcessionApplicationState();
		expect(state).toMatchObject({ isSuccess: true, data: { semester: scenario.open ? { id: semester.id } : null } });
		const submission = await submitConcessionApplication({ ...details, expectedSemesterId: semester.id });
		expect(submission.isSuccess).toBe(scenario.open);

		const stored = await prisma.concessionApplication.findMany({ where: { studentId } });
		if (scenario.open) {
			expect(state).toMatchObject({ data: { upcomingSemester: null } });
			expect(stored).toMatchObject([{ semesterId: semester.id, applicationType: "New", previousApplicationId: null }]);
		} else {
			expect(stored).toHaveLength(0);
		}
	});

	it("returns the next semester's academic year, term, and opening date when applications are closed", async () => {
		await authenticateAs(studentId);

		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { semester: null, upcomingSemester: null }
		});

		const semester = await createTestSemester(prisma, { startOffset: 22, endOffset: 90, term: "Even" });
		const academicYearStart = semester.startDate.getUTCFullYear() - 1;

		await prisma.academicSemester.update({ where: { id: semester.id }, data: { academicYearStart } });
		await createTestSemester(prisma, { startOffset: 120, endOffset: 180 });

		const opening = new Date(semester.startDate);
		opening.setUTCDate(opening.getUTCDate() - 7);

		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { semester: null, upcomingSemester: { academicYearStart, term: "Even", openingDate: opening } }
		});
	});

	it("rejects both an application and a correction when their window closes after loading the form", async () => {
		const semester = await createTestSemester(prisma);

		const rejected = await createTestApplication(prisma, {
			studentId,
			status: "Rejected",
			semesterId: semester.id,
			rejectionReason: "Verify class"
		});

		await authenticateAs(studentId);

		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { correction: { id: rejected.id }, semester: { id: semester.id } }
		});

		const yesterday = new Date();
		yesterday.setUTCDate(yesterday.getUTCDate() - 2);

		await prisma.academicSemester.update({ where: { id: semester.id }, data: { endDate: yesterday } });
		const submitted = { ...details, expectedSemesterId: semester.id };

		for (const result of [
			await submitConcessionApplication(submitted),
			await submitConcessionResubmission(rejected.id, submitted)
		]) {
			expect(result).toMatchObject({ isSuccess: false, error: { field: "semesterId" } });
		}
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: rejected.id } })).toMatchObject({
			status: "Rejected",
			submissionCount: 1,
			rejectionReason: "Verify class"
		});
	});

	it("opens a new application with only prior-semester history", async () => {
		const prior = await createTestSemester(prisma, { startOffset: -180, endOffset: -20 });
		const current = await createTestSemester(prisma, { startOffset: 7, endOffset: 80, term: "Even" });

		const oldPass = await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: prior.id,
			issuedAt: prior.startDate
		});

		const oldRejection = await createTestApplication(prisma, {
			studentId,
			status: "Rejected",
			semesterId: prior.id,
			applicationType: "Renewal",
			rejectionReason: "Unreadable pass"
		});
		await authenticateAs(studentId);

		const state = await getConcessionApplicationState();
		expect(state).toMatchObject({
			isSuccess: true,
			data: {
				correction: null,
				previousPass: null,
				applicationType: "New",
				semester: { id: current.id },
				latestApplication: { id: oldRejection.id, rejectionReason: "Unreadable pass" }
			}
		});

		expect(await submitConcessionApplication({ ...details, expectedSemesterId: prior.id })).toMatchObject({
			isSuccess: false,
			error: { field: "semesterId" }
		});

		expect(
			await submitConcessionResubmission(oldRejection.id, { ...details, expectedSemesterId: current.id })
		).toMatchObject({
			isSuccess: false,
			error: { field: "applicationId" }
		});

		const result = await submitConcessionApplication({ ...details, expectedSemesterId: current.id });
		expect(result).toMatchObject({ isSuccess: true, data: { applicationType: "New", previousApplication: null } });

		const historyResult = await getConcessions({ page: 1, pageSize: 10 });
		expect(historyResult).toMatchObject({
			isSuccess: true,
			data: {
				data: expect.arrayContaining([
					expect.objectContaining({ id: oldRejection.id, rejectionReason: "Unreadable pass" })
				])
			}
		});
		expect(
			await prisma.concessionApplication.findMany({ where: { studentId }, orderBy: { shortId: "asc" } })
		).toMatchObject([
			{ id: oldPass.id, status: "Issued" },
			{ id: oldRejection.id, status: "Rejected", submissionCount: 1 },
			{ status: "Pending", semesterId: current.id, previousApplicationId: null, submissionCount: 1 }
		]);
	});

	it.each(["Pending", "Approved"] as const)(
		"resubmits a same-semester first application rejected from %s",
		async (status) => {
			const semester = await createTestSemester(prisma);
			const original = await createTestApplication(prisma, { studentId, semesterId: semester.id, status });

			const { user: admin } = await createTestAdmin(prisma);
			await authenticateAs(admin.id);

			expect(await reviewConcessionApplication(original.id, "Rejected", "Verify details")).toMatchObject({
				isSuccess: true
			});

			await authenticateAs(studentId);
			const submitted = { ...details, expectedSemesterId: semester.id };
			const result = await submitConcessionResubmission(original.id, submitted);

			expect(result).toMatchObject({ isSuccess: true, data: { id: original.id, applicationType: "New" } });

			expect(await prisma.concessionApplication.findMany({ where: { studentId } })).toMatchObject([
				{
					id: original.id,
					reviewedAt: null,
					status: "Pending",
					reviewedById: null,
					submissionCount: 2,
					rejectionReason: null,
					semesterId: semester.id,
					shortId: original.shortId,
					previousApplicationId: null,
					createdAt: original.createdAt
				}
			]);
		}
	);

	it("derives Renewal and the history pass from the latest issued application in the open semester", async () => {
		const prior = await createTestSemester(prisma, { startOffset: -240, endOffset: -98 });
		const semester = await createTestSemester(prisma, { term: "Even" });
		const oldIssueDate = semester.startDate;

		await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			issuedAt: oldIssueDate,
			semesterId: semester.id
		});

		const predecessor = await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: semester.id,
			reviewedAt: oldIssueDate,
			applicationType: "Renewal"
		});

		await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: prior.id,
			issuedAt: prior.startDate
		});
		await authenticateAs(studentId);

		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { applicationType: "Renewal", previousPass: { id: predecessor.id }, blocker: null }
		});

		const craftedPayload = {
			...details,
			applicationType: "New",
			studentId: "different-student",
			expectedSemesterId: semester.id,
			previousApplicationId: "different-pass"
		};

		expect(await submitConcessionApplication(craftedPayload)).toMatchObject({
			isSuccess: true,
			data: { applicationType: "Renewal", previousApplication: { id: predecessor.id } }
		});

		expect(
			await prisma.concessionApplication.findFirstOrThrow({ where: { studentId, status: "Pending" } })
		).toMatchObject({
			semesterId: semester.id,
			previousApplicationId: predecessor.id
		});
	});

	it("refuses a fresh form once a rejection needs correction", async () => {
		const semester = await createTestSemester(prisma);
		const rejected = await createTestApplication(prisma, { studentId, semesterId: semester.id, status: "Rejected" });
		await authenticateAs(studentId);

		expect(await submitConcessionApplication({ ...details, expectedSemesterId: semester.id })).toMatchObject({
			isSuccess: false,
			error: { field: "status" }
		});

		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: rejected.id } })).toMatchObject({
			status: "Rejected",
			submissionCount: 1
		});
	});

	it("keeps outstanding applications in their original term until successful issuance", async () => {
		const prior = await createTestSemester(prisma, { startOffset: -100, endOffset: -1 });
		const current = await createTestSemester(prisma, { startOffset: 7, endOffset: 100, term: "Even" });
		const application = await createTestApplication(prisma, { studentId, semesterId: prior.id });
		const { user: admin } = await createTestAdmin(prisma);
		const booklet = await createTestBooklet(prisma);
		const submitted = { ...details, expectedSemesterId: current.id };

		await authenticateAs(studentId);
		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { blocker: { status: "Pending" } }
		});

		expect(await submitConcessionApplication(submitted)).toMatchObject({
			isSuccess: false,
			error: { field: "status" }
		});

		await authenticateAs(admin.id);
		expect(await reviewConcessionApplication(application.id, "Approved")).toMatchObject({
			isSuccess: true,
			data: { semesterId: prior.id }
		});

		await authenticateAs(studentId);
		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { blocker: { status: "Approved" } }
		});

		expect(await submitConcessionApplication(submitted)).toMatchObject({
			isSuccess: false,
			error: { field: "status" }
		});

		await authenticateAs(admin.id);
		expect(await approveConcessionWithBooklet(application.id, booklet.id, 0)).toMatchObject({ isSuccess: true });
		expect(
			await prisma.academicSemester.findUniqueOrThrow({
				where: { id: prior.id },
				select: { _count: { select: { applications: true } } }
			})
		).toEqual({ _count: { applications: 0 } });
		expect(
			await prisma.academicSemester.findUniqueOrThrow({
				where: { id: current.id },
				select: { _count: { select: { applications: true } } }
			})
		).toEqual({ _count: { applications: 1 } });

		await authenticateAs(studentId);
		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { semester: { id: current.id }, blocker: { status: "ActivePass" } }
		});

		expect(await submitConcessionApplication(submitted)).toMatchObject({
			isSuccess: false,
			error: { field: "status" }
		});

		expect(await prisma.concessionApplication.findMany({ where: { studentId } })).toMatchObject([
			{
				id: application.id,
				semesterId: current.id,
				status: "Issued",
				createdAt: application.createdAt,
				shortId: application.shortId
			}
		]);
	});

	it("issues an old renewal as New and clears its historical predecessor", async () => {
		const prior = await createTestSemester(prisma, { startOffset: -500, endOffset: -400 });
		const current = await createTestSemester(prisma, { startOffset: 7, endOffset: 80, term: "Even" });
		const predecessor = await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: prior.id,
			issuedAt: prior.startDate
		});
		const { user: admin } = await createTestAdmin(prisma);
		const original = await createTestApplication(prisma, {
			studentId,
			status: "Approved",
			submissionCount: 3,
			semesterId: prior.id,
			reviewedById: admin.id,
			applicationType: "Renewal",
			reviewedAt: prior.startDate
		});
		const application = await prisma.concessionApplication.update({
			where: { id: original.id },
			data: { previousApplicationId: predecessor.id, createdAt: prior.startDate }
		});
		const booklet = await createTestBooklet(prisma);
		await authenticateAs(admin.id);

		expect(await assignBookletToConcession(application.id, booklet.id, 0)).toMatchObject({
			isSuccess: true,
			data: {
				studentId,
				status: "Issued",
				submissionCount: 3,
				id: application.id,
				applicationType: "New",
				semesterId: current.id,
				previousApplicationId: null,
				shortId: application.shortId,
				createdAt: application.createdAt,
				reviewedAt: application.reviewedAt
			}
		});
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: predecessor.id } })).toEqual(
			predecessor
		);
		expect(await prisma.concessionApplication.count({ where: { studentId } })).toBe(2);
	});

	it("uses the latest issuance in the current semester for a transferred renewal", async () => {
		const prior = await createTestSemester(prisma, { startOffset: -500, endOffset: -200 });
		const current = await createTestSemester(prisma, { startOffset: -150, term: "Even" });
		const latest = await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: current.id,
			issuedAt: new Date(Date.now() - 60 * 86400000)
		});

		await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: current.id,
			issuedAt: current.startDate
		});
		const application = await createTestApplication(prisma, { studentId, semesterId: prior.id });
		const { user: admin } = await createTestAdmin(prisma);
		const booklet = await createTestBooklet(prisma);
		await authenticateAs(admin.id);

		expect(await approveConcessionWithBooklet(application.id, booklet.id, 0)).toMatchObject({
			isSuccess: true,
			data: { semesterId: current.id, applicationType: "Renewal", previousApplicationId: latest.id }
		});
	});

	it.each([
		["closed", "semesterId"],
		["active", "status"],
		["unverified", "status"],
		["conflicting renewal", "previousApplicationId"],
		["cross-student reference", "previousApplicationId"],
		["outstanding predecessor", "previousApplicationId"],
		["occupied slip", "pageOffset"]
	] as const)("preserves the application and booklet when issuance fails due to %s", async (scenario, field) => {
		const prior = await createTestSemester(prisma, { startOffset: -500, endOffset: -200 });
		const current = await createTestSemester(prisma, { startOffset: scenario === "closed" ? 8 : -90, term: "Even" });
		const application = await createTestApplication(prisma, { studentId, semesterId: prior.id, status: "Approved" });
		const booklet = await createTestBooklet(prisma);
		const { user: admin } = await createTestAdmin(prisma);

		if (scenario === "active" || scenario === "unverified") {
			await createTestApplication(prisma, {
				studentId,
				status: "Issued",
				semesterId: prior.id,
				...(scenario === "active" ? { issuedAt: new Date() } : {})
			});
		}
		if (scenario === "conflicting renewal") {
			const previous = await createTestApplication(prisma, {
				studentId,
				status: "Issued",
				semesterId: current.id,
				issuedAt: current.startDate
			});

			const linked = await createTestApplication(prisma, {
				studentId,
				status: "Rejected",
				semesterId: current.id,
				applicationType: "Renewal"
			});

			await prisma.concessionApplication.update({
				where: { id: linked.id },
				data: { previousApplicationId: previous.id }
			});
		}

		if (scenario === "cross-student reference") {
			const { user } = await createTestStudent(prisma);
			const previous = await createTestApplication(prisma, {
				status: "Issued",
				studentId: user.id,
				semesterId: prior.id,
				issuedAt: prior.startDate
			});

			await prisma.concessionApplication.update({
				where: { id: application.id },
				data: { previousApplicationId: previous.id }
			});
		}

		if (scenario === "outstanding predecessor") {
			const linked = await createTestApplication(prisma, {
				studentId,
				status: "Rejected",
				semesterId: prior.id,
				applicationType: "Renewal"
			});
			await prisma.concessionApplication.update({
				where: { id: linked.id },
				data: { previousApplicationId: application.id }
			});
		}

		if (scenario === "occupied slip") {
			const { user } = await createTestStudent(prisma);
			await createTestApplication(prisma, {
				pageOffset: 0,
				status: "Issued",
				studentId: user.id,
				semesterId: current.id,
				concessionBookletId: booklet.id
			});
		}

		const before = await prisma.concessionApplication.findMany({ where: { studentId }, orderBy: { shortId: "asc" } });
		await authenticateAs(admin.id);
		expect(await assignBookletToConcession(application.id, booklet.id, 0)).toMatchObject({
			isSuccess: false,
			error: { type: "VALIDATION_ERROR", field }
		});
		expect(await prisma.concessionApplication.findMany({ where: { studentId }, orderBy: { shortId: "asc" } })).toEqual(
			before
		);
		expect(await prisma.concessionBooklet.findUniqueOrThrow({ where: { id: booklet.id } })).toEqual(booklet);
	});

	it("preserves the existing semester and classification when rejecting, reprinting or correcting dates", async () => {
		const prior = await createTestSemester(prisma, { startOffset: -180, endOffset: -20 });
		await createTestSemester(prisma, { startOffset: 7, endOffset: 80, term: "Even" });
		const booklet = await createTestBooklet(prisma);
		const { user: admin } = await createTestAdmin(prisma);
		const pending = await createTestApplication(prisma, { studentId, semesterId: prior.id });
		const approved = await createTestApplication(prisma, { studentId, semesterId: prior.id, status: "Approved" });

		const issued = await createTestApplication(prisma, {
			studentId,
			pageOffset: 0,
			status: "Issued",
			semesterId: prior.id,
			issuedAt: prior.startDate,
			concessionBookletId: booklet.id
		});

		await authenticateAs(admin.id);
		for (const application of [pending, approved]) {
			expect(await reviewConcessionApplication(application.id, "Rejected", "Verify delay")).toMatchObject({
				isSuccess: true,
				data: { semesterId: prior.id, status: "Rejected" }
			});
		}

		expect(await reprintConcessionApplication(issued.id, booklet.id, 1)).toMatchObject({
			isSuccess: true,
			data: { semesterId: prior.id, applicationType: issued.applicationType }
		});
		expect(await updateConcessionIssueDate(issued.id, new Date())).toMatchObject({
			isSuccess: false,
			error: { field: "issueDate" }
		});
	});

	it("rejects a submission and correction without the semester shown on the form", async () => {
		const semester = await createTestSemester(prisma);
		const rejected = await createTestApplication(prisma, { studentId, semesterId: semester.id, status: "Rejected" });

		await authenticateAs(studentId);
		const incompleteForm = details as Parameters<typeof submitConcessionApplication>[0];

		for (const result of [
			await submitConcessionApplication(incompleteForm),
			await submitConcessionResubmission(rejected.id, incompleteForm)
		]) {
			expect(result).toMatchObject({ isSuccess: false, error: { field: "expectedSemesterId" } });
		}

		expect(await prisma.concessionApplication.findMany({ where: { studentId } })).toMatchObject([
			{ id: rejected.id, status: "Rejected", submissionCount: 1 }
		]);
	});

	it("requires an approved student session for both the page state and submission", async () => {
		const { user: pending } = await createTestStudent(prisma, { status: "Pending" });
		const semester = await createTestSemester(prisma);

		expect(await getConcessionApplicationState()).toMatchObject({ isSuccess: false, error: { code: "UNAUTHORIZED" } });
		expect(await submitConcessionApplication({ ...details, expectedSemesterId: semester.id })).toMatchObject({
			isSuccess: false,
			error: { code: "UNAUTHORIZED" }
		});

		await authenticateAs(pending.id);
		expect(await getConcessionApplicationState()).toMatchObject({ isSuccess: false, error: { code: "FORBIDDEN" } });
		expect(await submitConcessionApplication({ ...details, expectedSemesterId: semester.id })).toMatchObject({
			isSuccess: false,
			error: { code: "FORBIDDEN" }
		});
	});

	it("rejects a forged home station even when it is active", async () => {
		const semester = await createTestSemester(prisma);
		await authenticateAs(studentId);

		const result = await submitConcessionApplication({
			...details,
			stationId: SEED.stations[1].id,
			expectedSemesterId: semester.id
		});

		expect(result).toMatchObject({ isSuccess: false, error: { field: "stationId" } });
		expect(await prisma.concessionApplication.count({ where: { studentId } })).toBe(0);
	});
	it.each(["inactiveClass", "inactivePeriod", "wrongStation", "student", "inactiveStation"])(
		"invalid issuance: %s",
		async (kind) => {
			const semester = await createTestSemester(prisma);
			const app = await createTestApplication(prisma, { studentId, semesterId: semester.id, status: "Approved" });
			const book = await createTestBooklet(prisma);
			const admin = await createTestAdmin(prisma);

			await authenticateAs(admin.user.id);

			const active = async (isActive: boolean) => {
				if (kind === "inactiveClass")
					await prisma.concessionClass.update({ where: { id: details.concessionClassId }, data: { isActive } });
				if (kind === "inactivePeriod")
					await prisma.concessionPeriod.update({ where: { id: details.concessionPeriodId }, data: { isActive } });
				if (kind === "inactiveStation")
					await prisma.station.update({ where: { id: details.stationId }, data: { isActive } });
			};

			try {
				await active(false);
				if (kind === "student")
					await prisma.student.update({ where: { userId: studentId }, data: { status: "Rejected" } });
				if (kind === "wrongStation")
					await prisma.student.update({ where: { userId: studentId }, data: { stationId: SEED.stations[1].id } });
				const r = await assignBookletToConcession(
					app.id,
					book.id,
					0,
					details.concessionClassId,
					details.concessionPeriodId
				);
				expect(r.isSuccess).toBe(false);
			} finally {
				await active(true);
			}
		}
	);
	it.each([
		["issuer", "booklet"],
		["submitter", "period"],
		["issuer", "write"],
		["submitter", "write"]
	] as const)("rolls back %s when midnight passes while waiting for %s", async (kind, waitAt) => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-15T23:59:59.999+05:30"));

		const semester = await createTestSemester(prisma, { endOffset: 0 });
		const book = await createTestBooklet(prisma);
		const app =
			kind === "issuer"
				? await createTestApplication(prisma, { studentId, semesterId: semester.id, status: "Approved" })
				: null;

		await authenticateAs(app ? (await createTestAdmin(prisma)).user.id : studentId);
		const conn = await pool.connect();
		let p;

		try {
			if (waitAt === "write") {
				await pool.query(`
					CREATE FUNCTION semester_deadline_test_wait() RETURNS trigger LANGUAGE plpgsql AS $$
					BEGIN
						PERFORM pg_advisory_xact_lock(181080);
						RETURN NEW;
					END;
					$$;
				`);
				await pool.query(`
					CREATE TRIGGER semester_deadline_test_wait BEFORE INSERT OR UPDATE ON "ConcessionApplication"
					FOR EACH ROW EXECUTE FUNCTION semester_deadline_test_wait()
				`);
			}

			await conn.query("BEGIN");
			if (waitAt === "write") await conn.query("SELECT pg_advisory_xact_lock(181080)");
			else if (app) await conn.query('SELECT "id" FROM "ConcessionBooklet" WHERE "id"=$1 FOR UPDATE', [book.id]);
			else
				await conn.query('SELECT "id" FROM "ConcessionPeriod" WHERE "id"=$1 FOR UPDATE', [details.concessionPeriodId]);
			const { rows } = await conn.query("select pg_backend_pid() as pid");

			p = app
				? assignBookletToConcession(app.id, book.id, 0)
				: submitConcessionApplication({ ...details, expectedSemesterId: semester.id });

			await expect
				.poll(
					async () =>
						(await pool.query("SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [rows[0].pid]))
							.rowCount,
					{ timeout: 2200 }
				)
				.toBe(1);
			vi.setSystemTime(new Date("2026-12-16T00:00:00+05:30"));
		} finally {
			await conn.query("ROLLBACK");
			conn.release();
			try {
				await p;
			} finally {
				if (waitAt === "write") {
					await pool.query('DROP TRIGGER IF EXISTS semester_deadline_test_wait ON "ConcessionApplication"');
					await pool.query("DROP FUNCTION IF EXISTS semester_deadline_test_wait()");
				}
			}
		}

		expect(await p).toMatchObject({ isSuccess: false, error: { field: "semesterId" } });
		if (app) {
			expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: app.id } })).toEqual(app);
			expect(await prisma.concessionBooklet.findUniqueOrThrow({ where: { id: book.id } })).toEqual(book);
		} else {
			expect(await prisma.concessionApplication.count({ where: { studentId } })).toBe(0);
		}
	});

	it("active pass last millisecond", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2027-01-10T23:59:59.999+05:30"));

		const prior = await createTestSemester(prisma, { endOffset: -26 });
		const current = await createTestSemester(prisma, { startOffset: -9, term: "Even" });

		await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: prior.id,
			issuedAt: new Date("2026-12-11T12:00:00+05:30")
		});

		await authenticateAs(studentId);
		const r = await submitConcessionApplication({ ...details, expectedSemesterId: current.id });
		expect(r.isSuccess).toBe(false);
	});

	it("issue date change rejected for a future date", async () => {
		const sem = await createTestSemester(prisma);
		const app = await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: sem.id,
			issuedAt: new Date()
		});

		await authenticateAs((await createTestAdmin(prisma)).user.id);
		const r = await updateConcessionIssueDate(app.id, new Date(Date.now() + 365 * 86400000));
		expect(r.isSuccess).toBe(false);
	});

	it("an intermediate renewal cannot be rejected leaving the correction stranded", async () => {
		const sem = await createTestSemester(prisma, { startOffset: -112 });
		const book = await createTestBooklet(prisma);
		const make = async (n: number, status: "Issued" | "Pending", prev?: string) => {
			const day = new Date(sem.startDate.getTime() + n * 86400000);

			return prisma.concessionApplication.create({
				data: {
					...details,
					status,
					studentId,
					createdAt: day,
					semesterId: sem.id,
					previousApplicationId: prev,
					applicationType: prev ? "Renewal" : "New",
					issuedAt: status === "Issued" ? day : null,
					...(status === "Issued" ? { concessionBookletId: book.id, pageOffset: n / 40 } : {})
				}
			});
		};

		const a = await make(0, "Issued"),
			b = await make(40, "Issued", a.id),
			c = await make(80, "Pending", b.id);

		await authenticateAs((await createTestAdmin(prisma)).user.id);

		expect(await reviewConcessionApplication(c.id, "Rejected", "incorrect")).toMatchObject({ isSuccess: true });
		expect(await reviewConcessionApplication(b.id, "Rejected", "incorrect")).toMatchObject({
			isSuccess: false,
			error: { field: "status" }
		});

		await authenticateAs(studentId);
		const correction = await submitConcessionResubmission(c.id, { ...details, expectedSemesterId: sem.id });
		expect(correction.isSuccess).toBe(true);
	});

	it("rolls back actual issuance write failure", async () => {
		const old = await createTestSemester(prisma, { endOffset: -30 });
		await createTestSemester(prisma, { term: "Even", startOffset: 0 });
		const app = await createTestApplication(prisma, { studentId, semesterId: old.id, status: "Approved" });
		const book = await createTestBooklet(prisma);

		await authenticateAs((await createTestAdmin(prisma)).user.id);
		await pool.query(`ALTER TABLE "ConcessionBooklet" ADD CONSTRAINT r18_force CHECK ("status" != 'InUse') NOT VALID`);

		try {
			const r = await assignBookletToConcession(app.id, book.id, 0);
			const stored = await prisma.concessionApplication.findUniqueOrThrow({ where: { id: app.id } });
			expect(r.isSuccess).toBe(false);
			expect(stored).toEqual(app);
		} finally {
			await pool.query('ALTER TABLE "ConcessionBooklet" DROP CONSTRAINT r18_force');
		}
	});

	it("reprint preserves expired pass date", async () => {
		const old = await createTestSemester(prisma, { startOffset: -155, endOffset: -20 });
		await createTestSemester(prisma, { startOffset: 0, term: "Even" });
		const book = await createTestBooklet(prisma);

		const issued = await createTestApplication(prisma, {
			studentId,
			pageOffset: 0,
			status: "Issued",
			semesterId: old.id,
			issuedAt: old.startDate,
			concessionBookletId: book.id
		});

		await authenticateAs((await createTestAdmin(prisma)).user.id);

		expect(
			await reprintConcessionApplication(issued.id, book.id, 1, undefined, SEED.concessionPeriods[1].id)
		).toMatchObject({
			isSuccess: false,
			error: { field: "concessionPeriodId" }
		});

		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: issued.id } })).toEqual(issued);

		const r = await reprintConcessionApplication(issued.id, book.id, 1);
		await authenticateAs(studentId);
		const state = await getConcessionApplicationState();

		expect(r).toMatchObject({
			isSuccess: true,
			data: { issuedAt: issued.issuedAt, concessionPeriodId: issued.concessionPeriodId }
		});
		expect(state).toMatchObject({ isSuccess: true, data: { blocker: null, previousPass: null } });
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: issued.id } })).toMatchObject({
			issuedAt: issued.issuedAt,
			semesterId: old.id
		});
	});

	it("requires date verification before reprinting an undated pass", async () => {
		const semester = await createTestSemester(prisma);
		const booklet = await createTestBooklet(prisma);
		const application = await createTestApplication(prisma, {
			studentId,
			pageOffset: 0,
			status: "Issued",
			semesterId: semester.id,
			concessionBookletId: booklet.id
		});

		await authenticateAs((await createTestAdmin(prisma)).user.id);

		expect(await reprintConcessionApplication(application.id, booklet.id, 1)).toMatchObject({
			isSuccess: false,
			error: { field: "issueDate" }
		});
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: application.id } })).toEqual(
			application
		);
	});

	it("cannot edit calendar to exclude issued date", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-13T12:00:00+05:30"));

		const { updateAcademicSemester } = await import("@/actions/academic-semester");
		const sem = await createTestSemester(prisma, { startOffset: -75, endOffset: 2 });

		await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: sem.id,
			issuedAt: new Date()
		});

		await authenticateAs((await createTestAdmin(prisma)).user.id);
		const r = await updateAcademicSemester(sem.id, {
			term: sem.term,
			endDate: "2026-12-12",
			academicYearStart: sem.academicYearStart,
			startDate: sem.startDate.toISOString().slice(0, 10)
		});

		expect(r).toMatchObject({ isSuccess: false, error: { type: "VALIDATION_ERROR" } });
		expect(await prisma.academicSemester.findUniqueOrThrow({ where: { id: sem.id } })).toEqual(sem);
	});

	it("cannot issue against exhausted booklet after waiting for concurrent edit", async () => {
		const sem = await createTestSemester(prisma);
		const book = await createTestBooklet(prisma);
		const app = await createTestApplication(prisma, { studentId, semesterId: sem.id, status: "Approved" });
		await authenticateAs((await createTestAdmin(prisma)).user.id);
		const conn = await pool.connect();
		let p;

		try {
			await conn.query("BEGIN");
			await conn.query('SELECT "id" FROM "ConcessionBooklet" WHERE "id"=$1 FOR UPDATE', [book.id]);
			await conn.query('UPDATE "ConcessionBooklet" SET "status"=\'Exhausted\' WHERE "id"=$1', [book.id]);
			const { rows } = await conn.query("select pg_backend_pid() as pid");
			p = assignBookletToConcession(app.id, book.id, 0);

			await expect
				.poll(
					async () =>
						(await pool.query("SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [rows[0].pid]))
							.rowCount,
					{ timeout: 2000 }
				)
				.toBe(1);
		} finally {
			await conn.query("COMMIT");
			conn.release();
			await p;
		}

		expect(await p).toMatchObject({ isSuccess: false, error: { type: "VALIDATION_ERROR" } });
		expect(await prisma.concessionBooklet.findUniqueOrThrow({ where: { id: book.id } })).toMatchObject({
			status: "Exhausted"
		});
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: app.id } })).toEqual(app);
	});

	it("old renewal gap transfer and later renewal", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-13T12:00:00+05:30"));

		const old = await createTestSemester(prisma, { startOffset: -135, endOffset: 2 });
		const cur = await createTestSemester(prisma, { startOffset: 19, endOffset: 140, term: "Even" });
		const admin = await createTestAdmin(prisma);
		const book = await createTestBooklet(prisma);

		await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: old.id,
			issuedAt: old.startDate
		});
		await authenticateAs(studentId);

		expect(await submitConcessionApplication({ ...details, expectedSemesterId: old.id })).toMatchObject({
			isSuccess: true,
			data: { applicationType: "Renewal" }
		});

		const pending = await prisma.concessionApplication.findFirstOrThrow({ where: { studentId, status: "Pending" } });
		await authenticateAs(admin.user.id);

		expect(await reviewConcessionApplication(pending.id, "Approved")).toMatchObject({ isSuccess: true });

		vi.setSystemTime(new Date("2026-12-16T12:00:00+05:30"));
		await authenticateAs(admin.user.id);

		expect(await assignBookletToConcession(pending.id, book.id, 0)).toMatchObject({
			isSuccess: false,
			error: { field: "semesterId" }
		});

		vi.setSystemTime(new Date("2026-12-25T00:00:00+05:30"));
		await authenticateAs(admin.user.id);

		expect(await assignBookletToConcession(pending.id, book.id, 0)).toMatchObject({
			isSuccess: true,
			data: { semesterId: cur.id, applicationType: "New", previousApplicationId: null, createdAt: pending.createdAt }
		});

		vi.setSystemTime(new Date("2027-01-25T00:00:00+05:30"));
		await authenticateAs(studentId);

		const r = await submitConcessionApplication({ ...details, expectedSemesterId: cur.id });
		expect(r).toMatchObject({
			isSuccess: true,
			data: { applicationType: "Renewal", previousApplication: { id: pending.id } }
		});
	});

	it("validates the effective administrator-selected class and period", async () => {
		const semester = await createTestSemester(prisma);
		const application = await createTestApplication(prisma, { studentId, semesterId: semester.id, status: "Approved" });
		const booklet = await createTestBooklet(prisma);
		await authenticateAs((await createTestAdmin(prisma)).user.id);

		try {
			await prisma.concessionClass.update({ where: { id: details.concessionClassId }, data: { isActive: false } });
			await prisma.concessionPeriod.update({ where: { id: details.concessionPeriodId }, data: { isActive: false } });

			expect(
				await assignBookletToConcession(
					application.id,
					booklet.id,
					0,
					SEED.concessionClasses[1].id,
					SEED.concessionPeriods[1].id
				)
			).toMatchObject({
				isSuccess: true,
				data: { concessionClassId: SEED.concessionClasses[1].id, concessionPeriodId: SEED.concessionPeriods[1].id }
			});
		} finally {
			await prisma.concessionClass.update({ where: { id: details.concessionClassId }, data: { isActive: true } });
			await prisma.concessionPeriod.update({ where: { id: details.concessionPeriodId }, data: { isActive: true } });
		}
	});

	it("accepts a valid issue-date correction and rejects overlapping or pre-submission dates", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-21T12:00:00+05:30"));

		const semester = await createTestSemester(prisma, { startOffset: -150, endOffset: -1 });
		const make = (createdAt: string, issuedAt: string) =>
			prisma.concessionApplication.create({
				data: {
					...details,
					studentId,
					status: "Issued",
					applicationType: "New",
					semesterId: semester.id,
					issuedAt: new Date(issuedAt),
					createdAt: new Date(createdAt)
				}
			});

		const first = await make("2026-08-01", "2026-08-03");
		const second = await make("2026-10-01", "2026-10-02");
		await authenticateAs((await createTestAdmin(prisma)).user.id);

		expect(await updateConcessionIssueDate(first.id, new Date("2026-07-31"))).toMatchObject({
			isSuccess: false,
			error: { field: "issueDate" }
		});

		expect(await updateConcessionIssueDate(first.id, new Date("2026-09-15"))).toMatchObject({
			isSuccess: false,
			error: { field: "issueDate", message: expect.stringContaining("overlap") }
		});

		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: first.id } })).toEqual(first);
		expect(await updateConcessionIssueDate(first.id, new Date("2026-08-01"))).toMatchObject({
			isSuccess: true,
			data: { issuedAt: new Date("2026-08-01"), semesterId: semester.id, applicationType: "New" }
		});

		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: second.id } })).toEqual(second);
	});

	it.each(["Pending", "Approved", "Issued", "Rejected"] as const)(
		"protects an issued predecessor referenced by a %s renewal",
		async (status) => {
			const semester = await createTestSemester(prisma);
			const predecessor = await createTestApplication(prisma, {
				studentId,
				status: "Issued",
				semesterId: semester.id,
				issuedAt: semester.startDate
			});

			const dependent = await createTestApplication(prisma, {
				status,
				studentId,
				semesterId: semester.id,
				applicationType: "Renewal"
			});

			await prisma.concessionApplication.update({
				where: { id: dependent.id },
				data: { previousApplicationId: predecessor.id }
			});
			await authenticateAs((await createTestAdmin(prisma)).user.id);

			expect(await reviewConcessionApplication(predecessor.id, "Rejected", "Incorrect details")).toMatchObject({
				isSuccess: false,
				error: { field: "status" }
			});
			expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: predecessor.id } })).toEqual(
				predecessor
			);
		}
	);

	it("allows a rejected transferred renewal to be corrected even when its original submission predates the previous pass", async () => {
		const current = await createTestSemester(prisma, { startOffset: -150, term: "Even" });
		const prior = await createTestSemester(prisma, { startOffset: -500, endOffset: -200 });
		const original = await createTestApplication(prisma, { studentId, semesterId: prior.id, status: "Approved" });

		const transferred = await prisma.concessionApplication.update({
			where: { id: original.id },
			data: { createdAt: prior.startDate }
		});

		const predecessor = await createTestApplication(prisma, {
			studentId,
			status: "Issued",
			semesterId: current.id,
			issuedAt: new Date(current.startDate.getTime() + 10 * 86400000)
		});

		await prisma.concessionApplication.update({
			where: { id: predecessor.id },
			data: { createdAt: current.startDate }
		});

		const { user: admin } = await createTestAdmin(prisma);
		const booklet = await createTestBooklet(prisma);
		await authenticateAs(admin.id);

		expect(await assignBookletToConcession(transferred.id, booklet.id, 0)).toMatchObject({
			isSuccess: true,
			data: { semesterId: current.id, previousApplicationId: predecessor.id, applicationType: "Renewal" }
		});
		expect(await reviewConcessionApplication(transferred.id, "Rejected", "Voucher spoiled")).toMatchObject({
			isSuccess: true
		});

		await authenticateAs(studentId);

		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { correction: { id: transferred.id }, previousPass: { id: predecessor.id } }
		});
		expect(
			await submitConcessionResubmission(transferred.id, { ...details, expectedSemesterId: current.id })
		).toMatchObject({
			isSuccess: true,
			data: { id: transferred.id, status: "Pending", applicationType: "Renewal", createdAt: transferred.createdAt }
		});
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: transferred.id } })).toMatchObject({
			semesterId: current.id,
			previousApplicationId: predecessor.id,
			submissionCount: 2
		});

		await authenticateAs(admin.id);
		const correctedDate = new Date(current.startDate.getTime() + 5 * 86400000);

		expect(await updateConcessionIssueDate(predecessor.id, correctedDate)).toMatchObject({
			isSuccess: true,
			data: { issuedAt: correctedDate }
		});
	});

	it("allows a fresh renewal after a transferred pass supersedes an earlier rejection in its issuing semester", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-22T12:00:00+05:30"));

		const prior = await createTestSemester(prisma, { startOffset: -500, endOffset: -200 });
		const current = await createTestSemester(prisma, { startOffset: -150, endOffset: 100, term: "Even" });
		const original = await createTestApplication(prisma, { studentId, semesterId: prior.id, status: "Approved" });
		await prisma.concessionApplication.update({ where: { id: original.id }, data: { createdAt: prior.startDate } });

		const rejected = await createTestApplication(prisma, {
			studentId,
			status: "Rejected",
			semesterId: current.id,
			reviewedAt: current.startDate
		});

		await prisma.concessionApplication.update({ where: { id: rejected.id }, data: { createdAt: current.startDate } });
		const { user: admin } = await createTestAdmin(prisma);
		const booklet = await createTestBooklet(prisma);
		await authenticateAs(admin.id);

		expect(await assignBookletToConcession(original.id, booklet.id, 0)).toMatchObject({
			isSuccess: true,
			data: { semesterId: current.id, applicationType: "New" }
		});

		vi.setSystemTime(new Date("2027-02-01T12:00:00+05:30"));
		await authenticateAs(studentId);

		expect(await getConcessionApplicationState()).toMatchObject({
			isSuccess: true,
			data: { correction: null, previousPass: { id: original.id }, blocker: null }
		});
		expect(await submitConcessionApplication({ ...details, expectedSemesterId: current.id })).toMatchObject({
			isSuccess: true,
			data: { applicationType: "Renewal", previousApplication: { id: original.id } }
		});
	});

	it.each([1.5, 49.9, NaN, Infinity, "1", null])(
		"rejects malformed slip offset %s during issuance and reprinting",
		async (offset) => {
			const semester = await createTestSemester(prisma);
			const booklet = await createTestBooklet(prisma);
			const pending = await createTestApplication(prisma, { studentId, semesterId: semester.id, status: "Approved" });
			const { user: otherStudent } = await createTestStudent(prisma);

			const issued = await createTestApplication(prisma, {
				pageOffset: 0,
				status: "Issued",
				issuedAt: new Date(),
				semesterId: semester.id,
				studentId: otherStudent.id,
				concessionBookletId: booklet.id
			});

			await authenticateAs((await createTestAdmin(prisma)).user.id);
			for (const result of [
				await assignBookletToConcession(pending.id, booklet.id, offset as number),
				await reprintConcessionApplication(issued.id, booklet.id, offset as number)
			]) {
				expect(result).toMatchObject({ isSuccess: false, error: { type: "VALIDATION_ERROR", field: "pageOffset" } });
			}

			expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: pending.id } })).toEqual(pending);
			expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: issued.id } })).toEqual(issued);
			expect(await prisma.concessionBooklet.findUniqueOrThrow({ where: { id: booklet.id } })).toEqual(booklet);
		}
	);

	it("rejects impossible calendar dates and interprets date-only and local timestamp corrections in IST", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-22T12:00:00+05:30"));

		const semester = await createTestSemester(prisma, { startOffset: -150 });
		const application = await prisma.concessionApplication.create({
			data: {
				...details,
				studentId,
				status: "Issued",
				applicationType: "New",
				semesterId: semester.id,
				issuedAt: new Date("2026-09-02"),
				createdAt: new Date("2026-09-01")
			}
		});

		await authenticateAs((await createTestAdmin(prisma)).user.id);

		expect(await updateConcessionIssueDate(application.id, "2026-09-31")).toMatchObject({
			isSuccess: false,
			error: { field: "issueDate" }
		});
		expect(await prisma.concessionApplication.findUniqueOrThrow({ where: { id: application.id } })).toEqual(
			application
		);
		expect(await updateConcessionIssueDate(application.id, "2026-10-01")).toMatchObject({
			isSuccess: true,
			data: { issuedAt: new Date("2026-10-01T00:00:00+05:30") }
		});
		expect(await updateConcessionIssueDate(application.id, "2026-10-02T00:00:00")).toMatchObject({
			isSuccess: true,
			data: { issuedAt: new Date("2026-10-02T00:00:00+05:30") }
		});
	});
});
