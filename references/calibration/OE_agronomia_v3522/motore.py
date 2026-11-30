import pathlib,re,argparse
import numpy as np,pandas as pd
from scipy.special import ndtr
from agri_jobs import operations, WORK, HARVEST as HARV
P=pathlib.Path(__file__).parent
M=P.parent/'Olive_Empire_Master_v3.5.21.md'
# Seed sintetici, NON osservazioni climatiche. Coordinate rappresentative approssimate.
G=[(37.68,12.79,550,110),(38.12,13.36,650,130),(37.31,13.58,480,100),(37.50,15.09,500,120),(41.27,15.90,480,105),(41.29,15.77,465,105),(41.33,15.71,470,105),(41.36,16.09,475,105),(41.15,16.41,570,120),(41.23,16.30,540,115),(41.22,16.06,500,110),(41.12,16.49,590,125),(43.58,11.31,850,155),(42.74,12.74,830,150),(42.43,13.99,750,145),(43.52,13.24,780,145),(37.72,-3.97,580,140),(37.99,-3.47,560,130),(38.01,-3.37,550,130),(38.12,-3.08,650,145),(41.54,.92,400,100),(41.14,1.05,520,125),(41.05,-.13,390,95),(36.97,-2.21,220,75),(37.41,-4.49,600,140),(37.02,-4.56,570,140),(37.29,-4.88,590,140),(37.17,-4.15,550,130),(37.18,-5.78,570,140),(37.26,-5.55,560,135),(37.37,-5.75,570,140),(37.12,-5.45,630,145),(36.80,21.96,760,150),(35.21,26.10,470,110),(35.49,23.65,720,145),(37.67,21.44,850,160),(35.33,23.74,850,170),(35.29,24.88,780,160),(37.07,22.43,690,140),(37.51,22.37,780,150),(37.04,22.11,780,160),(36.76,22.56,670,140),(38.62,21.41,960,180),(38.92,22.61,620,130),(40.38,23.44,650,130),(40.29,23.54,570,120),(40.29,23.34,560,120),(40.24,23.28,540,115)]
D=[('Nocellara','T',2,1.2,.4,1.2,650),('Cerignola','T',2.2,1.3,.45,1.4,700),('Coratina','T',1.5,.9,.25,.65,500),('Coratina','I',.6,.4,.1,.3,650),('Leccino','T',1.4,.85,.25,.6,500),('Leccino','I',.6,.35,.1,.3,600),('Picual','I',.6,.4,.12,.35,650),('Arbequina','S',.18,.12,.04,.10,700),('Hojiblanca','T',1.8,1.1,.35,1,600),('Hojiblanca','I',.75,.45,.15,.4,650),('Manzanilla','T',1.8,1.1,.4,1.1,650),('Koroneiki','I',.55,.35,.1,.3,600),('Koroneiki','S',.18,.11,.035,.09,700),('Tsounati','T',1.4,.8,.2,.6,500),('Kalamon','T',2,1.1,.4,1.2,650),('Chalkidiki','T',2.1,1.2,.4,1.3,650)]
RAIN=np.array([75,60,55,40,25,10,5,10,35,70,80,85])/550
ET=np.array([.025,.035,.055,.08,.115,.145,.16,.145,.10,.07,.045,.025]); ET/=ET.sum()
DAYS=np.array([31,28,31,30,31,30,31,31,30,31,30,31])
MODES={'CT_ordinario':1,'proprio_S':0,'proprio_M':1,'proprio_L':2}
def inputs():
 if not M.exists():return pd.read_csv(P/'clima_48_seed.csv'),pd.read_csv(P/'profili_cultivar.csv')
 text=M.read_text(); ds=[]; cv={}
 for l in text.splitlines():
  x=[a.strip() for a in l.strip('|').split('|')]
  if re.match(r'^\| (IT|ES|GR)-[A-Z]+-\d\d \|',l):ds.append(x[:3])
  if len(x)==11 and x[3].isdigit() and re.match(r'^\| (Nocellara|Cerignola|Coratina|Leccino|Picual|Arbequina|Hojiblanca|Manzanilla|Koroneiki|Tsounati|Kalamon|Chalkidiki) \| (IT|ES|GR) \|',l):cv[x[0]]=[float(x[3]),0 if x[6]=='—' else float(x[6]),float(x[7]),float(x[8]),0 if x[9]=='—' else float(x[9]),float(x[10])]
 assert len(ds)==48 and len(cv)==12
 climate=pd.DataFrame([(*x,*g) for x,g in zip(ds,G)],columns=['district_id','localita','cultivar','lat','lon','mean_mm','sd_mm']);climate['source']='SYNTHETIC_GAME_SEED'
 for i,v in enumerate(RAIN):climate[f'm{i+1:02d}_mean_mm']=climate.mean_mm*v
 sig=np.sqrt(np.log1p((climate.sd_mm/climate.mean_mm)**2));climate['p05_mm']=np.exp(np.log(climate.mean_mm)-sig**2/2-1.645*sig);climate['p95_mm']=np.exp(np.log(climate.mean_mm)-sig**2/2+1.645*sig);climate.to_csv(P/'clima_48_seed.csv',index=False)
 profiles=[]
 for c,t,*dose,w in D:
  y,pt,po,weight,q,qo=cv[c];den={'T':150,'I':400,'S':1600}[t];profiles.append((c,t,den,y*{'T':1,'I':1.45,'S':2}[t],pt if t=='T' else 0,po,weight,q,qo,*dose,w))
 p=pd.DataFrame(profiles,columns=['cultivar','tech','density','potential_kg_ha','price_table','price_oil','weight_g','qtable','qoil','CO01','CO02','CO03','CO04','water_mm']);p['fert_eur_ha']=p.density*(p[['CO01','CO02','CO03','CO04']].to_numpy()@np.array([.7,1.2,1.8,2.1]));p.to_csv(P/'profili_cultivar.csv',index=False);return climate,p

