export type FormStatus = 'draft' | 'published' | 'closed';

export const ALL_ACADEMIC_SESSIONS = ['2023-27', '2024-28', '2025-29', '2026-30'] as const;
export const ALL_SEMESTERS = [
  'Semester 1',
  'Semester 2',
  'Semester 3',
  'Semester 4',
  'Semester 5',
  'Semester 6',
  'Semester 7',
  'Semester 8',
] as const;
export const SUBJECT_TYPES = ['MJC', 'MIC', 'MDC', 'AEC', 'SEC', 'VAC'] as const;
export const DEFAULT_SUBJECT_TYPES: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'MJC', name: 'Major Course' },
  { code: 'MIC', name: 'Minor Course' },
  { code: 'MDC', name: 'Multidisciplinary Course' },
  { code: 'AEC', name: 'Ability Enhancement Course' },
  { code: 'SEC', name: 'Skill Enhancement Course' },
  { code: 'VAC', name: 'Value Added Course' },
];
export type SubjectType = string;

export interface DynamicSubjectType {
  id: string;
  code: string;
  name: string;
  isDefault?: boolean;
  isActive: boolean;
  order?: number;
  createdAt: string;
  updatedAt?: string;
}

export const INITIAL_PRACTICAL_SUBJECTS = [
  'BOTANY',
  'CHEMISTRY',
  'PHYSICS',
  'ZOOLOGY',
  'GEOGRAPHY',
  'PSYCHOLOGY',
  'HOME SCIENCE',
] as const;

