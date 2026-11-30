"""Importa serie giornaliere ERA5 1991-2020 per i 48 distretti; richiede rete.
Open-Meteo historical API: https://open-meteo.com/en/docs/historical-weather-api
Dati di rianalisi, non osservazioni di stazione. Coordinate centrali da verificare.
"""
from pathlib import Path
import time, json, requests, pandas as pd, numpy as np
P=Path(__file__).parent
URL='https://archive-api.open-meteo.com/v1/archive'
VARIABLES=['precipitation_sum','temperature_2m_max','temperature_2m_min','et0_fao_evapotranspiration']
EXPECTED=pd.date_range('1991-01-01','2020-12-31',freq='D')
def validate(d):
 assert pd.to_datetime(d.date).tolist()==EXPECTED.tolist(), 'date mancanti/duplicate'
 assert np.isfinite(d[['rain_mm','tmax_c','tmin_c','et0_mm']].to_numpy()).all(), 'dati mancanti'
 assert (d[['rain_mm','et0_mm']]>=0).all().all(), 'dati negativi'
 assert (d.tmax_c>=d.tmin_c).all(), 'temperature incoerenti'
def main():
 cl=pd.read_csv(P/'clima_48_seed.csv'); assert len(cl)==48 and cl.district_id.is_unique
 cache=P/'climate_cache';cache.mkdir(exist_ok=True); allrows=[];meta=[]
 for r in cl.itertuples():
  f=cache/(r.district_id+'.csv'); m=cache/(r.district_id+'.json')
  if f.exists() and m.exists():d=pd.read_csv(f);md=json.loads(m.read_text());validate(d)
  else:
   params=dict(latitude=r.lat,longitude=r.lon,start_date='1991-01-01',end_date='2020-12-31',daily=','.join(VARIABLES),models='era5',timezone='GMT')
   for attempt in range(3):
    try:
     res=requests.get(URL,params=params,timeout=90);res.raise_for_status();j=res.json();v=j['daily'];u=j['daily_units'];assert u['precipitation_sum']=='mm' and u['et0_fao_evapotranspiration']=='mm';d=pd.DataFrame(dict(date=v['time'],rain_mm=v['precipitation_sum'],tmax_c=v['temperature_2m_max'],tmin_c=v['temperature_2m_min'],et0_mm=v['et0_fao_evapotranspiration']));d.insert(0,'district_id',r.district_id);validate(d);md=dict(district_id=r.district_id,request_url=res.url,latitude_requested=r.lat,longitude_requested=r.lon,latitude_grid=j['latitude'],longitude_grid=j['longitude'],elevation=j.get('elevation'),model='ERA5',period='1991-2020');d.to_csv(f,index=False);m.write_text(json.dumps(md,indent=2));break
    except Exception:
     if attempt==2:raise
     time.sleep(3*(attempt+1))
  allrows.append(d);meta.append(md);print('Validated',r.district_id,flush=True);time.sleep(.4)
 data=pd.concat(allrows,ignore_index=True);assert len(data)==48*len(EXPECTED) and not data.duplicated(['district_id','date']).any();data['date']=pd.to_datetime(data.date);data['year']=data.date.dt.year;data['month']=data.date.dt.month
 yearly=data.groupby(['district_id','year']).agg(rain_mm=('rain_mm','sum'),et0_mm=('et0_mm','sum')).reset_index();norm=yearly.groupby('district_id').agg(mean_mm=('rain_mm','mean'),sd_mm=('rain_mm','std'),p05_mm=('rain_mm',lambda x:x.quantile(.05)),p95_mm=('rain_mm',lambda x:x.quantile(.95)),et0_annual_mm=('et0_mm','mean')).reset_index();norm['source']='ERA5_OPEN_METEO_REANALYSIS_1991_2020';norm=cl[['district_id','localita','cultivar','lat','lon']].merge(norm,on='district_id');monthly=data.assign(wet=(data.rain_mm>=1).astype(int)).groupby(['district_id','year','month']).agg(rain_mm=('rain_mm','sum'),wet_days=('wet','sum'),tmax_c=('tmax_c','mean'),tmin_c=('tmin_c','mean'),et0_mm=('et0_mm','sum')).groupby(['district_id','month']).mean().reset_index();
 data.drop(columns=['year','month']).to_csv(P/'clima_storico_giornaliero.csv.tmp',index=False);(P/'clima_storico_giornaliero.csv.tmp').replace(P/'clima_storico_giornaliero.csv');norm.to_csv(P/'clima_48_storico.csv',index=False);monthly.to_csv(P/'clima_mensile_storico.csv',index=False);(P/'clima_metadata.json').write_text(json.dumps(meta,indent=2));print('Complete',len(data),'daily rows')
if __name__=='__main__':main()
