#!/usr/bin/env python3
"""
diff.py - show exactly what changed between two revisions of a JSON file.

Built for chart_project_rules_and_context.json, but works on any JSON.

    python diff.py OLD.json NEW.json
    python diff.py OLD.json NEW.json --brief          # paths only
    python diff.py OLD.json NEW.json --color always | less -R

Legend:   + added    - removed    ~ changed
Changed text is shown old (red) over new (green) with the changed words
highlighted. Exit code: 0 = identical, 1 = differences, 2 = error.
"""
import argparse
import difflib
import json
import os
import re
import shutil
import sys
import textwrap

ADD, DEL, CHG = "add", "del", "chg"


# ----------------------------------------------------------------- colors --
def make_palette(on):
    def paint(code):
        return (lambda s: f"\033[{code}m{s}\033[0m") if on else (lambda s: s)

    return {
        "add": paint("32"),
        "del": paint("31"),
        "chg": paint("33"),
        "bold": paint("1"),
        "dim": paint("2"),
        "head": paint("1;36"),
        "add_hl": paint("1;30;42"),  # bold black on green
        "del_hl": paint("1;30;41"),  # bold black on red
        "add_b": paint("1;32"),
        "del_b": paint("1;31"),
        "chg_b": paint("1;33"),
    }


# ------------------------------------------------------------------- diff --
def keyed(lst):
    """A list of dicts that all carry a unique string 'id' can be diffed by id."""
    if not lst or not all(isinstance(x, dict) and isinstance(x.get("id"), str) for x in lst):
        return False
    ids = [x["id"] for x in lst]
    return len(ids) == len(set(ids))


def diff(old, new, path=()):
    """Return a list of (op, path, old_value, new_value)."""
    out = []
    if isinstance(old, dict) and isinstance(new, dict):
        for k in new:
            if k not in old:
                out.append((ADD, path + (k,), None, new[k]))
            else:
                out += diff(old[k], new[k], path + (k,))
        for k in old:
            if k not in new:
                out.append((DEL, path + (k,), old[k], None))
    elif isinstance(old, list) and isinstance(new, list):
        if keyed(old) and keyed(new):
            o = {x["id"]: x for x in old}
            n = {x["id"]: x for x in new}
            out += diff(o, n, path)
        elif all(not isinstance(x, (dict, list)) for x in old + new):
            for x in new:
                if x not in old:
                    out.append((ADD, path + ("[]",), None, x))
            for x in old:
                if x not in new:
                    out.append((DEL, path + ("[]",), x, None))
        else:
            for i in range(max(len(old), len(new))):
                seg = path + (f"[{i}]",)
                if i >= len(old):
                    out.append((ADD, seg, None, new[i]))
                elif i >= len(new):
                    out.append((DEL, seg, old[i], None))
                else:
                    out += diff(old[i], new[i], seg)
    elif old != new or type(old) is not type(new):
        out.append((CHG, path, old, new))
    return out


# -------------------------------------------------------------- rendering --
def fmt_path(path, c, op):
    """a.b.c with the final key emphasised and the parents dimmed."""
    if not path:
        return c["bold"]("(root)")
    s = ""
    for seg in path[:-1]:
        s += seg if seg.startswith("[") else ("." if s else "") + seg
    last = path[-1]
    last_txt = last if last.startswith("[") else ("." if s else "") + last
    return c["dim"](s) + c[op + "_b"](last_txt)


def scalar(v):
    return json.dumps(v, ensure_ascii=False)


def tokens(text):
    return re.findall(r"\s+|\S+", text)


def word_diff(old, new):
    """Return (old_tokens, new_tokens), each a list of (text, changed)."""
    a, b = tokens(old), tokens(new)
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    ta, tb = [], []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        ta += [(t, tag != "equal") for t in a[i1:i2]]
        tb += [(t, tag != "equal") for t in b[j1:j2]]
    return ta, tb


def style_tokens(toks, base, hl):
    """Highlight changed words; whitespace is highlighted only between changed words."""
    out = []
    for i, (t, changed) in enumerate(toks):
        if t.isspace():
            inside = 0 < i < len(toks) - 1 and toks[i - 1][1] and toks[i + 1][1]
            out.append((" ", hl if inside else base))
        else:
            out.append((t, hl if changed else base))
    return out


def wrap_styled(toks, width, prefix, pad):
    """Word-wrap (text, style_fn) tokens without breaking colors."""
    lines, cur, n, pending = [], prefix, len(pad), None
    for text, fn in toks:
        if text == " ":
            pending = (text, fn)
            continue
        sp = 1 if pending else 0
        if n + sp + len(text) > width and n > len(pad):
            lines.append(cur)
            cur, n, pending, sp = pad, len(pad), None, 0
        if pending:
            cur += pending[1](pending[0])
            n += 1
            pending = None
        cur += fn(text)
        n += len(text)
    lines.append(cur)
    return lines


