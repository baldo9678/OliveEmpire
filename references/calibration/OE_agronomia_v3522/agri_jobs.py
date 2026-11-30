"""Prototype of district-scoped agricultural quotes/scheduler. All capacities are game parameters.
ha/h are simulated operating hours, not real elapsed hours. Average shift convention:
8h/day for treatments, 16h/day for harvest; 365 simulated days / 168 real hours.
"""
from dataclasses import dataclass
from math import ceil
from functools import lru_cache
import numpy as np
CLOCK=365*24/168
WORK=CLOCK*8/24
HARVEST=CLOCK*16/24
TRACT=[(15000,22,8),(35000,28,20),(75000,39,20)] # capex, €/working h incl operator+ordinary running costs, annate
# CAPEX, ha/h field, incremental €/working h, life, hopper/tank, refill h
ATT={'concime':[(2000,1,3,12,400,.15),(4000,2.5,3,12,1000,.15),(10000,4,5,12,2000,.15)],
     'fito':[(4500,.7,5,12,400,.20),(9000,1.5,5,12,1000,.20),(22000,3,8,12,2000,.20)],
     'trincia':[(2500,.6,6,10,0,0),(5000,1.2,6,10,0,0),(12000,2,10,10,0,0)]}
SPEED={'concime':[1,1.4,1.65],'fito':[1,1.2,1.35],'trincia':[1,1.3,1.6]}
CT={'concime':[55,65,80],'fito':[75,90,110],'trincia':[70,85,105]}
TRAILER=[(3500,3,2),(7000,6,3),(15000,12,5)]
SETUP=.5 # simulated working hours per machine per grouped job, one per resource assigned
FERT_WINDOWS=[('CO01',0,1,0,24),('CO02_A',1,.7,18,42),('CO02_B',1,.3,56,68),('CO03',2,1,30,36),('CO04_A',3,.4,62,82),('CO04_B',3,.6,84,96)]
FITO_WINDOWS=[(22,34),(80,92),(100,112)]
TILL_WINDOWS=[(6,36),(56,80)]
# Proposed gameplay offsets, not measured phenological observations.
OFFSETS={'Nocellara':(0,0),'Cerignola':(-3,-4),'Coratina':(4,8),'Leccino':(-4,-6),'Picual':(0,4),'Arbequina':(-5,-8),'Hojiblanca':(3,6),'Manzanilla':(-3,-6),'Koroneiki':(2,5),'Tsounati':(3,8),'Kalamon':(1,6),'Chalkidiki':(-3,-5)}
def shift_window(start,end,delta):return max(0,start+delta),min(168,end+delta)
def harvest_window(cultivar,table):return shift_window(*( (96,134) if table else (120,168)),OFFSETS[cultivar][1])
def timing_factor(midpoint,start,end):
    """Proposed effective treatment factor; incompatible phases must be rejected upstream."""
    center=(start+end)/2;half=(end-start)/2
    if half<=0:raise ValueError('EMPTY_WINDOW')
    return float(np.interp(abs(midpoint-center)/half,[0,.5,1,2,3],[1,1,.85,.60,.25]))
def dose_response(fraction):return float(np.interp(max(0,fraction),[0,.25,.5,.75,1,1.25,1.5,2],[0,.35,.65,.85,1,1,.90,.70],right=.70))
@dataclass(frozen=True)
class Task:
 name:str; kind:str; start:float; end:float; ha:float; material:float=0

def validate_district(district_id,plots,resources):
 """Reject cross-district batches; no implicit moving equipment. Records with id and district_id."""
 assert plots and resources
 if any(x['district_id']!=district_id for x in [*plots,*resources]):raise ValueError('DISTRICT_MISMATCH')
 if len({x['id'] for x in plots})!=len(plots):raise ValueError('DUPLICATE_PLOT')
 if len({x['id'] for x in resources})!=len(resources):raise ValueError('DUPLICATE_RESOURCE')
 if any(x.get('busy',False) for x in resources):raise ValueError('RESOURCE_BUSY')
 return True

def validate_attachment(tractor_tier,attachment_tier):
 if tractor_tier<attachment_tier:raise ValueError('INCOMPATIBLE_TRACTOR')
 return True

def task_hours(task,tier,tech,fleet):
 """Pooled batch equally divided among fleet; field rate excludes refill/setup."""
 if fleet<1:raise ValueError('NO_FLEET')
 a=ATT[task.kind][tier]; ti='TIS'.index(tech); field=task.ha/(a[1]*SPEED[task.kind][ti]); refill=0
 if a[4] and task.material>0:refill=fleet*max(0,ceil(task.material/fleet/a[4])-1)*a[5]
 return field+refill+fleet*SETUP

