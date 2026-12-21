import type { PracticalSubject } from '../types';

export const PRACTICAL_SUBJECT_ALIASES: Record<string, string[]> = {
  BOTANY: ['bot', 'bota', 'botny', 'botany', 'plant science'],
  CHEMISTRY: ['che', 'chem', 'chems', 'chemistry', 'chemisty'],
  GEOGRAPHY: ['geo', 'geog', 'geogr', 'geography', 'geograpy'],
  'HOME SCIENCE': [
    'home',
    'hsc',
    'hsci',
    'h sc',
    'home sc',
    'home sci',
    'home science',
    'homescience',
    'homesci',
    'home s',
    'domestic science',
  ],
  PHYSICS: ['phy', 'phys', 'phycs', 'physics', 'phisics'],
  PSYCHOLOGY: ['psy', 'psyc', 'psych', 'psycho', 'psychology', 'pychology'],
  ZOOLOGY: ['zoo', 'zool', 'zoolo', 'zoology', 'zology'],
};

export function cleanSubjectToken(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/\b(MJC|MIC|MDC|AEC|SEC|VAC|DSC|CC|GE|DSE|HONOURS|HONS|HONORS|MAJOR|MINOR|PRACTICAL|PRAC|PAPER|SUB|SUBJECT|LAB)\b/g, ' ')
    .replace(/\b(SEM|SEMESTER)\s*[-:]?\s*[IVX\d]+\b/g, ' ')
    .replace(/\b[IVX]{1,4}\b/g, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^A-Z]+/g, ' ')
    .trim();
}

/**
 * Smart practical subject matcher supporting exact names, subject codes (BOTA/CHEM/GEOG),
 * common college abbreviations (Home Sc., H.Sc., BOT-MJC, PSY), and noisy labels (MJC-5 BOTANY).
 */
export function matchPracticalSubject(
  rawName: string,
  availableSubjects: PracticalSubject[]
): PracticalSubject | null {
  if (!rawName || !Array.isArray(availableSubjects) || availableSubjects.length === 0) return null;

  const upper = rawName.trim().toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]+/g, '');
  const cleaned = cleanSubjectToken(rawName);
  const cleanedCompact = cleaned.replace(/\s+/g, '');

  // 1. Exact name or exact code match
  const exact = availableSubjects.find((s) => {
    const sn = s.name.trim().toUpperCase();
    const sc = String(s.code || '').trim().toUpperCase();
    return sn === upper || (sc && sc === upper);
  });
  if (exact) return exact;

  // 2. Cleaned name or code match (strips MJC-5, PRACTICAL, Roman numerals, etc.)
  if (cleaned) {
    const cleanedHit = availableSubjects.find((s) => {
      const sn = s.name.trim().toUpperCase();
      const sc = String(s.code || '').trim().toUpperCase();
      return (
        sn === cleaned ||
        sn.replace(/\s+/g, '') === cleanedCompact ||
        (sc && (sc === cleaned || sc === cleanedCompact))
      );
    });
    if (cleanedHit) return cleanedHit;
  }

  // 3. Known abbreviation / alias match (e.g. HOME SC -> HOME SCIENCE, BOT-MJC -> BOTANY)
  const tokens = upper.split(/[^A-Z0-9]+/).filter(Boolean);
  for (const subj of availableSubjects) {
    const sn = subj.name.trim().toUpperCase();
    const aliases = PRACTICAL_SUBJECT_ALIASES[sn] || [];
    if (
      aliases.includes(cleaned.toLowerCase()) ||
      aliases.includes(cleanedCompact.toLowerCase()) ||
      aliases.includes(compact.toLowerCase()) ||
      aliases.some((alias) => {
        const aUp = alias.toUpperCase().replace(/\s+/g, '');
        return tokens.includes(aUp) || (aUp.length >= 4 && cleanedCompact.includes(aUp));
      })
    ) {
      return subj;
    }
  }

  // 4. Unambiguous contains match on subject name
  if (cleaned.length >= 3) {
    const partial = availableSubjects.filter((s) => {
      const sn = s.name.trim().toUpperCase();
      return sn.includes(cleaned) || cleaned.includes(sn);
    });
    if (partial.length === 1) return partial[0];
  }

  // 5. Unambiguous 4-char prefix match
  if (cleanedCompact.length >= 3) {
    const prefixHits = availableSubjects.filter((s) =>
      s.name.trim().toUpperCase().replace(/\s+/g, '').startsWith(cleanedCompact.slice(0, 4))
    );
    if (prefixHits.length === 1) return prefixHits[0];
  }

  return null;
}
