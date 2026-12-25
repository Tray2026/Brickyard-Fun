# Build sets/<num>.json: the parts of one set, as [LDraw part number, Brickyard colour index, quantity]
# Inputs: Rebrickable colors, part_relationships, inventories, inventory_parts (free downloads), ldraw-index.json
# Usage: python3 -I tools/build_set.py <rebrickable dir> ldraw-index.json 21361 sets/21361.json [printed=stand-in ...]
# A printed part can be swapped for a Brickyard stand-in, e.g. 75902pr0025=byeye1 (Brickyard's own eye print).
import csv,gzip,json,sys,io,collections,re
rb,idx_path,num,out=sys.argv[1:5]
SUB=dict(a.split('=',1) for a in sys.argv[5:])
op=lambda n:io.TextIOWrapper(gzip.open(f'{rb}/{n}.csv.gz'),encoding='utf-8')
idx={p[0] for p in json.load(open(idx_path))['parts']}
BY=[('#f4f4f4',0),('#a0a5a9',0),('#6c6e68',0),('#1f2a33',0),('#c91a09',0),('#720e0f',0),('#fe8a18',0),('#f2cd37',0),('#e4cd9e',0),('#958a73',0),('#583927',0),('#bbe90b',0),('#237841',0),('#184632',0),('#a0bcac',0),('#36aebf',0),('#5a93db',0),('#0055bf',0),('#0a3463',0),('#b8a4e0',0),('#81007b',0),('#fc97ac',0),('#eef6fb',1),('#2e8fe0',1),('#e02a1f',1),('#f5d800',1)]
rgb=lambda h:tuple(int(h.lstrip('#')[i:i+2],16) for i in (0,2,4))
def nearest(h,trans):
    c=rgb(h);return min((sum((a-b)**2 for a,b in zip(c,rgb(bh))),i) for i,(bh,bt) in enumerate(BY) if bt==trans)[1]
col={r['id']:nearest('#'+r['rgb'],r['is_trans'] in ('t','True','true')) for r in csv.DictReader(op('colors')) if r['rgb'] and int(r['id'])>=0}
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
printed=re.compile(r'(pr|pat|pb)\d|[a-z]\d+h\d|c\d{2}$')
sn=num if '-' in num else num+'-1'
inv=max((int(r['version']),r['id']) for r in csv.DictReader(op('inventories')) if r['set_num']==sn)[1]
Q=collections.Counter();skip=collections.Counter();total=0
for r in csv.DictReader(op('inventory_parts')):
    if r['inventory_id']!=inv or r['is_spare'] in ('t','True','true'):continue
    q=int(r['quantity']);total+=q
    p=SUB.get(r['part_num']) or (None if printed.search(r['part_num']) else resolve(r['part_num']));c=col.get(r['color_id'])
    if p is None or c is None:skip[r['part_num']]+=q;continue
    Q[(p,c)]+=q
parts=sorted([[p,c,q] for (p,c),q in Q.items()],key=lambda a:(-a[2],a[0]))
json.dump({'v':1,'set':num.split('-')[0],'source':'Rebrickable inventory data, mapped to LDraw part numbers','parts':parts,'pieces':sum(Q.values()),'total':total,'skipped':sum(skip.values())},open(out,'w'),separators=(',',':'))
print(len(parts),'kinds,',sum(Q.values()),'of',total,'pieces;',sum(skip.values()),'skipped:',dict(skip.most_common(15)))