def make_tasks(ha,tech,dose_kg_ha,fito_n,cultivar='Nocellara'):
 out=[];flower,harvest=OFFSETS[cultivar]
 for name,i,share,start,end in FERT_WINDOWS:
  if dose_kg_ha[i]>0:
   delta=0 if i==0 else .5*flower if name=='CO02_A' else flower if i in (1,2) else .7*flower+.3*harvest
   a,b=shift_window(start,end,delta);out.append(Task(name,'concime',a,b,ha,ha*dose_kg_ha[i]*share))
 # Abstract carrier volume: game parameter only, no physical water SKU.
 for j,(start,end) in enumerate(FITO_WINDOWS[:fito_n]):
  a,b=shift_window(start,end,.5*flower if j==0 else .5*harvest);out.append(Task(f'FT_{j+1}','fito',a,b,ha,ha*[600,450,350]['TIS'.index(tech)]))
 for j,(start,end) in enumerate(TILL_WINDOWS):out.append(Task(f'TR_{j+1}','trincia',start,end,ha))
 return out

def schedule(tasks,tier,tech,fleet):
 """Earliest-deadline-first benchmark; preemption only between worked portions.
Conservative full-fleet setup/refill allocated once per job. Return feasible and work log.
One tractor-equivalent cannot serve two jobs at the same time. Fleet uniformly equipped.
"""
 if not tasks:return True,[]
 left=[task_hours(t,tier,tech,fleet)/(fleet*WORK) for t in tasks];now=min(t.start for t in tasks); log=[]
 while any(x>1e-8 for x in left):
  active=[j for j,t in enumerate(tasks) if t.start<=now+1e-9 and left[j]>1e-8]
  if any(now>=tasks[j].end-1e-8 for j in active):return False,log
  if not active:now=min(t.start for j,t in enumerate(tasks) if left[j]>1e-8);continue
  j=min(active,key=lambda q:(tasks[q].end,tasks[q].start,q)); nxt=min([t.start for k,t in enumerate(tasks) if left[k]>1e-8 and t.start>now+1e-9]+[float('inf')]);span=min(left[j],nxt-now,tasks[j].end-now)
  if span<=1e-9:return False,log
  log.append((tasks[j].name,now,now+span));left[j]-=span;now+=span
 return True,log

@lru_cache(maxsize=None)
def operations(ha,tech,mode,table,freq,dose_kg_ha,cultivar):
 i={'CT_ordinario':1,'proprio_S':0,'proprio_M':1,'proprio_L':2}[mode];own=mode!='CT_ordinario';ti='TIS'.index(tech);tr=TRACT[i];tasks=make_tasks(ha,tech,dose_kg_ha,freq,cultivar)
 fleet=1
 while not schedule(tasks,i,tech,fleet)[0]:
  fleet+=1
  if fleet>1000:raise ValueError('UNSCHEDULABLE')
 app=sum(task_hours(t,i,tech,fleet)*(tr[1]+ATT[t.kind][i][2]) for t in tasks)/ha if own else sum(CT[t.kind][i]/SPEED[t.kind][ti] for t in tasks)
 used_fleet=fleet if own else 0;capex=used_fleet*(tr[0]+sum(ATT[k][i][0] for k in ATT));dep=used_fleet*(tr[0]/tr[2]+sum(ATT[k][i][0]/ATT[k][i][3] for k in ATT))
 def add(cost,life,units=1):return cost*units,cost*units/life
 prune_teams=0;harvest_units=0;extra_tractors=0
 if tech=='T':
  # 4 workers, 0.10 ha/team-h; ordinary selective pruning every other year.
  prune_teams=max(1,ceil(ha/(.1*WORK*18)))
  cap,payload,inc=TRAILER[i];trail_h=.25+1.5/payload*1.5 # simulated h/ha: loading/trips, no inventory of residues
  # Separate physical operation, not a tractor-mounted pruning device.
  prune=500+20+trail_h*(tr[1]+inc) if own else 700
  if own:
   a,b=add(2500,8,prune_teams);capex+=a;dep+=b
   # Own trailer(s), sized conservatively to finish residue handling within 18h.
   trailers=max(1,ceil(ha*trail_h/(WORK*18)));a,b=add(cap,12,trailers);capex+=a;dep+=b
   if trailers>used_fleet:extra_tractors=max(extra_tractors,trailers-used_fleet)
 else:
  # Low canopy only. If tier below professional, CT service is bought for this job.
  if own and i==2:
   cap=1.2*(1.4 if tech=='I' else 1.8);prune=51/cap;units=max(1,ceil(ha/(cap*WORK*18)));a,b=add(18000,10,units);capex+=a;dep+=b;extra_tractors=max(extra_tractors,units-used_fleet)
  else:prune=350 if tech=='I' else 280
 hw=harvest_window(cultivar,table);harvest_time=min(30,hw[1]-hw[0])
 if table:
  # Two beaters and one helper; both CT and own use same harvest method for apples-to-apples comparison.
  harvest_units=max(1,ceil(ha*9000/(1600*HARVEST/8*harvest_time)))
  if own:a,b=add(3000,6,harvest_units);capex+=a;dep+=b
 elif own and (tech=='S' or i>=1):
  rate=.75 if tech=='S' else (.5 if i==2 else .25);harvest_units=max(1,ceil(ha/(rate*HARVEST*harvest_time)));a,b=add(230000 if tech=='S' else (65000 if i==2 else 28000),15 if tech=='S' else 12,harvest_units);capex+=a;dep+=b
  if tech!='S':extra_tractors=max(extra_tractors,harvest_units-used_fleet)
 if extra_tractors>0:a,b=add(tr[0],tr[2],extra_tractors);capex+=a;dep+=b
 return app,prune,dep/ha,.03*capex/ha,capex,used_fleet+extra_tractors,prune_teams,harvest_units,fleet if not own else 0

