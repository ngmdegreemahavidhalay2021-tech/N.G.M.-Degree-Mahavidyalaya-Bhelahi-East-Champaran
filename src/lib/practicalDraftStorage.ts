import { MarksRecord } from '../types';

export interface CandidateMarkInput {
  marks: string;
  isPresent: boolean;
  remarks: string;
}

export function saveOfflineDraftState(
  formId: string | undefined,
  subjectKey: string,
  inputMap: Record<string, CandidateMarkInput>,
  dirtyStudentIds: Iterable<string>
): void {
  if (!formId || !subjectKey) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const cleanSubj = subjectKey.trim().toUpperCase();
    localStorage.setItem(`draft_marks_${formId}_${cleanSubj}`, JSON.stringify(inputMap));
    const dirtyArr = Array.from(dirtyStudentIds);
    if (dirtyArr.length > 0) {
      localStorage.setItem(`draft_dirty_${formId}_${cleanSubj}`, JSON.stringify(dirtyArr));
    } else {
      localStorage.removeItem(`draft_dirty_${formId}_${cleanSubj}`);
    }
  } catch {
    // Ignore storage quota / SSR errors
  }
}

export function loadOfflineDraftState(
  formId: string | undefined,
  subjectKey: string
): { draftMap: Record<string, any>; dirtyIds: Set<string> } {
  const result = { draftMap: {} as Record<string, any>, dirtyIds: new Set<string>() };
  if (!formId || !subjectKey) return result;
  try {
    if (typeof localStorage === 'undefined') return result;
    const cleanSubj = subjectKey.trim().toUpperCase();
    const cached = localStorage.getItem(`draft_marks_${formId}_${cleanSubj}`);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed && typeof parsed === 'object') {
        result.draftMap = parsed;
      }
    }
    const dirtyRaw = localStorage.getItem(`draft_dirty_${formId}_${cleanSubj}`);
    if (dirtyRaw) {
      const parsedDirty = JSON.parse(dirtyRaw);
      if (Array.isArray(parsedDirty)) {
        parsedDirty.forEach((id) => {
          if (typeof id === 'string' && id) result.dirtyIds.add(id);
        });
      }
    }
  } catch {
    // Ignore storage parse errors
  }
  return result;
}

export function resolveInitialCandidateInput(params: {
  savedMark?: Pick<MarksRecord, 'marksObtained' | 'isPresent' | 'remarks'>;
  draftEntry?: Partial<CandidateMarkInput>;
  isDirtyOffline: boolean;
}): { input: CandidateMarkInput; markDirty: boolean } {
  const { savedMark, draftEntry, isDirtyOffline } = params;

  // Unsynced offline edits must take priority over older saved Firestore values on reload
  if (isDirtyOffline && draftEntry) {
    return {
      input: {
        marks: draftEntry.marks ?? '',
        isPresent: draftEntry.isPresent ?? true,
        remarks: draftEntry.remarks ?? '',
      },
      markDirty: true,
    };
  }

  if (savedMark) {
    return {
      input: {
        marks:
          savedMark.marksObtained !== null && savedMark.marksObtained !== undefined
            ? String(savedMark.marksObtained)
            : '',
        isPresent: savedMark.isPresent,
        remarks: savedMark.remarks || '',
      },
      markDirty: false,
    };
  }

  if (draftEntry) {
    const entry: CandidateMarkInput = {
      marks: draftEntry.marks || '',
      isPresent: draftEntry.isPresent ?? true,
      remarks: draftEntry.remarks || '',
    };
    const hasData = entry.marks !== '' || !entry.isPresent || entry.remarks !== '';
    return {
      input: entry,
      markDirty: hasData,
    };
  }

  return {
    input: { marks: '', isPresent: true, remarks: '' },
    markDirty: false,
  };
}
