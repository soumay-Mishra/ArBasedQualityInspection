#include <algorithm>
#include <cmath>
using namespace std;
extern "C" void render(double *v,int *f,int n,double *img,int w,int h){
for(int i=0;i<n;i++,f+=3){
double *a=v+3*f[0],*b=v+3*f[1],*c=v+3*f[2];
double X=b[0]-a[0],Y=b[1]-a[1],U=c[0]-a[0],V=c[1]-a[1],det=X*V-Y*U;if(abs(det)<1e-9)continue;
int x0=max(0,(int)ceil(min({a[0],b[0],c[0]}))),x1=min(w-1,(int)max({a[0],b[0],c[0]})),y0=max(0,(int)ceil(min({a[1],b[1],c[1]}))),y1=min(h-1,(int)max({a[1],b[1],c[1]}));
for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){double l=((x-a[0])*V-(y-a[1])*U)/det,m=((y-a[1])*X-(x-a[0])*Y)/det;if(l>=0&&m>=0&&l+m<=1){double z=1/((1-l-m)/a[2]+l/b[2]+m/c[2]);double &p=img[y*w+x];if(!p||p>z)p=z;}}
}}
