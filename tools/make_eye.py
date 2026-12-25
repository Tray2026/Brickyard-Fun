# Make ldraw-extra/byeye1.mpd: a round bowed shield with Brickyard's own eye print
# (iris, pupil and highlights laid on the shield's curved front), packed with the plain shield 75902.
# Usage: python3 -I tools/make_eye.py <packed 75902.mpd> <out .mpd>
import sys,math
src,out=sys.argv[1:3]
IRIS,PUPIL,SHINE='0x2582A12','0x205131D','0x2FFFFFF'   # reddish brown, black, white (LDraw direct colours)
def z(r):   # depth of the shield's front surface (it faces -z) at radius r, in LDraw units
    if r<=9:return -9.2+0.6*r/9
    if r<=18:return -8.6+1.2*(r-9)/9
    return -7.4+1.2*(r-18)/6
def disc(cx,cy,R,col,lift,seg=40,rings=6):
    L=[];P=lambda r,a:(cx+r*math.cos(a),cy+r*math.sin(a))
    pt=lambda x,y:(x,y,z(math.hypot(x,y))-lift)
    f=lambda v:' '.join(f'{c:.3f}' for c in v)
    for i in range(rings):
        r0,r1=R*i/rings,R*(i+1)/rings
        for k in range(seg):
            a0,a1=2*math.pi*k/seg,2*math.pi*(k+1)/seg
            A,B,C,D=pt(*P(r0,a0)),pt(*P(r1,a0)),pt(*P(r1,a1)),pt(*P(r0,a1))
            # wound so the faces point out of the shield's front (-z)
            L.append(f'3 {col} {f(A)} {f(C)} {f(B)}')
            if i:L.append(f'3 {col} {f(A)} {f(D)} {f(C)}')
    return L
body=['0 Shield Round Bowed with Eye Print (Brickyard design)','0 Name: byeye1.dat','0 Author: Brickyard','0 !LDRAW_ORG Unofficial_Part','0 BFC CERTIFY CCW','',
      '1 16 0 0 0 1 0 0 0 1 0 0 0 1 75902.dat']
body+=disc(0,0,15,IRIS,.12)+disc(0,0,8,PUPIL,.24)+disc(4.5,-4.5,2.6,SHINE,.36,24,3)+disc(-3.2,3.6,1.2,SHINE,.36,16,2)
open(out,'w').write('0 FILE byeye1.dat\n'+'\n'.join(body)+'\n\n'+open(src).read())
print(len(body),'lines')
