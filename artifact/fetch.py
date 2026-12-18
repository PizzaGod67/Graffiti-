import pyarrow.fs as fs, pyarrow.dataset as ds, pyarrow.compute as pc, pyarrow.parquet as pq, time, sys
s3=fs.S3FileSystem(anonymous=True, region='us-west-2')
R='overturemaps-us-west-2/release/2026-12-16.0'
X0,X1,Y0,Y1=34.66,34.98,31.88,32.25
def get(theme,typ,cols,out):
    t=time.time()
    d=ds.dataset(f'{R}/theme={theme}/type={typ}/',filesystem=s3,format='parquet')
    f=(pc.field('bbox','xmin')<X1)&(pc.field('bbox','xmax')>X0)&(pc.field('bbox','ymin')<Y1)&(pc.field('bbox','ymax')>Y0)
    tb=d.to_table(columns=cols,filter=f)
    pq.write_table(tb,out); print(typ,tb.num_rows,round(time.time()-t),'s',flush=True)
get('transportation','segment',['geometry','subtype','class','names'],'seg.parquet')
get('base','water',['geometry','subtype','class'],'water.parquet')
get('base','land_use',['geometry','subtype','class'],'landuse.parquet')
get('divisions','division',['geometry','subtype','names','class'],'divpt.parquet')
