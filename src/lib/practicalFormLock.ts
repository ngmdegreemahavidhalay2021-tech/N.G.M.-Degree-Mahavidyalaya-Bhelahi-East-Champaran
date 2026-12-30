import type {
  MarksUnlockHistoryEntry,
  PracticalForm,
  PracticalFormSubjectAssignment,
  SubjectLockEntry,
} from '../types/index.ts';

export type SubjectTargetInput =
  | string
  | {
      subjectKey?: string;
      subjectId?: string;
      subjectCode?: string;
      subjectName?: string;
    };

function cleanUpper(val?: string | null): string {
  return (val || '').trim().toUpperCase();
}

function sanitizeKeyToken(val: string): string {
  return val.trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
}

function normalizeSubjectTarget(target?: SubjectTargetInput | null): {
  subjectKey?: string;
  subjectId?: string;
  subjectCode?: string;
  subjectName?: string;
} {
  if (!target) return {};
  if (typeof target === 'string') {
    const trimmed = target.trim();
    return trimmed ? { subjectName: trimmed } : {};
  }
  return {
    subjectKey: target.subjectKey?.trim() || undefined,
    subjectId: target.subjectId?.trim() || undefined,
    subjectCode: target.subjectCode?.trim() || undefined,
    subjectName: target.subjectName?.trim() || undefined,
  };
}

/**
 * Returns active subjects for a PracticalForm, falling back to the primary subject for single-subject forms.
 */
export function getEffectiveActiveSubjects(
  form: Partial<PracticalForm> | null | undefined
): PracticalFormSubjectAssignment[] {
  if (!form) return [];
  if (Array.isArray(form.subjectAssignments) && form.subjectAssignments.length > 0) {
    const active = form.subjectAssignments.filter((s) => s.status !== 'archived');
    if (active.length > 0) return active;
  }
  const fallbackName = cleanUpper(form.subjectName || 'GEOGRAPHY');
  return [
    {
      subjectId: form.subjectId || 'subj_default',
      subjectName: fallbackName,
      subjectCode: form.subjectCode || 'GEO',
      departmentId: form.departmentId,
      departmentName: form.departmentName,
      studentCount: form.studentCount || 0,
      status: 'active',
      addedAt: form.createdAt || '',
    },
  ];
}

/**
 * Generates a deterministic, Firestore-safe lock map key for a subject.
 * Prefers stable subjectId (when distinct/non-default), then subjectCode, then normalized subjectName.
 */
export function resolveSubjectLockKey(
  subject: SubjectTargetInput,
  form?: Partial<PracticalForm> | null
): string {
  const norm = normalizeSubjectTarget(subject);

  if (norm.subjectKey) {
    return sanitizeKeyToken(norm.subjectKey);
  }

  // Try matching against the form's configured subjectAssignments first so calling with
  // just subjectName resolves to the canonical subjectId-based key when available.
  if (form) {
    const active = getEffectiveActiveSubjects(form);
    const matched = active.find((a) => {
      if (norm.subjectId && a.subjectId && a.subjectId !== 'subj_default' && a.subjectId === norm.subjectId) {
        return true;
      }
      if (norm.subjectCode && a.subjectCode && cleanUpper(a.subjectCode) === cleanUpper(norm.subjectCode)) {
        return true;
      }
      if (norm.subjectName && cleanUpper(a.subjectName) === cleanUpper(norm.subjectName)) {
        return true;
      }
      return false;
    });
    if (matched) {
      if (matched.subjectId && matched.subjectId !== 'subj_default') {
        return sanitizeKeyToken(matched.subjectId);
      }
      if (matched.subjectCode) {
        return `code_${sanitizeKeyToken(cleanUpper(matched.subjectCode))}`;
      }
      return `name_${sanitizeKeyToken(cleanUpper(matched.subjectName))}`;
    }
  }

  if (norm.subjectId && norm.subjectId !== 'subj_default') {
    return sanitizeKeyToken(norm.subjectId);
  }
  if (norm.subjectCode) {
    return `code_${sanitizeKeyToken(cleanUpper(norm.subjectCode))}`;
  }
  if (norm.subjectName) {
    return `name_${sanitizeKeyToken(cleanUpper(norm.subjectName))}`;
  }
  return 'default_subject';
}

