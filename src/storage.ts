// Scenario library, stored in the browser's localStorage.
// Use Library → Export regularly as a backup: Safari can clear site data.

export interface Scenario {
  id: string;
  title: string;
  source: string; // e.g. "Capablanca, Chess Fundamentals, p. 42"
  goal: string; // e.g. "White to play and win"
  notes: string;
  solution: string; // optional book solution, free text or SAN moves
  tags: string[];
  fen: string;
  createdAt: number;
  updatedAt: number;
  /** When the position was marked solved (for puzzle training); missing means not solved. */
  solvedAt?: number;
}

const KEY = 'chess-scenarios.v1';
const SEEDED_KEY = 'chess-scenarios.seeded';

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function loadAll(): Scenario[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.map(normalize) : [];
  } catch {
    return [];
  }
}

function saveAll(list: Scenario[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function get(id: string): Scenario | undefined {
  return loadAll().find(s => s.id === id);
}

export function upsert(s: Scenario): void {
  const list = loadAll();
  const i = list.findIndex(x => x.id === s.id);
  s.updatedAt = Date.now();
  if (i >= 0) list[i] = s;
  else list.unshift(s);
  saveAll(list);
}

export function remove(id: string): void {
  saveAll(loadAll().filter(s => s.id !== id));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Continues numbering for imported puzzle collections when the library already has puzzles from the
 * same collection, e.g. importing "import_easy_02.pgn" after "import_easy_01.pgn" carries on from
 * "Woodpecker Easy #65" instead of starting again at "#1".
 */
export function continueNumbering(items: Partial<Scenario>[], existing: Scenario[]): void {
  const groups = new Map<string, Partial<Scenario>[]>();
  for (const it of items) {
    const m = it.title?.match(/^(.*) #(\d+)$/);
    if (!m || !it.tags?.length) continue;
    groups.set(m[1], [...(groups.get(m[1]) ?? []), it]);
  }
  for (const [base, group] of groups) {
    const re = new RegExp(`^${escapeRegExp(base)} #(\\d+)$`);
    let max = 0;
    for (const s of existing) {
      const m = s.title.match(re);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    if (!max) continue;
    for (const it of group) {
      const n = parseInt(it.title!.match(/ #(\d+)$/)![1], 10);
      it.title = `${base} #${max + n}`;
    }
  }
}

/** Adds scenarios, skipping any whose id already exists. Returns the number added. */
export function importMany(items: Partial<Scenario>[]): number {
  const list = loadAll();
  const ids = new Set(list.map(s => s.id));
  let added = 0;
  for (const item of items) {
    const s = normalize(item);
    if (!s.fen || ids.has(s.id)) continue;
    list.push(s);
    ids.add(s.id);
    added++;
  }
  saveAll(list);
  return added;
}

export function normalize(x: Partial<Scenario>): Scenario {
  const now = Date.now();
  return {
    id: x.id || newId(),
    title: x.title || 'Untitled position',
    source: x.source || '',
    goal: x.goal || '',
    notes: x.notes || '',
    solution: x.solution || '',
    tags: Array.isArray(x.tags) ? x.tags.map(String) : [],
    fen: x.fen || '',
    createdAt: x.createdAt || now,
    updatedAt: x.updatedAt || now,
    ...(typeof x.solvedAt === 'number' && x.solvedAt > 0 ? { solvedAt: x.solvedAt } : {}),
  };
}

export function isSolved(s: Scenario): boolean {
  return typeof s.solvedAt === 'number' && s.solvedAt > 0;
}

/** Marks a position solved or not solved, without changing its place in the library. */
export function setSolved(id: string, solved: boolean): void {
  const list = loadAll();
  const s = list.find(x => x.id === id);
  if (!s || isSolved(s) === solved) return;
  if (solved) s.solvedAt = Date.now();
  else delete s.solvedAt;
  saveAll(list);
}

/** Clears the solved flag on the given positions (a new training cycle). Returns how many were cleared. */
export function clearSolved(ids: Iterable<string>): number {
  const set = new Set(ids);
  const list = loadAll();
  let cleared = 0;
  for (const s of list) {
    if (set.has(s.id) && isSolved(s)) {
      delete s.solvedAt;
      cleared++;
    }
  }
  if (cleared) saveAll(list);
  return cleared;
}

/**
 * The next unsolved position in library order within `scope` (e.g. the current tag filter).
 * With afterId, starts looking after that position and wraps round to the start.
 */
export function nextUnsolved(scope: Scenario[], afterId?: string): Scenario | undefined {
  const i = afterId ? scope.findIndex(s => s.id === afterId) : -1;
  const order = i >= 0 ? [...scope.slice(i + 1), ...scope.slice(0, i)] : scope;
  return order.find(s => !isSolved(s));
}

// The tag chip last chosen in the Library, so Play's "Next unsolved" stays within the same set
// and the Library comes back with the same chip selected.
const FILTER_KEY = 'chess-scenarios.libraryTag';

export function getLibraryTag(): string | null {
  try {
    return localStorage.getItem(FILTER_KEY);
  } catch {
    return null;
  }
}

export function setLibraryTag(tag: string | null): void {
  try {
    if (tag) localStorage.setItem(FILTER_KEY, tag);
    else localStorage.removeItem(FILTER_KEY);
  } catch {}
}

/** Positions carrying the tag, in library order (all positions when tag is null). */
export function inTag(list: Scenario[], tag: string | null): Scenario[] {
  return tag ? list.filter(s => s.tags.includes(tag)) : list;
}

export function blank(fen: string): Scenario {
  return normalize({ fen });
}

export interface Pack {
  id: string;
  scenarios: Partial<Scenario>[];
}

const PACKS_KEY = 'chess-scenarios.packs';

/**
 * Adds each built-in collection to the library once. A collection that has already been added
 * isn't added again, so positions the user deleted stay deleted. Returns the number of positions added.
 */
export function addNewPacks(packs: Pack[]): number {
  let done: string[] = [];
  try {
    done = JSON.parse(localStorage.getItem(PACKS_KEY) || '[]');
  } catch {}
  // Libraries created before collections existed already got the samples on first run.
  if (localStorage.getItem(SEEDED_KEY) && !done.includes('samples')) done.push('samples');
  let added = 0;
  for (const p of packs) {
    if (done.includes(p.id)) continue;
    added += importMany(p.scenarios);
    done.push(p.id);
  }
  localStorage.setItem(PACKS_KEY, JSON.stringify(done));
  localStorage.setItem(SEEDED_KEY, '1');
  return added;
}

/** Ask Safari to keep our data rather than evicting it under storage pressure. */
export function requestPersistence(): void {
  navigator.storage?.persist?.().catch(() => {});
}
