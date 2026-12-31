import { SubjectType } from './index';

export interface MemoProfessorDefault {
  id: string; // e.g. "def_PHYSICS"
  subject: string; // normalized uppercase subject name, e.g. "PHYSICS"
  collegeCentre: string;
  professor1Name: string;
  professor1College: string;
  professor2Name: string;
  professor2College: string;
  /** Optional default exam date; leave blank for handwritten fill-in space */
  defaultExamDate?: string;
  columnCount?: 4 | 5;
  updatedAt?: string;
}

export interface MemoSheetConfig {
  id: string;
  session: string;
  semester: string;
  category: SubjectType;
  subject: string;
  /** Optional specific paper name (e.g. "MJC 5", "MJC 6", "MIC 4") */
  paperName?: string;
  examYear: string;
  examDate: string;
  collegeCentre: string;
  professor1Name: string;
  professor1College: string;
  professor2Name: string;
  professor2College: string;
  columnCount: 4 | 5;
  updatedAt?: string;
  updatedBy?: string;
  /** Transient UI metadata — not saved to Firestore */
  isFromFixedDefault?: boolean;
  /** @deprecated Kept optional for type compatibility with older in-memory objects */
  inheritedFrom?: {
    session: string;
    semester: string;
    category: SubjectType;
    paperName?: string;
  };
}

export interface MemoSheetData {
  session: string;
  semester: string;
  category: SubjectType;
  subject: string;
  /** Specific paper label (e.g. "MJC 5", "MJC 6", "MIC 4") shown in top heading */
  paperName?: string;
  examYear: string;
  examDate: string;
  collegeCentre: string;
  professor1Name: string;
  professor1College: string;
  professor2Name: string;
  professor2College: string;
  columnCount: 4 | 5;
  rollNumbers: string[];
  totalStudents: number;
}

export interface MemoSubjectOption {
  /** Unique item key, e.g. "BOTANY::MJC 5" */
  key: string;
  subject: string;
  /** Specific paper name from PracticalForm, e.g. "MJC 5", "MJC 6", "MIC 4" */
  paperName: string;
  studentCount: number;
  papers: string[];
  /** Matching practical form document IDs backing this memo */
  formIds: string[];
}
