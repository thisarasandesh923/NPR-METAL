export type Language = "en" | "si";

export interface Translations {
  // App & Branding
  appName: string;
  appCrusherTagline: string;
  appTitle: string;
  workspace: string;
  locationKurunegala: string;
  locationSeenimodara: string;
  businessProprietor: string;
  roleOwner: string;
  roleCashier: string;
  languageToggle: string;
  signedInAs: string;

  // Common Actions & States
  loading: string;
  saving: string;
  submitting: string;
  save: string;
  cancel: string;
  submit: string;
  print: string;
  edit: string;
  delete: string;
  search: string;
  filter: string;
  all: string;
  actions: string;
  status: string;
  date: string;
  notes: string;
  remarks: string;
  logout: string;
  loggingOut: string;
  close: string;
  confirm: string;
  back: string;
  yes: string;
  no: string;

  // Statuses
  statusPaid: string;
  statusPartiallyPaid: string;
  statusUnpaid: string;
  statusCancelled: string;
  statusDraft: string;
  statusSubmitted: string;
  statusApproved: string;
  statusReturned: string;

  // Navigation
  navCashierDashboard: string;
  navNewInvoice: string;
  navInvoiceHistory: string;
  navOutstandingCollections: string;
  navCustomers: string;
  navDailyOperations: string;
  navOwnerDashboard: string;
  navApprovals: string;
  navPriceManagement: string;
  navWorkersMachines: string;
  navPayroll: string;
  workspaceLabel: string;

  // Cashier Dashboard
  welcomeCashier: string;
  cashierDashboardTitle: string;
  quickActions: string;
  createNewInvoice: string;
  invoiceHistoryAndPayments: string;
  recentIssuedInvoices: string;
  recentInvoicesSubtitle: string;
  viewFullHistory: string;
  noInvoicesYet: string;
  noInvoicesYetSubtitle: string;
  invoiceNo: string;
  customer: string;
  issuedAt: string;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
  viewInvoice: string;

  // New Invoice Page
  salesInvoice: string;
  newSalesInvoiceTitle: string;
  newSalesInvoiceSubtitle: string;
  stepCustomer: string;
  stepCustomerSubtitle: string;
  searchCustomerPlaceholder: string;
  customerName: string;
  customerPhone: string;
  deliveryLocation: string;
  selectedCustomerBadge: string;
  changeCustomer: string;
  newCustomerNotice: string;
  sellingPriceCategory: string;
  sellingPriceCategorySubtitle: string;
  vehicleCategoryTractor: string;
  vehicleCategoryTipper: string;
  vehicleCategoryMixed: string;
  unconfiguredPriceAlert: string;
  stepMaterials: string;
  stepMaterialsSubtitle: string;
  serverLockedPrices: string;
  materialCol: string;
  vehicleCol: string;
  quantityCol: string;
  unitPriceCol: string;
  loadUnitLabel: string;
  lineTotalCol: string;
  removeCol: string;
  selectMaterialPlaceholder: string;
  addLineItem: string;
  stepTransport: string;
  stepTransportSubtitle: string;
  withTransport: string;
  withTransportSubtitle: string;
  withoutTransport: string;
  withoutTransportSubtitle: string;
  transportFeeLkr: string;
  stepPayment: string;
  stepPaymentSubtitle: string;
  stepRemarks: string;
  stepRemarksSubtitle: string;
  invoiceRemarksLabel: string;
  invoiceRemarksPlaceholder: string;
  initialCashReceived: string;
  creditInvoiceShortcut: string;
  fullPaymentShortcut: string;
  summaryTitle: string;
  summarySubtitle: string;
  subtotalPreview: string;
  transportFee: string;
  initialPaid: string;
  saveAndIssueInvoice: string;
  invoiceSavedSuccess: string;
  invoiceSavedSuccessSubtitle: string;
  printA5Receipt: string;
  createAnotherInvoice: string;
  returnToDashboard: string;

  // Invoice History Page
  invoiceHistoryTitle: string;
  invoiceHistorySubtitle: string;
  searchInvoicesPlaceholder: string;
  filterAll: string;
  filterPaid: string;
  filterPartiallyPaid: string;
  filterUnpaid: string;
  filterCancelled: string;

  // Invoice Detail Page
  invoiceDetailTitle: string;
  backToInvoiceHistory: string;
  invoiceDetailsCard: string;
  customerInfoCard: string;
  purchasedItemsCard: string;
  paymentLedgerCard: string;
  recordPaymentBtn: string;
  printA5Btn: string;
  printThermalBtn: string;
  createAnotherBtn: string;
  issuedByLabel: string;
  totalLkr: string;
  paidLkr: string;
  balanceLkr: string;
  noPaymentsYet: string;
  receiptNoCol: string;
  paymentAmountCol: string;
  collectedByCol: string;
  paymentDateCol: string;

  // Record Payment Modal
  recordCashPaymentTitle: string;
  recordPaymentSubtitle: string;
  paymentAmountLkr: string;
  receiptNumberOptional: string;
  payFullBalanceBtn: string;
  confirmPaymentBtn: string;
  paymentRecordedSuccess: string;
  balancePaidInFull: string;

  // Daily Operations Page
  dailyOpsTitle: string;
  dailyOpsSubtitle: string;
  tabAttendance: string;
  tabMachineHours: string;
  tabProduction: string;
  filterDateFrom: string;
  filterDateTo: string;
  filterStatus: string;
  workerCol: string;
  workDateCol: string;
  startTimeCol: string;
  endTimeCol: string;
  crossesMidnightCol: string;
  breakMinsCol: string;
  hoursWorkedCol: string;
  overtimeHoursCol: string;
  machineCol: string;
  operatorCol: string;
  downtimeMinsCol: string;
  downtimeReasonCol: string;
  producedMaterialCol: string;
  volumeM3Col: string;
  shiftCol: string;
  saveDraftBtn: string;
  submitForApprovalBtn: string;
  cancelDraftBtn: string;
  viewHistoryBtn: string;
  addNewRowBtn: string;
  noOperationsRecords: string;
  returnReasonLabel: string;

  // Stage 06A: Payment Receipts & Customer Statements
  viewPrintReceiptBtn: string;
  paymentReceiptTitle: string;
  printReceiptBtn: string;
  accountStatementBtn: string;
  customerStatementTitle: string;
  printStatementBtn: string;