export function hasSubjectLockEntries(form: Partial<PracticalForm> | null | undefined): boolean {
  return Boolean(form?.subjectLocks && Object.keys(form.subjectLocks).length > 0);
}

/**
 * Legacy forms locked globally before subject-wise locking existed have no subjectLocks entries
 * while still having isMarksLocked / status==='closed' / marksLockStatus==='locked'.
 */
export function isLegacyGlobalMarksLock(form: Partial<PracticalForm> | null | undefined): boolean {
  if (!form) return false;
  if (hasSubjectLockEntries(form)) return false;
  if (form.isGlobalMarksLocked === false) return false;
  return Boolean(
    form.isMarksLocked === true || form.status === 'closed' || form.marksLockStatus === 'locked'
  );
}

/**
 * Finds the stored SubjectLockEntry (and its map key) matching by key, subjectId, subjectCode, or subjectName.
 */
export function findSubjectLockEntry(
  form: Partial<PracticalForm> | null | undefined,
  subject: SubjectTargetInput
): { key: string; entry: SubjectLockEntry } | null {
  if (!form?.subjectLocks) return null;
  const resolvedKey = resolveSubjectLockKey(subject, form);
  if (form.subjectLocks[resolvedKey]) {
    return { key: resolvedKey, entry: form.subjectLocks[resolvedKey] };
  }

  const norm = normalizeSubjectTarget(subject);
  const targetId = norm.subjectId && norm.subjectId !== 'subj_default' ? norm.subjectId : undefined;
  const targetCode = cleanUpper(norm.subjectCode);
  const targetName = cleanUpper(norm.subjectName);

  for (const [key, entry] of Object.entries(form.subjectLocks)) {
    if (!entry) continue;
    if (norm.subjectKey && key === norm.subjectKey) return { key, entry };
    if (targetId && entry.subjectId && entry.subjectId === targetId) return { key, entry };
    if (targetCode && entry.subjectCode && cleanUpper(entry.subjectCode) === targetCode) {
      return { key, entry };
    }
    if (targetName && cleanUpper(entry.subjectName) === targetName) return { key, entry };
  }
  return null;
}

export function isSubjectEntryLocked(entry: SubjectLockEntry | null | undefined): boolean {
  if (!entry) return false;
  return Boolean(entry.isLocked === true || entry.lockStatus === 'locked');
}

/**
 * Checks whether a specific subject within a PracticalForm is locked.
 * Respects:
 * 1. Explicit full-form Admin lock (isGlobalMarksLocked === true)
 * 2. Legacy global lock on forms without subjectLocks
 * 3. Independent per-subject lock state in form.subjectLocks
 */
export function isPracticalFormSubjectLocked(
  form: Partial<PracticalForm> | null | undefined,
  subject: SubjectTargetInput | null | undefined
): boolean {
  if (!form) return false;
  if (form.isGlobalMarksLocked === true) return true;
  if (isLegacyGlobalMarksLock(form)) return true;

  if (!subject) {
    return isPracticalFormMarksLocked(form);
  }

  const found = findSubjectLockEntry(form, subject);
  if (found) {
    return isSubjectEntryLocked(found.entry);
  }

  return false;
}

/**
 * Checks whether ALL active assigned subjects in a form are locked.
 */
export function areAllActiveSubjectsLocked(
  form: Partial<PracticalForm> | null | undefined
): boolean {
  if (!form) return false;
  const activeSubjects = getEffectiveActiveSubjects(form);
  if (activeSubjects.length === 0) {
    return Boolean(
      form.isGlobalMarksLocked === true ||
        form.isMarksLocked === true ||
        form.status === 'closed' ||
        form.marksLockStatus === 'locked'
    );
  }
  if (form.isGlobalMarksLocked === true || isLegacyGlobalMarksLock(form)) {
    return true;
  }
  return activeSubjects.every((subj) => isPracticalFormSubjectLocked(form, subj));
}

