"""
M03 — Valori di riferimento dal simulatore Python originale per i test di parità del motore TypeScript.
Esegue le funzioni ORIGINALI di references/calibration/OE_agronomia_v3522 (agri_jobs.py, motore.py) su una copia
temporanea (motore.inputs() riscriverebbe i CSV se trovasse il Master nella cartella padre) e scrive
tests/fixtures/m03-python-parity.json. Uso: python3 -I scripts/m03/parity-reference.py
"""
import json, pathlib, shutil, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT / 'references/calibration/OE_agronomia_v3522'
OUT = ROOT / 'tests/fixtures/m03-python-parity.json'

tmp = pathlib.Path(tempfile.mkdtemp(prefix='oe-parity-')) / 'pkg'
shutil.copytree(SRC, tmp)
sys.path.insert(0, str(tmp))
import numpy as np  # noqa: E402
import agri_jobs as aj  # noqa: E402
import motore as mo  # noqa: E402

CULTIVARS = list(aj.OFFSETS)
TABLE = {'Nocellara', 'Cerignola', 'Hojiblanca', 'Manzanilla', 'Kalamon', 'Chalkidiki'}
out = {'source': 'references/calibration/OE_agronomia_v3522 (agri_jobs.py, motore.py)', 'constants': {'CLOCK': aj.CLOCK, 'WORK': aj.WORK, 'HARVEST': aj.HARVEST}}

out['windows'] = {c: {'tasks': [[t.name, t.start, t.end] for t in aj.make_tasks(10, 'T', (1, 1, 1, 1), 3, c)],
                      'harvest_oil': list(aj.harvest_window(c, False)),
                      'harvest_table': list(aj.harvest_window(c, True)) if c in TABLE else None} for c in CULTIVARS}

cases = []
for kind in ['concime', 'fito', 'trincia']:
    for tier in [0, 1, 2]:
        for tech in 'TIS':
            for fleet in [1, 2, 3]:
                for material in [0, 950, 5000]:
                    t = aj.Task('X', kind, 0, 24, 37.5, material)
                    cases.append({'kind': kind, 'tier': tier, 'tech': tech, 'fleet': fleet, 'material': material, 'ha': 37.5, 'hours': aj.task_hours(t, tier, tech, fleet)})
out['task_hours'] = cases

sched = []
for ha, tech, dose, fito, tier, fleet, cultivar in [(250, 'T', (300, 180, 60, 180), 3, 1, 3, 'Nocellara'), (120, 'I', (240, 160, 40, 120), 2, 2, 1, 'Coratina'),
                                                     (400, 'T', (300, 180, 60, 180), 3, 0, 1, 'Cerignola'), (60, 'S', (288, 192, 64, 160), 3, 1, 1, 'Arbequina')]:
    tasks = aj.make_tasks(ha, tech, dose, fito, cultivar)
    ok, log = aj.schedule(tasks, tier, tech, fleet)
    sched.append({'ha': ha, 'tech': tech, 'dose': dose, 'fito': fito, 'tier': tier, 'fleet': fleet, 'cultivar': cultivar,
                  'tasks': [{'name': t.name, 'kind': t.kind, 'start': t.start, 'end': t.end, 'ha': t.ha, 'material': t.material,
                             'duration': aj.task_hours(t, tier, tech, fleet) / (fleet * aj.WORK)} for t in tasks],
                  'ok': ok, 'log': [list(x) for x in log]})
out['schedule'] = sched

out['grouped_fertilizer'] = aj.quote_grouped_fertilizer('A', [
    {'id': 'p1', 'district_id': 'A', 'ha': 10, 'plants': 1500, 'dose_kg_plant': 2, 'tech': 'T'},
    {'id': 'p2', 'district_id': 'A', 'ha': 5, 'plants': 2000, 'dose_kg_plant': .6, 'tech': 'I'}],
    [{'id': 'tr', 'district_id': 'A', 'tier': 1}], [{'id': 'at', 'district_id': 'A', 'tier': 1, 'kind': 'concime'}], 1)

ops = []
for ha, tech, mode, table, fito, dose, cultivar in [(50, 'T', 'proprio_M', True, 3, (300., 180., 60., 180.), 'Nocellara'), (50, 'T', 'CT_ordinario', True, 3, (300., 180., 60., 180.), 'Nocellara'),
                                                     (50, 'I', 'proprio_L', False, 2, (240., 160., 40., 120.), 'Coratina'), (10, 'S', 'proprio_M', False, 3, (288., 192., 64., 160.), 'Arbequina')]:
    r = aj.operations(float(ha), tech, mode, table, fito, dose, cultivar)
    ops.append({'ha': ha, 'tech': tech, 'mode': mode, 'table': table, 'fito': fito, 'dose': dose, 'cultivar': cultivar,
                'app_eur_ha': r[0], 'prune_eur_ha': r[1], 'fleet': int(r[5]), 'prune_teams': int(r[6])})
out['operations'] = ops

out['timing'] = [[m, s, e, aj.timing_factor(m, s, e)] for m, s, e in [(12, 0, 24), (18, 0, 24), (24, 0, 24), (36, 0, 24), (60, 0, 24), (5, 2, 8)]]
out['dose_response'] = [[f, aj.dose_response(f)] for f in [0, .1, .25, .6, 1, 1.2, 1.4, 1.75, 2, 3]]

cl, prof = mo.inputs()
need = prof.water_mm.to_numpy().astype(float)
quota = []
for did in ['IT-NOCELLARA-01', 'ES-ARBEQUINA-01', 'GR-KORONEIKI-01', 'IT-CORATINA-01']:
    row = cl[cl.district_id == did].iloc[0]
    mean = row.mean_mm * np.repeat(mo.RAIN / 4, 4)
    for n in [500., 650., 700.]:
        quota.append({'district': did, 'need': n, 'quota_mm': float(mo.normal_quota(np.array([n]), mean[None, :], mo.ET48[None, :])[0])})
out['normal_quota'] = quota

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(out, indent=1))
print('scritto', OUT.relative_to(ROOT), 'casi task_hours', len(cases), 'schedule', len(sched))
