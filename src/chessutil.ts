import { Chess, SQUARES, type Square } from 'chess.js';
import type { Dests, Key } from '@lichess-org/chessground/types';
import type { Scenario } from './storage';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const EMPTY_PLACEMENT = '8/8/8/8/8/8/8/8';

/** Returns a human-readable problem with the position, or null if it is playable. */
export function positionProblem(fen: string): string | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch (e) {
    return friendly(e instanceof Error ? e.message : String(e));
  }
  const board = chess.board();
  const kings = { w: 0, b: 0 };
  for (const row of board) for (const p of row) if (p?.type === 'k') kings[p.color]++;
  if (kings.w !== 1 || kings.b !== 1) return 'Each side needs exactly one king.';
  for (const file of 'abcdefgh') {
    for (const rank of ['1', '8']) {
      const p = chess.get(`${file}${rank}` as Square);
      if (p?.type === 'p') return 'Pawns can’t stand on the first or last rank.';
    }
  }
  const mover = chess.turn();
  const other = mover === 'w' ? 'b' : 'w';
  const otherKing = SQUARES.find(sq => {
    const p = chess.get(sq);
    return p?.type === 'k' && p.color === other;
  });
  if (otherKing && chess.isAttacked(otherKing, mover)) {
    return `${other === 'w' ? 'White' : 'Black'} is in check but it’s ${mover === 'w' ? 'White' : 'Black'}’s move — check whose turn it is.`;
  }
  return null;
}

function friendly(msg: string): string {
  return 'That position isn’t valid: ' + msg.replace(/^Invalid FEN:\s*/i, '');
}

export function dests(chess: Chess): Dests {
  const d: Dests = new Map();
  for (const sq of SQUARES) {
    const ms = chess.moves({ square: sq, verbose: true });
    if (ms.length) d.set(sq as Key, ms.map(m => m.to as Key));
  }
  return d;
}

export function turnColor(chess: Chess): 'white' | 'black' {
  return chess.turn() === 'w' ? 'white' : 'black';
}

/** Splits a FEN into its parts, filling in defaults for missing fields. */
export function fenParts(fen: string) {
  const [placement = EMPTY_PLACEMENT, turn = 'w', castling = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);
  return { placement, turn: turn === 'b' ? 'b' : 'w', castling, ep, half, full };
}

/** Removes castling rights that the pieces on the board can't actually have. */
export function legalCastling(placement: string, wanted: string): string {
  const chess = new Chess();
  chess.clear();
  try {
    chess.load(`${placement} w - - 0 1`, { skipValidation: true });
  } catch {
    return '-';
  }
  const is = (sq: Square, type: string, color: 'w' | 'b') => {
    const p = chess.get(sq);
    return p?.type === type && p.color === color;
  };
  let out = '';
  if (wanted.includes('K') && is('e1', 'k', 'w') && is('h1', 'r', 'w')) out += 'K';
  if (wanted.includes('Q') && is('e1', 'k', 'w') && is('a1', 'r', 'w')) out += 'Q';
  if (wanted.includes('k') && is('e8', 'k', 'b') && is('h8', 'r', 'b')) out += 'k';
  if (wanted.includes('q') && is('e8', 'k', 'b') && is('a8', 'r', 'b')) out += 'q';
  return out || '-';
}

function pgnEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** PGN for a scenario: its starting position plus any moves played from it. */
export function toPgn(s: Scenario, moves: string[] = [], result = '*', extra: Record<string, string> = {}): string {
  const headers: Record<string, string> = {
    Event: s.title,
    Site: s.source || '?',
    Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    White: '?',
    Black: '?',
    Result: result,
    ...extra,
    SetUp: '1',
    FEN: s.fen,
  };
  const head = Object.entries(headers)
    .map(([k, v]) => `[${k} "${pgnEscape(v)}"]`)
    .join('\n');
  const comment = [s.goal, s.notes].filter(Boolean).join(' — ').replace(/[{}]/g, '');
  return `${head}\n\n${comment ? `{ ${comment} } ` : ''}${movetext(s.fen, moves)} ${result}\n`;
}

/** Numbered SAN movetext, starting from the FEN's move number and side to move. */
export function movetext(fen: string, moves: string[]): string {
  const { turn, full } = fenParts(fen);
  let n = parseInt(full, 10) || 1;
  let white = turn === 'w';
  const out: string[] = [];
  moves.forEach((m, i) => {
    if (white) out.push(`${n}.`);
    else if (i === 0) out.push(`${n}...`);
    out.push(m);
    if (!white) n++;
    white = !white;
  });
  return out.join(' ');
}

