// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// A space with every field of the format in it, small, for rigs that go through all of them (test-spaces-values-browser.mjs).
// A field somebody adds to spaces/src/model.ts belongs here too.

const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const VTT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

export const fullDoc = () => {
  const comment = (id, more = {}) => ({ id, author: 'Ann', at: '2026-12-01T10:00:00Z', text: 'A remark', replies: [{ id: `${id}r`, author: 'Ben', at: '2026-12-02T10:00:00Z', text: 'An answer' }], ...more })
  const prop = (id, key, value, html) => ({ id, type: 'prop', key, value, html })
  const issue = (id, title, status, more = []) => ({
    id, title, parent: 'work', type: 'task', blocks: [
      prop(`${id}s`, 'status', status, 'Status: Open'), prop(`${id}w`, 'who', 'Ann', 'Who: Ann'), prop(`${id}e`, 'est', 3, 'Estimate: 3'), prop(`${id}d`, 'due', '2026-12-20', 'Due: 2026-12-20'),
      prop(`${id}f`, 'from', '2026-12-10', 'From: 2026-12-10'), prop(`${id}l`, 'tags', ['red', 'x'], 'Tags: red'), ...more, { id: `${id}p`, type: 'p', html: `Text of ${title} #topic` }],
  })
  const view = (id, layout, more = {}) => ({ id, type: 'view', layout, html: `View ${layout}`, groupBy: 'status', sort: [{ key: 'due', dir: 'desc' }], source: { has: 'status' }, ...more })
  return {
    format: 'bento/spaces', version: 1, docId: 'full-space', title: 'Everything', home: 'home', modified: '2026-12-01T00:00:00Z',
    theme: { background: '#ffffff', color: '#1e2a3a', accent: '#f7a600', fontFamily: 'Georgia, serif', headingFamily: 'Georgia, serif', measure: 720, dir: 'ltr' },
    design: 'mine', designs: { mine: { label: 'My design', base: 'studio', light: { paper: '#ffffff', ink: '#111111', accent: '#aa5500' }, dark: { paper: '#111111', ink: '#eeeeee' }, fonts: { body: 'serif', display: 'Mine' }, props: { radius: 4, label: 'caps' } } },
    fonts: [{ family: 'Mine', asset: 'face', weight: '400', style: 'normal' }],
    assets: { pic: GIF, snd: VTT, face: 'data:font/woff2;base64,d09GMgABAAAAAA==' },
    footnotes: { 1: 'A <b>note</b>', two: 'Another' },
    fields: [
      { key: 'status', label: 'Status', vt: 'select', def: 'open', options: [{ id: 'open', label: 'Open', color: '#5b8def', group: 'unstarted' }, { id: 'going', label: 'Going', color: '#f7a600', group: 'started' }, { id: 'done', label: 'Done', color: '#2fa37c', group: 'done' }] },
      { key: 'who', label: 'Who', vt: 'person' }, { key: 'est', label: 'Estimate', vt: 'number' }, { key: 'due', label: 'Due', vt: 'date' }, { key: 'from', label: 'From', vt: 'date' },
      { key: 'tags', label: 'Tags', vt: 'labels', options: [{ id: 'red', label: 'Red', color: '#e5484d' }] },
      { key: 'ok', label: 'OK', vt: 'checkbox' }, { key: 'web', label: 'Web', vt: 'url' }, { key: 'mail', label: 'Mail', vt: 'email' }, { key: 'tel', label: 'Phone', vt: 'phone' }, { key: 'note', label: 'Note', vt: 'text' },
      { key: 'rel', label: 'Blocks', vt: 'relation', to: { has: 'status' }, back: 'Blocked by' }, { key: 'sum', label: 'Sum', vt: 'rollup', rollup: { rel: 'rel', of: 'est', fn: 'sum' } },
      { key: 'calc', label: 'Twice', vt: 'formula', formula: '{Estimate} * 2' },
    ],
    types: { task: { name: 'Task', icon: 'tag', color: '#5b8def', fields: ['status', 'who', 'est'], template: 'tp', parent: 'work', overview: 'work' } },
    templates: [{ id: 'tp', name: 'A template', title: 'New {{date}}', icon: '📄', cover: 'asset:pic', width: 'wide', created: '2026-12-01', blocks: [{ id: 'tpb', type: 'p', html: 'From a template' }] }],
    journalTemplate: 'tp',
    periods: { 'pd-1': { label: 'Week one', from: '2026-12-01', to: '2026-12-14', source: { has: 'status' }, filter: { open: true }, series: '', base: { at: '2026-12-01', n: 4, e: 12, x: 0 } } },
    trail: { '2026-12-01': { n: { open: 3, done: 1 }, e: { open: 9 }, x: 1 }, '2026-12-05': { n: { open: 1, done: 3 }, e: { open: 3 }, s: 2 } },
    revisions: [{ id: 'rv1', at: '2026-12-01T10:00:00Z', label: 'First', body: { doc: { title: 'Earlier' }, order: ['home'], pages: [{ id: 'home', meta: { id: 'home', title: 'Home then', blocks: [] }, order: ['b1'], put: [{ id: 'b1', type: 'p', html: 'Then' }] }] } }],
    pages: [
      {
        id: 'home', title: 'Home', icon: '🏠', cover: 'asset:pic', width: 'wide', aliases: ['Start', 'Top'], design: 'mine', created: '2026-12-01', edited: '2026-12-02', comments: [comment('cp')],
        blocks: [
          { id: 'b1', type: 'p', html: 'Text with <b>bold</b>, <a href="#p/words">a link</a>, <a href="https://example.com/">out</a>, <span class="sp-fg-red">red</span>[^1] and[^two] #topic @2026-12-24 09:00 @Ann', comments: [comment('cb'), comment('cd', { resolved: true })] },
          { id: 'b2', type: 'h1', html: 'Heading one', toggle: true, open: true }, { id: 'b2c', type: 'p', parent: 'b2', html: 'Under it' }, { id: 'b3', type: 'h2', html: 'Heading two' }, { id: 'b4', type: 'h3', html: 'Heading three' },
          { id: 'b5', type: 'bullet', html: 'A point' }, { id: 'b6', type: 'number', html: 'A number' }, { id: 'b7', type: 'todo', html: 'A task', done: true },
          { id: 'b8', type: 'toggle', html: 'Fold', open: true }, { id: 'b8c', type: 'p', parent: 'b8', html: 'Folded' },
          { id: 'b9', type: 'callout', tone: 'warning', icon: '🎉', html: 'Careful' }, { id: 'b10', type: 'quote', html: 'Said' }, { id: 'b11', type: 'code', lang: 'js', html: 'let a = 1 // <b>' },
          { id: 'b12', type: 'diagram', html: 'graph TD<br>A[One]--&gt;|yes|B[Two]' }, { id: 'b13', type: 'math', html: '\\frac{a}{b} + \\text{word}' }, { id: 'b14', type: 'divider' }, { id: 'b15', type: 'toc' },
          { id: 'b16', type: 'table', html: 'a', rows: [['Name', 'Sum'], ['x', '<b>1</b>'], ['y', '2']], cols: [1, 2], colAlign: ['left', 'right'], header: true },
          { id: 'b17', type: 'pagelink', page: 'words', html: 'Words' }, { id: 'b18', type: 'embed', page: 'words', anchor: 'Part', html: 'Words' }, { id: 'b18b', type: 'embed', page: 'words', block: 'w2', html: 'Words' },
          { id: 'b19', type: 'link', url: 'https://example.com/a', title: 'A site', desc: 'About it', site: 'Example', icon: '🌍', image: 'asset:pic', html: 'A site' },
          { id: 'b20', type: 'image', src: 'asset:pic', alt: 'A picture', caption: 'Seen <i>here</i>', width: 60, w: 40, h: 30 }, { id: 'b20r', type: 'image', src: 'https://example.com/p.png', alt: 'Far', caption: 'Away' },
          { id: 'b21', type: 'media', kind: 'audio', src: 'asset:snd', poster: 'asset:pic', caption: 'Heard', controls: true, loop: true, muted: true, autoplay: true, alt: 'Sound', width: 80 },
          { id: 'b21r', type: 'media', kind: 'video', src: 'https://example.com/v.mp4', poster: 'https://example.com/v.png', caption: 'Far film' },
          { id: 'b22', type: 'canvas', html: 'Map', ratio: 1.6 }, { id: 'b22a', type: 'p', parent: 'b22', x: 10, y: 10, w: 30, html: 'Card' }, { id: 'b22b', type: 'callout', tone: 'tip', parent: 'b22', x: 50, y: 40, html: 'Card two' },
          { id: 'b23', type: 'columns' }, { id: 'b23a', type: 'column', parent: 'b23', weight: 2 }, { id: 'b23b', type: 'p', parent: 'b23a', html: 'Left' }, { id: 'b23c', type: 'column', parent: 'b23', weight: 1 }, { id: 'b23d', type: 'p', parent: 'b23c', html: 'Right' },
          { id: 'b24', type: 'later-kind', html: 'Of a later version' }, { id: 'b25', type: 'p', html: '2 + 3 =' },
        ],
      },
      { id: 'words', title: 'Words', parent: 'home', icon: 'book', blocks: [{ id: 'w1', type: 'h2', html: 'Part' }, { id: 'w2', type: 'p', html: 'Home is named here, and #topic' }, { id: 'w3', type: 'p', html: '<a href="#p/home/b1">back</a>' }] },
      {
        id: 'work', title: 'Work', width: 'full', blocks: [
          view('v1', 'board', { filter: { is: { who: ['Ann'] }, any: false } }), view('v2', 'list', { filter: { where: [{ key: 'est', op: 'gt', v: 1 }] } }), view('v3', 'table', { source: { type: 'task' }, filter: { computed: [{ key: 'calc', op: 'gt', v: 1 }] } }), view('v4', 'gallery', { source: { under: 'work' } }),
          view('v5', 'calendar', { groupBy: 'due' }), view('v6', 'gantt', { span: ['from', 'due'] }), view('v7', 'workload', { groupBy: 'who', source: { tag: 'topic' } }),
          { id: 'c1', type: 'chart', kind: 'burndown', html: 'Down', period: 'pd-1' }, { id: 'c2', type: 'chart', kind: 'cfd', html: 'Flow', period: 'pd-1' },
        ],
      },
      issue('i1', 'First', 'open', [prop('i1r', 'rel', ['i2'], 'Blocks: Second'), prop('i1u', 'web', 'https://example.com/', 'Web'), prop('i1m', 'mail', 'a@example.com', 'Mail'), prop('i1t', 'tel', '+41 1', 'Phone'), prop('i1n', 'note', 'Some words', 'Note'), prop('i1k', 'ok', true, 'OK'), prop('i1c', 'calc', null, 'Twice'), prop('i1s2', 'sum', null, 'Sum'), prop('i1x', 'gone', 'odd', 'Gone: odd')]),
      issue('i2', 'Second', 'going'), issue('i3', 'Third', 'done'),
      { id: 'days', title: 'Days', journalHome: true, blocks: [{ id: 'd0', type: 'p', html: '' }] }, { id: 'day', title: '24 December', parent: 'days', journal: '2026-12-24', blocks: [{ id: 'd1', type: 'p', html: 'A day' }] },
      { id: 'old', title: 'Old', archived: true, blocks: [{ id: 'o1', type: 'p', html: 'Put away' }] },
      { id: 'bin', title: 'Binned', trashed: { at: '2026-12-03T10:00:00Z', by: 'Ann' }, blocks: [{ id: 'x1', type: 'p', html: 'Thrown away' }] },
    ],
  }
}
