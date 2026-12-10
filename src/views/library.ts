import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import * as store from '../storage';
import { scenariosFromPgn, toPgn, fenParts } from '../chessutil';
import { h, confirmDialog, dialog, pickFile, saveFile, toast } from '../ui';
import { navigate } from '../router';

export function libraryView(root: HTMLElement): () => void {
  let boards: Api[] = [];
  let query = '';
  let activeTag: string | null = store.getLibraryTag();

  const list = h('div', { class: 'cards' });
  const progress = h('div', { class: 'progress' });
  const chips = h('div', { class: 'chips' });
  const search = h('input', {
    type: 'search',
    placeholder: 'Search title, source, tags…',
    oninput: (e: Event) => {
      query = (e.target as HTMLInputElement).value.toLowerCase();
      renderList();
    },
  });

  root.append(
    h(
      'header',
      { class: 'topbar' },
      h('h1', {}, 'Chess Scenarios'),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'primary', onclick: () => navigate('edit/new') }, '+ New position'),
        h('button', { onclick: doImport }, 'Import'),
        h('button', { onclick: doExport }, 'Export'),
      ),
    ),
    h('div', { class: 'library' }, search, chips, progress, list),
  );

  function destroyBoards() {
    boards.forEach(b => b.destroy());
    boards = [];
  }

  function renderChips(all: store.Scenario[]) {
    const counts = new Map<string, number>();
    for (const s of all) for (const t of s.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const tags = [...counts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 16).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([t]) => t);
    if (activeTag && !counts.has(activeTag)) activeTag = null;
    store.setLibraryTag(activeTag);
    if (activeTag && !tags.includes(activeTag)) tags.unshift(activeTag);
    chips.replaceChildren(
      ...(tags.length ? [h('button', { class: `chip${activeTag ? '' : ' active'}`, onclick: () => selectTag(null) }, `All (${all.length})`)] : []),
      ...tags.map(t => h('button', { class: `chip${t === activeTag ? ' active' : ''}`, onclick: () => selectTag(t === activeTag ? null : t) }, `${t} (${counts.get(t)})`)),
    );
  }

  function selectTag(tag: string | null) {
    activeTag = tag;
    store.setLibraryTag(tag);
    renderList();
  }

  function renderProgress(scope: store.Scenario[]) {
    const solved = scope.filter(store.isSolved).length;
    const next = store.nextUnsolved(scope);
    const label = activeTag ? `“${activeTag}”` : 'your library';
    const pct = scope.length ? Math.round((solved / scope.length) * 100) : 0;
    progress.hidden = !scope.length;
    progress.replaceChildren(
      h(
        'div',
        { class: 'progress-info' },
        h('div', { class: 'progress-text' }, `Solved ${solved} / ${scope.length}`, activeTag ? h('span', { class: 'muted' }, ` · ${activeTag}`) : null),
        h('div', { class: 'progress-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': scope.length, 'aria-valuenow': solved }, h('div', { class: 'progress-fill', style: `width:${pct}%` })),
      ),
      h(
        'div',
        { class: 'progress-actions' },
        h('button', { class: 'primary', disabled: !next, onclick: () => next && navigate(`play/${next.id}`) }, next ? '▶ Next unsolved' : '✓ All solved'),
        h(
          'button',
          {
            disabled: !solved,
            onclick: async () => {
              const msg = `This clears the solved ticks on ${solved} position${solved === 1 ? '' : 's'} in ${label}, so you can start a new cycle. Nothing is deleted.`;
              if (await confirmDialog('Reset solved?', msg, 'Reset')) {
                const n = store.clearSolved(scope.map(s => s.id));
                toast(`Reset ${n} solved tick${n === 1 ? '' : 's'}`);
                renderList();
              }
            },
          },
          '↺ Reset',
        ),
      ),
    );
  }

  function renderList() {
    destroyBoards();
    list.replaceChildren();
    const all = store.loadAll();
    renderChips(all);
    const scope = store.inTag(all, activeTag);
    renderProgress(scope);
    const items = scope.filter(s => !query || [s.title, s.source, s.goal, s.notes, ...s.tags].join(' ').toLowerCase().includes(query));
    if (!items.length) {
      list.append(h('p', { class: 'empty' }, query ? 'No positions match your search.' : 'No positions yet. Tap “New position” to set one up.'));
      return;
    }
    for (const s of items) {
      const boardEl = h('div', { class: 'thumb' });
      const solved = store.isSolved(s);
      const card = h(
        'div',
        { class: `card${solved ? ' solved' : ''}` },
        h(
          'div',
          { class: 'thumb-wrap', onclick: () => navigate(`play/${s.id}`) },
          boardEl,
          solved ? h('span', { class: 'solved-badge', title: 'Solved', 'aria-label': 'Solved' }, '✓') : null,
        ),
        h(
          'div',
          { class: 'card-body' },
          h('h3', { onclick: () => navigate(`play/${s.id}`) }, solved ? h('span', { class: 'solved-tick', 'aria-hidden': 'true' }, '✓ ') : null, s.title),
          s.goal ? h('div', { class: 'goal' }, s.goal) : null,
          s.source ? h('div', { class: 'source' }, s.source) : null,
          s.tags.length ? h('div', { class: 'tags' }, ...s.tags.map(t => h('span', { class: 'tag' }, t))) : null,
          h(
            'div',
            { class: 'card-actions' },
            h('button', { class: 'primary small', onclick: () => navigate(`play/${s.id}`) }, 'Play'),
            h('button', { class: 'small', onclick: () => navigate(`edit/${s.id}`) }, 'Edit'),
            h(
              'button',
              {
                class: 'small danger-text',
                onclick: async () => {
                  if (await confirmDialog('Delete position?', `“${s.title}” will be removed from your library.`, 'Delete', true)) {
                    store.remove(s.id);
                    renderList();
                  }
                },
              },
              'Delete',
            ),
          ),
        ),
      );
      list.append(card);
      boards.push(
        Chessground(boardEl, {
          fen: s.fen,
          viewOnly: true,
          coordinates: false,
          orientation: fenParts(s.fen).turn === 'b' ? 'black' : 'white',
          animation: { enabled: false },
          drawable: { enabled: false },
        }),
      );
    }
  }

  async function doImport() {
    const text = await pickFile('.json,.pgn,.txt,application/json,application/x-chess-pgn,text/plain');
    if (!text) return;
    const trimmed = text.trim();
    if (trimmed.startsWith('[{') || trimmed.startsWith('{') || trimmed === '[]') {
      try {
        const data = JSON.parse(trimmed);
        const items = Array.isArray(data) ? data : data.scenarios;
        const n = store.importMany(items ?? []);
        toast(`Imported ${n} position${n === 1 ? '' : 's'}`);
      } catch {
        toast('That file isn’t a valid backup');
      }
    } else {
      const choice = await dialog(
        'Import PGN',
        'For each game in the file, which position do you want to save?',
        [
          { label: 'Cancel', value: null },
          { label: 'Final position', value: 'final' },
          { label: 'Starting position', value: 'start', primary: true },
        ],
      );
      if (!choice) return;
      const { items, errors } = scenariosFromPgn(text, choice === 'final');
      store.continueNumbering(items, store.loadAll());
      const n = store.importMany(items);
      toast(`Imported ${n} position${n === 1 ? '' : 's'}${errors ? ` (${errors} couldn’t be read)` : ''}`, 3500);
    }
    renderList();
  }

  async function doExport() {
    const all = store.loadAll();
    if (!all.length) return toast('Nothing to export yet');
    const choice = await dialog(
      'Export library',
      'A backup file can be imported back into this app. PGN works with other chess apps such as Lichess.',
      [
        { label: 'Cancel', value: null },
        { label: 'PGN', value: 'pgn' },
        { label: 'Backup file', value: 'json', primary: true },
      ],
    );
    const date = new Date().toISOString().slice(0, 10);
    if (choice === 'json') await saveFile(`chess-scenarios-${date}.json`, JSON.stringify({ version: 1, scenarios: all }, null, 2), 'application/json');
    else if (choice === 'pgn') await saveFile(`chess-scenarios-${date}.pgn`, all.map(s => toPgn(s)).join('\n'), 'application/x-chess-pgn');
  }

  renderList();
  return destroyBoards;
}
