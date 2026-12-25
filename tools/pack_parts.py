# Pack LDraw parts that the main parts mirror lacks into self-contained .mpd files (ldraw-extra/<part>.mpd).
# Each file holds the part and every sub-file it uses, so the app needs no other download for it.
# Usage: python3 -I tools/pack_parts.py <cache dir> <out dir> <part> [<part> ...]
import sys,os,re,subprocess
cache,out,parts=sys.argv[1],sys.argv[2],sys.argv[3:]
ROOTS=['https://raw.githubusercontent.com/mrkrstphr/ldraw-parts/main/',
       'https://raw.githubusercontent.com/markus-stuhr/markus-stuhr.github.io/main/brick/ldraw/',
       'https://raw.githubusercontent.com/gkjohnson/ldraw-parts-library/master/complete/ldraw/']
def fetch(url):
    fn=os.path.join(cache,re.sub(r'[^a-z0-9._-]','_',url.lower()))
    if os.path.exists(fn):return open(fn,encoding='utf-8',errors='replace').read() if os.path.getsize(fn) else None
    r=subprocess.run(['curl','-sf',url],capture_output=True)
    data=r.stdout if r.returncode==0 else b''
    open(fn,'wb').write(data)
    return data.decode('utf-8','replace') if data else None
def find(name,first=None):
    roots=([first] if first else [])+ROOTS
    for root in roots:
        for d in ('parts/','p/'):
            t=fetch(root+d+name)
            if t:return t,root
    return None,None
os.makedirs(out,exist_ok=True);os.makedirs(cache,exist_ok=True)
for part in parts:
    files={};order=[];missing=[]
    def walk(name,root):
        key=name.lower()
        if key in files:return
        text,where=find(key,root)
        if text is None:missing.append(key);files[key]=None;return
        files[key]=text;order.append(key)
        for line in text.splitlines():
            t=line.split()
            if len(t)>=15 and t[0]=='1':walk(' '.join(t[14:]).replace('\\','/').lower(),where)
    walk(part+'.dat',None)
    # name embedded files the way LDrawLoader looks them up (s/ -> parts/s/, 48/ -> p/48/)
    lk=lambda k:'parts/'+k if k.startswith('s/') else 'p/'+k if k.startswith('48/') else k
    body=''.join(f'0 FILE {lk(k)}\n'+files[k].replace('\r','').rstrip('\n')+'\n\n' for k in order)
    open(os.path.join(out,part+'.mpd'),'w').write(body)
    print(part,len(order),'files',len(body)//1024,'KB','MISSING:'+','.join(missing) if missing else '', '|',files[part+'.dat'].splitlines()[0] if files.get(part+'.dat') else '')
