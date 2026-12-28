import numpy as np,ctypes as ct,json,glob
from scipy.spatial.transform import Rotation
from scipy.optimize import minimize
from PIL import Image,ImageDraw
R=ct.CDLL('./r.so').render
R.argtypes=[ct.c_void_p,ct.c_void_p,ct.c_int,ct.c_void_p,ct.c_int,ct.c_int];R.restype=None
d=json.load(open('../frontend/public/erc-fit-v2/tracking_model.json'))
v=np.array(d['vertices']);f=np.array(d['faces'],np.int32)
p=json.load(open('../reference/approved.json'))['paths'][2]
im=Image.new('L',(720,1280));draw=ImageDraw.Draw(im)
def poly(a,i):draw.polygon(list(map(tuple,a)),fill=i)
poly(p[1][:6]+p[4][::-1]+p[5]+p[1][8:]+p[3][::-1]+[p[0][0]],1)
poly(p[0][2:]+p[2][::-1],0)
ref=np.array(im,dtype=bool)
def pose(x):
 a,b,c,u,t,s=x;rot=Rotation.from_rotvec([a,b,c]).as_matrix()@np.array([[0.,0,-1],[-1,0,0],[0,1,0]])
 return rot,np.array([u,t,s])-rot@[50,32,-6]
def render(x,k=1):
 r,t=pose(x);q=np.ascontiguousarray(v@r.T+t);q[:,:2]=(q[:,:2]*1000/q[:,2:]+[360,640])/k
 out=np.zeros(ref[::k,::k].shape);R(q.ctypes.data,f.ctypes.data,len(f),out.ctypes.data,*out.shape[::-1]);return out
def loss(x,k):
 a=render(x,k)>0;b=ref[::k,::k];return np.sum(a^b)/np.sum(a|b)
x=[0.,0.,0.,-20.,5.,172.]
for k in [4,2,1]:
 m=minimize(loss,x,args=(k,),method='Powell',options=dict(maxiter=12,xtol=.0005,ftol=.0001));x=m.x;print(k,x,m.fun,flush=True)
np.save('pose.npy',x)
