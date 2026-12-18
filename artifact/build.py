import pyarrow.parquet as pq, json, shapely, math
from shapely import wkb
from shapely.geometry import box
X0,X1,Y0,Y1=34.66,34.98,31.88,32.25
B=box(X0,Y0,X1,Y1); Q=1e5
OX,OY=round(X0*Q),round(Y0*Q)
def enc(coords):
    out=[];px,py=OX,OY
    for x,y in coords:
        ix,iy=round(x*Q),round(y*Q)
        if out and ix==px and iy==py: continue
        out+= [ix-px, iy-py]; px,py=ix,iy
    return out
def lines(g):
    if g.is_empty: return []
    t=g.geom_type
    if t=='LineString': return [g]
    if t in('MultiLineString','GeometryCollection'): return [x for p in g.geoms for x in lines(p)]
    return []
def polys(g):
    if g.is_empty: return []
    t=g.geom_type
    if t=='Polygon': return [g]
    if t in('MultiPolygon','GeometryCollection'): return [x for p in g.geoms for x in polys(p)]
    return []
def encpoly(p):  # list of rings
    rings=[enc(p.exterior.coords)]+[enc(r.coords) for r in p.interiors]
    return [r for r in rings if len(r)>=6]

RANK={'motorway':1,'trunk':1,'primary':2,'secondary':3,'tertiary':4,'residential':5,'unclassified':5,'living_street':5,'service':6,'unknown':6,
      'pedestrian':7,'footway':7,'path':7,'steps':7,'cycleway':7,'track':7}
out={'origin':[OX,OY],'q':Q,'bbox':[X0,Y0,X1,Y1],'roads':[],'rail':[],'water':[],'waterLines':[],'green':[],'land':[],'labels':[]}
s=pq.read_table('seg.parquet').to_pandas()
for g,sub,cls in zip(s.geometry,s.subtype,s['class']):
    geom=wkb.loads(g).intersection(B)
    if sub=='rail':
        for l in lines(geom):
            out['rail'].append(enc(l.simplify(2e-5).coords))
        continue
    r=RANK.get(cls)
    if not r: continue
    tol=1.5e-5 if r<7 else 2.5e-5
    for l in lines(geom):
        e=enc(l.simplify(tol).coords)
        if len(e)>=4: out['roads'].append([r]+e)
w=pq.read_table('water.parquet').to_pandas()
for g,sub,cls in zip(w.geometry,w.subtype,w['class']):
    if cls=='swimming_pool': continue
    geom=wkb.loads(g).intersection(B)
    for p in polys(geom):
        if p.area<2e-8: continue
        rs=encpoly(p.simplify(2e-5))
        if rs: out['water'].append(rs)
    for l in lines(geom):
        out['waterLines'].append(enc(l.simplify(2e-5).coords))
l=pq.read_table('landuse.parquet').to_pandas()
for g,sub in zip(l.geometry,l.subtype):
    key='green' if sub in('park','recreation','cemetery') else 'land' if sub in('agriculture','horticulture') else None
    if not key: continue
    for p in polys(wkb.loads(g).intersection(B)):
        if p.area<5e-9: continue
        rs=encpoly(p.simplify(2e-5))
        if rs: out[key].append(rs)
d=pq.read_table('divpt.parquet').to_pandas()
rankL={'locality':0,'macrohood':1,'neighborhood':2,'microhood':3}
for g,sub,names in zip(d.geometry,d.subtype,d.names):
    if sub not in rankL or names is None: continue
    p=wkb.loads(g)
    if not B.contains(p): continue
    en=dict(names.get('common') or []).get('en') or names['primary']
    he=names['primary']
    out['labels'].append([rankL[sub],round(p.x*Q)-OX,round(p.y*Q)-OY,en,he if he!=en else ''])
js=json.dumps(out,separators=(',',':'),ensure_ascii=False)
open('/home/user/spotbook-artifact/basemap.json','w').write(js)
print({k:len(v) for k,v in out.items() if isinstance(v,list)}, len(js)//1024,'KB')