# dose fractions CO01..04, annual irrigation allocation fraction, phytosanitary events,
# efficacy timing multiplier for each fertilizer. Program 'ritardo' is a sensitivity test.
PROGRAMS={
 'trascurato':(.5,.5,.5,.25,.35,1,1,1,1,1),
 'economico':(.65,.85,.85,.55,.65,2,1,1,1,1),
 'bilanciato':(.75,.85,.85,.75,.75,2,1,1,1,1),
 'qualita':(1,1,1,1,1,3,1,1,1,1),
 'ritardo':(1,1,1,1,1,3,.85,.85,.60,.60),
 'senza_irrigazione':(1,1,1,1,0,3,1,1,1,1),
 'CO04_meta':(1,1,1,.5,1,3,1,1,1,1),
 'CO03_meta':(1,1,.5,1,1,3,1,1,1,1),
 'CO04_zero':(1,1,1,0,1,3,1,1,1,1)}
MONTH=np.repeat(np.arange(12),4)
DT=np.repeat(DAYS/4,4)
ET48=np.repeat(ET/4,4)
IRRIGATION={'CT':(.40,0,0),'propria':(.28,3500,3500/15+.01*3500)} # tariff incl water; capex; annual fixed cost incl depreciation and maint.

def get_weather(cl,years,seed,historical):
 rng=np.random.default_rng(seed); mean=cl.mean_mm.to_numpy(); sd=cl.sd_mm.to_numpy(); sig=np.sqrt(np.log1p((sd/mean)**2))
 if historical:
  raw=pd.read_csv(P/'clima_storico_giornaliero.csv');raw.date=pd.to_datetime(raw.date)
  assert not raw.duplicated(['district_id','date']).any();assert len(raw)==48*len(pd.date_range('1991-01-01','2020-12-31'))
  assert np.isfinite(raw[['rain_mm','et0_mm','tmax_c','tmin_c']].to_numpy()).all()
  raw['year']=raw.date.dt.year; raw['slot']=(raw.date.dt.month-1)*4+np.minimum(3,(raw.date.dt.day-1)*4//raw.date.dt.days_in_month)
  gr=raw.groupby(['year','district_id','slot'])[['rain_mm','et0_mm']].sum(); idx=pd.MultiIndex.from_product([range(1991,2021),cl.district_id,range(48)],names=['year','district_id','slot']); data=gr.reindex(idx).to_numpy().reshape(30,48,48,2); assert np.isfinite(data).all()
  # Sample the same historical year jointly for all districts, preserving regional co-movement.
  select=rng.integers(0,30,years); mean=data[:,:,:,0].sum(2).mean(0); rain=data[select,:,:,0]; et0=data[select,:,:,1]; meanrain=data[:,:,:,0].mean(0); meanet=data[:,:,:,1].mean(0); etshape=et0/meanet.sum(1)[None,:,None];
  raw['hot']=((raw.date.dt.month.isin([4,5])&(raw.tmax_c>=32))|(raw.date.dt.month.isin([6,7,8,9])&(raw.tmax_c>=35))).astype(int); h=raw.groupby(['year','district_id']).hot.sum().reindex(pd.MultiIndex.from_product([range(1991,2021),cl.district_id])).to_numpy().reshape(30,48);hot=np.minimum(.12,h[select]/180*.25)
  return rain,etshape,meanrain,meanet/meanet.sum(1)[:,None],mean,hot
 # Provisional climate only. No claims of station or reanalysis measurements.
 z=.65*rng.normal(size=(years,3))[:,np.repeat(np.arange(3),16)]+np.sqrt(1-.65**2)*rng.normal(size=(years,48));tot=np.exp(np.log(mean)-sig**2/2+z*sig)
 frac=RAIN*rng.lognormal(0,.35,(years,48,12)); monthly=tot[:,:,None]*frac/frac.sum(2,keepdims=True)
 # rainfall is clustered into sub-month windows (not a uniform drizzle)
 share=rng.gamma(1.6,1,(years,48,12,4));share/=share.sum(3,keepdims=True);rain=(monthly[:,:,:,None]*share).reshape(years,48,48)
 return rain,np.broadcast_to(ET48,(years,48,48)),mean[:,None]*np.repeat(RAIN/4,4),np.broadcast_to(ET48,(48,48)),mean,np.zeros((years,48))

def normal_quota(need,rain,etshape):
 """Ordinary supplemental irrigation need from a seasonal soil ledger, not annual rainfall subtraction.
 10% buffer, never more than 85% of crop demand. Irrigation is a right, not an automatic purchase.
 """
 w=np.full(len(need),70.);b=np.zeros_like(w)
 for y in range(2):
  b[:]=0
  for k,m in enumerate(MONTH):
   w=np.minimum(100,w+.85*rain[:,k]); ir=np.where((m>=2)&(m<=9)&(w<70),np.minimum(5*DT[k],np.maximum(0,(85-w)/.9)),0); b+=ir;w=np.minimum(100,w+.9*ir);w-=np.minimum(w,need*etshape[:,k]*np.minimum(1,w/30))
 return np.minimum(.85*need,np.maximum(80,1.10*b))

def run(years=260,seed=3522,historical=False):
 cl,p=inputs();rng=np.random.default_rng(seed+1);rain,etshape,meanrain,meanet,normal,extraheat=get_weather(cl,years,seed,historical)
 rows=[]
 for j,x in p.iterrows():
  for di in np.flatnonzero(cl.cultivar.to_numpy()==x.cultivar):
   for name,prog in PROGRAMS.items():
    for mode in MODES:
     for ha in [10,50,250,1000]:
      for im in IRRIGATION:rows.append((j,di,name,mode,ha,im,*prog))
 s=pd.DataFrame(rows,columns=['profile','district','program','mode','ha','irrigation_mode','d1','d2','d3','d4','coverage','fito_n','t1','t2','t3','t4']).join(p,on='profile');N=len(s);di=s.district.to_numpy();table=s.price_table.to_numpy()>0;tech=s.tech.to_numpy();ha=s.ha.to_numpy();pot=s.potential_kg_ha.to_numpy();need=s.water_mm.to_numpy();d=s[['d1','d2','d3','d4']].to_numpy();time_eff=s[['t1','t2','t3','t4']].to_numpy();f=np.interp(d,[0,.25,.5,.75,1,1.25,1.5,2],[0,.35,.65,.85,1,1,.9,.7])*time_eff
 dose=s[['CO01','CO02','CO03','CO04']].to_numpy()*d*s.density.to_numpy()[:,None]; purchase=dose*ha[:,None]; discounts=np.interp(purchase,[100,500,1000,5000,10000,25000,50000],[0,.03,.05,.10,.15,.20,.25]); fert=(dose*np.array([.7,1.2,1.8,2.1])*(1-discounts)).sum(1)
 op=np.array([operations(float(a),t,m,bool(b),int(n),tuple(x),c) for a,t,m,b,n,x,c in zip(ha,tech,s['mode'],table,s.fito_n,dose,s.cultivar)]);app,prune,dep,maint,capex,fleet,pruneteams,harvestunits,ctfleet=op.T;own=s['mode'].ne('CT_ordinario').to_numpy();mi=np.array([MODES[m] for m in s['mode']]);iw=np.array([IRRIGATION[x] for x in s.irrigation_mode]);water_tariff,water_capex,water_fixed=iw.T;dep+=np.where(water_capex>0,3500/15,0);maint+=np.where(water_capex>0,35,0)
 quota_normal=normal_quota(need,meanrain[di],meanet[di]);water=np.full(N,70.);health=np.full(N,.95);reserve=np.full(N,75.);fertility=np.full(N,.8)
 columns=['yield_kg_ha','mensa_kg_ha','oil_kg_ha','reject_kg_ha','large_kg_ha','medium_kg_ha','small_kg_ha','weight_g_final','fruit_count_ha','revenue_eur_ha','opex_eur_ha','margin_after_dep_eur_ha','water_m3_ha','summer_water_coverage','health','fert_eur_ha_actual','application_eur_ha','fito_eur_ha','pruning_eur_ha','harvest_eur_ha','irrigation_eur_ha','maintenance_eur_ha','soil_fertility','reserves']
 total=np.zeros((N,len(columns))); dry_tot=np.zeros((N,5)); normal_tot=np.zeros((N,5));dry_n=np.zeros(N);normal_n=np.zeros(N);series=[];ledger_max=0.;mass_max=0.
 coverage=s.coverage.to_numpy();fito_n=s.fito_n.to_numpy();trigger=np.where(coverage>.9,70,np.where(coverage>.5,50,30));target=np.where(coverage>.9,85,np.where(coverage>.5,65,45));
 for y in range(years):
  ratio=rain[y].sum(1)[di]/normal[di];dry=np.select([ratio<.45,ratio<.65,ratio<.8],[3,2,1],default=0);heat=np.minimum(.35,np.maximum(np.array([0,.05,.12,.25])[dry],extraheat[y,di]));limit=quota_normal*np.array([1,.8,.6,.35])[dry]*coverage;bought=np.zeros(N);wp=np.zeros((N,3));rp=np.zeros((N,3));earlywater=np.zeros(N);health_start=health.copy()
  for k,m in enumerate(MONTH):
   before=water.copy();r=.85*rain[y,di,k];overflow=np.maximum(0,water+r-100);water=np.minimum(100,water+r);et=need*etshape[y,di,k]*(1+heat*.45)
   request=np.where((m>=2)&(m<=9)&(water<trigger),np.minimum(5*DT[k],np.maximum(0,(target-water)/.9)),0);irrig=np.minimum(request,np.maximum(0,limit-bought));bought+=irrig;overflow+=np.maximum(0,water+.9*irrig-100);water=np.minimum(100,water+.9*irrig);actual=np.minimum(water,et*np.minimum(1,water/30));water-=actual;ledger_max=max(ledger_max,float(np.max(np.abs(before+r+.9*irrig-overflow-actual-water))))
   phase=0 if m in (3,4,5) else 1 if m in (6,7,8) else 2
   if m in (3,4,5,6,7,8,9):wp[:,phase]+=actual;rp[:,phase]+=et
   if m<=3:earlywater+=r+.9*irrig
  wf=np.clip(np.divide(wp,rp,out=np.ones_like(wp),where=rp>0),0,1);uptake=.85+.15*np.minimum(1,earlywater/120);nf=f.copy();nf[:,:2]*=uptake[:,None];fertility=np.clip(.65*fertility+.35*(.4+.6*nf[:,0]),.35,1)
  disease=np.where(rng.random(48)[di]<.35,.15*(1-.65*np.minimum(1,fito_n/3)),0)
  # Damage affects sanitary quality now and tree health for the following season. No duplicate old F_management.
  health=np.clip(health+.09*(.5+.5*nf[:,0])-.18*(1-wf[:,1])**1.5-.07*heat-disease,.35,1)
  alt=.65+.006*reserve;pruning=.85 if y%2==0 else 1.25
  # Flowering / fruit set determine number; drought during fruit development can cause fruit drop.
  fruitset=(.55+.45*nf[:,2])*(.75+.25*nf[:,1])*(.50+.50*wf[:,0])*health_start*alt*pruning
  retention=(1-.30*(1-wf[:,1])**1.4)*(1-heat)*(1-disease)
  cf=np.clip(fruitset*retention,0,1.5)
  # Cultivars for oil are less dependent on caliber-specific nutrient CO04 than table varieties.
  nutrient_floor=np.where(table,.45,.70);water_floor=np.where(table,.65,.75)
  weightfactor=(nutrient_floor+(1-nutrient_floor)*nf[:,3])*(water_floor+(1-water_floor)*wf[:,1])*(.90+.10*fertility)*np.clip(1-.18*(cf-1),.85,1.10)
  w=s.weight_g.to_numpy()*weightfactor;count=pot*1000/s.weight_g.to_numpy()*cf;count=np.minimum(count,1.5*pot*1000/w);kg=count*w/1000
  sigma=np.sqrt(np.log(1.04));loc=np.log(w)-sigma**2/2;cdf=lambda x:ndtr((np.log(x)-loc-sigma**2)/sigma)
  reject=kg*np.clip(.01+.08*(1-health),0,.15);conform=kg-reject
  q=np.clip(s.qtable.to_numpy()-20*(1-wf[:,1])-15*(1-health)-10,0,100);qoil=np.clip(s.qoil.to_numpy()-20*(1-wf[:,1])-25*(1-health),0,100)
  eligible=table*(q>=50)*np.clip(.85+.10*health-.12*(1-wf[:,1]),0,1);small=conform*(cdf(5)-cdf(1000/260))*eligible;medium=conform*(cdf(6.25)-cdf(5))*eligible;large=conform*(1-cdf(6.25))*eligible;mensa=small+medium+large;oil=conform-mensa;reject+=np.where(qoil<40,oil,0);oil=np.where(qoil>=40,oil,0)
  mass_max=max(mass_max,float(np.max(np.abs(mensa+oil+reject-kg))));assert np.allclose(mensa+oil+reject,kg) and np.allclose(kg,count*w/1000)
  revenue=mensa*s.price_table.to_numpy()+oil*s.price_oil.to_numpy() # Reference Q85 price, no assumption of grade-specific premium.
  bp=np.interp(kg,[2750,3850,5500,7000,8500],[640,710,800,890,960]);harvest=np.where(table,kg*np.where(own,306,340)/(2*bp),np.where(tech=='S',np.where(own,160/.75,850),np.where(own&(mi>=1),np.where(mi==2,200,280),750)))
  fitocost=fito_n*43;irrigcost=bought*10*water_tariff;prunecost=prune if y%2==0 else np.zeros(N);opex=fert+app+fitocost+irrigcost+harvest+maint+prunecost;margin=revenue-opex-dep
  reserve=np.clip(50+.5*(reserve-50)+20*(wf[:,1]+nf.mean(1)+health)/3-25*np.minimum(1.5,kg/pot)-10*(1-wf[:,1]),0,100)
  assert np.all(bought<=limit+1e-8) and np.all(water>=-1e-8) and np.all(water<=100+1e-8)
  total+=np.column_stack([kg,mensa,oil,reject,large,medium,small,w,count,revenue,opex,margin,bought*10,wf[:,1],health,fert,app,fitocost,prunecost,harvest,irrigcost,maint,fertility,reserve]);mask=dry>=2;dry_n+=mask;dry_tot+=np.column_stack([kg,mensa,revenue,margin,bought*10])*mask[:,None];wet=dry==0;normal_n+=wet;normal_tot+=np.column_stack([kg,mensa,revenue,margin,bought*10])*wet[:,None]
  chosen=(s.district==0)&(s['mode']=='proprio_M')&(ha==50)&(s.irrigation_mode=='CT')
  for j in np.flatnonzero(chosen):series.append((y+1,s.program.iloc[j],rain[y,0].sum(),dry[j],limit[j]*10,bought[j]*10,wf[j,1],health[j],w[j],kg[j],mensa[j],margin[j]))
 for k,c in enumerate(columns):s[c]=total[:,k]/years
 s['mensa_share']=s.mensa_kg_ha/s.yield_kg_ha;s['capex_mezzi']=capex;s['capex_irrigazione']=water_capex*ha;s['dep_eur_ha']=dep;s['fleet']=fleet.astype(int);s['pruning_teams']=pruneteams.astype(int);s['harvest_units']=harvestunits.astype(int);s['ct_fleet_peak']=ctfleet.astype(int);s['quota_normale_m3_ha']=quota_normal*10;s['dry_years']=dry_n;s['normal_years']=normal_n
 for k,c in enumerate(['yield','mensa','revenue','margin','water_m3']):
  s['dry_'+c]=np.divide(dry_tot[:,k],dry_n,out=np.full(N,np.nan),where=dry_n>0);s['normal_'+c]=np.divide(normal_tot[:,k],normal_n,out=np.full(N,np.nan),where=normal_n>0)
 s['district_id']=cl.district_id.to_numpy()[di];s['climate_source']='ERA5_RESAMPLED_1991_2020' if historical else 'SYNTHETIC_GAME_SEED';s['years']=years;s.to_csv(P/'stress_agronomico.csv',index=False);pd.DataFrame(series,columns=['annata','programma','rain_mm','drought_class','water_quota_m3_ha','water_m3_ha','summer_water','health','weight_g','yield_kg_ha','mensa_kg_ha','margin_eur_ha']).to_csv(P/'nocellara_serie.csv',index=False)
 summary=s[(s.ha==50)&(s['mode']=='proprio_M')&(s.irrigation_mode=='CT')].groupby(['cultivar','tech','program'])[['yield_kg_ha','mensa_share','weight_g_final','revenue_eur_ha','opex_eur_ha','dep_eur_ha','margin_after_dep_eur_ha','water_m3_ha','dry_yield','normal_yield']].mean().reset_index();summary.to_csv(P/'riepilogo_cultivar.csv',index=False)
 pd.DataFrame([{'scenarios':N,'years':years,'scenario_years':N*years,'negative_mean_margin':int(sum(s.margin_after_dep_eur_ha<0)),'max_mass_residual_kg_ha':mass_max,'max_water_residual_mm':ledger_max,'climate_source':s.climate_source.iloc[0],'seed':seed}]).to_csv(P/'test_report.csv',index=False)
 print('SCENARIOS',N,'YEARS',years,'OBS',N*years,'NEGATIVE',sum(s.margin_after_dep_eur_ha<0),'LEDGER',ledger_max,'MASS',mass_max);print(summary[summary.cultivar.isin(['Nocellara','Picual','Arbequina'])].round(2).to_string(index=False))
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--years',type=int,default=260);a.add_argument('--seed',type=int,default=3522);a.add_argument('--historical',action='store_true');b=a.parse_args();run(b.years,b.seed,b.historical)
