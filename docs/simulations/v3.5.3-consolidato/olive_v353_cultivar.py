import numpy as np, numpy_financial as nf, pandas as pd, math
from pathlib import Path
OUT=Path(__file__).parent
# name,country,raw table/oil shares,yield,table fraction,oil yield, fresh table/oil,bulk, nursery factor,fruit g,Qtable,Qoil,systems,care T/I/S
rows=[('Nocellara','IT',3,.5,7000,.8,.16,2.25,1.30,10.5,1.15,8,97,96,'T',(2600,4000,2800)),('Cerignola','IT',2,0,6000,.85,.12,2.4,.65,7,1.2,11,98,85,'T',(2600,4000,2800)),('Coratina','IT',0,3,6500,0,.22,0,1.5,9,1,4,0,98,'TI',(2600,4600,2800)),('Leccino','IT',0,3,7000,0,.18,0,1.15,8.5,1,3,0,95,'TI',(2200,3200,2800)),('Picual','ES',0,32,7500,0,.22,0,1.15,7.5,1,3.5,0,95,'TI',(2200,3400,2800)),('Arbequina','ES',0,12,6000,0,.19,0,.95,6.8,.9,2,0,94,'TIS',(2600,4000,2800)),('Hojiblanca','ES',28,10,7500,.70,.18,1.75,1.05,7.8,1,5,94,94,'TI',(2400,3200,2800)),('Manzanilla','ES',22,1,8000,.8,.17,1.65,.90,7.5,1,5,93,91,'T',(2600,4000,2800)),('Koroneiki','GR',0,9,6500,0,.21,0,1.05,7.5,1,1.5,0,96,'TIS',(2300,3400,2800)),('Tsounati','GR',0,2,8000,0,.22,0,1.15,8.0,1,3,0,95,'T',(1700,4000,2800)),('Kalamon','GR',10,1,6500,.8,.19,1.90,1.10,8.5,1.1,6,96,88,'T',(2600,4000,2800)),('Chalkidiki','GR',12,0,7500,.85,.16,2.0,.90,7.5,1.1,9,97,89,'T',(2600,4000,2800))]
cols='cultivar country raw_m raw_o yield_T table_fraction extraction fresh_m fresh_o bulk nursery fruit_g Q_m Q_o systems care'.split(); d=pd.DataFrame(rows,columns=cols)
for s in ['m','o']:
 w=np.log1p(d['raw_'+s])*np.where(d.country=='IT',1.3,1); d['share_'+s]=w/w.sum()