def value_lines(v, style, width, indent, sign, c):
    """Lines for a whole added/removed value (string, scalar, dict or list)."""
    pad = " " * indent
    mark = style(sign) + " "
    if isinstance(v, str):
        wrapped = textwrap.wrap(v, max(20, width - indent - 2)) or [""]
        return [pad + (mark if i == 0 else "  ") + style(w) for i, w in enumerate(wrapped)]
    if isinstance(v, (dict, list)):
        body = json.dumps(v, indent=2, ensure_ascii=False).splitlines()
        return [pad + (mark if i == 0 else "  ") + style(l) for i, l in enumerate(body)]
    return [pad + mark + style(scalar(v))]


def render_entry(op, path, old, new, c, width, brief):
    sign = {ADD: "+", DEL: "-", CHG: "~"}[op]
    head = f"  {c[op](sign)} {fmt_path(path, c, op)}"
    if brief:
        return [head]

    # changed scalars that are not strings stay on one line
    if op == CHG and not (isinstance(old, str) and isinstance(new, str)):
        simple = not isinstance(old, (dict, list)) and not isinstance(new, (dict, list))
        if simple:
            return [f"{head}   {c['del'](scalar(old))} {c['dim']('->')} {c['add'](scalar(new))}"]
        return (
            [head]
            + value_lines(old, c["del"], width, 6, "-", c)
            + value_lines(new, c["add"], width, 6, "+", c)
        )

    if op == CHG:  # string -> string: word-level highlight
        ta, tb = word_diff(old, new)
        pad = " " * 8
        lines = [head]
        lines += wrap_styled(style_tokens(ta, c["del"], c["del_hl"]), width, " " * 6 + c["del"]("- "), pad)
        lines += wrap_styled(style_tokens(tb, c["add"], c["add_hl"]), width, " " * 6 + c["add"]("+ "), pad)
        return lines

    if op == ADD:
        return [head] + value_lines(new, c["add"], width, 6, "+", c)
    return [head] + value_lines(old, c["del"], width, 6, "-", c)


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        sys.exit(f"diff.py: file not found: {path}")
    except json.JSONDecodeError as e:
        sys.exit(f"diff.py: {path} is not valid JSON ({e.msg}, line {e.lineno}, column {e.colno})")


def meta_line(old, new, c):
    om = old.get("meta", {}) if isinstance(old, dict) else {}
    nm = new.get("meta", {}) if isinstance(new, dict) else {}
    parts = []
    for key in ("revision", "updated"):
        if key in om or key in nm:
            a, b = om.get(key, "?"), nm.get(key, "?")
            parts.append(f"{key} {c['del'](str(a))} {c['dim']('->')} {c['add'](str(b))}")
    return "   ".join(parts)


def main():
    ap = argparse.ArgumentParser(description="Show what changed between two JSON revisions.")
    ap.add_argument("old", help="older JSON file")
    ap.add_argument("new", help="newer JSON file")
    ap.add_argument("--brief", action="store_true", help="list changed paths only, no values")
    ap.add_argument("--color", choices=["auto", "always", "never"], default="auto",
                    help="colorize output (default: auto; use 'always' when piping into less -R)")
    args = ap.parse_args()

    on = args.color == "always" or (args.color == "auto" and sys.stdout.isatty() and "NO_COLOR" not in os.environ)
    c = make_palette(on)
    width = min(shutil.get_terminal_size((80, 24)).columns, 100)

    old, new = load(args.old), load(args.new)
    changes = diff(old, new)

    rule = c["dim"]("-" * width)
    print(rule)
    print(f"{c['bold']('JSON diff')}  {c['del'](args.old)} {c['dim']('->')} {c['add'](args.new)}")
    ml = meta_line(old, new, c)
    if ml:
        print(ml)
    print(rule)

    if not changes:
        print(c["add"]("\nNo differences.\n"))
        return 0

    # group by top-level section, keeping the order of the newer file
    order = list(new) if isinstance(new, dict) else []
    if isinstance(old, dict):
        order += [k for k in old if k not in order]
    groups = {}
    for ch in changes:
        groups.setdefault(ch[1][0] if ch[1] else "(root)", []).append(ch)

    for sec in sorted(groups, key=lambda k: order.index(k) if k in order else len(order)):
        items = groups[sec]
        print(f"\n{c['head']('# ' + sec)} {c['dim'](f'({len(items)} change' + ('s' if len(items) != 1 else '') + ')')}")
        for op, path, o, n in items:
            print("\n".join(render_entry(op, path, o, n, c, width, args.brief)))

    na = sum(1 for x in changes if x[0] == ADD)
    nd = sum(1 for x in changes if x[0] == DEL)
    nc = sum(1 for x in changes if x[0] == CHG)
    print("\n" + rule)
    print(f"{c['bold']('Summary')}  {c['add_b'](f'+{na} added')}   {c['del_b'](f'-{nd} removed')}   {c['chg_b'](f'~{nc} changed')}")
    print(rule)
    return 1


if __name__ == "__main__":
    sys.exit(main())
