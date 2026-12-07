import csv, io, sys, json
def update(path, updates, key='id'):
    raw = open(path,'rb').read()
    bom = raw.startswith(b'\xef\xbb\xbf')
    text = raw.decode('utf-8-sig')
    rows = list(csv.reader(io.StringIO(text, newline='')))
    hdr = rows[0]; idx = {h:i for i,h in enumerate(hdr)}
    seen=set()
    for r in rows[1:]:
        if r and r[0] in updates:
            for k,v in updates[r[0]].items(): r[idx[k]] = v
            seen.add(r[0])
    missing = set(updates)-seen
    if missing: sys.exit(f'missing {missing}')
    out = io.StringIO(newline='')
    w = csv.writer(out, lineterminator='\r\n'); w.writerows(rows)
    data = out.getvalue().encode('utf-8')
    if bom: data = b'\xef\xbb\xbf'+data
    open(path,'wb').write(data)
    print('updated', len(seen))
if __name__=='__main__':
    update(sys.argv[1], json.load(open(sys.argv[2])))