/**
 * The main line of a solution written as SAN movetext ("1. Rd1+ Ke7 2. Rd4 (2. Kc7?) ...").
 * Move numbers, {comments} and (variations) are skipped. Stops at the first move that isn't legal.
 */
export function solutionLine(fen: string, text: string): string[] {
  let main = '';
  let depth = 0;
  for (const ch of text.replace(/\{[^}]*\}/g, ' ')) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (!depth) main += ch;
  }
  const chess = new Chess(fen);
  const moves: string[] = [];
  for (const tok of main.split(/\s+/)) {
    const t = tok.replace(/^\d+\.(\.\.)?/, '').replace(/[!?]+$/, '');
    if (!t || /^(\d+\.+|\.\.\.|…|1-0|0-1|1\/2-1\/2|\*)$/.test(t)) continue;
    try {
      moves.push(chess.move(t).san);
    } catch {
      break;
    }
  }
  return moves;
}

/** Splits a (possibly multi-game) PGN file into separate games. */
export function splitPgn(text: string): string[] {
  // Every game in a standard PGN file begins with an [Event "..."] header.
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n(?=[ \t]*\[Event\s)/)
    .map(g => g.trim())
    .filter(Boolean);
}

function header(pgn: string, name: string): string {
  const m = pgn.match(new RegExp(`\\[${name}\\s+"((?:[^"\\\\]|\\\\.)*)"\\]`));
  return m ? m[1].replace(/\\(.)/g, '$1') : '';
}

/** "Woodpecker Easy" → "woodpecker-easy" */
export function tagSlug(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Names some exporters put in when the players aren't known. */
function isPlaceholderName(name: string): boolean {
  return !name || /^(\?|white|black)$/i.test(name.trim());
}

/**
 * Turns each game in a PGN file into a scenario, in file order. By default the scenario is the game's
 * starting position (right for puzzle files); with useFinal, it's the position after the last move.
 *
 * Puzzle collections (Lichess puzzle exports, such as Woodpecker sets) usually give every game the
 * same Event ("Woodpecker Easy") and placeholder player names. Those become "Woodpecker Easy #1",
 * "Woodpecker Easy #2", … in file order, and get tags from the Event ("woodpecker-easy", plus
 * "woodpecker"). Games with real player names keep the old "White – Black, Event" title and get no tags.
 */
export function scenariosFromPgn(text: string, useFinal = false): { items: Partial<Scenario>[]; errors: number } {
  const items: Partial<Scenario>[] = [];
  let errors = 0;
  const games = splitPgn(text);
  const parsed: { game: string; chess: Chess }[] = [];
  for (const game of games) {
    const chess = new Chess();
    try {
      chess.loadPgn(game);
    } catch {
      errors++;
      continue;
    }
    parsed.push({ game, chess });
  }
  // How many readable games share each Event, so a lone game isn't numbered "#1".
  const eventCounts = new Map<string, number>();
  for (const { game } of parsed) {
    const event = header(game, 'Event');
    if (event && event !== '?') eventCounts.set(event, (eventCounts.get(event) ?? 0) + 1);
  }
  const numbered = new Map<string, number>();
  for (const { game, chess } of parsed) {
    const startFen = header(game, 'FEN') || START_FEN;
    const fen = useFinal ? chess.fen() : startFen;
    const white = header(game, 'White');
    const black = header(game, 'Black');
    const players = isPlaceholderName(white) || isPlaceholderName(black) ? '' : `${white} – ${black}`;
    const rawEvent = header(game, 'Event');
    const event = rawEvent && rawEvent !== '?' ? rawEvent : '';
    let title = [players, event].filter(Boolean).join(', ') || 'Imported position';
    const tags: string[] = [];
    if (!players && event && (eventCounts.get(event) ?? 0) > 1) {
      const n = (numbered.get(event) ?? 0) + 1;
      numbered.set(event, n);
      title = `${event} #${n}`;
      const slug = tagSlug(event);
      if (slug) tags.push(slug);
      const family = slug.split('-')[0];
      if (family && family !== slug && !/^\d+$/.test(family)) tags.push(family);
    }
    const solution = useFinal ? '' : movetext(startFen, chess.history());
    items.push({ title, source: header(game, 'Site').replace(/^\?$/, ''), fen, solution, ...(tags.length ? { tags } : {}) });
  }
  return { items, errors };
}
