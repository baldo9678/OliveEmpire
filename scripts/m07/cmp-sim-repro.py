import json,sys,collections
base=sys.argv[1]; others=sys.argv[2:]
def load(n):
  rows=json.load(open(n+'.json'))['rows']; d=json.load(open(n+'.dump.json'))
  led=collections.Counter((x['at'],x['amt'],x['d']) for x in d['led'])
  return rows,d['fp'],led
R0,F0,L0=load(base)
for o in others:
  R,F,L=load(o)
  rd=[(x['starter'],x['season'],k,x[k],y[k]) for x,y in zip(R0,R) for k in x if x[k]!=y[k]]
  fd=[s0['starter'] for s0,s1 in zip(F0,F) if s0!=s1]
  print(f"{o}: righe annata diverse={len(rd)} impronta (conti, lotti, giornale) diversa per={fd or 'nessuno'} movimenti cassa Nocellara diversi={sum(((L0-L)+(L-L0)).values())}")
  for t in rd[:10]: print('   ',t)
