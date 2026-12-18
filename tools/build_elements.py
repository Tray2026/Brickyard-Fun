# Build elements.json: element ID -> [LDraw part number in Brickyard's library, Brickyard colour index]
# Inputs: Rebrickable elements.csv, colors.csv, part_relationships.csv (free downloads), ldraw-index.json
import csv,gzip,json,sys,io,collections
rb,idx_path,out=sys.argv[1],sys.argv[2],sys.argv[3]
op=lambda n:io.TextIOWrapper(gzip.open(f'{rb}/{n}.csv.gz'),encoding='utf-8')
idx={p[0] for p in json.load(open(idx_path))['parts']}
BY=[('#f4f4f4',0),('#a0a5a9',0),('#6c6e68',0),('#1f2a33',0),('#c91a09',0),('#720e0f',0),('#fe8a18',0),('#f2cd37',0),('#e4cd9e',0),('#958a73',0),('#583927',0),('#bbe90b',0),('#237841',0),('#184632',0),('#a0bcac',0),('#36aebf',0),('#5a93db',0),('#0055bf',0),('#0a3463',0),('#b8a4e0',0),('#81007b',0),('#fc97ac',0),('#eef6fb',1),('#2e8fe0',1),('#e02a1f',1),('#f5d800',1)]
rgb=lambda h:tuple(int(h.lstrip('#')[i:i+2],16) for i in (0,2,4))
def nearest(h,trans):
    c=rgb(h);best=None
    for i,(bh,bt) in enumerate(BY):
        if bt!=trans:continue
        d=sum((a-b)**2 for a,b in zip(c,rgb(bh)))
        if best is None or d<best[0]:best=(d,i)
    return best[1]
col={}
for r in csv.DictReader(op('colors')):
    if r['rgb'] and int(r['id'])>=0:col[r['id']]=nearest('#'+r['rgb'],r['is_trans'] in ('t','True','true'))
alt=collections.defaultdict(set)
for r in csv.DictReader(op('part_relationships')):
    if r['rel_type'] in ('M','A'):alt[r['child_part_num']].add(r['parent_part_num']);alt[r['parent_part_num']].add(r['child_part_num'])
def resolve(pn):
    if pn in idx:return pn
    for a in sorted(alt.get(pn,())):
        if a in idx:return a
    base=pn.rstrip('abcdefgh')
    if base in idx:return base
    for s in 'abc':
        if base+s in idx:return base+s
    return None
E={};miss=0
import re
printed=re.compile(r'(pr|pat|pb)\d|[a-z]\d+h\d|c\d{2}$')
for r in csv.DictReader(op('elements')):
    pn=r['part_num']
    if printed.search(pn):miss+=1;continue
    p=resolve(pn) or (resolve(r['design_id']) if r.get('design_id') else None);c=col.get(r['color_id'])
    if p is None or c is None:miss+=1;continue
    E[r['element_id']]=[p,c]
json.dump({'v':1,'source':'Rebrickable element data, mapped to LDraw part numbers','e':E},open(out,'w'),separators=(',',':'))
print(len(E),'element IDs mapped,',miss,'skipped (part not in Brickyard library)')
