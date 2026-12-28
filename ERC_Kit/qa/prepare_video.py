import json,sys,subprocess,numpy as np
from pathlib import Path
from PIL import Image
d=Path(sys.argv[2]);d.mkdir(exist_ok=True,parents=True)
w,h=360,640
p=subprocess.Popen(['ffmpeg','-v','error','-i',sys.argv[1],'-vf','fps=10,scale=360:640','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
i=0
while True:
 b=p.stdout.read(w*h*3)
 if not b:break
 rgb=np.frombuffer(b,np.uint8).reshape(h,w,3)
 np.ptp(rgb,axis=2).tofile(d/f'c{i:04}.u8')
 (d/f'f{i:04}.u8').write_bytes(Image.fromarray(rgb).convert('L').tobytes())
 i+=1
assert p.wait()==0 and i>0
f=h/(2*np.tan(np.radians(67)/2))
json.dump(dict(W=w,H=h,fps=10,frames=list(range(i)),K=dict(fx=f,fy=f,cx=180,cy=320,width=w,height=h)),open(d/'meta.json','w'))