/**
 * Form-level or subject-level lock check.
 * - When `subject` is provided: evaluates ONLY that subject (plus explicit/legacy global lock).
 * - When `subject` is omitted: returns true ONLY when the entire form is locked
 *   (explicit full-form lock, legacy global lock, or ALL active subjects locked).
 */
export function isPracticalFormMarksLocked(
  form: Partial<PracticalForm> | null | undefined,
  subject?: SubjectTargetInput | null
): boolean {
  if (!form) return false;
  if (subject) {
    return isPracticalFormSubjectLocked(form, subject);
  }
  if (form.isGlobalMarksLocked === true) return true;
  if (isLegacyGlobalMarksLock(form)) return true;
  if (hasSubjectLockEntries(form)) {
    return areAllActiveSubjectsLocked(form);
  }
  return Boolean(
    form.isMarksLocked === true || form.status === 'closed' || form.marksLockStatus === 'locked'
  );
}

/**
 * Returns true if the form has at least one locked OR admin-unlocked subject (useful for Admin strips).
 */
export function hasAnyLockedOrUnlockedSubjects(
  form: Partial<PracticalForm> | null | undefined
): boolean {
  if (!form) return false;
  if (isPracticalFormMarksLocked(form) || form.marksLockStatus === 'unlocked') return true;
  if (!form.subjectLocks) return false;
  return Object.values(form.subjectLocks).some(
    (entry) => entry && (entry.isLocked || entry.lockStatus === 'locked' || entry.lockStatus === 'unlocked')
  );
}

/**
 * Resolves the SubjectLockEntry (if any) for a given subject, useful for checking admin-unlocked banner state.
 */
export function isSubjectAdminUnlocked(
  form: Partial<PracticalForm> | null | undefined,
  subject?: SubjectTargetInput | null
): boolean {
  if (!form) return false;
  if (isPracticalFormMarksLocked(form, subject)) return false;
  if (subject) {
    const found = findSubjectLockEntry(form, subject);
    if (found) {
      return found.entry.lockStatus === 'unlocked';
    }
    if (hasSubjectLockEntries(form)) {
      return false;
    }
  }
  return form.marksLockStatus === 'unlocked';
}

export function getLockedSubjectsSummary(form: Partial<PracticalForm> | null | undefined): {
  total: number;
  lockedCount: number;
  unlockedCount: number;
  openCount: number;
  lockedSubjects: PracticalFormSubjectAssignment[];
} {
  const active = getEffectiveActiveSubjects(form);
  const lockedSubjects = active.filter((s) => isPracticalFormSubjectLocked(form, s));
  const unlockedCount = active.filter((s) => isSubjectAdminUnlocked(form, s)).length;
  return {
    total: active.length,
    lockedCount: lockedSubjects.length,
    unlockedCount,
    openCount: Math.max(0, active.length - lockedSubjects.length),
    lockedSubjects,
  };
}

/**
 * Pure state transition for final-submitting & locking a single subject (or default subject)
 * on a PracticalForm without touching unrelated subjects.
 */