  // Stage 07B.2: Multi-Invoice Collections, Payment Intents & Combined Receipts
  collectCustomerPaymentBtn: string;
  manualAllocationLabel: string;
  fifoAllocationLabel: string;
  paymentAmountLabel: string;
  cashTenderedLabel: string;
  changeReturnedLabel: string;
  totalAllocatedLabel: string;
  remainingUnallocatedLabel: string;
  reviewPaymentBtn: string;
  confirmAndSubmitPaymentBtn: string;
  pendingPaymentRecoveryTitle: string;
  checkPaymentStatusBtn: string;
  requiresOwnerReviewBadge: string;
  combinedCollectionReceiptTitle: string;
  stalePreviewWarning: string;
  unresolvedPaymentNotice: string;
  cancellationReasonLabel: string;
  cancelDraftIntentBtn: string;
  ownerCancelReadyBtn: string;
  supersedeReconfirmBtn: string;
  pendingInvoiceRecoveryTitle: string;
  unresolvedInvoiceNotice: string;
  recentCommittedInvoicesTitle: string;
  checkInvoiceStatusBtn: string;
  resumeDraftInvoiceBtn: string;
  viewPrintInvoiceBtn: string;
  noUnresolvedInvoices: string;
  expiredDraftNotice: string;
  readyInvoiceConfirmTitle: string;
  confirmAndIssueInvoiceBtn: string;
  cashNotCollectedOption: string;
  cashReturnedToCustomerOption: string;
  statusDraftLabel: string;
  statusReadyLabel: string;
  statusCheckingLabel: string;
  statusCommittedLabel: string;
  statusCancelledLabel: string;
  // Stage 08: Expense Management
  expenseManagementTitle: string;
  expCatSalaryPayments: string;
  expCatSalaryAdvances: string;
  expCatFuel: string;
  expCatDriverTips: string;
  expCatElectricity: string;
  expCatWater: string;
  expCatTea: string;
  expCatLunch: string;
  expCatOther: string;
  expenseSearchPlaceholder: string;
  allCategoriesOption: string;
  filterDateFromLabel: string;
  filterDateToLabel: string;
  clearFiltersBtn: string;
  expenseTotalLabel: string;
  expenseCountLabel: string;
  noExpensesFound: string;
  salaryGuidanceBanner: string;
  goToSalaryPaymentsBtn: string;
  goToSalaryAdvancesBtn: string;
  otherDescriptionHint: string;
  recordingExpenseBtn: string;
  // Stage 09: Owner-Controlled Financial Corrections
  cancelInvoiceBtn: string;
  cancelInvoiceTitle: string;
  createReplacementInvoiceBtn: string;
  replacementForInvoiceBanner: string;
  replacedFromLabel: string;
  replacedByLabel: string;
  refundLiabilityBanner: string;
  creditNotesSectionTitle: string;
  adjustPaymentBtn: string;
  paymentAdjustmentTitle: string;
  entryReversalOption: string;
  cashRefundOption: string;
  correctionPreviewTitle: string;
  originalReferenceLabel: string;
  originalAmountLabel: string;
  correctionTypeLabel: string;
  proposedAdjustmentLabel: string;
  resultingBalanceLabel: string;
  correctionReasonLabel: string;
  correctExpenseBtn: string;
  expenseCorrectionTitle: string;
  expenseReversalOption: string;
  expenseCashRecoveryOption: string;
  recordReplacementExpenseToggle: string;
  expenseHistoryBtn: string;
  expenseCorrectionHistoryTitle: string;
  adjustAdvanceBtn: string;
  voidAdvanceBtn: string;
  advanceCorrectionTitle: string;
  advanceHistoryBtn: string;
  advanceCorrectionHistoryTitle: string;
  settledInPayrollBadge: string;
  effectiveAmountLabel: string;
  voidedBadge: string;
  // Stage 10: Operational Corrections & Employee/Machine History
  correctApprovedRecordBtn: string;
  operationalCorrectionTitle: string;
  voidRecordOption: string;
  replaceRecordOption: string;
  supersededBadge: string;
  workerHistoryTitle: string;
  editWorkerTitle: string;
  machineActivityTitle: string;
  editMachineTitle: string;
  searchDirectoryPlaceholder: string;
  // Stage 11: Owner Cashier Administration
  cashierAdminTitle: string;
  cashierAdminSubtitle: string;
  createCashierBtn: string;
  editCashierBtn: string;
  resetPasswordBtn: string;
  deactivateCashierBtn: string;
  reactivateCashierBtn: string;
  accountHistoryBtn: string;
  // Stage 14C: PWA Installability
  installAppBtn: string;
  installAppTitle: string;
  installAppSubtitle: string;
  installAppPromptBtn: string;
  installAppCloseBtn: string;
  installAppChromeEdge: string;
  installAppAndroid: string;
  installAppIos: string;
  // Stage 17C: Business Dates, Non-Cash Bank Verification & Custody
  dateModeToday: string;
  dateModePreviousDate: string;
  actualSaleDateLabel: string;
  actualPaymentDateLabel: string;
  actualBusinessDateLabel: string;
  expenseOccurrenceDateLabel: string;
  expenseActualPaidDateLabel: string;
  expensePaidFromCustodyLabel: string;
  custodyCashierDrawer: string;
  custodyOwnerSafe: string;
  businessDateSystemTimestampHint: string;
  cashierSevenDayLimitHint: string;
  ownerHistoricalDateHint: string;
  lateEntryReasonLabel: string;
  selectLateEntryReason: string;
  lateReasonPowerCut: string;
  lateReasonInternetDown: string;
  lateReasonMobileFieldIssue: string;
  lateReasonBankSlipLate: string;
  lateReasonDelayedManual: string;
  lateReasonForgotSameDay: string;
  lateReasonSystemMaintenance: string;
  lateReasonOther: string;
  lateEntryExplanationRequired: string;
  lateEntryExplanationOptional: string;
  lateEntryOtherPlaceholder: string;
  lateEntryNotePlaceholder: string;
  paymentMethodLabel: string;
  paymentMethodCash: string;
  paymentMethodBankDeposit: string;
  paymentMethodBankTransfer: string;
  externalReferenceLabel: string;
  externalReferencePlaceholder: string;
  externalReferenceRequiredHint: string;
  pendingBankVerificationBadge: string;
  pendingBankVerificationNotice: string;
  pendingBankSubmittedTitle: string;
  pendingBankSubmittedBody: string;
  cashCustodyLabel: string;
  custodyActorSelf: string;
  custodyPendingOwnerVerification: string;
  custodyUnknownHistorical: string;
  custodyDesignatedUser: string;
  historicalCashCustodyHint: string;
  staleAllocationNotice: string;
  // Stage 17D: Owner Bank Verifications & Historical Recovery Centre
  navBankVerifications: string;
  navHistoricalRecovery: string;
  navCashAccountability: string;
  ownerBankQueueEyebrow: string;
  ownerBankQueueTitle: string;
  ownerBankQueueSubtitle: string;
  refreshQueueBtn: string;
  loadingPendingBankQueue: string;
  emptyPendingBankQueueTitle: string;
  emptyPendingBankQueueSubtitle: string;
  customerLabel: string;
  submittedByCashierLabel: string;
  recordedTimestampLabel: string;
  allocatedInvoicesLabel: string;
  verifyAndCommitBtn: string;
  rejectBankPaymentBtn: string;
  processingLabel: string;
  bankVerifySuccessNotice: string;
  bankRejectSuccessNotice: string;
  bankStaleAllocationNotice: string;
  bankRejectReasonMinError: string;
  bankRejectReasonLabel: string;
  bankRejectReasonPlaceholder: string;
  cancelBtn: string;
  confirmRejectBtn: string;
  historicalRecoveryEyebrow: string;
  historicalRecoveryTitle: string;
  historicalRecoverySubtitle: string;
  historicalImmutabilityNotice: string;
  historicalEntityTypeFilter: string;
  allEntityTypesOption: string;
  historicalSearchLabel: string;
  historicalSearchPlaceholder: string;
  onlyUnverifiedFilter: string;
  selectCol: string;
  recordCol: string;
  recordedVsEffectiveCol: string;
  methodAndCustodyCol: string;
  remarksEvidenceCol: string;
  amountCol: string;
  provenanceCol: string;
  loadingHistoricalRecords: string;
  noHistoricalRecordsFound: string;
  systemRecordedLabel: string;
  inferredDateLabel: string;
  effectiveDateLabel: string;
  viewRevisionHistoryBtn: string;
  stagedAttributionBatchTitle: string;
  clearStagedBtn: string;
  attributionStatusLabel: string;
  historicalReasonCodeLabel: string;
  ownerReviewNoteLabel: string;
  ownerReviewNotePlaceholder: string;
  previewReconciliationTitle: string;
  previewReconcileBtn: string;
  confirmCommitAttributionBtn: string;
  historicalSelectOneError: string;
  historicalReviewNoteMinError: string;
  historicalCommitSuccessPrefix: string;
  historicalItemsLabel: string;
  noAttributionRevisionsYet: string;
}

