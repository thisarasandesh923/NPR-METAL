import type {
  OperationalApprovalStatus,
  OperationalCorrectionType,
  OperationalRecordCorrectionDto,
} from "../approvals/approvals.repository.js";

export interface ProductionLogDto {
  id: number;
  productionDate: string;
  materialId: number;
  materialCode: string;
  materialName: string;
  machineId: number | null;
  machineName: string | null;
  operatorWorkerId: number | null;
  operatorWorkerName: string | null;
  shiftLabel: string | null;
  quantityProduced: string;
  unit: string;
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

export interface ProductionLogInput {
  productionDate: string;
  materialId: number;
  machineId?: number | null;
  operatorWorkerId?: number | null;
  shiftLabel?: string | null;
  quantityProduced: string | number;
  remarks?: string | null;
}

export interface CorrectApprovedProductionLogInput {
  correctionType: OperationalCorrectionType;
  reason: string;
  idempotencyKey: string;
  replacement?: ProductionLogInput;
}

export interface CorrectApprovedProductionLogResult {
  correction: OperationalRecordCorrectionDto;
  originalProductionLog: ProductionLogDto;
  replacementProductionLog: ProductionLogDto | null;
  replayed: boolean;
}