export function computeSubjectFinalSubmitUpdate(
  existing: PracticalForm,
  submittedBy: string,
  subjectTarget?: SubjectTargetInput | null,
  now = new Date().toISOString()
): {
  subjectKey: string;
  subjectName: string;
  allLocked: boolean;
  updates: Partial<PracticalForm>;
} {
  const cleanSubmitter = (submittedBy || 'Subject Incharge').trim();
  const activeSubjects = getEffectiveActiveSubjects(existing);

  const norm = normalizeSubjectTarget(subjectTarget);
  const matchedAssignment =
    activeSubjects.find((a) => {
      if (norm.subjectId && a.subjectId && a.subjectId !== 'subj_default' && a.subjectId === norm.subjectId) {
        return true;
      }
      if (norm.subjectCode && a.subjectCode && cleanUpper(a.subjectCode) === cleanUpper(norm.subjectCode)) {
        return true;
      }
      if (norm.subjectName && cleanUpper(a.subjectName) === cleanUpper(norm.subjectName)) {
        return true;
      }
      return false;
    }) || activeSubjects[0];

  const resolvedTarget: SubjectTargetInput = matchedAssignment || subjectTarget || {
    subjectId: existing.subjectId,
    subjectCode: existing.subjectCode,
    subjectName: existing.subjectName,
  };

  const subjectKey = resolveSubjectLockKey(resolvedTarget, existing);
  const existingFound = findSubjectLockEntry(existing, resolvedTarget);
  const finalKey = existingFound?.key || subjectKey;
  const resolvedName = cleanUpper(
    (typeof resolvedTarget === 'string' ? resolvedTarget : resolvedTarget.subjectName) ||
      existing.subjectName ||
      'PRACTICAL'
  );

  const nextSubjectLocks: Record<string, SubjectLockEntry> = {
    ...(existing.subjectLocks || {}),
    [finalKey]: {
      ...(existingFound?.entry || {}),
      subjectKey: finalKey,
      subjectId:
        (typeof resolvedTarget !== 'string' ? resolvedTarget.subjectId : undefined) ||
        existingFound?.entry.subjectId ||
        existing.subjectId,
      subjectCode:
        (typeof resolvedTarget !== 'string' ? resolvedTarget.subjectCode : undefined) ||
        existingFound?.entry.subjectCode ||
        existing.subjectCode,
      subjectName: resolvedName,
      isLocked: true,
      lockStatus: 'locked',
      submittedAt: now,
      submittedBy: cleanSubmitter,
    },
  };

  const simulatedForm: PracticalForm = {
    ...existing,
    subjectLocks: nextSubjectLocks,
    // Locking one subject should never implicitly flip isGlobalMarksLocked true unless already true
    isGlobalMarksLocked: existing.isGlobalMarksLocked === true ? true : false,
  };

  const allLocked =
    existing.isGlobalMarksLocked === true || areAllActiveSubjectsLocked(simulatedForm);

  // Preserve 'unlocked' marker if another subject had been unlocked unless all subjects are now locked
  const nextMarksLockStatus: 'open' | 'locked' | 'unlocked' = allLocked
    ? 'locked'
    : existing.marksLockStatus === 'unlocked'
    ? 'unlocked'
    : 'open';

  const updates: Partial<PracticalForm> = {
    subjectLocks: nextSubjectLocks,
    status: allLocked ? 'closed' : existing.status === 'draft' ? 'published' : 'published',
    isMarksLocked: allLocked,
    marksLockStatus: nextMarksLockStatus,
    isGlobalMarksLocked: existing.isGlobalMarksLocked === true,
    updatedAt: now,
  };

  if (allLocked) {
    updates.finalSubmittedAt = now;
    updates.finalSubmittedBy = cleanSubmitter;
  } else if (!existing.finalSubmittedAt) {
    // Keep form-level finalSubmittedAt untouched if partially submitted; or set only when all locked
    // Do not set global finalSubmittedAt on partial lock so it isn't mistaken for full form completion.
  }

  return {
    subjectKey: finalKey,
    subjectName: resolvedName,
    allLocked,
    updates,
  };
}

/**
 * Pure state transition for Admin unlocking either a single subject or the entire form.
 * Preserves marks and preserves lock states of all non-target subjects.
 */
