exec(open('fit.py').read().split('x=[0.')[0])
import struct
from pathlib import Path
root=Path("..")
x=np.load('pose.npy');rot,t=pose(x)
iou=1-loss(x,1)
b=(root/'frontend/public/erc-fit-v2/twin.glb').read_bytes();o=20+struct.unpack_from('<I',b,12)[0]
j=json.loads(b[20:o])
def data(i,dt):
 a=j['accessors'][i];return np.frombuffer(b,dt,a['count']*(3 if a['type']=='VEC3' else 1),o+8+j['bufferViews'][a['bufferView']].get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,3)
v=data(1,'<f4').astype(float);f=data(0,'<i4')
z=render(x)
names=json.load(open(root/'reference/approved.json'))['layers'][2]
out={'units':'mm','source':'View 03 estimated pose on photo mesh only','fx_fy_px':1000,'cx_cy_px':[360,640],'R':rot.tolist(),'t':t.tolist(),'axis':rot[2].tolist(),'fit_iou':iou,'segments':[],'groups':[]}
obj=['# ERC visual guides only. Same mm frame as photo GLB.']
for i in [6,7,8,9,10,11,12,13]:
 a=np.array(p[i]);prev=None;start=len(out['segments']);obj.append('g layer_'+str(i))
 for m,n in zip(a,a[1:]):
  for xx,yy in np.linspace(m,n,max(2,int(np.linalg.norm(m-n)/1.5))):
   u,w=round(xx),round(yy);depth=z[w,u]
   if not depth:prev=None;continue
   pt=(np.array([(u-360)/1000,(w-640)/1000,1])*depth-t)@rot
   if prev is not None and .001<np.linalg.norm(prev-pt)<2.5:
    seg=np.round([prev,pt],5).tolist();out['segments'].append(seg)
    obj+=['v '+' '.join(map(str,x)) for x in seg]+['l -2 -1']
   prev=pt
 out['groups'].append([names[i],start,len(out['segments'])-start])
print(out['groups'])
json.dump(out,open(root/'frontend/src/components/ercView03.json','w'))
(root/'reference/View03_guides_mm.obj').write_text('\n'.join(obj)+'\n')