d['table_t']=d.share_m*900000;d['oil_L']=d.share_o*2.25e9
# all table culls allocated to generic blend (separate pool, reduces dedicated oil requirement pro rata); assumed 80% finished yield
m_fresh=d.table_t/.8; total_table_h=m_fresh/d.table_fraction.replace(0,np.nan); d['table_harvest_t']=total_table_h.fillna(0);d['cull_t']=d.table_harvest_t-m_fresh;d['cull_L']=d.cull_t*1000*d.extraction/.915
# zero baseline share cultivar culls are generic oil, other culls displace proportional demand in generic pool; global mass balance, not exact cultivar target when culls exceed target
# generic oil demand is part of total; use 40% pool and assign residual cultivar targets proportionally
# Use own cultivar target first; excess culls (including zero-target varieties) enter only a generic blend pool.
remaining=(d.oil_L-d.cull_L).clip(lower=0); pool=(d.cull_L-d.oil_L).clip(lower=0).sum(); d['dedicated_oil_L']=remaining*(1-pool/remaining.sum());d['oil_fresh_t']=d.dedicated_oil_L*.915/d.extraction/1000;d['equiv_ha']=(d.table_harvest_t+d.oil_fresh_t)*1000/d.yield_T
nur=[3,5,8,12,17,23,30,38,47,58]; curves={'T':([0,2,3,4,5,6,7,8,9,10,15,80,100],[0,0,.05,.15,.25,.35,.45,.55,.60,.67,1,1,.95]),'I':([0,2,3,5,9,10,15,20,25,35,50,80],[0,.1,.25,.65,1,1,1,1,.95,.85,.65,.3]),'S':([0,2,3,5,9,10,15,20,25],[0,.2,.55,1,1,1,.95,.8,.6])}
scenarios={'bad':(.85,.8,1.1),'base':(1,1,1),'good':(1.15,1.1,1)}
def run(r,s,a,h,scenario,adult=False):
 p,y,c=scenarios[scenario]; j='TIS'.index(s); den=[150,400,1600][j]; prep=[2000,3500,6000][j]; mult=[1,1.45,2][j]; care=r.care[j]; cap=30600 if adult else 7650+3500+prep+den*nur[a-1]*r.nursery; flows=[-cap]; age=a; installed=cap; cum=-cap; pay=None; low=cum
 for t in range(h):
  renew=0
  if (s=='S' and age>=25) or (s=='I' and age>=45):
   renew=prep+den*3*r.nursery+1000; age=1; installed=7650+3500+renew
  f=np.interp(age,*curves[s]); stress=1 if adult or t>=2 else 1-.025*(a-1)/(t+1); qty=r.yield_T*mult*f*stress*y
  frac=r.table_fraction if s=='T' else 0; price=frac*r.fresh_m+(1-frac)*r.fresh_o
  if qty<=0: harvest=0
  elif frac>0: harvest=math.ceil(qty/np.interp(qty/den,[18.333,25.667,36.667,46.667,56.667],[180,200,225,250,270]))*90
  else: harvest=850 if s=='S' else 750
  cf=qty*price*p-(care*(.45+.55*f)+harvest)*c-renew
  flows.append(cf); cum+=cf;low=min(low,cum)
  if cum>=0 and pay is None:pay=t+1
  age+=1
 # conservative cost-based residual, no instant uplift; age decline for trees, irrigation included in residual improvements
 residual=7500+max(0,min(22500,installed-7650))*[.85,.65,.5][j]*np.interp(age,*curves[s]); flows[-1]+=residual*.9
 return dict(cap=cap,tir=nf.irr(flows),van=nf.npv(.15,flows),payback=pay,working=max(0,-low-cap),residual=residual*.9)
res=[]
for r in d.itertuples():
 for s in r.systems:
  for a in range(1,4 if s=='S' else 11):
   for h in [10,20,30]:
    for sc in scenarios: res.append(dict(cultivar=r.cultivar,system=s,age=a,horizon=h,scenario=sc,**run(r,s,a,h,sc)))
 for h in [10,20,30]:
  for sc in scenarios:res.append(dict(cultivar=r.cultivar,system='adult',age=30,horizon=h,scenario=sc,**run(r,'T',30,h,sc,True)))
r=pd.DataFrame(res);r.to_csv(OUT/'Olive_Empire_12cultivar_TIR.csv',index=False)
d['oil_cost_L']=(1000*d.fresh_o+220)/(1000*d.extraction/.915)+.06;d['oil_margin']=(d.bulk-d.oil_cost_L)/d.bulk
# finished table price factor proposal for new cultivars, old from source
factors={'Nocellara':1,'Cerignola':1.1,'Manzanilla':.8,'Kalamon':.95,'Hojiblanca':.85,'Chalkidiki':1.0};d['m_factor']=d.cultivar.map(factors);d['DO_margin']=1-(d.fresh_m+.35)/(.9*3.8*d.m_factor);d['SV_margin']=1-(d.fresh_m+.43)/(.85*3.6*d.m_factor)
d.to_csv(OUT/'Olive_Empire_12cultivar_catalogo.csv',index=False)
b=r[(r.horizon==20)&(r.scenario=='base')];best=b.loc[b.groupby(['cultivar','system']).tir.idxmax()]; print(d[['cultivar','share_m','share_o','oil_margin','DO_margin','SV_margin','equiv_ha']].round(4).to_string(index=False)); print('totals',d[['table_harvest_t','cull_t','cull_L','oil_fresh_t','equiv_ha']].sum());print('best'); print(best[['cultivar','system','age','cap','tir','van','payback','working']].round(3).to_string(index=False)); print('best all'); k=best[best.system!='adult']; k=k.loc[k.groupby('cultivar').tir.idxmax()]; z=r.merge(k[['cultivar','system','age']],on=['cultivar','system','age']);print(z.pivot(index='cultivar',columns=['horizon','scenario'],values='tir').round(3).to_string())
