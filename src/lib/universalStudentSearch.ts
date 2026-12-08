export interface UniversalSearchableStudent {
  studentId: string;
  rollNumber: string;
  studentName: string;
  fatherName?: string;
  subject?: string;
  status?: string;
}

export interface UniversalSearchEntry {
  key: string;
  studentId: string;
  rollNumber: string;
  rollUpper: string;
  rollCompact: string;
  rollDigits: string;
  last6: string;
  studentName: string;
  nameLower: string;
  fatherName?: string;
  subject: string;
}

export interface UniversalSearchResult {
  matches: UniversalSearchEntry[];
  totalMatches: number;
}

function compareRollAsc(a: string, b: string): number {
  const sa = String(a ?? '').trim();
  const sb = String(b ?? '').trim();
  const aIsNum = /^\d+$/.test(sa);
  const bIsNum = /^\d+$/.test(sb);
  if (aIsNum && bIsNum) {
    try {
      const ba = BigInt(sa);
      const bb = BigInt(sb);
      if (ba < bb) return -1;
      if (ba > bb) return 1;
      return sa.localeCompare(sb);
    } catch {
      // fallback below
    }
  }
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Builds a pre-normalized, deduplicated in-memory search index from the existing
 * student roster records without modifying or duplicating database records.
 */
export function buildUniversalSearchIndex(
  records: UniversalSearchableStudent[],
  options?: {
    defaultSubject?: string;
    allowedSubjects?: string[];
  }
): UniversalSearchEntry[] {
  const defaultSubj = (options?.defaultSubject || 'PRACTICAL').trim().toUpperCase();
  const allowedSet =
    options?.allowedSubjects && options.allowedSubjects.length > 0
      ? new Set(options.allowedSubjects.map((s) => s.trim().toUpperCase()).filter(Boolean))
      : null;

  const seen = new Set<string>();
  const index: UniversalSearchEntry[] = [];

  for (const item of records) {
    if (item.status === 'removed') continue;
    const rollRaw = String(item.rollNumber ?? '').trim();
    const nameRaw = String(item.studentName ?? '').trim();
    if (!rollRaw && !nameRaw) continue;

    const subject = (item.subject || defaultSubj).trim().toUpperCase();
    if (allowedSet && allowedSet.size > 0 && !allowedSet.has(subject)) {
      continue;
    }

    const rollUpper = rollRaw.toUpperCase();
    const dedupKey = `${subject}::${rollUpper || item.studentId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const rollCompact = rollUpper.replace(/[^A-Z0-9]/g, '');
    const rollDigits = rollUpper.replace(/\D/g, '');
    const last6 = rollDigits.length >= 6 ? rollDigits.slice(-6) : rollCompact.slice(-6);
    const nameLower = nameRaw.replace(/\s+/g, ' ').toLowerCase();

    index.push({
      key: `${subject}::${item.studentId}::${rollUpper}`,
      studentId: item.studentId,
      rollNumber: rollRaw,
      rollUpper,
      rollCompact,
      rollDigits,
      last6,
      studentName: nameRaw,
      nameLower,
      fatherName: item.fatherName ? String(item.fatherName).trim() : undefined,
      subject,
    });
  }

  index.sort((a, b) => {
    const rollCmp = compareRollAsc(a.rollNumber, b.rollNumber);
    if (rollCmp !== 0) return rollCmp;
    return a.subject.localeCompare(b.subject);
  });

  return index;
}

/**
 * Live incremental search supporting:
 * - Full or partial numeric / alphanumeric Roll Number
 * - Last 6 digits of Student Roll Number
 * - Case-insensitive Student Name
 */
export function searchUniversalStudents(
  index: UniversalSearchEntry[],
  query: string,
  options?: {
    activeSubject?: string;
    limit?: number;
  }
): UniversalSearchResult {
  const raw = (query || '').trim();
  if (!raw || index.length === 0) {
    return { matches: [], totalMatches: 0 };
  }

  const qLower = raw.replace(/\s+/g, ' ').toLowerCase();
  const qUpper = raw.toUpperCase();
  const qCompact = qUpper.replace(/[^A-Z0-9]/g, '');
  const qDigits = qUpper.replace(/\D/g, '');
  const activeSubj = (options?.activeSubject || '').trim().toUpperCase();
  const maxLimit = options?.limit ?? 40;

  const scored: Array<{ entry: UniversalSearchEntry; rank: number; inActiveSubj: number }> = [];

  for (const entry of index) {
    const exactRoll =
      entry.rollUpper === qUpper || (qCompact.length > 0 && entry.rollCompact === qCompact);
    const exactLast6 =
      (qCompact.length === 6 && entry.rollCompact.length >= 6 && entry.rollCompact.endsWith(qCompact)) ||
      (qDigits.length === 6 && qDigits === qCompact && entry.rollDigits.length >= 6 && entry.rollDigits.endsWith(qDigits));
    const rollStarts =
      entry.rollUpper.startsWith(qUpper) || (qCompact.length > 0 && entry.rollCompact.startsWith(qCompact));
    const rollEnds =
      entry.rollUpper.endsWith(qUpper) || (qCompact.length > 0 && entry.rollCompact.endsWith(qCompact));
    const rollContains =
      entry.rollUpper.includes(qUpper) || (qCompact.length > 0 && entry.rollCompact.includes(qCompact));
    const nameStarts = entry.nameLower.startsWith(qLower);
    const nameContains = entry.nameLower.includes(qLower);

    if (!rollContains && !nameContains) {
      continue;
    }

    let rank = 6;
    if (exactRoll) rank = 0;
    else if (exactLast6) rank = 1;
    else if (rollStarts) rank = 2;
    else if (rollEnds) rank = 3;
    else if (nameStarts) rank = 4;
    else if (rollContains) rank = 5;

    scored.push({
      entry,
      rank,
      inActiveSubj: activeSubj && entry.subject === activeSubj ? 0 : 1,
    });
  }

  scored.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.inActiveSubj !== b.inActiveSubj) return a.inActiveSubj - b.inActiveSubj;
    return compareRollAsc(a.entry.rollNumber, b.entry.rollNumber);
  });

  return {
    matches: scored.slice(0, maxLimit).map((s) => s.entry),
    totalMatches: scored.length,
  };
}
