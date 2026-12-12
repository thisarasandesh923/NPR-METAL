import type {
  OperationalApprovalStatus,
  OperationalCorrectionType,
  OperationalRecordCorrectionDto,
} from "../approvals/approvals.repository.js";

export type EmploymentStatus = "ACTIVE" | "INACTIVE" | "ON_LEAVE";

export interface WorkerDto {
  id: number;
  workerCode: string;
  fullName: string;
  phone: string | null;
  designation: string;
  joinedDate: string | null;
  employmentStatus: EmploymentStatus;
  notes: string | null;
  createdAt: string;
}

export interface WorkerAttendanceDto {
  id: number;
  workDate: string;
  workerId: number;
  workerCode: string;
  workerName: string;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  breakMinutes: number;
  hoursWorked: string;
  overtimeHours: string;
  remarks: string | null;
  enteredByUserId: string;
  enteredByName: string;
  approvalStatus: OperationalApprovalStatus;
  version: number;
  submittedAt: string | null;
  reviewedByOwnerId: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  updatedAt: string;
  isSuperseded?: boolean;
  correctionNumber?: string | null;
  correctionType?: OperationalCorrectionType | null;
  correctionReason?: string | null;
  replacementRecordId?: number | null;
}

export interface AttendanceInput {
  workDate: string;
  workerId: number;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  breakMinutes: number;
  overtimeHours: string | number;
  remarks?: string | null;
}

export interface CorrectApprovedAttendanceInput {
  correctionType: OperationalCorrectionType;
  reason: string;
  idempotencyKey: string;
  replacement?: AttendanceInput;
}

export interface CorrectApprovedAttendanceResult {
  correction: OperationalRecordCorrectionDto;
  originalAttendance: WorkerAttendanceDto;
  replacementAttendance: WorkerAttendanceDto | null;
  replayed: boolean;
}

export interface WorkerHistoryDto {
  worker: WorkerDto;
  compensationProfile: {
    payArrangement: string;
    baseRate: string | null;
    overtimeHourlyRate: string | null;
    effectiveFrom: string;
    notes: string | null;
  } | null;
  recentAttendance: WorkerAttendanceDto[];
  advances: Array<{
    id: number;
    advanceNumber: string;
    advanceDate: string;
    amount: string;
    effectiveAmount: string;
    reason: string;
    createdAt: string;
  }>;
  payrollEntries: Array<{
    id: number;
    payrollPeriodId: number;
    periodLabel: string;
    startDate: string;
    endDate: string;
    grossPay: string;
    advanceDeduction: string;
    netPayable: string;
    status: string;
  }>;
}