export function computeAdminUnlockUpdate(
  existing: PracticalForm,
  admin: { uid: string; username: string; reason?: string },
  options?: {
    subjectTarget?: SubjectTargetInput | null;
    unlockAll?: boolean;
  },
  now = new Date().toISOString()
): {
  unlockScope: 'subject' | 'form';
  targetSubjectName?: string;
  targetSubjectKey?: string;
  unlockEntry: MarksUnlockHistoryEntry;
  updates: Partial<PracticalForm>;
} {
  const activeSubjects = getEffectiveActiveSubjects(existing);
  const existingHistory = Array.isArray(existing.unlockHistory) ? existing.unlockHistory : [];
  const nextSubjectLocks: Record<string, SubjectLockEntry> = { ...(existing.subjectLocks || {}) };

  const wasLegacyOrGlobalLock =
    existing.isGlobalMarksLocked === true || isLegacyGlobalMarksLock(existing);

  const wantsSingleSubject =
    !options?.unlockAll && Boolean(options?.subjectTarget) && activeSubjects.length > 0;

  if (wantsSingleSubject && options?.subjectTarget) {
    // If migrating from an old global lock on demand (only when Admin unlocks a specific subject),
    // keep all OTHER active subjects locked in subjectLocks so only the target subject opens.
    if (wasLegacyOrGlobalLock) {
      activeSubjects.forEach((subj) => {
        const k = resolveSubjectLockKey(subj, existing);
        const existingEntry = findSubjectLockEntry(existing, subj);
        const targetKey = existingEntry?.key || k;
        if (!nextSubjectLocks[targetKey]) {
          nextSubjectLocks[targetKey] = {
            subjectKey: targetKey,
            subjectId: subj.subjectId,
            subjectCode: subj.subjectCode,
            subjectName: cleanUpper(subj.subjectName),
            isLocked: true,
            lockStatus: 'locked',
            submittedAt: existing.finalSubmittedAt || existing.updatedAt || now,
            submittedBy: existing.finalSubmittedBy || existing.inchargeName || 'Subject Incharge',
          };
        }
      });
    }

    const norm = normalizeSubjectTarget(options.subjectTarget);
    const matched = activeSubjects.find((a) => {
      if (norm.subjectId && a.subjectId && a.subjectId !== 'subj_default' && a.subjectId === norm.subjectId) {
        return true;
      }
      if (norm.subjectCode && a.subjectCode && cleanUpper(a.subjectCode) === cleanUpper(norm.subjectCode)) {
        return true;
      }
      if (norm.subjectName && cleanUpper(a.subjectName) === cleanUpper(norm.subjectName)) {
        return true;
      }
      return false;
    });

    const foundEntry = findSubjectLockEntry({ ...existing, subjectLocks: nextSubjectLocks }, options.subjectTarget);
    const targetKey = foundEntry?.key || resolveSubjectLockKey(matched || options.subjectTarget, existing);
    const prevEntry = nextSubjectLocks[targetKey] || foundEntry?.entry;
    const targetName = cleanUpper(
      prevEntry?.subjectName || matched?.subjectName || norm.subjectName || existing.subjectName || 'PRACTICAL'
    );
    const targetId = prevEntry?.subjectId || matched?.subjectId || norm.subjectId;
    const targetCode = prevEntry?.subjectCode || matched?.subjectCode || norm.subjectCode;

    nextSubjectLocks[targetKey] = {
      ...(prevEntry || {}),
      subjectKey: targetKey,
      ...(targetId ? { subjectId: targetId } : {}),
      ...(targetCode ? { subjectCode: targetCode } : {}),
      subjectName: targetName,
      isLocked: false,
      lockStatus: 'unlocked',
      unlockedAt: now,
      unlockedBy: admin.username,
      unlockedByUid: admin.uid,
      ...(admin.reason?.trim() ? { reason: admin.reason.trim() } : {}),
    };

    const unlockEntry: MarksUnlockHistoryEntry = {
      unlockedBy: admin.username,
      unlockedByUid: admin.uid,
      unlockedAt: now,
      unlockScope: 'subject',
      subjectKey: targetKey,
      ...(targetId ? { subjectId: targetId } : {}),
      ...(targetCode ? { subjectCode: targetCode } : {}),
      subjectName: targetName,
      ...(prevEntry?.submittedAt || existing.finalSubmittedAt
        ? { previousSubmittedAt: prevEntry?.submittedAt || existing.finalSubmittedAt }
        : {}),
      ...(prevEntry?.submittedBy || existing.finalSubmittedBy
        ? { previousSubmittedBy: prevEntry?.submittedBy || existing.finalSubmittedBy }
        : {}),
      ...(admin.reason?.trim() ? { reason: admin.reason.trim() } : {}),
    };

    const updates: Partial<PracticalForm> = {
      subjectLocks: nextSubjectLocks,
      isGlobalMarksLocked: false,
      status: 'published',
      isMarksLocked: false,
      marksLockStatus: 'unlocked',
      lastUnlockedAt: now,
      lastUnlockedBy: admin.username,
      unlockHistory: [...existingHistory, unlockEntry],
      updatedAt: now,
    };

    return {
      unlockScope: 'subject',
      targetSubjectName: targetName,
      targetSubjectKey: targetKey,
      unlockEntry,
      updates,
    };
  }

  // Full-form Admin unlock (explicit unlockAll OR legacy call without subject target)
  activeSubjects.forEach((subj) => {
    const k = resolveSubjectLockKey(subj, existing);
    const existingFound = findSubjectLockEntry(existing, subj);
    const targetKey = existingFound?.key || k;
    const prevEntry = nextSubjectLocks[targetKey] || existingFound?.entry;
    nextSubjectLocks[targetKey] = {
      ...(prevEntry || {}),
      subjectKey: targetKey,
      subjectId: prevEntry?.subjectId || subj.subjectId,
      subjectCode: prevEntry?.subjectCode || subj.subjectCode,
      subjectName: cleanUpper(prevEntry?.subjectName || subj.subjectName),
      isLocked: false,
      lockStatus: 'unlocked',
      unlockedAt: now,
      unlockedBy: admin.username,
      unlockedByUid: admin.uid,
      ...(admin.reason?.trim() ? { reason: admin.reason.trim() } : {}),
    };
  });

  Object.keys(nextSubjectLocks).forEach((k) => {
    const entry = nextSubjectLocks[k];
    if (entry) {
      nextSubjectLocks[k] = {
        ...entry,
        isLocked: false,
        lockStatus: 'unlocked',
        unlockedAt: now,
        unlockedBy: admin.username,
        unlockedByUid: admin.uid,
      };
    }
  });

  const unlockEntry: MarksUnlockHistoryEntry = {
    unlockedBy: admin.username,
    unlockedByUid: admin.uid,
    unlockedAt: now,
    unlockScope: 'form',
    ...(existing.finalSubmittedAt ? { previousSubmittedAt: existing.finalSubmittedAt } : {}),
    ...(existing.finalSubmittedBy ? { previousSubmittedBy: existing.finalSubmittedBy } : {}),
    ...(admin.reason?.trim() ? { reason: admin.reason.trim() } : {}),
  };

  const updates: Partial<PracticalForm> = {
    subjectLocks: nextSubjectLocks,
    isGlobalMarksLocked: false,
    status: 'published',
    isMarksLocked: false,
    marksLockStatus: 'unlocked',
    lastUnlockedAt: now,
    lastUnlockedBy: admin.username,
    unlockHistory: [...existingHistory, unlockEntry],
    updatedAt: now,
  };

  return {
    unlockScope: 'form',
    unlockEntry,
    updates,
  };
}

