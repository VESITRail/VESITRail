import {
	X,
	Eye,
	User,
	Home,
	Check,
	Filter,
	Search,
	Train,
	MapPin,
	XCircle,
	Loader2,
	FileText,
	RefreshCw,
	ArrowUpDown,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	AlertTriangle
} from "lucide-react";
import {
	AddressChangeRequestItem,
	reviewAddressChangeRequest,
	getAddressChangeRequestDetails
} from "@/actions/address-change-requests";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuTrigger,
	DropdownMenuCheckboxItem
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import posthog from "posthog-js";
import { format } from "date-fns";
import { Input } from "../ui/input";
import { toTitleCase } from "@/lib/utils";
import { Separator } from "../ui/separator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { AddressChangeStatusType } from "@/generated/zod";
import TableEmptyState from "@/components/ui/table-empty-state";
import { useCallback, useState, useMemo, useEffect } from "react";
import StudentNameLink from "@/components/admin/student-name-link";
import { Table, TableRow, TableBody, TableCell, TableHead, TableHeader } from "@/components/ui/table";
import { Select, SelectItem, SelectValue, SelectContent, SelectTrigger } from "@/components/ui/select";
import { ColumnDef, flexRender, useReactTable, VisibilityState, getCoreRowModel } from "@tanstack/react-table";
import { Dialog, DialogTitle, DialogFooter, DialogHeader, DialogContent, DialogTrigger } from "@/components/ui/dialog";

const PREDEFINED_REJECTION_REASONS = [
	{
		label: "Station Not Matching New Address",
		reason:
			"The new home station you selected is not the nearest suburban station to the new address you entered. Please select the correct station for your new address."
	},
	{
		label: "Station Not Matching Document Address",
		reason:
			"The new home station you selected is not the nearest suburban station to the address mentioned in your verification document. Please select the correct station or upload a document showing your new residence."
	},
	{
		label: "Address Differs From Document",
		reason:
			"The new address you entered does not match the address in your verification document. Please correct the address or upload a document that shows the same address."
	},
	{
		label: "Old Address in Document",
		reason:
			"Your verification document still shows your old address. Please upload a document that shows your new address, such as an electricity bill or rent agreement."
	},
	{
		label: "Address Proof Required",
		reason:
			"Address differs from Aadhaar. Please upload a single combined PDF containing both your Aadhaar card and an electricity bill or rent agreement. Do not upload only the electricity bill or rent agreement, as the Aadhaar card must be included in the same PDF."
	},
	{
		label: "Same Address and Station",
		reason:
			"The new address and station are the same as your current details. Please submit a request only if your address or home station has changed."
	},
	{
		label: "Incomplete Address",
		reason:
			"The new address you entered is incomplete. Please enter the full address including flat/house number, building, area, city and correct pincode."
	},
	{
		label: "Pincode Mismatch",
		reason:
			"The pincode you entered does not match your new address or your verification document. Please enter the correct pincode."
	},
	{
		label: "Both Sides of Aadhaar Required",
		reason: "Please upload both front and back sides of your Aadhaar card."
	},
	{
		label: "Incomplete Document",
		reason:
			"Your verification document is incomplete (cropped or missing pages). Please upload the complete document with all pages."
	},
	{
		label: "Name Mismatch",
		reason:
			"The name in the verification document does not match your profile name. Please upload a document in your own name or a document of your parent/guardian along with proof of relation."
	},
	{
		label: "Invalid Verification Document",
		reason:
			"The uploaded document is not a valid address proof. Please upload a valid document such as Aadhaar card, electricity bill or rent agreement."
	},
	{
		label: "Document Not Clear",
		reason:
			"Your verification document is blurry or unreadable. Please upload a clear, well-lit and legible copy of the document."
	},
	{
		label: "Password Protected Document",
		reason:
			"Your verification document is password protected and cannot be opened. Please remove the password and upload a password-free document."
	}
];

declare module "@tanstack/react-table" {
	interface ColumnMeta<TData, TValue> {
		displayName?: string;
	}
}

type SortOrder = "asc" | "desc";

const StatusBadge = ({ status }: { status: AddressChangeStatusType }) => {
	const variants = {
		Rejected: "bg-red-600 text-white",
		Pending: "bg-amber-600 text-white",
		Approved: "bg-green-600 text-white"
	};

	return <Badge className={`${variants[status]} font-medium`}>{status}</Badge>;
};

