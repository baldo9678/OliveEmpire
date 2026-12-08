#!/usr/bin/env python3
"""Manifest OE-001…OE-100: confronta i file caricati con UX_Registry.json.

Uso: python3 scripts/m11/ux-manifest.py
Scrive docs/UX_Mockup_Manifest.json e docs/UX_Mockup_Manifest.md.
Sola lettura sui file grafici: non sposta, rinomina né apre le immagini
(legge solo intestazione per formato e dimensioni).
"""
import hashlib, json, os, re, struct, subprocess, sys
from collections import defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SEARCH_DIRS = ['references/ux', 'references/ux_import', 'references/ux_imports', 'references']
EXT_OK = {'.png'}
EXT_IMG = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.svg'}
PAT = re.compile(r'(?i)\bOE[\s_\-]?0*(\d{1,3})\b')


def head_info(path):
    with open(path, 'rb') as f:
        b = f.read(32)
    if b[:8] == b'\x89PNG\r\n\x1a\n' and len(b) >= 24:
        w, h = struct.unpack('>II', b[16:24])
        return 'png', w, h
    if b[:3] == b'\xff\xd8\xff':
        return 'jpeg', None, None
    if b[:4] == b'RIFF' and b[8:12] == b'WEBP':
        return 'webp', None, None
    return 'sconosciuto', None, None


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 16), b''):
            h.update(chunk)
    return h.hexdigest()


def main():
    reg = json.load(open(os.path.join(ROOT, 'docs/UX_Registry.json'), encoding='utf-8'))
    screens = {s['id']: s for s in reg['screens']}
    try:
        head = subprocess.check_output(['git', '-C', ROOT, 'rev-parse', '--short', 'HEAD'], text=True).strip()
    except Exception:
        head = None

    found = []
    seen = set()
    for d in SEARCH_DIRS:
        p = os.path.join(ROOT, d)
        if not os.path.exists(p):
            continue
        walker = os.walk(p) if os.path.isdir(p) else [(os.path.dirname(p), [], [os.path.basename(p)])]
        for dp, dn, fn in walker:
            if d == 'references' and os.path.relpath(dp, ROOT) != 'references':
                dn[:] = []
            for n in fn:
                full = os.path.join(dp, n)
                rel = os.path.relpath(full, ROOT)
                if rel in seen or n == '.gitkeep':
                    continue
                ext = os.path.splitext(n)[1].lower()
                if ext not in EXT_IMG and not PAT.search(n):
                    continue
                seen.add(rel)
                found.append(rel)

    by_id = defaultdict(list)
    unmatched = []
    for rel in sorted(found):
        n = os.path.basename(rel)
        m = PAT.findall(n)
        ids = sorted({f'OE-{int(x):03d}' for x in m if 1 <= int(x) <= 100})
        if len(ids) != 1:
            unmatched.append({'path': rel, 'reason': 'nessun ID OE valido' if not ids else 'più ID nel nome: ' + ','.join(ids)})
            continue
        by_id[ids[0]].append(rel)

    hashes = defaultdict(list)
    entries = []
    for sid in sorted(screens):
        exp = screens[sid].get('mockup')
        files = by_id.get(sid, [])
        info = []
        for rel in files:
            full = os.path.join(ROOT, rel)
            fmt, w, h = head_info(full)
            digest = sha(full)
            hashes[digest].append(rel)
            ext = os.path.splitext(rel)[1].lower()
            issues = []
            if ext not in EXT_OK:
                issues.append(f'estensione {ext} non conforme (attesa .png)')
            if fmt != 'png':
                issues.append(f'contenuto {fmt}, atteso PNG')
            if os.path.basename(rel) != f'{sid}.png':
                issues.append(f'nome non canonico (atteso {sid}.png)')
            if rel != exp:
                issues.append(f'collocazione diversa da {exp}')
            info.append({'path': rel, 'format': fmt, 'width': w, 'height': h,
                         'bytes': os.path.getsize(full), 'sha256': digest, 'issues': issues})
        if not files:
            status = 'mancante'
        elif len(files) > 1:
            status = 'ambiguo'
        elif info[0]['issues']:
            status = 'presente_non_conforme'
        else:
            status = 'presente'
        entries.append({'id': sid, 'label': screens[sid].get('label'), 'expected': exp,
                        'status': status, 'files': info, 'audit': 'non_auditata'})

    dups = [v for v in hashes.values() if len(v) > 1]
    counts = defaultdict(int)
    for e in entries:
        counts[e['status']] += 1
    out = {'generated_from_commit': head, 'registry_screens': len(screens),
           'search_dirs': SEARCH_DIRS, 'counts': dict(counts),
           'unmatched_files': unmatched, 'duplicate_content': dups, 'screens': entries,
           'note': 'Stato grafico non_auditata: il manifest verifica presenza, nome e formato, non la conformità visiva (M12).'}
    with open(os.path.join(ROOT, 'docs/UX_Mockup_Manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write('\n')

    L = ['# Manifest mockup OE-001…OE-100', '',
         f'Generato da `scripts/m11/ux-manifest.py` sul commit `{head}`. Fonte dei percorsi attesi: `docs/UX_Registry.json` (campo `mockup`).',
         'Il manifest controlla presenza, collocazione, nome e formato. Non apre le immagini e non sostituisce l\'audit grafico (M12): ogni schermata resta `non_auditata`.', '',
         '## Riepilogo', '']
    for k in ('presente', 'presente_non_conforme', 'ambiguo', 'mancante'):
        L.append(f'- {k}: {counts.get(k, 0)}')
    L.append(f'- file non associabili: {len(unmatched)}')
    L.append(f'- contenuti duplicati: {len(dups)}')
    L += ['', f'Cartelle esaminate: {", ".join("`"+d+"`" for d in SEARCH_DIRS)}.', '']
    if unmatched:
        L += ['## File non associabili', ''] + [f'- `{u["path"]}`: {u["reason"]}' for u in unmatched] + ['']
    if dups:
        L += ['## Duplicati di contenuto', ''] + ['- ' + ', '.join(f'`{p}`' for p in d) for d in dups] + ['']
    L += ['## Elenco', '', '| ID | Schermata | Atteso | Stato | File trovati / problemi |', '|---|---|---|---|---|']
    for e in entries:
        det = '; '.join(f'`{i["path"]}`' + (' (' + ', '.join(i['issues']) + ')' if i['issues'] else '') for i in e['files']) or '—'
        L.append(f'| {e["id"]} | {e["label"]} | `{e["expected"]}` | {e["status"]} | {det} |')
    with open(os.path.join(ROOT, 'docs/UX_Mockup_Manifest.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(L) + '\n')
    print(json.dumps(out['counts']), 'unmatched', len(unmatched), 'dups', len(dups))


if __name__ == '__main__':
    sys.exit(main())