export const translations: Record<Language, Translations> = {
  en: {
    // App & Branding
    appName: "NPR METAL",
    appCrusherTagline: "Crusher & Workshop",
    appTitle: "NPR Metal Crusher — Billing & Management System",
    workspace: "Workspace",
    locationKurunegala: "Seenimodara, Sri Lanka",
    locationSeenimodara: "Seenimodara, Sri Lanka",
    businessProprietor: "Proprietor: Nalaka Ranasinghe",
    roleOwner: "Owner",
    roleCashier: "Cashier",
    languageToggle: "සිංහල",
    signedInAs: "Signed in as",

    // Common Actions & States
    loading: "Loading...",
    saving: "Saving...",
    submitting: "Submitting...",
    save: "Save",
    cancel: "Cancel",
    submit: "Submit",
    print: "Print",
    edit: "Edit",
    delete: "Delete",
    search: "Search",
    filter: "Filter",
    all: "All",
    actions: "Actions",
    status: "Status",
    date: "Date",
    notes: "Notes",
    remarks: "Remarks",
    logout: "Logout",
    loggingOut: "Signing out...",
    close: "Close",
    confirm: "Confirm",
    back: "Back",
    yes: "Yes",
    no: "No",

    // Statuses
    statusPaid: "PAID",
    statusPartiallyPaid: "PARTIALLY PAID",
    statusUnpaid: "UNPAID",
    statusCancelled: "CANCELLED",
    statusDraft: "DRAFT",
    statusSubmitted: "SUBMITTED",
    statusApproved: "APPROVED",
    statusReturned: "RETURNED FOR CORRECTION",

    // Navigation
    navCashierDashboard: "Cashier Dashboard",
    navNewInvoice: "New Invoice",
    navInvoiceHistory: "Invoice History",
    navOutstandingCollections: "Outstanding & Collections",
    navCustomers: "Customers",
    navDailyOperations: "Daily Operations",
    navOwnerDashboard: "Owner Dashboard",
    navApprovals: "Approvals Queue",
    navPriceManagement: "Price Management",
    navWorkersMachines: "Workers & Machines",
    navPayroll: "Payroll & Expenses",
    workspaceLabel: "Workspace",

    // Cashier Dashboard
    welcomeCashier: "Welcome",
    cashierDashboardTitle: "Cashier Dashboard",
    quickActions: "Quick Actions",
    createNewInvoice: "Create New Invoice",
    invoiceHistoryAndPayments: "Invoice History & Payments",
    recentIssuedInvoices: "Recent Issued Invoices (Live PostgreSQL)",
    recentInvoicesSubtitle: "Open any saved invoice to record partial/final cash payments or print A5 receipt",
    viewFullHistory: "View Full History",
    noInvoicesYet: "No invoices issued yet",
    noInvoicesYetSubtitle: "Click 'Create New Invoice' to record a customer sale and print an A5 invoice.",
    invoiceNo: "Invoice No.",
    customer: "Customer",
    issuedAt: "Issued At",
    grandTotal: "Grand Total",
    paidAmount: "Paid",
    balanceDue: "Balance Due",
    viewInvoice: "View Invoice",

    // New Invoice Page
    salesInvoice: "Sales Invoice",
    newSalesInvoiceTitle: "New Sales Invoice",
    newSalesInvoiceSubtitle: "Specify aggregate quantities, site delivery and cash received to record a permanent invoice.",
    stepCustomer: "Customer Details",
    stepCustomerSubtitle: "Search existing registered customer or enter new site delivery recipient",
    searchCustomerPlaceholder: "Search registered customers by name or phone...",
    customerName: "Customer Full Name",
    customerPhone: "Phone Number",
    deliveryLocation: "Delivery Location / Site Address",
    selectedCustomerBadge: "Selected Customer",
    changeCustomer: "Change Customer",
    newCustomerNotice: "New customer will be automatically registered on invoice issuance.",
    sellingPriceCategory: "Selling Price Category",
    sellingPriceCategorySubtitle: "Select Tractor or Tipper price tier for this invoice. Independent of delivery transport.",
    vehicleCategoryTractor: "Tractor (ට්‍රැක්ටර්)",
    vehicleCategoryTipper: "Tipper (ටිපර්)",
    vehicleCategoryMixed: "Mixed (Tractor & Tipper)",
    unconfiguredPriceAlert: "Pricing is unconfigured for the selected vehicle category. Invoice submission is blocked.",
    stepMaterials: "Material Details",
    stepMaterialsSubtitle: "Select a vehicle category per item and enter quantities (ft³ for variable materials, Load for fixed per-load materials)",
    serverLockedPrices: "Server-Locked Unit Prices",
    materialCol: "Material",
    vehicleCol: "Vehicle",
    quantityCol: "Quantity",
    unitPriceCol: "Selling Price",
    loadUnitLabel: "Load",
    lineTotalCol: "Line Total",
    removeCol: "Remove",
    selectMaterialPlaceholder: "Select material...",
    addLineItem: "+ Add Another Material",
    stepTransport: "Transport Details",
    stepTransportSubtitle: "Select delivery transport or customer self-pickup",
    withTransport: "With Transport",
    withTransportSubtitle: "Delivery to site included",
    withoutTransport: "Without Transport",
    withoutTransportSubtitle: "Customer self-pickup (Rs. 0.00)",
    transportFeeLkr: "Transport Fee (LKR)",
    stepPayment: "Initial Cash Payment",
    stepPaymentSubtitle: "Enter cash received now (0 for credit invoice, or partial/full payment)",
    stepRemarks: "Remarks / විශේෂ සටහන්",
    stepRemarksSubtitle: "Optional notes or special delivery instructions for this invoice",
    invoiceRemarksLabel: "Remarks / විශේෂ සටහන්",
    invoiceRemarksPlaceholder: "Enter optional remarks or special instructions (e.g. Delivery via Gate 2, Site contact)...",
    initialCashReceived: "Initial Cash Received (LKR)",
    creditInvoiceShortcut: "Credit (0)",
    fullPaymentShortcut: "Pay Full",
    summaryTitle: "Invoice Summary",
    summarySubtitle: "Authoritative invoice number & totals assigned on save",
    subtotalPreview: "Subtotal (Preview)",
    transportFee: "Transport Fee",
    initialPaid: "Initial Cash Paid",
    saveAndIssueInvoice: "Issue & Save Invoice",
    invoiceSavedSuccess: "Invoice Saved Permanently to PostgreSQL",
    invoiceSavedSuccessSubtitle: "You may now print the official A5 invoice or return to the dashboard.",
    printA5Receipt: "Print A5 Invoice",
    createAnotherInvoice: "Create Another Invoice",
    returnToDashboard: "Return to Dashboard",

    // Invoice History Page
    invoiceHistoryTitle: "Invoice History & Cash Ledger",
    invoiceHistorySubtitle: "Permanent immutable issued sales invoices and payment records",
    searchInvoicesPlaceholder: "Search by invoice number, customer name, or phone...",
    filterAll: "All Statuses",
    filterPaid: "Paid in Full",
    filterPartiallyPaid: "Partially Paid",
    filterUnpaid: "Unpaid / Credit",
    filterCancelled: "Cancelled",

    // Invoice Detail Page
    invoiceDetailTitle: "Invoice Details",
    backToInvoiceHistory: "← Back to Invoice History",
    invoiceDetailsCard: "Invoice Commercial Summary",
    customerInfoCard: "Customer & Delivery Information",
    purchasedItemsCard: "Material Line Items",
    paymentLedgerCard: "Cash Payment Ledger",
    recordPaymentBtn: "Record Cash Payment",
    printA5Btn: "Print A5 Invoice",
    printThermalBtn: "Print 80mm Receipt",
    createAnotherBtn: "+ Create Another Invoice",
    issuedByLabel: "Issued By",
    totalLkr: "Grand Total",
    paidLkr: "Paid Amount",
    balanceLkr: "Balance Due",
    noPaymentsYet: "No cash payments recorded against this invoice yet.",
    receiptNoCol: "Receipt No.",
    paymentAmountCol: "Amount Paid",
    collectedByCol: "Collected By",
    paymentDateCol: "Payment Date",

    // Record Payment Modal
    recordCashPaymentTitle: "Record Cash Payment",
    recordPaymentSubtitle: "Record append-only cash payment against invoice",
    paymentAmountLkr: "Payment Amount (LKR)",
    receiptNumberOptional: "Receipt Number / Slip Ref (Optional)",
    payFullBalanceBtn: "Pay Full Balance",
    confirmPaymentBtn: "Save Cash Payment",
    paymentRecordedSuccess: "Cash payment recorded successfully!",
    balancePaidInFull: "Invoice balance has been paid in full.",

    // Daily Operations Page
    dailyOpsTitle: "Daily Workshop Logs",
    dailyOpsSubtitle: "Tab across cells to enter attendance, machine operating hours, and daily crushed metal output (m³). Drafts can be edited until submitted & approved by Owner.",
    tabAttendance: "Worker Attendance",
    tabMachineHours: "Machine Work Hours",
    tabProduction: "Daily Production",
    filterDateFrom: "From Date",
    filterDateTo: "To Date",
    filterStatus: "Filter Status",
    workerCol: "Worker",
    workDateCol: "Work Date",
    startTimeCol: "Start Time",
    endTimeCol: "End Time",
    crossesMidnightCol: "Crosses Midnight",
    breakMinsCol: "Break (Mins)",
    hoursWorkedCol: "Hours Worked",
    overtimeHoursCol: "OT Hours",
    machineCol: "Machine",
    operatorCol: "Operator",
    downtimeMinsCol: "Downtime (Mins)",
    downtimeReasonCol: "Downtime Reason",
    producedMaterialCol: "Produced Material",
    volumeM3Col: "Volume (m³)",
    shiftCol: "Shift",
    saveDraftBtn: "Save Draft",
    submitForApprovalBtn: "Submit for Approval",
    cancelDraftBtn: "Cancel Draft",
    viewHistoryBtn: "View History",
    addNewRowBtn: "+ Add Row",
    noOperationsRecords: "No operational records found for the selected dates.",
    returnReasonLabel: "Return Reason",

    // Stage 06A: Payment Receipts & Customer Statements
    viewPrintReceiptBtn: "View / Print Receipt",
    paymentReceiptTitle: "Official Cash Payment Receipt",
    printReceiptBtn: "Print Receipt",
    accountStatementBtn: "Account Statement",
    customerStatementTitle: "Customer Account Statement",
    printStatementBtn: "Print Statement",

    // Stage 07B.2: Multi-Invoice Collections, Payment Intents & Combined Receipts
    collectCustomerPaymentBtn: "Collect Customer Payment",
    manualAllocationLabel: "Manual Allocation",
    fifoAllocationLabel: "Oldest Invoice First (FIFO)",
    paymentAmountLabel: "Payment Amount (LKR)",
    cashTenderedLabel: "Cash Tendered (LKR)",
    changeReturnedLabel: "Change Returned",
    totalAllocatedLabel: "Total Allocated",
    remainingUnallocatedLabel: "Remaining Unallocated",
    reviewPaymentBtn: "Review Payment",
    confirmAndSubmitPaymentBtn: "Confirm & Submit Payment",
    pendingPaymentRecoveryTitle: "Pending Payment Recovery",
    checkPaymentStatusBtn: "Check Payment Status",
    requiresOwnerReviewBadge: "Requires Owner Review",
    combinedCollectionReceiptTitle: "Combined Cash Collection Receipt",
    stalePreviewWarning: "Invoice balances changed before confirmation. Refresh and reconfirm allocations.",
    unresolvedPaymentNotice: "The previous payment attempt has not yet been confirmed. Check its status before recording another payment.",
    cancellationReasonLabel: "Cancellation Reason",
    cancelDraftIntentBtn: "Cancel Draft",
    ownerCancelReadyBtn: "Owner Cancel (READY)",
    supersedeReconfirmBtn: "Refresh & Reconfirm (Supersede)",
    pendingInvoiceRecoveryTitle: "Pending Invoice Recovery",
    unresolvedInvoiceNotice: "Unresolved invoice drafts or READY submissions found on the server. Check status or resume before creating a new invoice.",
    recentCommittedInvoicesTitle: "Recently Committed Invoices",
    checkInvoiceStatusBtn: "Check Invoice Status",
    resumeDraftInvoiceBtn: "Resume Draft",
    viewPrintInvoiceBtn: "View / Print Invoice",
    noUnresolvedInvoices: "No unresolved invoice intents found.",
    expiredDraftNotice: "Expired (24h)",
    readyInvoiceConfirmTitle: "Confirm Immutable READY Invoice",
    confirmAndIssueInvoiceBtn: "Confirm & Issue Invoice",
    cashNotCollectedOption: "Cash Not Collected",
    cashReturnedToCustomerOption: "Cash Returned to Customer",
    statusDraftLabel: "Draft",
    statusReadyLabel: "Awaiting Confirmation (READY)",
    statusCheckingLabel: "Checking payment status...",
    statusCommittedLabel: "Payment Completed",
    statusCancelledLabel: "Cancelled",
    expenseManagementTitle: "Expense Management",
    expCatSalaryPayments: "Salary Payments",
    expCatSalaryAdvances: "Salary Advances",
    expCatFuel: "Fuel Expenses",
    expCatDriverTips: "Driver Tips",
    expCatElectricity: "Electricity Bills",
    expCatWater: "Water Bills",
    expCatTea: "Tea Expenses",
    expCatLunch: "Lunch Expenses",
    expCatOther: "Other Expenses",
    expenseSearchPlaceholder: "Search expense no., description, or recorder...",
    allCategoriesOption: "All Categories",
    filterDateFromLabel: "From Date",
    filterDateToLabel: "To Date",
    clearFiltersBtn: "Clear Filters",
    expenseTotalLabel: "Filtered Total",
    expenseCountLabel: "Entries",
    noExpensesFound: "No expense records match the selected filters.",
    salaryGuidanceBanner: "Salary Payments and Salary Advances must be recorded via the authoritative Payroll or Advances tab so employee balances and approvals stay accurate.",
    goToSalaryPaymentsBtn: "Go to Salary Payments",
    goToSalaryAdvancesBtn: "Go to Salary Advances",
    otherDescriptionHint: "Required: enter a clear description (min 5 characters)",
    recordingExpenseBtn: "Recording...",
    // Stage 09: Owner-Controlled Financial Corrections
    cancelInvoiceBtn: "Cancel Invoice",
    cancelInvoiceTitle: "Owner Invoice Cancellation",
    createReplacementInvoiceBtn: "Create Linked Replacement Invoice",
    replacementForInvoiceBanner: "Linked Replacement Invoice for Cancelled Invoice",
    replacedFromLabel: "Replaces Cancelled Invoice",
    replacedByLabel: "Replaced By New Invoice",
    refundLiabilityBanner: "Pending Customer Refund Liability",
    creditNotesSectionTitle: "Credit Notes & Cancellation History",
    adjustPaymentBtn: "Reverse Entry / Refund",
    paymentAdjustmentTitle: "Owner Payment Correction / Cash Refund",
    entryReversalOption: "ENTRY_REVERSAL — Bookkeeping Error Reversal (No cash returned)",
    cashRefundOption: "CASH_REFUND — Physical Cash Refund Returned to Customer",
    correctionPreviewTitle: "Financial Impact Preview",
    originalReferenceLabel: "Original Reference",
    originalAmountLabel: "Original Amount",
    correctionTypeLabel: "Correction Type",
    proposedAdjustmentLabel: "Proposed Correction",
    resultingBalanceLabel: "Resulting Balance / Effective",
    correctionReasonLabel: "Audit Correction Reason (Min 10 characters)",
    correctExpenseBtn: "Correct / Reverse",
    expenseCorrectionTitle: "Owner Operational Expense Correction",
    expenseReversalOption: "ENTRY_REVERSAL — Bookkeeping Entry Error Reversal",
    expenseCashRecoveryOption: "CASH_RECOVERY — Actual Cash Recovery / Vendor Return",
    recordReplacementExpenseToggle: "Also record a linked replacement expense",
    expenseHistoryBtn: "Adjustments",
    expenseCorrectionHistoryTitle: "Operational Expense Adjustment History",
    adjustAdvanceBtn: "Correct Amount",
    voidAdvanceBtn: "Void Advance",
    advanceCorrectionTitle: "Owner Salary Advance Correction",
    advanceHistoryBtn: "History",
    advanceCorrectionHistoryTitle: "Worker Advance Adjustment History",
    settledInPayrollBadge: "Settled in Approved Payroll",
    effectiveAmountLabel: "Effective",
    voidedBadge: "VOIDED",
    // Stage 10: Operational Corrections & Employee/Machine History
    correctApprovedRecordBtn: "Correct / Void",
    operationalCorrectionTitle: "Owner Approved Record Correction",
    voidRecordOption: "VOID — Mark approved record invalid (no replacement)",
    replaceRecordOption: "REPLACEMENT — Void and issue corrected approved entry",
    supersededBadge: "Superseded",
    workerHistoryTitle: "Employee Operational & Payroll History",
    editWorkerTitle: "Edit Employee Profile",
    machineActivityTitle: "Machine Activity & Usage History",
    editMachineTitle: "Edit Machine Details",
    searchDirectoryPlaceholder: "Search by code, name, or type...",
    // Stage 11: Owner Cashier Administration
    cashierAdminTitle: "Cashier Account Administration",
    cashierAdminSubtitle: "Create, update, activate/deactivate cashier accounts and reset cashier passwords.",
    createCashierBtn: "Create Cashier",
    editCashierBtn: "Edit Profile",
    resetPasswordBtn: "Reset Password",
    deactivateCashierBtn: "Deactivate",
    reactivateCashierBtn: "Reactivate",
    accountHistoryBtn: "Activity",
    // Stage 14C: PWA Installability
    installAppBtn: "Install App",
    installAppTitle: "Install NPR Metal Crusher App",
    installAppSubtitle: "Install as a standalone desktop or mobile app. All billing and financial transactions remain online.",
    installAppPromptBtn: "Install Now",
    installAppCloseBtn: "Close",
    installAppChromeEdge: "Windows Chrome / Edge: Click the Install icon in the address bar (or Menu -> Apps / Cast, save, and share -> Install NPR Metal Crusher).",
    installAppAndroid: "Android Chrome: Tap the browser menu (⋮) and choose Add to Home screen or Install app.",
    installAppIos: "iPhone / iPad Safari: Tap the Share button and choose Add to Home Screen.",
    // Stage 17C: Business Dates, Non-Cash Bank Verification & Custody
    dateModeToday: "Today",
    dateModePreviousDate: "Previous Date",
    actualSaleDateLabel: "Actual Sale Date",
    actualPaymentDateLabel: "Actual Payment Date",
    actualBusinessDateLabel: "Actual Transaction Date",
    expenseOccurrenceDateLabel: "Expense Occurrence Date",
    expenseActualPaidDateLabel: "Actual Paid Date",
    expensePaidFromCustodyLabel: "Paid From Custody",
    custodyCashierDrawer: "Cashier Drawer",
    custodyOwnerSafe: "Owner Safe",
    businessDateSystemTimestampHint: "Actual business date is recorded separately from the immutable system entry timestamp.",
    cashierSevenDayLimitHint: "Cashiers can backdate up to 7 calendar days (Sri Lanka time). Older entries require Owner entry.",
    ownerHistoricalDateHint: "Owner historical entry allowed up to today (Sri Lanka time).",
    lateEntryReasonLabel: "Late-Entry Reason",
    selectLateEntryReason: "Select a reason...",
    lateReasonPowerCut: "Power Cut",
    lateReasonInternetDown: "Internet Down",
    lateReasonMobileFieldIssue: "Mobile / Field Issue",
    lateReasonBankSlipLate: "Bank Slip Received Late",
    lateReasonDelayedManual: "Delayed Manual Records",
    lateReasonForgotSameDay: "Forgot Same-Day Entry",
    lateReasonSystemMaintenance: "System Maintenance",
    lateReasonOther: "Other",
    lateEntryExplanationRequired: "Explanation (required for Other, min 5 characters)",
    lateEntryExplanationOptional: "Explanation (optional)",
    lateEntryOtherPlaceholder: "Explain why this entry was recorded after the transaction date...",
    lateEntryNotePlaceholder: "Optional context for late entry...",
    paymentMethodLabel: "Payment Method",
    paymentMethodCash: "Cash",
    paymentMethodBankDeposit: "Bank Deposit",
    paymentMethodBankTransfer: "Bank Transfer",
    externalReferenceLabel: "Bank Slip / Transfer Reference",
    externalReferencePlaceholder: "e.g. BOC-SLIP-1001 or CEFTS-778899",
    externalReferenceRequiredHint: "Required (minimum 3 characters) for bank deposits and transfers.",
    pendingBankVerificationBadge: "Pending Owner Verification",
    pendingBankVerificationNotice: "Bank payments entered by a Cashier require Owner verification before reducing customer balance or issuing a confirmed payment receipt.",
    pendingBankSubmittedTitle: "Submitted for Owner Bank Verification",
    pendingBankSubmittedBody: "This bank payment has been recorded as pending verification. Customer outstanding balance has NOT been reduced and no confirmed payment receipt was issued yet.",
    cashCustodyLabel: "Historical Cash Receiver",
    custodyActorSelf: "I physically received this cash",
    custodyPendingOwnerVerification: "Owner / Pending Custody Verification",
    custodyUnknownHistorical: "Unknown Historical Receiver",
    custodyDesignatedUser: "Another Staff Member (Owner Attribution)",
    historicalCashCustodyHint: "Never attribute Owner-collected historical cash to the recording Cashier unless you physically received it.",
    staleAllocationNotice: "Invoice balances changed before submission/verification. Please review updated balances and supersede or recreate the payment intent.",
    // Stage 17D: Owner Bank Verifications & Historical Recovery Centre
    navBankVerifications: "Bank Verifications",
    navHistoricalRecovery: "Historical Recovery",
    navCashAccountability: "Cash Accountability",
    ownerBankQueueEyebrow: "Owner Financial Control",
    ownerBankQueueTitle: "Pending Bank Verifications",
    ownerBankQueueSubtitle: "Review Cashier-entered bank deposits and transfers before reducing customer balances or issuing confirmed receipts.",
    refreshQueueBtn: "Refresh Queue",
    loadingPendingBankQueue: "Loading pending bank verifications...",
    emptyPendingBankQueueTitle: "No Pending Bank Verifications",
    emptyPendingBankQueueSubtitle: "All Cashier-submitted bank deposits and transfers have been verified or rejected.",
    customerLabel: "Customer",
    submittedByCashierLabel: "Submitted By",
    recordedTimestampLabel: "System Recorded",
    allocatedInvoicesLabel: "Allocated Invoices",
    verifyAndCommitBtn: "Verify & Commit",
    rejectBankPaymentBtn: "Reject",
    processingLabel: "Processing...",
    bankVerifySuccessNotice: "Bank payment verified and committed",
    bankRejectSuccessNotice: "Bank payment rejected. Customer balance remains unchanged.",
    bankStaleAllocationNotice: "Invoice balances changed before verification (STALE_ALLOCATION_REVALIDATION_REQUIRED). Reject this pending intent and recreate with updated balances.",
    bankRejectReasonMinError: "Rejection reason must be at least 5 characters.",
    bankRejectReasonLabel: "Rejection Reason",
    bankRejectReasonPlaceholder: "Explain why this bank payment was not verified (e.g. not reflected in statement)...",
    cancelBtn: "Cancel",
    confirmRejectBtn: "Confirm Rejection",
    historicalRecoveryEyebrow: "Owner Audit & Provenance",
    historicalRecoveryTitle: "Historical Data Recovery Centre",
    historicalRecoverySubtitle: "Review and attribute historical business dates, payment methods, and cash custody without mutating original records.",
    historicalImmutabilityNotice: "Original invoice numbers, receipt numbers, recorded timestamps, monetary values, and customer balances remain permanently immutable. Remarks are shown as review evidence only.",
    historicalEntityTypeFilter: "Filter by entity type",
    allEntityTypesOption: "All Entity Types",
    historicalSearchLabel: "Search historical records",
    historicalSearchPlaceholder: "Search invoice/receipt/expense number, customer, or remarks...",
    onlyUnverifiedFilter: "Unattributed Only",
    selectCol: "Select",
    recordCol: "Record",
    recordedVsEffectiveCol: "Recorded vs Effective Date",
    methodAndCustodyCol: "Method & Custody",
    remarksEvidenceCol: "Remarks (Evidence Only)",
    amountCol: "Amount",
    provenanceCol: "Provenance",
    loadingHistoricalRecords: "Loading historical records...",
    noHistoricalRecordsFound: "No matching historical records found.",
    systemRecordedLabel: "System",
    inferredDateLabel: "Inferred",
    effectiveDateLabel: "Effective",
    viewRevisionHistoryBtn: "Revision History",
    stagedAttributionBatchTitle: "Staged Attribution Batch",
    clearStagedBtn: "Clear Selection",
    attributionStatusLabel: "Attribution Status",
    historicalReasonCodeLabel: "Reason Code",
    ownerReviewNoteLabel: "Owner Review Note (min 10 chars)",
    ownerReviewNotePlaceholder: "Document physical ledger/bank slip evidence for this attribution...",
    previewReconciliationTitle: "Pre-Commit Monetary Reconciliation (Zero-Delta Verified)",
    previewReconcileBtn: "Preview & Reconcile",
    confirmCommitAttributionBtn: "Confirm & Commit Batch",
    historicalSelectOneError: "Select at least one record to attribute.",
    historicalReviewNoteMinError: "Owner review note must be at least 10 characters.",
    historicalCommitSuccessPrefix: "Committed attribution batch",
    historicalItemsLabel: "item(s)",
    noAttributionRevisionsYet: "No Owner attribution revisions recorded for this item yet.",
  },

  si: {
    // App & Branding
    appName: "NPR METAL",
    appCrusherTagline: "ක්‍රෂර් සහ වැඩපොළ",
    appTitle: "NPR මෙටල් ක්‍රෂර් — බිල්පත් සහ කළමනාකරණ පද්ධතිය",
    workspace: "වැඩබිම",
    locationKurunegala: "සීනිමෝදර, ශ්‍රී ලංකා",
    locationSeenimodara: "සීනිමෝදර, ශ්‍රී ලංකා",
    businessProprietor: "හිමිකරු: නාලක රණසිංහ",
    roleOwner: "හිමිකරු",
    roleCashier: "මුදල් අයකැමි",
    languageToggle: "English",
    signedInAs: "පද්ධතියට පිවිස ඇත්තේ",

    // Common Actions & States
    loading: "පූරණය වෙමින් පවතී...",
    saving: "සුරකිමින් පවතී...",
    submitting: "යොමු කරමින් පවතී...",
    save: "සුරකින්න",
    cancel: "අවලංගු කරන්න",
    submit: "ඉදිරිපත් කරන්න",
    print: "මුද්‍රණය කරන්න",
    edit: "සංස්කරණය",
    delete: "මකන්න",
    search: "සොයන්න",
    filter: "පෙරහන",
    all: "සියල්ල",
    actions: "ක්‍රියාමාර්ග",
    status: "තත්ත්වය",
    date: "දිනය",
    notes: "සටහන්",
    remarks: "විශේෂ සටහන්",
    logout: "පද්ධතියෙන් ඉවත් වන්න",
    loggingOut: "ඉවත් වෙමින් පවතී...",
    close: "වසන්න",
    confirm: "තහවුරු කරන්න",
    back: "ආපසු",
    yes: "ඔව්",
    no: "නැත",

    // Statuses
    statusPaid: "සම්පූර්ණයෙන් ගෙවා ඇත",
    statusPartiallyPaid: "කොටසක් ගෙවා ඇත",
    statusUnpaid: "නොගෙවූ (ණය)",
    statusCancelled: "අවලංගුයි",
    statusDraft: "කෙටුම්පත",
    statusSubmitted: "අනුමැතියට යොමු කළා",
    statusApproved: "අනුමතයි",
    statusReturned: "සංශෝධනයට ආපසු එවූ",

    // Navigation
    navCashierDashboard: "ප්‍රධාන පුවරුව",
    navNewInvoice: "නව බිල්පත",
    navInvoiceHistory: "බිල්පත් ඉතිහාසය",
    navOutstandingCollections: "හිඟ බිල්පත් සහ එකතු කිරීම්",
    navCustomers: "පාරිභෝගිකයින්",
    navDailyOperations: "දෛනික මෙහෙයුම්",
    navOwnerDashboard: "හිමිකරු පුවරුව",
    navApprovals: "අනුමැතිය සඳහා පෝලිම",
    navPriceManagement: "මිල කළමනාකරණය",
    navWorkersMachines: "සේවකයන් සහ යන්ත්‍ර",
    navPayroll: "වැටුප් සහ වියදම්",
    workspaceLabel: "වැඩබිම",

    // Cashier Dashboard
    welcomeCashier: "ආයුබෝවන්",
    cashierDashboardTitle: "මුදල් අයකැමි පුවරුව",
    quickActions: "ක්ෂණික ක්‍රියාමාර්ග",
    createNewInvoice: "නව බිල්පතක් සකසන්න",
    invoiceHistoryAndPayments: "බිල්පත් ඉතිහාසය සහ ගෙවීම්",
    recentIssuedInvoices: "මෑතකදී නිකුත් කළ බිල්පත්",
    recentInvoicesSubtitle: "මුදල් ගෙවීම් සටහන් කිරීමට හෝ A5 බිල්පත මුද්‍රණය කිරීමට ඕනෑම බිල්පතක් විවෘත කරන්න",
    viewFullHistory: "සම්පූර්ණ ඉතිහාසය බලන්න",
    noInvoicesYet: "තවම බිල්පත් නිකුත් කර නොමැත",
    noInvoicesYetSubtitle: "නව විකුණුම් බිල්පතක් නිකුත් කිරීමට ඉහත 'නව බිල්පතක් සකසන්න' බොත්තම ඔබන්න.",
    invoiceNo: "බිල්පත් අංකය",
    customer: "පාරිභෝගිකයා",
    issuedAt: "නිකුත් කළ වේලාව",
    grandTotal: "මුළු මුදල",
    paidAmount: "ගෙවූ මුදල",
    balanceDue: "ඉතිරි මුදල",
    viewInvoice: "විස්තර බලන්න",

    // New Invoice Page
    salesInvoice: "විකුණුම් බිල්පත",
    newSalesInvoiceTitle: "නව විකුණුම් බිල්පතක් සකස් කිරීම",
    newSalesInvoiceSubtitle: "ද්‍රව්‍ය ප්‍රමාණ (ඝන මීටර්), ප්‍රවාහන ගාස්තු සහ ලැබුණු මුදල් ඇතුළත් කර ස්ථිරව සුරකින්න.",
    stepCustomer: "1. පාරිභෝගික විස්තර",
    stepCustomerSubtitle: "ලියාපදිංචි පාරිභෝගිකයෙකු තෝරන්න හෝ නව පාරිභෝගිකයෙකු ඇතුළත් කරන්න",
    searchCustomerPlaceholder: "පාරිභෝගික නම හෝ දුරකථන අංකයෙන් සොයන්න...",
    customerName: "පාරිභෝගිකයාගේ සම්පූර්ණ නම",
    customerPhone: "දුරකථන අංකය",
    deliveryLocation: "බෙදාහැරීමේ ස්ථානය / ලිපිනය",
    selectedCustomerBadge: "තෝරාගත් පාරිභෝගිකයා",
    changeCustomer: "වෙනස් කරන්න",
    newCustomerNotice: "නව පාරිභෝගිකයෙකු නම් බිල්පත නිකුත් කිරීමේදී ස්වයංක්‍රීයව ලියාපදිංචි වේ.",
    sellingPriceCategory: "විකුණුම් මිල කාණ්ඩය (වාහනය අනුව)",
    sellingPriceCategorySubtitle: "මෙම බිල්පත සඳහා ට්‍රැක්ටර් හෝ ටිපර් මිල කාණ්ඩය තෝරන්න (ප්‍රවාහන සේවාවට අදාළ නොවේ)",
    vehicleCategoryTractor: "ට්‍රැක්ටර් (Tractor)",
    vehicleCategoryTipper: "ටිපර් (Tipper)",
    vehicleCategoryMixed: "මිශ්‍ර (ට්‍රැක්ටර් සහ ටිපර්)",
    unconfiguredPriceAlert: "තෝරාගත් වාහන කාණ්ඩය සඳහා මිල ගණන් තවම සකසා නොමැත. බිල්පත නිකුත් කළ නොහැක.",
    stepMaterials: "2. විකුණුම් ද්‍රව්‍ය තෝරාගැනීම",
    stepMaterialsSubtitle: "එක් එක් ද්‍රව්‍ය පේළිය සඳහා වාහන කාණ්ඩය තෝරා ප්‍රමාණය (ft³ හෝ ලෝඩ්) ඇතුළත් කරන්න",
    serverLockedPrices: "පද්ධතියේ ස්ථිර මිල ගණන්",
    materialCol: "ද්‍රව්‍යය",
    vehicleCol: "වාහනය",
    quantityCol: "ප්‍රමාණය",
    unitPriceCol: "විකුණුම් මිල",
    loadUnitLabel: "ලෝඩ්",
    lineTotalCol: "පේළියේ එකතුව",
    removeCol: "ඉවත් කරන්න",
    selectMaterialPlaceholder: "ද්‍රව්‍යය තෝරන්න...",
    addLineItem: "+ තවත් ද්‍රව්‍යයක් එක් කරන්න",
    stepTransport: "3. ප්‍රවාහන පහසුකම්",
    stepTransportSubtitle: "වැඩබිමට බෙදාහැරීම හෝ පාරිභෝගිකයා විසින් රැගෙන යාම තෝරන්න",
    withTransport: "ප්‍රවාහන සේවාව සහිතයි",
    withTransportSubtitle: "වැඩබිමට බෙදාහැරීම ඇතුළත් වේ",
    withoutTransport: "ප්‍රවාහනය රහිතයි",
    withoutTransportSubtitle: "පාරිභෝගිකයා විසින් රැගෙන යනු ලැබේ (රු. 0.00)",
    transportFeeLkr: "ප්‍රවාහන ගාස්තුව (රු.)",
    stepPayment: "4. ආරම්භක මුදල් ගෙවීම (Cash Payment)",
    stepPaymentSubtitle: "දැනට ලැබුණු මුදල් ඇතුළත් කරන්න (ණය බිල්පතක් නම් 0, නැතහොත් කොටසක් හෝ සම්පූර්ණ මුදල)",
    stepRemarks: "Remarks / විශේෂ සටහන්",
    stepRemarksSubtitle: "මෙම බිල්පත සඳහා විකල්ප සටහන් හෝ විශේෂ ප්‍රවාහන උපදෙස්",
    invoiceRemarksLabel: "Remarks / විශේෂ සටහන්",
    invoiceRemarksPlaceholder: "විකල්ප සටහන් ඇතුළත් කරන්න (උදා: ගේට්ටුව 2 මඟින් භාරදීම, අඩවි භාරකරු)...",
    initialCashReceived: "ලැබුණු මුදල් ප්‍රමාණය (රු.)",
    creditInvoiceShortcut: "ණය බිල්පතක් (0)",
    fullPaymentShortcut: "සම්පූර්ණ ගෙවීම",
    summaryTitle: "බිල්පත් සාරාංශය",
    summarySubtitle: "බිල්පත සුරැකීමේදී නිල අංකය සහ ගණනය කිරීම් තහවුරු වේ",
    subtotalPreview: "ද්‍රව්‍ය එකතුව",
    transportFee: "ප්‍රවාහන ගාස්තුව",
    initialPaid: "දැනට ගෙවූ මුදල",
    saveAndIssueInvoice: "බිල්පත සුරකින්න සහ නිකුත් කරන්න",
    invoiceSavedSuccess: "බිල්පත සාර්ථකව පද්ධතියේ සුරැකිණි!",
    invoiceSavedSuccessSubtitle: "දැන් ඔබට නිල A5 බිල්පත මුද්‍රණය කළ හැකිය.",
    printA5Receipt: "A5 බිල්පත මුද්‍රණය කරන්න",
    createAnotherInvoice: "තවත් බිල්පතක් සකසන්න",
    returnToDashboard: "ප්‍රධාන පුවරුවට",

    // Invoice History Page
    invoiceHistoryTitle: "බිල්පත් ඉතිහාසය සහ මුදල් ලේඛනය",
    invoiceHistorySubtitle: "නිකුත් කරන ලද සියලුම ස්ථිර විකුණුම් බිල්පත් සහ මුදල් ගෙවීම් ලැයිස්තුව",
    searchInvoicesPlaceholder: "බිල්පත් අංකය, පාරිභෝගික නම, හෝ දුරකථනයෙන් සොයන්න...",
    filterAll: "සියලු තත්ත්වයන්",
    filterPaid: "සම්පූර්ණයෙන් ගෙවා ඇත",
    filterPartiallyPaid: "කොටසක් ගෙවා ඇත",
    filterUnpaid: "නොගෙවූ (ණය)",
    filterCancelled: "අවලංගු කළ",

    // Invoice Detail Page
    invoiceDetailTitle: "බිල්පත් විස්තර",
    backToInvoiceHistory: "← බිල්පත් ඉතිහාසයට",
    invoiceDetailsCard: "බිල්පත් වාණිජ සාරාංශය",
    customerInfoCard: "පාරිභෝගික සහ බෙදාහැරීමේ තොරතුරු",
    purchasedItemsCard: "මිලදී ගත් ද්‍රව්‍ය ලැයිස්තුව",
    paymentLedgerCard: "මුදල් ගෙවීම් ලේඛනය",
    recordPaymentBtn: "මුදල් ගෙවීමක් සටහන් කරන්න",
    printA5Btn: "A5 බිල්පත මුද්‍රණය කරන්න",
    printThermalBtn: "80mm රිසිට්පත මුද්‍රණය කරන්න",
    createAnotherBtn: "+ තවත් බිල්පතක් සකසන්න",
    issuedByLabel: "නිකුත් කළේ",
    totalLkr: "මුළු මුදල",
    paidLkr: "ගෙවූ මුදල",
    balanceLkr: "ඉතිරි මුදල",
    noPaymentsYet: "මෙම බිල්පත සඳහා තවම කිසිදු මුදල් ගෙවීමක් සටහන් කර නොමැත.",
    receiptNoCol: "රිසිට්පත් අංකය",
    paymentAmountCol: "ගෙවූ මුදල (රු.)",
    collectedByCol: "මුදල් භාරගත්තේ",
    paymentDateCol: "ගෙවූ දිනය",

    // Record Payment Modal
    recordCashPaymentTitle: "මුදල් ගෙවීමක් සටහන් කිරීම",
    recordPaymentSubtitle: "බිල්පත සඳහා ලැබුණු මුදල් ගෙවීම පද්ධතියට එක් කරන්න",
    paymentAmountLkr: "ගෙවන මුදල (රු.)",
    receiptNumberOptional: "රිසිට්පත් අංකය / විස්තරය (විකල්ප)",
    payFullBalanceBtn: "සම්පූර්ණ ඉතිරි මුදල",
    confirmPaymentBtn: "මුදල් ගෙවීම තහවුරු කරන්න",
    paymentRecordedSuccess: "මුදල් ගෙවීම සාර්ථකව සටහන් විය!",
    balancePaidInFull: "මෙම බිල්පතේ මුළු මුදල සම්පූර්ණයෙන් ගෙවා අවසන්.",

    // Daily Operations Page
    dailyOpsTitle: "දෛනික වැඩපොළ මෙහෙයුම්",
    dailyOpsSubtitle: "සේවක පැමිණීම, යන්ත්‍ර වැඩ පැය, සහ ලෝහ නිෂ්පාදන වාර්තා",
    tabAttendance: "සේවක පැමිණීම",
    tabMachineHours: "යන්ත්‍ර වැඩ පැය",
    tabProduction: "ලෝහ නිෂ්පාදනය",
    filterDateFrom: "සිට දිනය",
    filterDateTo: "දක්වා දිනය",
    filterStatus: "තත්ත්ව පෙරහන",
    workerCol: "සේවකයා",
    workDateCol: "වැඩ කළ දිනය",
    startTimeCol: "ආරම්භක වේලාව",
    endTimeCol: "අවසාන වේලාව",
    crossesMidnightCol: "මධ්‍යම රාත්‍රිය පසු වේ",
    breakMinsCol: "විවේකය (මිනි.)",
    hoursWorkedCol: "වැඩ පැය",
    overtimeHoursCol: "අතිකාල (OT) පැය",
    machineCol: "යන්ත්‍රය",
    operatorCol: "ක්‍රියාකරු / පැදවුම්කරු",
    downtimeMinsCol: "නැවතුම් කාලය (මිනි.)",
    downtimeReasonCol: "නැවතුමට හේතුව",
    producedMaterialCol: "නිෂ්පාදිත ලෝහ වර්ගය",
    volumeM3Col: "ප්‍රමාණය (m³)",
    shiftCol: "මුරය (Shift)",
    saveDraftBtn: "කෙටුම්පත සුරකින්න",
    submitForApprovalBtn: "අනුමැතියට ඉදිරිපත් කරන්න",
    cancelDraftBtn: "අවලංගු කරන්න",
    viewHistoryBtn: "ඉතිහාසය බලන්න",
    addNewRowBtn: "+ නව පේළියක් එක් කරන්න",
    noOperationsRecords: "තෝරාගත් දින පරාසය තුළ දෛනික වාර්තා හමු නොවීය.",
    returnReasonLabel: "ආපසු එවීමට හේතුව",

    // Stage 06A: Payment Receipts & Customer Statements
    viewPrintReceiptBtn: "රිසිට්පත බලන්න / මුද්‍රණය",
    paymentReceiptTitle: "නිල මුදල් ගෙවීම් රිසිට්පත",
    printReceiptBtn: "රිසිට්පත මුද්‍රණය කරන්න",
    accountStatementBtn: "ගිණුම් ප්‍රකාශනය",
    customerStatementTitle: "පාරිභෝගික ගිණුම් ප්‍රකාශනය",
    printStatementBtn: "ප්‍රකාශනය මුද්‍රණය කරන්න",

    // Stage 07B.2: Multi-Invoice Collections, Payment Intents & Combined Receipts
    collectCustomerPaymentBtn: "පාරිභෝගික ගෙවීමක් ලබාගන්න",
    manualAllocationLabel: "අතින් වෙන් කිරීම (Manual)",
    fifoAllocationLabel: "පැරණිම බිල්පත පළමුව (FIFO)",
    paymentAmountLabel: "ගෙවීම් මුදල (LKR)",
    cashTenderedLabel: "ලැබුණු මුදල (LKR)",
    changeReturnedLabel: "ඉතිරි මුදල",
    totalAllocatedLabel: "මුළු වෙන් කළ මුදල",
    remainingUnallocatedLabel: "වෙන් නොකළ ඉතිරිය",
    reviewPaymentBtn: "ගෙවීම සමාලෝචනය කරන්න",
    confirmAndSubmitPaymentBtn: "තහවුරු කර ගෙවීම යවන්න",
    pendingPaymentRecoveryTitle: "අවසන් නොකළ ගෙවීම් ප්‍රතිසාධනය",
    checkPaymentStatusBtn: "ගෙවීම් තත්ත්වය පරීක්ෂා කරන්න",
    requiresOwnerReviewBadge: "හිමිකරුගේ සමාලෝචනය අවශ්‍යයි",
    combinedCollectionReceiptTitle: "ඒකාබද්ධ මුදල් එකතු කිරීමේ රිසිට්පත",
    stalePreviewWarning: "තහවුරු කිරීමට පෙර බිල්පත් ශේෂයන් වෙනස් වී ඇත. නව ශේෂයන් සමඟ නැවත තහවුරු කරන්න.",
    unresolvedPaymentNotice: "පෙර ගෙවීම් උත්සාහය තවමත් තහවුරු වී නොමැත. තවත් ගෙවීමක් සටහන් කිරීමට පෙර එහි තත්ත්වය පරීක්ෂා කරන්න.",
    cancellationReasonLabel: "අවලංගු කිරීමට හේතුව",
    cancelDraftIntentBtn: "කෙටුම්පත අවලංගු කරන්න",
    ownerCancelReadyBtn: "හිමිකරු අවලංගු කිරීම (READY)",
    supersedeReconfirmBtn: "නව ශේෂයන් සමඟ නැවත තහවුරු කරන්න",
    pendingInvoiceRecoveryTitle: "අවසන් නොකළ බිල්පත් ප්‍රතිසාධනය",
    unresolvedInvoiceNotice: "සේවාදායකයේ අවසන් නොකළ බිල්පත් කෙටුම්පත් හෝ READY ඉල්ලීම් ඇත. නව බිල්පතක් සෑදීමට පෙර තත්ත්වය පරීක්ෂා කරන්න.",
    recentCommittedInvoicesTitle: "මෑතකදී සුරැකි බිල්පත්",
    checkInvoiceStatusBtn: "බිල්පත් තත්ත්වය පරීක්ෂා කරන්න",
    resumeDraftInvoiceBtn: "කෙටුම්පත නැවත අරඹන්න",
    viewPrintInvoiceBtn: "බිල්පත බලන්න / මුද්‍රණය",
    noUnresolvedInvoices: "අවසන් නොකළ බිල්පත් නොමැත.",
    expiredDraftNotice: "කල් ඉකුත් වී ඇත (පැය 24)",
    readyInvoiceConfirmTitle: "වෙනස් කළ නොහැකි READY බිල්පත තහවුරු කරන්න",
    confirmAndIssueInvoiceBtn: "තහවුරු කර බිල්පත නිකුත් කරන්න",
    cashNotCollectedOption: "මුදල් ලබා ගෙන නොමැත",
    cashReturnedToCustomerOption: "මුදල් පාරිභෝගිකයාට ආපසු දී ඇත",
    statusDraftLabel: "කෙටුම්පත",
    statusReadyLabel: "තහවුරු කිරීම සඳහා රැඳී සිටී (READY)",
    statusCheckingLabel: "ගෙවීම් තත්ත්වය පරීක්ෂා කරමින්...",
    statusCommittedLabel: "ගෙවීම සම්පූර්ණයි",
    statusCancelledLabel: "අවලංගු කරන ලදී",
    expenseManagementTitle: "වියදම් කළමනාකරණය",
    expCatSalaryPayments: "වැටුප් ගෙවීම්",
    expCatSalaryAdvances: "වැටුප් අත්තිකාරම්",
    expCatFuel: "ඉන්ධන වියදම්",
    expCatDriverTips: "රියදුරු දීමනා",
    expCatElectricity: "විදුලි බිල්පත්",
    expCatWater: "ජල බිල්පත්",
    expCatTea: "තේ වියදම්",
    expCatLunch: "දිවා ආහාර වියදම්",
    expCatOther: "වෙනත් වියදම්",
    expenseSearchPlaceholder: "වියදම් අංකය, විස්තරය හෝ සටහන් කළ අය සොයන්න...",
    allCategoriesOption: "සියලුම කාණ්ඩ",
    filterDateFromLabel: "ආරම්භක දිනය",
    filterDateToLabel: "අවසන් දිනය",
    clearFiltersBtn: "පෙරහන් ඉවත් කරන්න",
    expenseTotalLabel: "මුළු වියදම",
    expenseCountLabel: "සටහන්",
    noExpensesFound: "තෝරාගත් පෙරහන් සඳහා වියදම් සටහන් හමු නොවීය.",
    salaryGuidanceBanner: "සේවක ශේෂයන් සහ අනුමැතීන් නිවැරදිව පවත්වා ගැනීම සඳහා වැටුප් ගෙවීම් සහ අත්තිකාරම් අදාළ වැටුප් හෝ අත්තිකාරම් අංශය හරහා සටහන් කළ යුතුය.",
    goToSalaryPaymentsBtn: "වැටුප් ගෙවීම් වෙත යන්න",
    goToSalaryAdvancesBtn: "වැටුප් අත්තිකාරම් වෙත යන්න",
    otherDescriptionHint: "අත්‍යවශ්‍යයි: පැහැදිලි විස්තරයක් ඇතුළත් කරන්න (අවම අකුරු 5)",
    recordingExpenseBtn: "සුරකිමින්...",
    // Stage 09: Owner-Controlled Financial Corrections
    cancelInvoiceBtn: "බිල්පත අවලංගු කරන්න",
    cancelInvoiceTitle: "හිමිකරු බිල්පත් අවලංගු කිරීම",
    createReplacementInvoiceBtn: "සම්බන්ධිත ආදේශක බිල්පතක් සාදන්න",
    replacementForInvoiceBanner: "අවලංගු කළ බිල්පත සඳහා සම්බන්ධිත ආදේශක බිල්පත",
    replacedFromLabel: "ආදේශ කළ මුල් බිල්පත",
    replacedByLabel: "නව ආදේශක බිල්පත",
    refundLiabilityBanner: "පාරිභෝගිකයාට ආපසු ගෙවිය යුතු ශේෂය",
    creditNotesSectionTitle: "ණය සටහන් (Credit Notes) සහ අවලංගු ඉතිහාසය",
    adjustPaymentBtn: "නිවැරදි කරන්න / මුදල් ආපසු",
    paymentAdjustmentTitle: "හිමිකරු ගෙවීම් නිවැරදි කිරීම / මුදල් ආපසු ගෙවීම",
    entryReversalOption: "ENTRY_REVERSAL — සටහන් දෝෂ නිවැරදි කිරීම (මුදල් ආපසු දී නැත)",
    cashRefundOption: "CASH_REFUND — පාරිභෝගිකයාට මුදල් ආපසු ගෙවීම",
    correctionPreviewTitle: "මූල්‍ය බලපෑම් පෙරදසුන",
    originalReferenceLabel: "මුල් යොමුව",
    originalAmountLabel: "මුල් මුදල",
    correctionTypeLabel: "සංශෝධන වර්ගය",
    proposedAdjustmentLabel: "යෝජිත සංශෝධනය",
    resultingBalanceLabel: "ප්‍රතිඵල ශේෂය",
    correctionReasonLabel: "විගණන සංශෝධන හේතුව (අවම අකුරු 10)",
    correctExpenseBtn: "නිවැරදි කරන්න / අවලංගු",
    expenseCorrectionTitle: "හිමිකරු වියදම් සංශෝධනය",
    expenseReversalOption: "ENTRY_REVERSAL — සටහන් දෝෂ නිවැරදි කිරීම",
    expenseCashRecoveryOption: "CASH_RECOVERY — මුදල් ආපසු ලැබීම",
    recordReplacementExpenseToggle: "සම්බන්ධිත ආදේශක වියදමක් ද ඇතුළත් කරන්න",
    expenseHistoryBtn: "සංශෝධන",
    expenseCorrectionHistoryTitle: "මෙහෙයුම් වියදම් සංශෝධන ඉතිහාසය",
    adjustAdvanceBtn: "මුදල සංශෝධනය",
    voidAdvanceBtn: "අත්තිකාරම් අවලංගු",
    advanceCorrectionTitle: "හිමිකරු වැටුප් අත්තිකාරම් සංශෝධනය",
    advanceHistoryBtn: "ඉතිහාසය",
    advanceCorrectionHistoryTitle: "වැටුප් අත්තිකාරම් සංශෝධන ඉතිහාසය",
    settledInPayrollBadge: "අනුමත වැටුපට ඇතුළත් කර ඇත",
    effectiveAmountLabel: "වලංගු මුදල",
    voidedBadge: "අවලංගුයි (VOIDED)",
    // Stage 10: Operational Corrections & Employee/Machine History
    correctApprovedRecordBtn: "නිවැරදි / අවලංගු කරන්න",
    operationalCorrectionTitle: "හිමිකරු අනුමත වාර්තා සංශෝධනය",
    voidRecordOption: "VOID — අනුමත වාර්තාව අවලංගු කරන්න (ආදේශකයක් නැත)",
    replaceRecordOption: "REPLACEMENT — අවලංගු කර නිවැරදි නව වාර්තාවක් ඇතුළත් කරන්න",
    supersededBadge: "ආදේශ කරන ලදී",
    workerHistoryTitle: "සේවක මෙහෙයුම් සහ වැටුප් ඉතිහාසය",
    editWorkerTitle: "සේවක විස්තර සංස්කරණය",
    machineActivityTitle: "යන්ත්‍ර ක්‍රියාකාරීත්ව ඉතිහාසය",
    editMachineTitle: "යන්ත්‍ර විස්තර සංස්කරණය",
    searchDirectoryPlaceholder: "කේතය, නම හෝ වර්ගය අනුව සොයන්න...",
    // Stage 11: Owner Cashier Administration
    cashierAdminTitle: "අයකැමි ගිණුම් පරිපාලනය",
    cashierAdminSubtitle: "අයකැමි ගිණුම් සෑදීම, යාවත්කාලීන කිරීම, සක්‍රිය/අක්‍රිය කිරීම සහ මුරපද නැවත සැකසීම.",
    createCashierBtn: "නව අයකැමි ගිණුමක්",
    editCashierBtn: "විස්තර සංස්කරණය",
    resetPasswordBtn: "මුරපදය නැවත සකසන්න",
    deactivateCashierBtn: "අක්‍රිය කරන්න",
    reactivateCashierBtn: "සක්‍රිය කරන්න",
    accountHistoryBtn: "ක්‍රියාකාරකම්",
    // Stage 14C: PWA Installability
    installAppBtn: "යෙදුම ස්ථාපනය",
    installAppTitle: "NPR Metal Crusher යෙදුම ස්ථාපනය කරන්න",
    installAppSubtitle: "වෙනම යෙදුමක් ලෙස ස්ථාපනය කරන්න. සියලුම බිල්පත් සහ මුදල් ගනුදෙනු සබැඳිව (online) පමණක් ක්‍රියාත්මක වේ.",
    installAppPromptBtn: "දැන් ස්ථාපනය කරන්න",
    installAppCloseBtn: "වසන්න",
    installAppChromeEdge: "Windows Chrome / Edge: ලිපින තීරුවේ ඇති Install අයිකනය ක්ලික් කරන්න (හෝ Menu -> Apps -> Install NPR Metal Crusher).",
    installAppAndroid: "Android Chrome: බ්‍රවුසර් මෙනුව (⋮) ඔබා Install app හෝ Add to Home screen තෝරන්න.",
    installAppIos: "iPhone / iPad Safari: Share බොත්තම ඔබා Add to Home Screen තෝරන්න.",
    // Stage 17C: Business Dates, Non-Cash Bank Verification & Custody
    dateModeToday: "අද දිනය",
    dateModePreviousDate: "පෙර දිනයක්",
    actualSaleDateLabel: "සැබෑ විකුණුම් දිනය",
    actualPaymentDateLabel: "සැබෑ ගෙවීම් දිනය",
    actualBusinessDateLabel: "සැබෑ ගනුදෙනු දිනය",
    expenseOccurrenceDateLabel: "වියදම් සිදු වූ දිනය",
    expenseActualPaidDateLabel: "සැබෑ ගෙවූ දිනය",
    expensePaidFromCustodyLabel: "ගෙවූ මුදල් මූලාශ්‍රය",
    custodyCashierDrawer: "කැෂියර් ලාච්චුව",
    custodyOwnerSafe: "හිමිකරුගේ සේප්පුව",
    businessDateSystemTimestampHint: "සැබෑ ව්‍යාපාරික දිනය පද්ධති ඇතුළත් කිරීමේ වේලාවෙන් වෙන්ව සටහන් වේ.",
    cashierSevenDayLimitHint: "කැෂියර්වරුන්ට දින 7ක් දක්වා පමණක් පසුගිය දින ඇතුළත් කළ හැක. ඊට පැරණි දින සඳහා හිමිකරු අවශ්‍ය වේ.",
    ownerHistoricalDateHint: "හිමිකරුට අද දිනය දක්වා ඕනෑම පැරණි දිනයක් ඇතුළත් කළ හැක.",
    lateEntryReasonLabel: "ප්‍රමාද වී ඇතුළත් කිරීමට හේතුව",
    selectLateEntryReason: "හේතුවක් තෝරන්න...",
    lateReasonPowerCut: "විදුලි බිඳවැටීම",
    lateReasonInternetDown: "අන්තර්ජාල බිඳවැටීම",
    lateReasonMobileFieldIssue: "ජංගම / ක්ෂේත්‍ර ගැටලුව",
    lateReasonBankSlipLate: "බැංකු රිසිට්පත ප්‍රමාද වී ලැබීම",
    lateReasonDelayedManual: "ලිඛිත සටහන් ප්‍රමාද වීම",
    lateReasonForgotSameDay: "එදිනම ඇතුළත් කිරීමට අමතක වීම",
    lateReasonSystemMaintenance: "පද්ධති නඩත්තුව",
    lateReasonOther: "වෙනත්",
    lateEntryExplanationRequired: "පැහැදිලි කිරීම (වෙනත් සඳහා අවම අකුරු 5ක් අවශ්‍යයි)",
    lateEntryExplanationOptional: "පැහැදිලි කිරීම (අත්‍යවශ්‍ය නොවේ)",
    lateEntryOtherPlaceholder: "ප්‍රමාද වී ඇතුළත් කිරීමට හේතුව පැහැදිලි කරන්න...",
    lateEntryNotePlaceholder: "අමතර සටහනක් (අත්‍යවශ්‍ය නොවේ)...",
    paymentMethodLabel: "ගෙවීම් ක්‍රමය",
    paymentMethodCash: "මුදල් (Cash)",
    paymentMethodBankDeposit: "බැංකු තැන්පතු",
    paymentMethodBankTransfer: "බැංකු හුවමාරු",
    externalReferenceLabel: "බැංකු රිසිට් / හුවමාරු යොමු අංකය",
    externalReferencePlaceholder: "උදා: BOC-SLIP-1001 හෝ CEFTS-778899",
    externalReferenceRequiredHint: "බැංකු තැන්පතු සහ හුවමාරු සඳහා අවම අකුරු 3ක යොමු අංකයක් අවශ්‍ය වේ.",
    pendingBankVerificationBadge: "හිමිකරුගේ තහවුරු කිරීම අපේක්ෂිතයි",
    pendingBankVerificationNotice: "කැෂියර්වරයෙකු ඇතුළත් කරන බැංකු ගෙවීම් හිමිකරු තහවුරු කරන තෙක් පාරිභෝගික ශේෂය අඩු නොවන අතර ස්ථිර රිසිට්පතක් නිකුත් නොවේ.",
    pendingBankSubmittedTitle: "හිමිකරුගේ බැංකු තහවුරු කිරීම සඳහා යොමු කරන ලදී",
    pendingBankSubmittedBody: "මෙම බැංකු ගෙවීම තහවුරු කිරීම සඳහා සටහන් විය. පාරිභෝගික ශේෂය තවම අඩු කර නොමැති අතර ස්ථිර රිසිට්පතක් නිකුත් නොවීය.",
    cashCustodyLabel: "මුදල් භාරගත් පුද්ගලයා",
    custodyActorSelf: "මෙම මුදල් මා විසින් භාරගන්නා ලදී",
    custodyPendingOwnerVerification: "හිමිකරු / භාරකාරත්ව තහවුරු කිරීම අපේක්ෂිතයි",
    custodyUnknownHistorical: "නොදන්නා පැරණි භාරකරුවෙකි",
    custodyDesignatedUser: "වෙනත් කාර්ය මණ්ඩල සාමාජිකයෙක්",
    historicalCashCustodyHint: "ඔබ භෞතිකව මුදල් භාර නොගත්තේ නම්, පැරණි මුදල් ඔබේ නමට සටහන් නොකරන්න.",
    staleAllocationNotice: "බිල්පත් ශේෂයන් වෙනස් වී ඇත. නව ශේෂයන් පරීක්ෂා කර ගෙවීම් අභිප්‍රාය නැවත සකසන්න.",
    // Stage 17D: Owner Bank Verifications & Historical Recovery Centre
    navBankVerifications: "බැංකු තහවුරු කිරීම්",
    navHistoricalRecovery: "පැරණි දත්ත ප්‍රතිසාධනය",
    navCashAccountability: "මුදල් වගවීම සහ සැසඳීම",
    ownerBankQueueEyebrow: "හිමිකරුගේ මූල්‍ය පාලනය",
    ownerBankQueueTitle: "අපේක්ෂිත බැංකු තහවුරු කිරීම්",
    ownerBankQueueSubtitle: "පාරිභෝගික ශේෂ අඩු කිරීමට හෝ ස්ථිර රිසිට්පත් නිකුත් කිරීමට පෙර කැෂියර් ඇතුළත් කළ බැංකු ගෙවීම් පරීක්ෂා කරන්න.",
    refreshQueueBtn: "නැවුම් කරන්න",
    loadingPendingBankQueue: "අපේක්ෂිත බැංකු ගෙවීම් පූරණය වෙමින් පවතී...",
    emptyPendingBankQueueTitle: "අපේක්ෂිත බැංකු ගෙවීම් නොමැත",
    emptyPendingBankQueueSubtitle: "සියලුම බැංකු තැන්පතු සහ හුවමාරු තහවුරු කර හෝ ප්‍රතික්ෂේප කර ඇත.",
    customerLabel: "පාරිභෝගිකයා",
    submittedByCashierLabel: "ඇතුළත් කළ කැෂියර්",
    recordedTimestampLabel: "පද්ධති වේලාව",
    allocatedInvoicesLabel: "වෙන් කළ බිල්පත්",
    verifyAndCommitBtn: "තහවුරු කර අනුමත කරන්න",
    rejectBankPaymentBtn: "ප්‍රතික්ෂේප කරන්න",
    processingLabel: "සැකසෙමින් පවතී...",
    bankVerifySuccessNotice: "බැංකු ගෙවීම තහවුරු කර ස්ථිර කරන ලදී",
    bankRejectSuccessNotice: "බැංකු ගෙවීම ප්‍රතික්ෂේප කරන ලදී. පාරිභෝගික ශේෂය නොවෙනස්ව පවතී.",
    bankStaleAllocationNotice: "තහවුරු කිරීමට පෙර බිල්පත් ශේෂය වෙනස් වී ඇත. මෙම ගෙවීම ප්‍රතික්ෂේප කර නව ශේෂය අනුව නැවත ඇතුළත් කරන්න.",
    bankRejectReasonMinError: "ප්‍රතික්ෂේප කිරීමට හේතුව අවම අකුරු 5ක් විය යුතුය.",
    bankRejectReasonLabel: "ප්‍රතික්ෂේප කිරීමේ හේතුව",
    bankRejectReasonPlaceholder: "බැංකු ගෙවීම තහවුරු නොකළ හේතුව සඳහන් කරන්න...",
    cancelBtn: "අවලංගු කරන්න",
    confirmRejectBtn: "ප්‍රතික්ෂේප කිරීම තහවුරු කරන්න",
    historicalRecoveryEyebrow: "හිමිකරුගේ විගණන පාලනය",
    historicalRecoveryTitle: "පැරණි දත්ත ප්‍රතිසාධන මධ්‍යස්ථානය",
    historicalRecoverySubtitle: "මුල් බිල්පත් හා ගෙවීම් වෙනස් නොකර පැරණි ව්‍යාපාරික දින, ගෙවීම් ක්‍රම සහ මුදල් භාරකාරත්වය තහවුරු කරන්න.",
    historicalImmutabilityNotice: "මුල් බිල්පත් අංක, රිසිට් අංක, පද්ධති වේලාවන්, මුදල් ප්‍රමාණ සහ පාරිභෝගික ශේෂයන් ස්ථිරවම නොවෙනස්ව පවතී.",
    historicalEntityTypeFilter: "වර්ගය අනුව පෙරන්න",
    allEntityTypesOption: "සියලුම වර්ග",
    historicalSearchLabel: "පැරණි වාර්තා සොයන්න",
    historicalSearchPlaceholder: "අංකය, පාරිභෝගිකයා හෝ සටහන් සොයන්න...",
    onlyUnverifiedFilter: "තහවුරු නොකළ පමණි",
    selectCol: "තෝරන්න",
    recordCol: "වාර්තාව",
    recordedVsEffectiveCol: "පද්ධති හා සැබෑ දිනය",
    methodAndCustodyCol: "ක්‍රමය සහ භාරකාරත්වය",
    remarksEvidenceCol: "සටහන් (සාක්ෂි පමණි)",
    amountCol: "මුදල",
    provenanceCol: "මූලාශ්‍ර ඉතිහාසය",
    loadingHistoricalRecords: "පැරණි වාර්තා පූරණය වෙමින් පවතී...",
    noHistoricalRecordsFound: "ගැළපෙන පැරණි වාර්තා හමු නොවීය.",
    systemRecordedLabel: "පද්ධති",
    inferredDateLabel: "අනුමාන",
    effectiveDateLabel: "සැබෑ දිනය",
    viewRevisionHistoryBtn: "සංශෝධන ඉතිහාසය",
    stagedAttributionBatchTitle: "තෝරාගත් සංශෝධන කණ්ඩායම",
    clearStagedBtn: "තේරීම ඉවත් කරන්න",
    attributionStatusLabel: "තහවුරු කිරීමේ තත්ත්වය",
    historicalReasonCodeLabel: "හේතු කේතය",
    ownerReviewNoteLabel: "හිමිකරුගේ සමාලෝචන සටහන (අවම අකුරු 10)",
    ownerReviewNotePlaceholder: "ලිඛිත පොත් හෝ බැංකු රිසිට් සාක්ෂි සඳහන් කරන්න...",
    previewReconciliationTitle: "පූර්ව-තහවුරු මූල්‍ය සැසඳුම (ශුන්‍ය වෙනස තහවුරුයි)",
    previewReconcileBtn: "පෙරදසුන සහ සැසඳුම",
    confirmCommitAttributionBtn: "තහවුරු කර සුරකින්න",
    historicalSelectOneError: "අවම වශයෙන් එක් වාර්තාවක්වත් තෝරන්න.",
    historicalReviewNoteMinError: "හිමිකරුගේ සටහන අවම අකුරු 10ක් විය යුතුය.",
    historicalCommitSuccessPrefix: "සංශෝධන කණ්ඩායම සුරකින ලදී:",
    historicalItemsLabel: "වාර්තා",
    noAttributionRevisionsYet: "මෙම වාර්තාව සඳහා තවම සංශෝධන ඉතිහාසයක් නොමැත.",
  },
};