const AddressChangeRequestDetailsDialog = ({
	request,
	onRequestUpdate
}: {
	request: AddressChangeRequestItem;
	onRequestUpdate?: (updatedRequest: AddressChangeRequestItem) => void;
}) => {
	const [isOpen, setIsOpen] = useState(false);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [hasError, setHasError] = useState<boolean>(false);
	const [isApproving, setIsApproving] = useState<boolean>(false);
	const [isRejecting, setIsRejecting] = useState<boolean>(false);
	const [rejectionReason, setRejectionReason] = useState<string>("");
	const [showDocViewer, setShowDocViewer] = useState<boolean>(false);
	const [showRejectDialog, setShowRejectDialog] = useState<boolean>(false);
	const [selectedPredefinedReason, setSelectedPredefinedReason] = useState<string>("");
	const [requestDetails, setRequestDetails] = useState<AddressChangeRequestItem | null>(null);

	const loadRequestDetails = useCallback(async () => {
		if (!request.id) return;

		setIsLoading(true);
		setHasError(false);
		try {
			const result = await getAddressChangeRequestDetails(request.id);

			if (result.isSuccess) {
				setRequestDetails(result.data);
				setHasError(false);
			} else {
				setHasError(true);
				console.error("Failed to load request details:", result.error);
				toast.error("Failed to Load Details", {
					description: "Unable to load request details. Please try again."
				});
			}
		} catch (error) {
			console.error("Error loading request details:", error);
			setHasError(true);
			toast.error("Error Loading Details", {
				description: "An unexpected error occurred. Please try again."
			});
		} finally {
			setIsLoading(false);
		}
	}, [request.id]);

	const handleApprove = async () => {
		if (!requestDetails) return;

		setIsApproving(true);

		const approvePromise = async () => {
			const result = await reviewAddressChangeRequest(requestDetails.id, "Approved");

			if (result.isSuccess) {
				const updatedRequest = {
					...requestDetails,
					status: "Approved" as AddressChangeStatusType,
					reviewedAt: new Date()
				};

				posthog.capture("address_change_approved", {
					request_id: requestDetails.id,
					student_id: requestDetails.student.userId
				});

				setRequestDetails(updatedRequest);
				onRequestUpdate?.(updatedRequest);
				setShowDocViewer(false);
				setIsOpen(false);
				return updatedRequest;
			} else {
				throw new Error(
					result.error.type === "VALIDATION_ERROR"
						? result.error.message
						: "Unable to approve the request. Please try again."
				);
			}
		};

		toast.promise(approvePromise, {
			loading: "Approving request...",
			success: "Request Approved Successfully",
			error: (error) => error.message || "Failed to approve request",
			finally: () => {
				setIsApproving(false);
			}
		});
	};

	const handleReject = async () => {
		if (!requestDetails) return;

		const selectedReasonObj = PREDEFINED_REJECTION_REASONS.find((r) => r.label === selectedPredefinedReason);
		const finalReason = rejectionReason.trim() || selectedReasonObj?.reason || "";

		if (!finalReason) {
			toast.error("Reason required", {
				description: "Please provide a reason for rejecting this request."
			});
			return;
		}

		setIsRejecting(true);

		const rejectPromise = async () => {
			const result = await reviewAddressChangeRequest(requestDetails.id, "Rejected", finalReason);

			if (result.isSuccess) {
				const updatedRequest = {
					...requestDetails,
					status: "Rejected" as AddressChangeStatusType,
					reviewedAt: new Date(),
					rejectionReason: finalReason
				};

				posthog.capture("address_change_rejected", {
					request_id: requestDetails.id,
					rejection_reason: finalReason,
					student_id: requestDetails.student.userId
				});

				setRequestDetails(updatedRequest);
				onRequestUpdate?.(updatedRequest);
				setShowRejectDialog(false);
				setRejectionReason("");
				setSelectedPredefinedReason("");
				setShowDocViewer(false);
				setIsOpen(false);
				return updatedRequest;
			} else {
				throw new Error(
					result.error.type === "VALIDATION_ERROR"
						? result.error.message
						: "Unable to reject the request. Please try again."
				);
			}
		};

		toast.promise(rejectPromise, {
			loading: "Rejecting request...",
			success: "Request Rejected Successfully",
			error: (error) => error.message || "Failed to reject request",
			finally: () => {
				setIsRejecting(false);
			}
		});
	};

	useEffect(() => {
		if (isOpen) {
			// eslint-disable-next-line react-hooks/set-state-in-effect -- loadRequestDetails is async; it sets loading/error state before awaiting the fetch, which matches React's documented data-fetching effect pattern. Safe: no state is derived synchronously from props/state outside the fetch.
			loadRequestDetails();
		} else {
			setRequestDetails(null);
			setHasError(false);

			const timeout = setTimeout(() => {
				setShowDocViewer(false);
			}, 200);

			return () => clearTimeout(timeout);
		}
	}, [isOpen, loadRequestDetails]);

	return (
		<>
			<Dialog open={isOpen} onOpenChange={setIsOpen}>
				<DialogTrigger asChild>
					<Button size="sm">
						<Eye className="size-4" />
					</Button>
				</DialogTrigger>

				<DialogContent
					closeClassName="top-4 right-4 z-50"
					onFocusOutside={(e) => e.preventDefault()}
					onInteractOutside={(e) => e.preventDefault()}
					onPointerDownOutside={(e) => e.preventDefault()}
					className={`max-h-[90vh] transition-[max-width,width,height] duration-500 ease-in-out ${
						showDocViewer ? "sm:max-w-[95vw] w-[95vw] h-[90vh] overflow-hidden pt-12" : "sm:max-w-3xl overflow-y-auto"
					}`}
				>
					{isLoading ? (
						<div className="space-y-0">
							<div className="flex mt-4 items-center justify-between pb-6">
								<div className="flex items-center gap-3">
									<Skeleton className="size-10 rounded-lg" />
									<div className="space-y-2">
										<Skeleton className="h-5 w-48" />
										<Skeleton className="h-4 w-36" />
									</div>
								</div>
								<Skeleton className="h-6 w-20 rounded-full" />
							</div>

							<Separator />

							<div className="py-6">
								<Skeleton className="h-4 w-32 mb-4" />
								<div className="space-y-3">
									<div className="flex items-center gap-3">
										<Skeleton className="size-4" />
										<div className="space-y-1">
											<Skeleton className="h-4 w-40" />
											<Skeleton className="h-3 w-48" />
										</div>
									</div>
									<div className="flex items-center gap-3">
										<Skeleton className="size-4" />
										<div className="space-y-1">
											<Skeleton className="h-4 w-16" />
											<Skeleton className="h-3 w-32" />
										</div>
									</div>
								</div>
							</div>

							<Separator />

							<div className="grid grid-cols-1 lg:grid-cols-2 gap-8 py-6">
								<div className="space-y-6">
									<div>
										<Skeleton className="h-4 w-28 mb-4" />
										<div className="space-y-3">
											<div className="flex items-center gap-3">
												<Skeleton className="size-4" />
												<div className="space-y-1">
													<Skeleton className="h-4 w-24" />
													<Skeleton className="h-3 w-16" />
												</div>
											</div>
											<div className="flex items-start gap-3">
												<Skeleton className="size-4 mt-0.5" />
												<div className="flex-1 space-y-1">
													<Skeleton className="h-3 w-24" />
													<div className="p-3 bg-muted/50 rounded-md">
														<Skeleton className="h-4 w-full" />
														<Skeleton className="h-4 w-3/4 mt-1" />
													</div>
												</div>
											</div>
										</div>
									</div>
								</div>

								<div className="space-y-6">
									<div>
										<Skeleton className="h-4 w-32 mb-4" />
										<div className="space-y-3">
											<div className="flex items-center gap-3">
												<Skeleton className="size-4" />
												<div className="space-y-1">
													<Skeleton className="h-4 w-20" />
													<Skeleton className="h-3 w-14" />
												</div>
											</div>
											<div className="flex items-start gap-3">
												<Skeleton className="size-4 mt-0.5" />
												<div className="flex-1 space-y-1">
													<Skeleton className="h-3 w-20" />
													<div className="p-3 bg-muted/50 rounded-md">
														<Skeleton className="h-4 w-full" />
														<Skeleton className="h-4 w-2/3 mt-1" />
													</div>
												</div>
											</div>
										</div>
									</div>
								</div>
							</div>

							<Separator />

							<div className="space-y-4 py-6">
								<Skeleton className="h-4 w-36" />
								<div className="flex items-center gap-2 p-3 bg-muted/50 rounded-lg border">
									<Skeleton className="size-4" />
									<Skeleton className="h-4 flex-1" />
									<Skeleton className="h-8 w-16" />
								</div>
							</div>

							<Separator />

							<div className="space-y-6 py-6">
								<Skeleton className="h-4 w-32" />
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
									<div className="space-y-3">
										<div className="flex items-center justify-between">
											<Skeleton className="h-4 w-20" />
											<Skeleton className="h-4 w-8" />
										</div>
										<div className="flex items-center justify-between">
											<Skeleton className="h-4 w-24" />
											<Skeleton className="h-4 w-20" />
										</div>
									</div>
									<div className="space-y-3">
										<div className="flex items-center justify-between">
											<Skeleton className="h-4 w-20" />
											<Skeleton className="h-4 w-24" />
										</div>
										<div className="flex items-center justify-between">
											<Skeleton className="h-4 w-24" />
											<Skeleton className="h-4 w-20" />
										</div>
									</div>
								</div>
							</div>

							<Separator />

							<div className="flex justify-end gap-4 pt-6">
								<Skeleton className="h-10 w-38 rounded-md" />
								<Skeleton className="h-10 w-42 rounded-md" />
							</div>
						</div>
					) : hasError ? (
						<div className="flex flex-col items-center justify-center space-y-6 py-12">
							<div className="flex flex-col items-center space-y-4">
								<div className="p-4 rounded-full bg-destructive">
									<XCircle className="size-8 text-white" />
								</div>

								<div className="space-y-2 text-center">
									<h3 className="text-lg font-semibold text-foreground">Failed to Load Request Details</h3>

									<p className="text-sm text-muted-foreground max-w-md">
										We couldn&apos;t load the request information. This might be due to a connection issue or the data
										might be temporarily unavailable.
									</p>
								</div>

								<Button
									onClick={() => {
										setHasError(false);
										loadRequestDetails();
										setRequestDetails(null);
									}}
									className="mt-4"
								>
									<RefreshCw className="size-4 mr-2" />
									Try Again
								</Button>
							</div>
						</div>
					) : requestDetails ? (
						<div
							className={`flex h-full transition-[gap] duration-500 ease-in-out ${showDocViewer ? "gap-6" : "gap-0"}`}
						>
							<div
								className={`space-y-0 overflow-y-auto transition-[width] duration-500 ease-in-out pr-4 ${
									showDocViewer ? "w-[45%] shrink-0" : "w-full"
								}`}
								style={{ maxHeight: showDocViewer ? "calc(90vh - 4.5rem)" : undefined }}
							>
								<div className="flex mt-4 items-center justify-between pb-6">
									<div className="flex items-center gap-3">
										<div className="size-10 bg-primary/20 rounded-lg flex items-center justify-center">
											<MapPin className="size-5" />
										</div>
										<div>
											<h3 className="font-semibold text-lg">Address Change Request</h3>
											<p className="text-sm text-muted-foreground">
												{toTitleCase(
													[
														requestDetails.student.firstName,
														requestDetails.student.middleName,
														requestDetails.student.lastName
													]
														.filter(Boolean)
														.join(" ")
												)}
											</p>
										</div>
									</div>

									<StatusBadge status={requestDetails.status} />
								</div>

								<Separator />

								<div className="py-6">
									<h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide mb-4">
										Student Information
									</h4>
									<div className="space-y-3">
										<div className="flex items-center gap-3">
											<User className="size-4 text-muted-foreground" />
											<div>
												<StudentNameLink
													newTab
													className="block text-sm font-medium"
													studentId={requestDetails.student.userId}
												>
													{toTitleCase(
														[
															requestDetails.student.firstName,
															requestDetails.student.middleName,
															requestDetails.student.lastName
														]
															.filter(Boolean)
															.join(" ")
													)}
												</StudentNameLink>
												<p className="text-xs text-muted-foreground">{requestDetails.student.user.email}</p>
											</div>
										</div>
										<div className="flex items-center gap-3">
											<FileText className="size-4 text-muted-foreground" />
											<div>
												<p className="text-sm font-medium">{requestDetails.student.class.code}</p>
												<p className="text-xs text-muted-foreground">
													{requestDetails.student.class.year.name} - {requestDetails.student.class.branch.name}
												</p>
											</div>
										</div>
									</div>
								</div>

								<Separator />

								<div className="grid grid-cols-1 lg:grid-cols-2 gap-8 py-6">
									<div className="space-y-6">
										<div>
											<h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide mb-4">
												Current Details
											</h4>
											<div className="space-y-3">
												<div className="flex items-center gap-3">
													<Train className="size-4 text-muted-foreground" />
													<div>
														<p className="text-sm font-medium">{requestDetails.currentStation.name}</p>
														<p className="text-xs text-muted-foreground">{requestDetails.currentStation.code}</p>
													</div>
												</div>
												<div className="flex items-start gap-3">
													<Home className="size-4 text-muted-foreground mt-0.5" />
													<div className="flex-1">
														<p className="text-xs font-medium text-muted-foreground mb-1">Current Address</p>
														<div className="p-3 bg-muted/50 rounded-md">
															<p className="text-sm">{requestDetails.currentAddress.replaceAll(" | ", ", ")}</p>
														</div>
													</div>
												</div>
											</div>
										</div>
									</div>

									<div className="space-y-6">
										<div>
											<h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide mb-4">
												Requested Changes
											</h4>
											<div className="space-y-3">
												<div className="flex items-center gap-3">
													<Train className="size-4 text-muted-foreground" />
													<div>
														<p className="text-sm font-medium">{requestDetails.newStation.name}</p>
														<p className="text-xs text-muted-foreground">{requestDetails.newStation.code}</p>
													</div>
												</div>
												<div className="flex items-start gap-3">
													<Home className="size-4 text-muted-foreground mt-0.5" />
													<div className="flex-1">
														<p className="text-xs font-medium text-muted-foreground mb-1">New Address</p>
														<div className="p-3 bg-muted/50 rounded-md">
															<p className="text-sm">{requestDetails.newAddress.replaceAll(" | ", ", ")}</p>
														</div>
													</div>
												</div>
											</div>
										</div>
									</div>
								</div>

								<Separator />

								{requestDetails.verificationDocUrl && (
									<div className="space-y-4 py-6">
										<h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide">
											Verification Document
										</h4>
										<div className="flex items-center gap-2 p-3 bg-muted/50 rounded-lg border">
											<FileText className="size-4 text-muted-foreground" />
											<span className="text-sm font-medium flex-1">Student Verification Document</span>
											<Button
												size="sm"
												variant={showDocViewer ? "destructive" : "default"}
												onClick={() => setShowDocViewer(!showDocViewer)}
											>
												{showDocViewer ? (
													<>
														<X className="size-4 mr-1" />
														Close
													</>
												) : (
													<>
														<Eye className="size-4 mr-1" />
														View
													</>
												)}
											</Button>
										</div>
									</div>
								)}

								<Separator />

								<div className="space-y-6 py-6">
									<h4 className="font-medium text-sm text-muted-foreground uppercase tracking-wide">
										Application Status
									</h4>

									<div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
										<div className="space-y-3">
											<div className="flex items-center justify-between">
												<span className="text-sm font-medium text-muted-foreground">Submissions</span>
												<span className="text-sm text-foreground">{requestDetails.submissionCount}</span>
											</div>

											<div className="flex items-center justify-between">
												<span className="text-sm font-medium text-muted-foreground">Applied Date</span>
												<span className="text-sm text-foreground">
													{format(new Date(requestDetails.createdAt), "MMM dd, yyyy")}
												</span>
											</div>
										</div>

										<div className="space-y-3">
											{requestDetails.reviewedBy && (
												<div className="flex items-center justify-between">
													<span className="text-sm font-medium text-muted-foreground">
														{requestDetails.status === "Pending" ? "Previous Reviewer" : "Reviewed By"}
													</span>
													<span className="text-sm text-foreground">
														{toTitleCase(requestDetails.reviewedBy.user.name || "Admin")}
													</span>
												</div>
											)}

											{requestDetails.reviewedAt && (
												<div className="flex items-center justify-between">
													<span className="text-sm font-medium text-muted-foreground">
														{requestDetails.status === "Pending" ? "Previous Review Date" : "Reviewed Date"}
													</span>
													<span className="text-sm text-foreground">
														{format(new Date(requestDetails.reviewedAt), "MMM dd, yyyy")}
													</span>
												</div>
											)}
										</div>
									</div>

									{requestDetails.rejectionReason && (
										<div className="mt-6">
											<p className="text-sm font-medium text-muted-foreground mb-4">
												{requestDetails.status === "Pending" ? "Previous Rejection Reason" : "Rejection Reason"}
											</p>
											<div className="p-3 bg-destructive/10 border border-destructive/20 rounded-lg">
												<p className="text-sm text-destructive">{requestDetails.rejectionReason}</p>
											</div>
										</div>
									)}
								</div>

								{requestDetails.status === "Pending" && (
									<>
										<Separator />
										<div className="flex justify-end gap-4 pt-6">
											<Button
												variant="destructive"
												className="w-38 h-10"
												title="Reject Request"
												aria-label="Reject Request"
												disabled={isApproving || isRejecting}
												onClick={() => setShowRejectDialog(true)}
											>
												<XCircle className="size-4 mr-1" />
												Reject Request
											</Button>
											<Button
												title="Approve Request"
												onClick={handleApprove}
												aria-label="Approve Request"
												disabled={isApproving || isRejecting}
												className="w-42 h-10 p-0 bg-emerald-600 hover:bg-emerald-700 text-white"
											>
												<Check className="size-4 mr-1" />
												Approve Request
											</Button>
										</div>
									</>
								)}
							</div>

							<div
								style={{ maxHeight: "calc(90vh - 4.5rem)" }}
								className={`relative rounded-xl border bg-muted/30 overflow-hidden transition-[width,opacity] duration-500 ease-in-out ${
									showDocViewer ? "w-[55%] opacity-100" : "w-0 opacity-0 border-0"
								}`}
							>
								{showDocViewer && requestDetails.verificationDocUrl && (
									<div className="flex flex-col h-full animate-in fade-in duration-300">
										<div className="flex items-center justify-between px-4 py-3 border-b bg-background rounded-t-xl">
											<div className="flex items-center gap-2">
												<FileText className="size-4 text-muted-foreground" />
												<span className="text-sm font-semibold">Verification Document</span>
											</div>
										</div>

										<div className="flex-1 min-w-0">
											<iframe
												title="Verification Document"
												className="w-full h-full border-0"
												src={requestDetails.verificationDocUrl}
											/>
										</div>
									</div>
								)}
							</div>
						</div>
					) : null}
				</DialogContent>
			</Dialog>

			<Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
				<DialogContent className="sm:max-w-lg">
					<DialogHeader className="pb-4">
						<div className="flex items-center gap-3">
							<div className="flex items-center justify-center size-10 rounded-full bg-destructive shrink-0">
								<AlertTriangle className="size-5 text-white" />
							</div>

							<div>
								<DialogTitle className="text-lg font-semibold text-foreground">
									Reject Address Change Request
								</DialogTitle>
								<p className="text-sm text-muted-foreground mt-1">Please provide a reason for rejecting this request</p>
							</div>
						</div>
					</DialogHeader>

					<div className="space-y-4">
						<div className="space-y-2">
							<label className="text-sm font-medium text-foreground">Quick Select Reason</label>

							<Select
								disabled={isRejecting}
								value={selectedPredefinedReason}
								onValueChange={(value) => {
									setSelectedPredefinedReason(value);
									if (value) {
										setRejectionReason("");
									}
								}}
							>
								<SelectTrigger className="w-full mt-2 h-10! text-foreground! cursor-pointer">
									<SelectValue
										className="whitespace-normal wrap-break-word"
										placeholder="Select a predefined reason..."
									/>
								</SelectTrigger>

								<SelectContent className="w-full max-h-60 overflow-y-auto">
									{PREDEFINED_REJECTION_REASONS.map((reasonObj, index) => (
										<SelectItem key={index} value={reasonObj.label} className="whitespace-normal text-sm py-2 px-3">
											{reasonObj.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="relative">
							<div className="absolute inset-0 flex items-center">
								<span className="w-full border-t" />
							</div>
							<div className="relative flex justify-center text-xs uppercase">
								<span className="bg-background px-2 text-muted-foreground">Or write custom reason</span>
							</div>
						</div>

						<div className="space-y-2">
							<label className="text-sm font-medium text-foreground">Custom Rejection Reason</label>
							<Textarea
								disabled={isRejecting}
								value={rejectionReason}
								className="min-h-25 resize-none mt-2"
								placeholder="Enter a detailed reason for rejection..."
								onChange={(e) => {
									setRejectionReason(e.target.value);

									if (e.target.value) {
										setSelectedPredefinedReason("");
									}
								}}
							/>
						</div>

						{(rejectionReason || selectedPredefinedReason) && (
							<div className="p-4 rounded-lg bg-destructive/5 border border-destructive/20 wrap-break-word">
								<p className="text-sm font-medium text-destructive mb-1">Preview:</p>

								<p className="text-sm wrap-break-word">
									{rejectionReason ||
										PREDEFINED_REJECTION_REASONS.find((r) => r.label === selectedPredefinedReason)?.reason}
								</p>
							</div>
						)}
					</div>

					<DialogFooter className="gap-4 pt-4">
						<Button
							variant="outline"
							disabled={isRejecting}
							onClick={() => {
								setRejectionReason("");
								setShowRejectDialog(false);
								setSelectedPredefinedReason("");
							}}
						>
							Cancel
						</Button>
						<Button
							variant="destructive"
							onClick={handleReject}
							disabled={isRejecting || (!rejectionReason.trim() && !selectedPredefinedReason)}
						>
							{isRejecting ? (
								<div className="flex items-center gap-2">
									<Loader2 className="size-4 animate-spin" />
									Rejecting...
								</div>
							) : (
								"Reject Request"
							)}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
};

type AddressChangeRequestsTableProps = {
	isError: boolean;
	isLoading: boolean;
	totalCount: number;
	totalPages: number;
	currentPage: number;
	searchQuery: string;
	hasNextPage: boolean;
	hasPreviousPage: boolean;
	requests: AddressChangeRequestItem[];
	onPageChange: (page: number) => void;
	onSearchChange: (query: string) => void;
	onRequestUpdate?: (updatedRequest: AddressChangeRequestItem) => void;
	onFilterChange: (filters: { status?: AddressChangeStatusType | "all" }) => void;
};

const AddressChangeRequestsTable = ({
	isError,
	requests,
	isLoading,
	totalCount,
	totalPages,
	currentPage,
	hasNextPage,
	searchQuery,
	onPageChange,
	onFilterChange,
	onSearchChange,
	onRequestUpdate,
	hasPreviousPage
}: AddressChangeRequestsTableProps) => {
	"use no memo";
	const [sortConfig, setSortConfig] = useState<{
		key: keyof AddressChangeRequestItem | "studentName";
		direction: SortOrder;
	} | null>(null);

	const [selectedStatus, setSelectedStatus] = useState<string>("all");
	const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
	const [localSearchQuery, setLocalSearchQuery] = useState<string>(searchQuery);

	const handleSort = useCallback((key: keyof AddressChangeRequestItem | "studentName") => {
		setSortConfig((prevConfig) => ({
			key,
			direction: prevConfig?.key === key && prevConfig.direction === "asc" ? "desc" : "asc"
		}));
	}, []);

	const handleSearchSubmit = useCallback(() => {
		onSearchChange(localSearchQuery);
	}, [localSearchQuery, onSearchChange]);

	const handleSearchChange = useCallback(
		(value: string) => {
			setLocalSearchQuery(value);
			if (value === "") {
				onSearchChange("");
			}
		},
		[onSearchChange]
	);

	const handleStatusFilter = useCallback(
		(value: string) => {
			setSelectedStatus(value);
			onFilterChange({
				status: value as AddressChangeStatusType | "all"
			});
		},
		[onFilterChange]
	);

	const handleSearchKeyPress = useCallback(
		(e: React.KeyboardEvent) => {
			if (e.key === "Enter") {
				handleSearchSubmit();
			}
		},
		[handleSearchSubmit]
	);

	useEffect(() => {
		setLocalSearchQuery(searchQuery);
	}, [searchQuery]);

	const sortedRequests = useMemo(() => {
		if (!sortConfig) return requests;

		return [...requests].sort((a, b) => {
			let aValue: string | Date | number;
			let bValue: string | Date | number;

			if (sortConfig.key === "studentName") {
				aValue = [a.student.firstName, a.student.middleName, a.student.lastName].filter(Boolean).join(" ");
				bValue = [b.student.firstName, b.student.middleName, b.student.lastName].filter(Boolean).join(" ");
			} else if (sortConfig.key === "status") {
				const getStatusRank = (status: AddressChangeStatusType): number => {
					switch (status) {
						case "Pending":
							return 1;
						case "Approved":
							return 2;
						case "Rejected":
							return 3;
						default:
							return 4;
					}
				};
				aValue = getStatusRank(a.status);
				bValue = getStatusRank(b.status);
			} else {
				aValue = a[sortConfig.key] as string | Date;
				bValue = b[sortConfig.key] as string | Date;
			}

			if (aValue < bValue) {
				return sortConfig.direction === "asc" ? -1 : 1;
			}
			if (aValue > bValue) {
				return sortConfig.direction === "asc" ? 1 : -1;
			}
			return 0;
		});
	}, [requests, sortConfig]);

	const columns: ColumnDef<AddressChangeRequestItem>[] = useMemo(
		() => [
			{
				size: 80,
				id: "serialNo",
				meta: { displayName: "Sr. No." },
				header: () => <div className="text-center">Sr. No.</div>,
				cell: ({ row, table }) => {
					const pageSize = 10;
					const sortedRows = table.getRowModel().rows;
					const indexInSorted = sortedRows.findIndex((r) => r.id === row.id);
					const serialNo = (currentPage - 1) * pageSize + indexInSorted + 1;
					return <div className="font-medium text-foreground text-center">{serialNo}</div>;
				}
			},
			{
				size: 200,
				id: "studentName",
				meta: { displayName: "Name" },
				header: () => <div className="text-center">Name</div>,
				accessorKey: "studentName",
				cell: ({ row }) => {
					const request = row.original;
					const fullName = [request.student.firstName, request.student.middleName, request.student.lastName]
						.filter(Boolean)
						.join(" ");

					return (
						<div className="space-y-1 text-center">
							<StudentNameLink
								title={fullName}
								studentId={request.student.userId}
								className="block font-medium text-foreground"
							>
								{toTitleCase(fullName.length > 25 ? `${fullName.slice(0, 25)}...` : fullName)}
							</StudentNameLink>
							<p title={request.student.mobileNumber || "N/A"} className="text-xs text-muted-foreground">
								{request.student.mobileNumber || "N/A"}
							</p>
						</div>
					);
				}
			},
			{
				size: 150,
				id: "class",
				meta: { displayName: "Academic Info" },
				header: () => <div className="text-center">Academic Info</div>,
				accessorKey: "class",
				cell: ({ row }) => {
					const request = row.original;
					return (
						<div className="space-y-1 text-center">
							<p className="font-medium text-foreground text-sm">{request.student.class.code}</p>
							<p className="text-xs text-muted-foreground">
								{request.student.class.year.name} • {request.student.class.branch.code}
							</p>
						</div>
					);
				}
			},
			{
				id: "stations",
				meta: { displayName: "Station Change" },
				accessorKey: "stations",
				header: () => <div className="text-center">Station Change</div>,
				cell: ({ row }) => {
					const request = row.original;
					return (
						<div className="space-y-1 text-center">
							<div className="flex items-center justify-center gap-2">
								<span className="text-xs text-muted-foreground font-medium">From:</span>
								<span className="text-sm text-muted-foreground font-medium">{request.currentStation.name}</span>
							</div>
							<div className="flex items-center justify-center gap-2">
								<span className="text-xs text-muted-foreground font-medium">To:</span>
								<span className="text-sm font-medium">{request.newStation.name}</span>
							</div>
						</div>
					);
				}
			},
			{
				id: "status",
				meta: { displayName: "Status" },
				accessorKey: "status",
				header: () => (
					<div className="flex justify-center">
						<Button
							variant="ghost"
							onClick={() => handleSort("status")}
							className="h-8 px-2 data-[state=open]:bg-accent"
						>
							Status
							<ArrowUpDown className="ml-2 size-4" />
						</Button>
					</div>
				),
				cell: ({ row }) => (
					<div className="flex justify-center">
						<StatusBadge status={row.original.status} />
					</div>
				)
			},
			{
				id: "createdAt",
				meta: { displayName: "Submitted" },
				accessorKey: "createdAt",
				header: () => (
					<div className="flex justify-center">
						<Button
							variant="ghost"
							onClick={() => handleSort("createdAt")}
							className="h-8 px-2 data-[state=open]:bg-accent"
						>
							Submitted
							<ArrowUpDown className="ml-2 size-4" />
						</Button>
					</div>
				),
				cell: ({ row }) => (
					<div className="text-sm text-center">{format(new Date(row.original.createdAt), "MMM dd, yyyy")}</div>
				)
			},
			{
				id: "actions",
				meta: { displayName: "Actions" },
				header: () => <div className="text-center">Actions</div>,
				cell: ({ row }) => (
					<div className="flex justify-center">
						<AddressChangeRequestDetailsDialog request={row.original} onRequestUpdate={onRequestUpdate} />
					</div>
				)
			}
		],
		[handleSort, onRequestUpdate, currentPage]
	);

	const table = useReactTable({
		columns,
		data: sortedRequests,
		getCoreRowModel: getCoreRowModel(),
		onColumnVisibilityChange: setColumnVisibility,
		state: {
			columnVisibility
		}
	});

	const renderTableContent = () => {
		if (isLoading) {
			return (
				<>
					{Array.from({ length: 10 }).map((_, index) => (
						<TableRow key={index}>
							<TableCell className="text-center">
								<Skeleton className="h-4 w-8 mx-auto" />
							</TableCell>
							<TableCell className="text-center">
								<div className="space-y-1">
									<Skeleton className="h-4 w-32 mx-auto" />
									<Skeleton className="h-3 w-20 mx-auto" />
								</div>
							</TableCell>
							<TableCell className="text-center">
								<div className="space-y-2">
									<Skeleton className="h-4 w-16 mx-auto" />
									<Skeleton className="h-3 w-24 mx-auto" />
								</div>
							</TableCell>
							<TableCell className="text-center">
								<div className="space-y-2">
									<Skeleton className="h-4 w-28 mx-auto" />
									<Skeleton className="h-4 w-28 mx-auto" />
								</div>
							</TableCell>
							<TableCell className="text-center">
								<Skeleton className="h-6 w-20 rounded-full mx-auto" />
							</TableCell>
							<TableCell className="text-center">
								<Skeleton className="h-4 w-20 mx-auto" />
							</TableCell>
							<TableCell className="text-center">
								<Skeleton className="h-8 w-8 mx-auto" />
							</TableCell>
						</TableRow>
					))}
				</>
			);
		}

		return table.getRowModel().rows.map((row) => (
			<TableRow
				key={row.id}
				className="hover:bg-muted/50 border-border/50"
				data-state={row.getIsSelected() && "selected"}
			>
				{row.getVisibleCells().map((cell) => (
					<TableCell key={cell.id} className="p-4 text-center">
						{flexRender(cell.column.columnDef.cell, cell.getContext())}
					</TableCell>
				))}
			</TableRow>
		));
	};

	return (
		<div className="w-full h-full flex flex-col space-y-4 min-h-0 overflow-hidden">
			<div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between shrink-0">
				<div className="flex-1 md:max-w-sm">
					{isLoading ? (
						<Skeleton className="h-10 w-full" />
					) : (
						<div className="relative">
							<Search className="absolute left-3 top-1/2 transform -translate-y-1/2 size-4 text-muted-foreground" />
							<Input
								value={localSearchQuery}
								className="pl-10 pr-20 h-10"
								placeholder="Search requests..."
								onKeyPress={handleSearchKeyPress}
								onChange={(e) => handleSearchChange(e.target.value)}
							/>
							<Button
								size="sm"
								onClick={handleSearchSubmit}
								className="absolute right-2 top-1/2 transform -translate-y-1/2 h-7 px-2"
							>
								<Search className="size-3" />
							</Button>
						</div>
					)}
				</div>

				<div className="flex gap-3 shrink-0">
					{isLoading ? (
						<>
							<Skeleton className="h-10 w-36" />
							<Skeleton className="h-10 w-28" />
						</>
					) : (
						<>
							<Select value={selectedStatus} onValueChange={handleStatusFilter}>
								<SelectTrigger className="w-36 h-10! text-foreground! cursor-pointer">
									<Filter className="mr-2 size-4 text-foreground" />
									<SelectValue placeholder="Status" />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="all">All Status</SelectItem>
									<SelectItem value="Pending">Pending</SelectItem>
									<SelectItem value="Approved">Approved</SelectItem>
									<SelectItem value="Rejected">Rejected</SelectItem>
								</SelectContent>
							</Select>

							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant="outline" size="sm" className="w-28 h-10">
										Columns
										<ChevronDown className="ml-2 size-4" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" className="w-40">
									{table
										.getAllColumns()
										.filter((column) => column.getCanHide())
										.map((column) => {
											return (
												<DropdownMenuCheckboxItem
													key={column.id}
													className="capitalize"
													checked={column.getIsVisible()}
													onCheckedChange={(value) => column.toggleVisibility(!!value)}
												>
													{column.columnDef.meta?.displayName || column.id}
												</DropdownMenuCheckboxItem>
											);
										})}
								</DropdownMenuContent>
							</DropdownMenu>
						</>
					)}
				</div>
			</div>

			<div className="flex-1 min-h-0 rounded-lg border bg-card overflow-hidden flex flex-col">
				{isLoading || (!isError && sortedRequests.length > 0) ? (
					<div className="overflow-auto flex-1 min-h-0">
						<Table>
							<TableHeader className="sticky top-0 bg-card z-10">
								{table.getHeaderGroups().map((headerGroup) => (
									<TableRow key={headerGroup.id} className="hover:bg-transparent border-border/50">
										{headerGroup.headers.map((header) => (
											<TableHead key={header.id} className="h-12 text-center px-4">
												{header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
											</TableHead>
										))}
									</TableRow>
								))}
							</TableHeader>
							<TableBody>{renderTableContent()}</TableBody>
						</Table>
					</div>
				) : (
					<div className="flex-1 min-h-0 flex flex-col">
						<Table>
							<TableHeader className="bg-card">
								{table.getHeaderGroups().map((headerGroup) => (
									<TableRow key={headerGroup.id} className="hover:bg-transparent border-border/50">
										{headerGroup.headers.map((header) => (
											<TableHead key={header.id} className="h-12 text-center px-4">
												{header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
											</TableHead>
										))}
									</TableRow>
								))}
							</TableHeader>
						</Table>

						{isError ? (
							<div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
								<div className="flex flex-col items-center space-y-4">
									<div className="p-4 rounded-full bg-destructive/10 text-destructive">
										<XCircle className="size-8" />
									</div>

									<div className="space-y-2 text-center">
										<h3 className="text-lg font-semibold text-foreground">Failed to load address change requests</h3>
										<p className="text-sm text-muted-foreground max-w-md">
											We couldn&apos;t load the request data. Please check your connection or try again.
										</p>
									</div>
								</div>
							</div>
						) : (
							<TableEmptyState
								icon={MapPin}
								title="No address change requests found"
								description="No address change requests match your current search and filter criteria."
							/>
						)}
					</div>
				)}
			</div>

			<div className="shrink-0 flex flex-col gap-4 sm:flex-row items-center sm:justify-between">
				<div className="text-sm text-muted-foreground order-2 sm:order-1">
					{isLoading ? (
						<Skeleton className="h-5 w-52" />
					) : totalCount > 0 ? (
						<>
							Showing {(currentPage - 1) * 10 + 1} to {Math.min(currentPage * 10, totalCount)} of {totalCount}{" "}
							request(s)
						</>
					) : (
						"Showing 0 of 0 requests"
					)}
				</div>

				<div className="flex items-center justify-center gap-3 order-1 sm:order-2">
					{isLoading ? (
						<>
							<Skeleton className="size-8" />
							<Skeleton className="h-6 w-20" />
							<Skeleton className="size-8" />
						</>
					) : (
						<>
							<Button
								size="sm"
								variant="outline"
								className="size-8 p-0"
								disabled={!hasPreviousPage}
								onClick={() => onPageChange(currentPage - 1)}
							>
								<ChevronLeft className="size-4" />
							</Button>

							<div className="flex items-center gap-2 px-3">
								<span className="text-sm font-medium text-foreground">{totalPages === 0 ? 0 : currentPage}</span>
								<span className="text-sm text-muted-foreground">of</span>
								<span className="text-sm font-medium text-foreground">{totalPages}</span>
							</div>

							<Button
								size="sm"
								variant="outline"
								className="size-8 p-0"
								disabled={!hasNextPage}
								onClick={() => onPageChange(currentPage + 1)}
							>
								<ChevronRight className="size-4" />
							</Button>
						</>
					)}
				</div>
			</div>
		</div>
	);
};

export default AddressChangeRequestsTable;