export interface AcademicSession {
  id: string;
  sessionName: string; // e.g. "2023-27", "2024-28", "2025-29", "2026-30"
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface AcademicSemester {
  id: string; // e.g. "sem_1", "sem_2", ...
  semesterName: string; // "Semester 1", "Semester 2", ...
  order: number;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface AcademicPaper {
  id: string; // unique composite key: paper_${cleanSession}_${cleanSem}_${subjectType}_${cleanPaperName}
  session: string; // "2023-27", "2024-28", "2025-29", "2026-30"
  semester: string; // "Semester 1", "Semester 2", ...
  subjectType: SubjectType; // "MJC", "MIC", "MDC"
  paperName: string; // Manually entered, e.g. "MJC 1", "MJC 2", "MIC 1", "MDC 1"
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PracticalSubject {
  id: string; // psubj_botany, etc.
  name: string; // "BOTANY", "CHEMISTRY", "PHYSICS", etc.
  code?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface PaperStudent {
  id: string; // Permanent unique composite ID: std_${cleanSession}_${cleanSem}_${subjectType}_${cleanPaper}_${cleanRoll}
  paperId: string;
  session: string;
  semester: string;
  subjectType: SubjectType;
  paperName: string;
  rollNumber: string;
  studentName: string;
  subject: string; // Normalized uppercase Practical Subject (e.g. "BOTANY")
  fatherName?: string;
  section?: string;
  serialNo?: number | string;
  status: 'active' | 'removed';
  createdAt: string;
}

export type AssignmentStatus =
  | 'Not Started'
  | 'In Progress'
  | 'Draft Saved'
  | 'Pending Entries'
  | 'Ready to Submit'
  | 'Final Submitted';

export interface ExaminerAssignment {
  id: string;
  session: string;
  semester: string;
  subjectType: SubjectType;
  paperId: string;
  paperName: string;
  subjectName: string; // e.g. "BOTANY"
  parentGroupId?: string;
  parentGroupName?: string;
  inchargeName: string;
  examinerName: string;
  maxMarks: number;
  minMarks: number;
  allowDecimals: boolean;
  token: string;
  status: AssignmentStatus;
  isLocked: boolean;
  submittedAt?: string;
  submittedBy?: string;
  reopenedAt?: string;
  reopenedBy?: string;
  totalStudents: number;
  evaluatedCount: number;
  absentCount: number;
  pendingCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssignmentMarkRecord {
  id: string; // mark_${assignmentId}_${studentId}
  assignmentId: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  subject: string;
  marksObtained: number | null;
  isPresent: boolean;
  resultStatus: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING';
  remarks?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  description?: string;
  coordinator?: string; // Head/Faculty coordinator in charge (e.g. "Prof. Sharma (Managing History & AIH&C)")
  isGroup?: boolean; // Whether designated as a Parent Department / Department Group
  createdAt: string;
}

export interface Subject {
  id: string;
  departmentId: string;
  code: string;
  name: string;
  course: string;
  semester: string;
  section?: string;
  createdAt: string;
}

export interface PracticalFormSubjectAssignment {
  subjectId: string;
  subjectName: string; // e.g. "GEOGRAPHY", "BOTANY", "ZOOLOGY"
  subjectCode: string; // e.g. "GEO", "BOT", "ZOO"
  departmentId?: string;
  departmentName?: string;
  studentCount?: number;
  status: 'active' | 'archived';
  addedAt: string;
}

export type SubjectLockStatus = 'open' | 'locked' | 'unlocked';

export interface SubjectLockEntry {
  subjectKey: string;
  subjectId?: string;
  subjectCode?: string;
  subjectName: string;
  isLocked: boolean;
  lockStatus: SubjectLockStatus;
  submittedAt?: string;
  submittedBy?: string;
  unlockedAt?: string;
  unlockedBy?: string;
  unlockedByUid?: string;
  reason?: string;
}

export interface MarksUnlockHistoryEntry {
  unlockedBy: string;
  unlockedByUid?: string;
  unlockedAt: string;
  previousSubmittedAt?: string;
  previousSubmittedBy?: string;
  reason?: string;
  subjectKey?: string;
  subjectId?: string;
  subjectCode?: string;
  subjectName?: string;
  unlockScope?: 'subject' | 'form';
}

export interface PracticalForm {
  id: string;
  title: string;
  session?: string; // e.g. "2025-29"
  sessionId?: string;
  semester: string; // e.g. "Semester 2"
  semesterId?: string;
  subjectType?: SubjectType; // "MJC" | "MIC" | "MDC"
  paperId?: string; // e.g. "paper_2025_29_Semester_2_MJC_MJC_5"
  paperName?: string; // e.g. "MJC-5"
  departmentId: string;
  departmentName?: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string; // Primary subject name
  subjectAssignments?: PracticalFormSubjectAssignment[]; // Multiple subjects assigned to this Incharge
  subjectLocks?: Record<string, SubjectLockEntry>; // Independent subject-wise lock state
  isGlobalMarksLocked?: boolean; // Explicit full-form lock set only by Admin or when all subjects locked
  inchargeName?: string; // Coordinator / Subject Incharge (e.g. "Kunal Singh")
  examinerName?: string; // Internal / External Examiner
  studentCount?: number; // Total enrolled / allotted students across active subjects
  course: string;
  section?: string;
  examName: string;
  examYear: string;
  maxMarks: number;
  minPassingMarks: number; // Minimum Passing Marks (e.g. 33)
  instructions?: string;
  examDate: string;
  allowDecimals: boolean;
  token: string;
  status: FormStatus;
  isActive: boolean;
  isStudentListLocked: boolean;
  isMarksLocked?: boolean;
  marksLockStatus?: 'open' | 'locked' | 'unlocked';
  finalSubmittedAt?: string;
  finalSubmittedBy?: string;
  lastUnlockedAt?: string;
  lastUnlockedBy?: string;
  unlockHistory?: MarksUnlockHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface Student {
  id: string; // Permanent studentId
  rollNumber: string;
  studentName: string;
  fatherName?: string;
  departmentId: string;
  course: string;
  semester: string;
  section?: string;
  academicSession?: string;
  createdAt: string;
}

export interface FormEnrollment {
  id: string;
  practicalFormId: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  fatherName?: string;
  departmentId: string;
  course: string;
  semester: string;
  section?: string;
  academicSession?: string;
  status: 'enrolled' | 'verified' | 'removed';
  enrolledAt: string;
  subject?: string; // Practical Subject name (e.g. "GEOGRAPHY", "BOTANY", "ZOOLOGY")
  subjectId?: string;
}

export interface MarksRecord {
  id: string;
  practicalFormId: string;
  studentId: string;
  rollNumber: string;
  studentName: string;
  subject?: string; // Practical Subject name (e.g. "GEOGRAPHY", "BOTANY", "ZOOLOGY")
  subjectId?: string;
  marksObtained: number | null;
  isPresent: boolean;
  remarks?: string;
  resultStatus?: 'PASS' | 'FAIL' | 'PENDING' | 'ABSENT';
  updatedAt: string;
  updatedBy: string;
}

export interface ActivityLog {
  id: string;
  action: string;
  entityType?: string;
  entityId?: string;
  details: string;
  performedBy: string;
  timestamp: string;
}

export interface AdminProfile {
  uid: string;
  username: string;
  email: string;
  fullName?: string;
  phone?: string;
  designation?: string;
  photoUrl?: string;
  role: 'admin';
  institutionName: string;
  updatedAt?: string;
}

export type AppearanceMode = 'light' | 'dark' | 'system';
export type AppearanceFont =
  | 'Inter'
  | 'Roboto'
  | 'Poppins'
  | 'Open Sans'
  | 'Lato'
  | 'Arial'
  | 'System Default';
export type AppearanceTheme =
  | 'blue'
  | 'indigo'
  | 'green'
  | 'purple'
  | 'teal'
  | 'slate'
  | 'rose';

export interface AppearanceSettings {
  appearanceMode: AppearanceMode;
  selectedFont: AppearanceFont;
  selectedTheme: AppearanceTheme;
  updatedAt?: string;
  updatedBy?: string;
}

export interface SystemBootstrapStatus {
  isBootstrapped: boolean;
  institutionName: string;
  adminUsername: string | null;
  bootstrappedAt?: string | null;
}

export interface CollegeStats {
  totalDepartments: number;
  totalSubjects: number;
  totalPracticalForms: number;
  totalStudents: number;
  totalMarksSubmitted: number;
  pendingMarksEntries: number;
  activeFormLinks: number;
  closedForms: number;
}

export interface RubricCriterion {
  id: string;
  name: string;
  maxMarks: number;
  description?: string;
}

export type ExamStatus = 'draft' | 'open' | 'submitted' | 'locked';

export interface PracticalExam {
  id: string;
  title: string;
  course: string;
  semester: string;
  subjectCode: string;
  academicYear: string;
  examDate: string;
  venue: string;
  maxMarks: number;
  passingMarks: number;
  rubricCriteria: RubricCriterion[];
  status: ExamStatus;
  accessKey: string;
  externalExaminerName: string;
  internalExaminerName: string;
  studentCount: number;
  createdAt: string;
  updatedAt: string;
}

export type StudentAttendance = 'present' | 'absent';
export type StudentResultStatus = 'pass' | 'fail' | 'absent' | 'pending';

export interface ExamStudent {
  id: string;
  examId: string;
  rollNo: string;
  regNo?: string;
  studentName: string;
  batch?: string;
  attendance: StudentAttendance;
  criteriaMarks: Record<string, number>;
  totalMarks: number;
  percentage: number;
  status: StudentResultStatus;
  remarks?: string;
  enteredAt?: string;
  enteredBy?: string;
}

export interface AuditLogItem {
  id: string;
  action: string;
  performedBy: string;
  details: string;
  timestamp: string;
}

export type StorageWarningLevel = 'normal' | 'warning' | 'high' | 'critical';

export interface CollectionStorageBreakdown {
  collectionName: string;
  label: string;
  documentCount: number;
  rawJsonBytes: number;
  estimatedFirestoreBytes: number;
  category: 'academic' | 'students' | 'examination' | 'logs' | 'system';
}

export interface SessionSummaryRow {
  session: string;
  studentsCount: number;
  excelUploadsCount: number;
  practicalFormsCount: number;
  marksCount: number;
  tokensCount: number;
  allocationsCount: number;
  estimatedFirestoreBytes: number;
}

export interface DatabaseUsageMetrics {
  generatedAt: string;
  projectId: string;
  firestoreDatabaseId: string;
  storageQuotaBytes: number; // Official Firestore Spark free tier: 1 GiB (1073741824 bytes)
  estimatedFirestoreBytesUsed: number;
  rawJsonBytesTotal: number;
  availableStorageBytes: number;
  usagePercentage: number;
  warningLevel: StorageWarningLevel;
  warningLabel: string;
  totals: {
    totalDocuments: number;
    totalStudents: number;
    totalPaperStudents: number;
    totalPracticalForms: number;
    totalMarksRecords: number;
    totalSessions: number;
    totalExaminerTokens: number;
    totalActivityLogs: number;
    totalDeletionAuditLogs: number;
  };
  collectionBreakdown: CollectionStorageBreakdown[];
  sessionSummaries: SessionSummaryRow[];
  telemetryHonesty: {
    estimationMethod: string;
    cloudMonitoringStatus: 'unavailable_starter_iam' | 'available';
    cloudMonitoringMessage: string;
    firebaseStorageBucket: string;
    firebaseStorageStatus: 'not_provisioned' | 'unavailable' | 'available';
    firebaseStorageBytesUsed: number;
    firebaseStorageMessage: string;
    sparkPlanQuotas: {
      storageLimit: string;
      dailyReads: string;
      dailyWrites: string;
      dailyDeletes: string;
    };
  };
}

export type SessionDeletionCategory =
  | 'students'
  | 'excel_uploads'
  | 'practical_forms'
  | 'marks_records'
  | 'form_links_tokens'
  | 'subject_allocations'
  | 'departments_subjects'
  | 'session_activity'
  | 'complete_session';

export interface SessionCategoryCount {
  category: Exclude<SessionDeletionCategory, 'complete_session'>;
  label: string;
  description: string;
  collections: string[];
  estimatedCount: number;
  estimatedBytes: number;
  actionType: 'delete' | 'revoke_and_delete';
  note?: string;
}

export interface IndividualRecordItem {
  id: string;
  collection:
    | 'students'
    | 'paperStudents'
    | 'practicalForms'
    | 'marks'
    | 'examinerAssignments'
    | 'academicPapers';
  primaryLabel: string;
  secondaryLabel: string;
  meta: string;
  session: string;
  createdAt?: string;
}

export interface SessionDeletionPreview {
  session: string;
  generatedAt: string;
  totalEstimatedRecords: number;
  totalEstimatedBytes: number;
  categories: SessionCategoryCount[];
  individualRecords: {
    students: IndividualRecordItem[];
    paperStudents: IndividualRecordItem[];
    practicalForms: IndividualRecordItem[];
    marks: IndividualRecordItem[];
    examinerAssignments: IndividualRecordItem[];
    academicPapers: IndividualRecordItem[];
  };
}

export interface DeletionRequestPayload {
  mode: 'category' | 'complete_session' | 'individual';
  session: string;
  category?: SessionDeletionCategory;
  confirmSessionText?: string;
  backupDownloaded?: boolean;
  targetCollection?:
    | 'students'
    | 'paperStudents'
    | 'practicalForms'
    | 'marks'
    | 'examinerAssignments'
    | 'academicPapers';
  targetId?: string;
}

export interface DeletionExecutionResult {
  success: boolean;
  mode: 'category' | 'complete_session' | 'individual';
  session: string;
  category: string;
  deletedCount: number;
  revokedCount: number;
  failedCount: number;
  breakdown: Record<string, number>;
  auditLogId: string;
  message: string;
  updatedUsage?: DatabaseUsageMetrics;
}

export interface DeletionAuditLogEntry {
  id: string;
  action: 'DATABASE_PERMANENT_DELETE' | 'SESSION_BACKUP_EXPORTED';
  mode: 'category' | 'complete_session' | 'individual' | 'backup';
  session: string;
  category: string;
  deletedBy: string;
  deletedByUid: string;
  deletedCount: number;
  revokedCount?: number;
  failedCount?: number;
  backupDownloaded: boolean;
  breakdown?: Record<string, number>;
  details: string;
  timestamp: string;
}

// ==================== NEP CENTRAL SUBJECT MASTER, MAJOR CONFIG, INCHARGES & CIA ====================

export interface MasterSubject {
  id: string;
  subjectCode: string;
  subjectName: string;
  subjectType: SubjectType; // MJC, MIC, MDC, AEC, SEC, VAC or custom dynamic code
  departmentId: string;
  departmentName: string;
  applicableSessions: string[];
  applicableSemesters: string[];
  isActive: boolean;
  isMajorEligible?: boolean;
  hasPractical?: boolean;
  hasCia?: boolean;
  credits?: number;
  maxMarks?: number;
  ciaMaxMarks?: number;
  practicalMaxMarks?: number;
  description?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AllowedSubjectSummary {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  subjectType?: string;
  departmentId?: string;
  departmentName?: string;
}

export interface NepEligibilityRule {
  id: string; // rule_${session}_${sem}_${majorCode}_${subjectType}
  session: string;
  semester: string;
  departmentId: string;
  departmentName?: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  subjectType: SubjectType; // MIC, MDC, AEC, SEC, VAC or custom
  allowedSubjectIds: string[];
  allowedSubjects: AllowedSubjectSummary[];
  minSelect: number;
  maxSelect: number;
  isActive: boolean;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface MajorInchargePermissions {
  subjectUpdate: boolean;
  ciaMarks: boolean;
  viewReports?: boolean;
}

export interface AssignedMajorSummary {
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  departmentId?: string;
  departmentName?: string;
}

export interface MajorIncharge {
  id: string;
  inchargeName: string;
  inchargeEmail?: string;
  inchargePhone?: string;
  userId?: string;
  departmentId: string;
  departmentName: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  assignedMajors?: AssignedMajorSummary[];
  session: string;
  semester: string;
  permissions: MajorInchargePermissions;
  accessToken: string;
  tokenExpiresAt?: string;
  isActive: boolean;
  isRevoked: boolean;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface NepSubjectSelectionItem {
  subjectType: SubjectType;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  isLocked?: boolean;
}

export type SubjectUpdateWorkflowStatus = 'pending' | 'draft' | 'submitted' | 'verified';

export interface NepStudentEnrollment {
  id: string; // nep_${cleanSession}_${cleanSem}_${cleanRoll}
  rollNumber: string;
  studentName: string;
  fatherName?: string;
  section?: string;
  session: string;
  semester: string;
  departmentId: string;
  departmentName: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  selectedSubjects: Record<string, NepSubjectSelectionItem[]>;
  subjectUpdateStatus: SubjectUpdateWorkflowStatus;
  inchargeAssignmentId?: string;
  inchargeName?: string;
  lastSubjectUpdateAt?: string;
  lastSubjectUpdateBy?: string;
  subjectSelectionsLocked?: boolean;
  ciaMismatchAlert?: boolean;
  ciaMismatchDetails?: string;
  sourceStudentId?: string;
  sourcePaperStudentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NepSubjectUpdateForm {
  id: string;
  title: string;
  session: string;
  semester: string;
  departmentId: string;
  departmentName: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  assignedMajors?: AssignedMajorSummary[];
  inchargeId?: string;
  inchargeName: string;
  inchargeEmail?: string;
  accessToken: string;
  tokenExpiresAt?: string;
  isActive: boolean;
  isRevoked: boolean;
  status: 'draft' | 'published' | 'submitted' | 'closed';
  totalStudents: number;
  draftCount: number;
  submittedCount: number;
  verifiedCount: number;
  instructions?: string;
  submittedAt?: string;
  submittedBy?: string;
  unlockedAt?: string;
  unlockedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudentSubjectSelection {
  id: string; // sel_${cleanSession}_${cleanSem}_${cleanRoll}
  subjectUpdateFormId?: string;
  nepEnrollmentId: string;
  rollNumber: string;
  studentName: string;
  fatherName?: string;
  section?: string;
  session: string;
  semester: string;
  departmentId: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  allocations: Record<string, NepSubjectSelectionItem[]>;
  status: 'draft' | 'submitted' | 'verified';
  mismatchFlagged?: boolean;
  mismatchDetails?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CiaUnlockHistoryEntry {
  unlockedBy: string;
  unlockedAt: string;
  reason?: string;
}

export interface CiaForm {
  id: string;
  title: string;
  session: string;
  semester: string;
  departmentId: string;
  departmentName: string;
  majorSubjectId: string;
  majorSubjectCode: string;
  majorSubjectName: string;
  assignedMajors?: AssignedMajorSummary[];
  subjectType?: SubjectType;
  targetSubjectId?: string;
  targetSubjectCode?: string;
  targetSubjectName?: string;
  inchargeId?: string;
  inchargeName: string;
  inchargeEmail?: string;
  accessToken: string;
  tokenExpiresAt?: string;
  maxMarks: number;
  minPassingMarks: number;
  allowDecimals: boolean;
  isActive: boolean;
  isRevoked: boolean;
  isLocked: boolean;
  status: 'draft' | 'published' | 'submitted' | 'closed';
  totalStudents: number;
  enteredCount: number;
  absentCount: number;
  mismatchCount?: number;
  instructions?: string;
  submittedAt?: string;
  submittedBy?: string;
  unlockedAt?: string;
  unlockedBy?: string;
  unlockHistory?: CiaUnlockHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface CiaMarkRecord {
  id: string; // cia_${ciaFormId}_${cleanRoll}_${cleanSubjCode}
  ciaFormId: string;
  nepEnrollmentId: string;
  rollNumber: string;
  studentName: string;
  fatherName?: string;
  session: string;
  semester: string;
  departmentId: string;
  majorSubjectCode: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  subjectType: SubjectType;
  marksObtained: number | null;
  isPresent: boolean;
  maxMarks: number;
  minPassingMarks: number;
  resultStatus: 'PASS' | 'FAIL' | 'ABSENT' | 'PENDING';
  remarks?: string;
  subjectUpdateVerified: boolean;
  subjectMismatchFlag?: boolean;
  mismatchReason?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface NepAndCiaPortalSummary {
  totalMasterSubjects: number;
  activeMasterSubjects: number;
  totalEligibilityRules: number;
  totalMajorIncharges: number;
  totalNepStudents: number;
  subjectUpdateCompletedCount: number;
  subjectUpdatePendingCount: number;
  totalCiaForms: number;
  totalCiaMarksSubmitted: number;
  totalCiaMismatches: number;
}

// ==================== 10-DAY ARCHIVE & RESTORE ====================

export type FormArchiveType = 'FORM_DELETE' | 'SUBJECT_REMOVE';
export type FormArchiveStatus = 'archived' | 'restored';

export interface FormArchiveEntry {
  id: string;
  type: FormArchiveType;
  status: FormArchiveStatus;
  formId: string;
  formTitle: string;
  session: string;
  semester: string;
  subjectType: string;
  paperName?: string;
  departmentId: string;
  departmentName: string;
  inchargeName?: string;
  removedSubjectName?: string;
  removedSubjectAssignment?: PracticalFormSubjectAssignment;
  removedSubjectLockKey?: string;
  removedSubjectLockEntry?: SubjectLockEntry;
  formSnapshot?: PracticalForm;
  enrollmentCount: number;
  marksCount: number;
  auditNote: string;
  deletedBy: string;
  deletedAt: string;
  expiresAt: string;
  restoredBy?: string;
  restoredAt?: string;
}