/**
 * Returns a Set of uppercase subject names marked as 'archived' (unchecked/removed)
 * inside a parent department PracticalForm.
 */
export function getArchivedSubjectNamesInForm(
  form: Partial<PracticalForm> | null | undefined
): Set<string> {
  const archived = new Set<string>();
  if (!form || !Array.isArray(form.subjectAssignments)) return archived;
  form.subjectAssignments.forEach((a) => {
    if (a?.status === 'archived' && a.subjectName) {
      archived.add(String(a.subjectName).trim().toUpperCase());
    }
  });
  return archived;
}

/**
 * Returns true if the specified subject has been unchecked/archived on the form.
 * If the same subject also has an active assignment entry, it is treated as active.
 */
export function isSubjectArchivedInForm(
  form: Partial<PracticalForm> | null | undefined,
  subjectName?: string | null
): boolean {
  if (!form || !Array.isArray(form.subjectAssignments) || form.subjectAssignments.length === 0) {
    return false;
  }
  const cleanSubj = String(subjectName || '').trim().toUpperCase();
  if (!cleanSubj) return false;
  const matches = form.subjectAssignments.filter(
    (a) => String(a?.subjectName || '').trim().toUpperCase() === cleanSubj
  );
  if (matches.length === 0) return false;
  if (matches.some((a) => a.status !== 'archived')) return false;
  return true;
}

