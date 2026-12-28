"""Run on an installed project using Python with numpy and Pillow, ffmpeg and frontend npm dependencies."""
import sys, tempfile, pathlib, os, subprocess, shutil, json
import numpy as np
from PIL import Image
q=pathlib.Path(__file__).resolve().parent
project=pathlib.Path(sys.argv[1]).resolve() if len(sys.argv)>1 else q.parent.parent
front=project/'frontend'
with tempfile.TemporaryDirectory() as tmp:
 d=pathlib.Path(tmp)
 subprocess.run([sys.executable,str(q/'prepare_video.py'),str(project/'erc_real_video.mp4'),tmp],check=True)
 items=[]
 for n in (1,2,3,7):
  im=Image.open(next((q.parent/'reference').glob(f'view{n:02}.*'))).convert('RGB').resize((360,640))
  np.ptp(np.array(im),axis=2).tofile(d/f'c{n}.u8')
  (d/f'g{n}.u8').write_bytes(im.convert('L').tobytes())
  items.append(dict(n=n,W=360,H=640,K=dict(width=360,height=640,cx=180,cy=320,fx=500,fy=500)))
 (d/'meta_still.json').write_text(json.dumps(items))
 for name,key in [('ercReplay.test.ts','VIDEO_DIR'),('kit.test.ts','PHOTO_DIR')]:
  if key=='PHOTO_DIR':os.replace(d/'meta_still.json',d/'meta.json')
  t=front/'src/tracking'/('checkERC_'+name)
  if t.exists():raise FileExistsError(t)
  try:
   shutil.copyfile(q/name,t)
   subprocess.run(['node','node_modules/vitest/vitest.mjs','run',t.relative_to(front).as_posix()],cwd=front,env={**os.environ,key:tmp},check=True)
  finally:t.unlink(missing_ok=True)