def quote_grouped_fertilizer(district_id,plots,tractors,attachments,tier):
 """Quote one fertilizer SKU on multiple same-district plots; each plot supplies its own kg/plant.
 Caller reserves material and resources atomically at commit; this is a pure quote, not a transaction.
 Uniform attachment tier; heterogeneous canopy/tech handled by field hours. Rain is not an input.
 """
 validate_district(district_id,plots,[*tractors,*attachments]);n=len(tractors)
 if n<1 or len(attachments)!=n:raise ValueError('MISSING_ATTACHMENT')
 for tractor in tractors:validate_attachment(tractor['tier'],tier)
 if any(a['tier']!=tier or a['kind']!='concime' for a in attachments):raise ValueError('WRONG_ATTACHMENT')
 a=ATT['concime'][tier];field=0;kg=0
 for p in plots:
  if p['ha']<=0 or p['plants']<=0 or p['dose_kg_plant']<0:raise ValueError('INVALID_PLOT')
  field+=p['ha']/(a[1]*SPEED['concime']['TIS'.index(p['tech'])]);kg+=p['plants']*p['dose_kg_plant']
 total_h=field+n*SETUP+n*max(0,ceil(kg/n/a[4])-1)*a[5]
 hourly=sum(TRACT[t['tier']][1]+a[2] for t in tractors)/n
 return {'material_kg':kg,'work_hours_total':total_h,'duration_real_h':total_h/(n*WORK),'application_eur':total_h*hourly}

if __name__=='__main__':
 # Core checks: regional scope, incompatibility, capacity and no overlap.
 try:validate_district('A',[{'id':1,'district_id':'A'}],[{'id':2,'district_id':'B'}]);raise AssertionError('cross district permitted')
 except ValueError as e:assert str(e)=='DISTRICT_MISMATCH'
 try:validate_attachment(0,2);raise AssertionError('invalid tow allowed')
 except ValueError as e:assert str(e)=='INCOMPATIBLE_TRACTOR'
 ts=make_tasks(250,'T',(300,180,60,180),3); ok,log=schedule(ts,1,'T',3);assert ok;assert all(a[2]<=b[1]+1e-8 for a,b in zip(log,log[1:]));assert all(z[2]<=next(t.end for t in ts if t.name==z[0])+1e-8 for z in log)
 q=quote_grouped_fertilizer('A',[{'id':'p1','district_id':'A','ha':10,'plants':1500,'dose_kg_plant':2,'tech':'T'},{'id':'p2','district_id':'A','ha':5,'plants':2000,'dose_kg_plant':.6,'tech':'I'}],[{'id':'tr','district_id':'A','tier':1}],[{'id':'at','district_id':'A','tier':1,'kind':'concime'}],1);assert q['material_kg']==4200 and q['duration_real_h']>0
 print('District, compatibility, schedule, grouped dose tests PASS')
