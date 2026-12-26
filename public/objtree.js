'use strict';
/* Object tree model. Pure functions, no DOM: the page loads it as a plain script (globalThis.ObjTree) and the tests import it
   in Node.

   What is stored. A board's drawings stay one flat array, back to front (the paint order). Each drawing may also carry
     grp:   [{ id, name }, ...]  its groups, outermost first (nested groups, as on TradingView)
     below: '$s' | indicatorId   it is drawn directly beneath that source; absent = above every source
     hide:  true                 hidden from the tree
   so groups need no second store, and an emptied group disappears by itself.

   Sources are the candles ('$s') and the indicators drawn on the price pane, listed back to front.

   The tree. Root list, FRONT first (as the panel shows it):
     { t: 'src', id }  |  { t: 'd', id, d }  |  { t: 'g', id, name, kids: [...] }
   build() makes it from the stored form, flatten() goes back. Every operation edits the tree, so groups can never come apart. */
globalThis.ObjTree = (() => {
  const SERIES = '$s';
  const MAX_DEPTH = 32; // TradingView sets no limit; this only stops a damaged file from recursing for ever
  const uid = () => 'g' + Math.random().toString(36).slice(2, 8);
  const REPLAY = { id: 'greplay', name: 'Bar replay' }; // the group Bar Replay drawings collect in
  const POSITIONS = { id: 'gpositions', name: 'Positions' }; // long and short positions drawn outside replay
  const AUTO = new Map([REPLAY, POSITIONS].map((g) => [g.id, g])); // the automatic folders: their names are fixed

  /* A stored group path made safe. */
  function cleanPath(raw) {
    if (!Array.isArray(raw)) return undefined;
    const out = [], seen = new Set();
    for (const g of raw.slice(0, MAX_DEPTH)) {
      if (!g || typeof g.id !== 'string' || !g.id || seen.has(g.id)) continue;
      seen.add(g.id);
      const name = AUTO.get(g.id)?.name ?? (typeof g.name === 'string' && g.name ? g.name.slice(0, 60) : 'Group');
      out.push({ id: g.id.slice(0, 12), name });
    }
    return out.length ? out : undefined;
  }

  function build(items, sources = [SERIES]) {
    const rank = new Map(sources.map((k, i) => [k, i]));
    const top = []; // back to front: top-level nodes, each with the slot it paints in (sources.length = above all)
    const groups = new Map();
    for (const d of items) {
      const path = d.grp || [];
      if (!path.length) { top.push({ slot: rank.get(d.below) ?? sources.length, n: { t: 'd', id: d.id, d } }); continue; }
      let list = null;
      for (const g of path) {
        let node = groups.get(g.id);
        if (!node) {
          node = { t: 'g', id: g.id, name: g.name, kids: [] };
          groups.set(g.id, node);
          if (list) list.unshift(node); else top.push({ slot: rank.get(d.below) ?? sources.length, n: node });
        }
        list = node.kids;
      }
      list.unshift({ t: 'd', id: d.id, d });
    }
    const back = [];
    for (let s = 0; s <= sources.length; s++) {
      for (const e of top) if (e.slot === s) back.push(e.n);
      if (s < sources.length) back.push({ t: 'src', id: sources[s] });
    }
    return back.reverse();
  }

  /* The drawing objects of a node, back to front. */
  function leaves(node, out = []) {
    if (node.t === 'd') out.push(node.d);
    else if (node.t === 'g') for (let i = node.kids.length - 1; i >= 0; i--) leaves(node.kids[i], out);
    return out;
  }

  /* Tree -> { items (back to front), sources (back to front) }. Writes grp and below into the drawing objects. */
  function flatten(tree) {
    const items = [], sources = [];
    let waiting = []; // drawings that sit beneath the next source in front of them
    const walk = (node, path) => {
      if (node.t === 'd') {
        if (path.length) node.d.grp = path.map((g) => ({ id: g.id, name: g.name })); else delete node.d.grp;
        items.push(node.d); waiting.push(node.d);
      } else for (let i = node.kids.length - 1; i >= 0; i--) walk(node.kids[i], [...path, node]);
    };
    for (let i = tree.length - 1; i >= 0; i--) {
      const n = tree[i];
      if (n.t === 'src') { for (const d of waiting) d.below = n.id; waiting = []; sources.push(n.id); } else walk(n, []);
    }
    for (const d of waiting) delete d.below;
    return { items, sources };
  }

  function find(tree, id, parent = null) {
    for (let i = 0; i < tree.length; i++) {
      const n = tree[i];
      if (n.id === id) return { node: n, list: tree, i, parent };
      if (n.t === 'g') { const r = find(n.kids, id, n); if (r) return r; }
    }
    return null;
  }
  const contains = (node, id) => node.t === 'g' && !!find(node.kids, id);

  /* The selected nodes, front first, without those already inside another selected group. */
  function picked(tree, ids) {
    const want = new Set(ids), out = [];
    const walk = (list) => { for (const n of list) { if (want.has(n.id)) out.push(n); else if (n.t === 'g') walk(n.kids); } };
    walk(tree);
    return out;
  }
  function prune(list) { // a group with nothing left in it goes
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      if (n.t !== 'g') continue;
      prune(n.kids);
      if (!n.kids.length) list.splice(i, 1);
    }
    return list;
  }
  function detach(tree, node) { const f = find(tree, node.id); if (f) f.list.splice(f.i, 1); }

  /* Drag and drop: the nodes go before (in front of) or after (behind) the target, or into a group (at its top). */
  function move(tree, ids, targetId, where) {
    const nodes = picked(tree, ids);
    const target = find(tree, targetId);
    if (!target || !nodes.length || nodes.some((n) => n.id === targetId || contains(n, targetId))) return false;
    if (where === 'into' && target.node.t !== 'g') return false;
    // a source can only live at the root
    const intoGroup = where === 'into' || !!target.parent;
    if (intoGroup && nodes.some((n) => n.t === 'src')) return false;
    for (const n of nodes) detach(tree, n);
    if (where === 'into') target.node.kids.unshift(...nodes);
    else { const t = find(tree, targetId); t.list.splice(t.i + (where === 'after' ? 1 : 0), 0, ...nodes); }
    prune(tree);
    return true;
  }

  /* TradingView's Visual order: front | forward | backward | back, among the node's siblings. */
  function order(tree, ids, op) {
    const nodes = picked(tree, ids);
    if (!nodes.length) return false;
    const before = JSON.stringify(shape(tree));
    const byList = new Map();
    for (const n of nodes) { const f = find(tree, n.id); if (!byList.has(f.list)) byList.set(f.list, []); byList.get(f.list).push(n); }
    for (const [list, sel] of byList) {
      const is = new Set(sel);
      if (op === 'front' || op === 'back') {
        const rest = list.filter((n) => !is.has(n));
        list.splice(0, list.length, ...(op === 'front' ? [...sel, ...rest] : [...rest, ...sel]));
      } else if (op === 'forward') {
        for (let i = 1; i < list.length; i++) if (is.has(list[i]) && !is.has(list[i - 1])) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      } else {
        for (let i = list.length - 2; i >= 0; i--) if (is.has(list[i]) && !is.has(list[i + 1])) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      }
    }
    return JSON.stringify(shape(tree)) !== before;
  }
  const shape = (list) => list.map((n) => (n.t === 'g' ? [n.id, shape(n.kids)] : n.id));

  /* "Create a group of drawings": the group takes the place of the front-most selected object. */
  function group(tree, ids, name, id = uid()) {
    const nodes = picked(tree, ids);
    if (!nodes.length || nodes.some((n) => n.t === 'src')) return null;
    const first = find(tree, nodes[0].id);
    const g = { t: 'g', id, name, kids: [] };
    first.list.splice(first.i, 0, g);
    for (const n of nodes) { detach(tree, n); g.kids.push(n); }
    prune(tree);
    return g;
  }
  function ungroup(tree, id) {
    const f = find(tree, id);
    if (!f || f.node.t !== 'g') return false;
    f.list.splice(f.i, 1, ...f.node.kids);
    return true;
  }
  /* "Group 1", "Group 2", ... the first number not in use. */
  function nextName(tree) {
    const used = new Set();
    const walk = (list) => { for (const n of list) if (n.t === 'g') { used.add(n.name); walk(n.kids); } };
    walk(tree);
    let i = 1;
    while (used.has(`Group ${i}`)) i++;
    return `Group ${i}`;
  }
  /* Copies of drawings brought from elsewhere get their own group ids, so they never merge into a group that is already here. */
  function remap(list, make = uid) {
    const map = new Map([...AUTO.keys()].map((id) => [id, id])); // each automatic folder stays one folder
    for (const d of list) if (d.grp) d.grp = d.grp.map((g) => { if (!map.has(g.id)) map.set(g.id, make()); return { id: map.get(g.id), name: g.name }; });
    return list;
  }

  /* Drawings made in Bar Replay collect in one group. It is an ordinary group with a fixed name, found by its id, so a move is
     followed. Deleted or ungrouped, the next replay drawing starts a new one. `d` takes the group's path and place in the stack. */
  function join(items, d, { id, name } = REPLAY) {
    const mate = items.find((x) => x !== d && x.grp?.some((g) => g.id === id));
    d.grp = mate ? mate.grp.slice(0, mate.grp.findIndex((g) => g.id === id) + 1).map((g) => ({ ...g })) : [{ id, name }];
    if (mate?.below) d.below = mate.below; else delete d.below;
    return d;
  }

  /* The ids of the rows on screen, top to bottom (Shift selects a range of them). */
  function rows(tree, closed, depth = 0, out = []) {
    for (const n of tree) {
      out.push({ n, depth });
      if (n.t === 'g' && !closed.has(n.id)) rows(n.kids, closed, depth + 1, out);
    }
    return out;
  }

  /* "Visibility on intervals": the quick choices, relative to the chart's interval. `unit`/`mult` describe that interval
     and `units` is Drawings.VIS_UNITS; null means "show on all intervals". */
  function visPreset(kind, unit, mult, units) {
    if (kind === 'all') return null;
    const out = {}, at = units.findIndex((u) => u.k === unit);
    units.forEach((u, i) => {
      const on = i === at ? true : kind === 'above' ? i > at : kind === 'below' ? i < at : false;
      if (!u.max) { out[u.k] = on; return; }
      let min = 1, max = u.max;
      if (i === at) { if (kind !== 'below') min = mult; if (kind !== 'above') max = mult; }
      out[u.k] = { on, min, max };
    });
    return out;
  }

  return { SERIES, cleanPath, build, flatten, find, contains, picked, leaves, move, order, group, ungroup, nextName, remap, join, REPLAY, POSITIONS, AUTO, rows, visPreset };
})();
