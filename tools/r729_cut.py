#!/usr/bin/env python3
"""R729: cut painted sheets into game sprites. Needs numpy, pillow and scipy (pip install).

  cells(path, cols, rows)          -> list of RGBA cells, background removed, trimmed (full size)
  shrink(img, scale | height=..)   -> area-averaged reduction with a hard edge (every pixel solid or clear)
  outline(img, color)              -> closed 1 px dark outline around the shape
The background colour is measured at the border, so green, magenta, white or black sheets all work.
"""
import sys, os
import numpy as np
from PIL import Image

def key(path_or_img, tol=0.42, despill=True):
    im = Image.open(path_or_img).convert('RGB') if isinstance(path_or_img, str) else path_or_img.convert('RGB')
    a = np.asarray(im).astype(np.float32)
    b = np.concatenate([a[:6].reshape(-1,3), a[-6:].reshape(-1,3), a[:,:6].reshape(-1,3), a[:,-6:].reshape(-1,3)])
    bg = np.median(b, axis=0)
    r,g,bl = a[...,0],a[...,1],a[...,2]
    if bg[1] > 150 and bg[1]-max(bg[0],bg[2]) > 80:      # green
        amt = (g-np.maximum(r,bl))/max(1,(bg[1]-max(bg[0],bg[2]))); kind='green'
    elif min(bg[0],bg[2]) > 150 and min(bg[0],bg[2])-bg[1] > 80:   # magenta
        amt = (np.minimum(r,bl)-g)/max(1,(min(bg[0],bg[2])-bg[1])); kind='magenta'
    else:                                                 # white / black / grey: distance to the background
        d = np.sqrt(((a-bg)**2).sum(-1)); amt = 1-np.clip(d/90,0,1); kind='plain'
    alpha = 1-np.clip(amt,0,1)
    solid = amt < tol
    out = a.copy()
    if despill and kind=='green':
        m = np.maximum(r,bl); out[...,1] = np.where(g>m, m, g)
    if despill and kind=='magenta':
        m = np.minimum(r,bl); ex = np.clip(m-g,0,None); out[...,0]=r-ex; out[...,2]=bl-ex
    rgba = np.dstack([np.clip(out,0,255), np.where(solid,255,0)]).astype(np.uint8)
    return Image.fromarray(rgba,'RGBA'), tuple(int(x) for x in bg), kind

def _label(mask):
    """connected components (8-neighbour) without scipy: run-length union-find"""
    h,w = mask.shape; parent=[]; runs=[]; prev=[]
    def find(x):
        while parent[x]!=x: parent[x]=parent[parent[x]]; x=parent[x]
        return x
    for y in range(h):
        row=mask[y]; d=np.flatnonzero(np.diff(np.concatenate([[0],row.view(np.int8) if row.dtype==bool else row,[0]])))
        cur=[]
        for s,e in zip(d[::2],d[1::2]):
            i=len(parent); parent.append(i)
            for (ps,pe,pi) in prev:
                if ps<=e and pe>=s:
                    a,b=find(pi),find(i)
                    if a!=b: parent[max(a,b)]=min(a,b)
            cur.append((s,e,i)); runs.append((y,s,e,i))
        prev=cur
    groups={}
    for y,s,e,i in runs:
        groups.setdefault(find(i),[]).append((y,s,e))
    return groups

def cells(path, cols, rows, tol=0.42, min_area=60, pad=0, keyed=None):
    """every connected piece goes to the grid cell that holds its centre, so a figure may lean over a cell border"""
    im = keyed or key(path,tol)[0]; a=np.asarray(im); mask=a[...,3]>0; h,w=mask.shape
    out=[np.zeros_like(a) for _ in range(cols*rows)]
    big={}
    for gid,rs in _label(mask).items():
        area=sum(e-s for _,s,e in rs)
        if area<min_area: continue
        cy=sum(y*(e-s) for y,s,e in rs)/area; cx=sum((s+e)/2*(e-s) for y,s,e in rs)/area
        c=min(cols-1,int(cx*cols/w)); r=min(rows-1,int(cy*rows/h)); o=out[r*cols+c]
        for y,s,e in rs: o[y,s:e]=a[y,s:e]
    res=[]
    for o in out:
        i=Image.fromarray(o,'RGBA'); b=i.getbbox(); res.append((i.crop(b) if b else i.crop((0,0,1,1)), b))
    return res

def shrink(img, scale=None, height=None, width=None, cut=0.5):
    if height: scale=height/img.height
    if width: scale=width/img.width
    w,h=max(1,round(img.width*scale)),max(1,round(img.height*scale))
    a=np.asarray(img).astype(np.float32); al=a[...,3:]/255; pm=np.dstack([a[...,:3]*al,al*255])
    ch=[Image.fromarray(pm[...,k]).resize((w,h),Image.BOX if scale<1 else Image.NEAREST) for k in range(4)]
    s=np.dstack([np.asarray(c) for c in ch]); al=s[...,3:]/255
    rgb=np.where(al>0.01,s[...,:3]/np.maximum(al,0.01),0)
    return Image.fromarray(np.dstack([np.clip(rgb,0,255),np.where(al[...,0]>=cut,255,0)]).astype(np.uint8),'RGBA')

def outline(img, color=(10,10,16), pad=1):
    a=np.asarray(img); h,w=a.shape[:2]; o=np.zeros((h+2*pad,w+2*pad,4),np.uint8); o[pad:pad+h,pad:pad+w]=a
    m=o[...,3]>0; g=np.zeros_like(m); g[1:]|=m[:-1]; g[:-1]|=m[1:]; g[:,1:]|=m[:,:-1]; g[:,:-1]|=m[:,1:]
    ring=g&~m; o[ring]=(*color,255); return Image.fromarray(o,'RGBA')

def contact(imgs, path, k=6, bg=(112,112,126), per=8, labels=None):
    from PIL import ImageDraw
    cw=max(i.width for i in imgs)*k+16; chh=max(i.height for i in imgs)*k+22; rows=(len(imgs)+per-1)//per
    W=Image.new('RGB',(cw*min(per,len(imgs)),chh*rows),bg); d=ImageDraw.Draw(W)
    for n,i in enumerate(imgs):
        x,y=(n%per)*cw+8,(n//per)*chh+16; b=i.resize((i.width*k,i.height*k),Image.NEAREST); W.paste(b,(x,y),b); d.text((x,y-13),(labels[n] if labels else str(n))+f' {i.width}x{i.height}',fill=(255,240,150))
    W.save(path); return W.size

def shrink_metal(img, height=None, scale=None, xs=1.0, cut=0.42, lift=2.0, gain=1.0):
    """like shrink, but bright pixels weigh more, so thin shiny wire keeps its highlight instead of going grey"""
    if height: scale=height/img.height
    w,h=max(1,round(img.width*scale*xs)),max(1,round(img.height*scale))
    a=np.asarray(img).astype(np.float32); al=a[...,3]/255
    lum=(a[...,:3]*np.array([.299,.587,.114],np.float32)).sum(-1)/255
    wt=al*(0.08+lum**lift)
    def red(x): return np.asarray(Image.fromarray(x.astype(np.float32)).resize((w,h),Image.BOX))
    cov=red(al); ws=np.maximum(red(wt),1e-5)
    rgb=np.dstack([red(a[...,k]*wt)/ws for k in range(3)])*gain
    return Image.fromarray(np.dstack([np.clip(rgb,0,255),np.where(cov>=cut,255,0)]).astype(np.uint8),'RGBA')

def chrome(img, lo=70, hi=205):
    """stretch the greys only: metal gets white highlights and dark shadows, red and brown stay as painted"""
    a=np.asarray(img).astype(np.float32); rgb=a[...,:3]; mx=rgb.max(-1); mn=rgb.min(-1)
    grey=(mx-mn)<34; v=np.clip((rgb-lo)/(hi-lo),0,1); s=v*v*(3-2*v)*232+20
    out=np.where(grey[...,None], s, rgb); return Image.fromarray(np.dstack([np.clip(out,0,255),a[...,3]]).astype(np.uint8),'RGBA')

def peel(img, depth=8, dark=70):
    """remove the painted dark outline (dark pixels within `depth` of the background) so it does not grey the metal when shrunk"""
    from scipy import ndimage as nd
    a=np.asarray(img).copy(); al=a[...,3]>0; lum=(a[...,:3]*np.array([.299,.587,.114])).sum(-1)
    pad=np.pad(al,1); d=nd.distance_transform_edt(pad)[1:-1,1:-1]
    rim=al&(lum<dark)&(d<=depth)
    # only rim that really touches the outside, not dark detail further in
    out=~al; seed=nd.binary_dilation(np.pad(out,1,constant_values=True),iterations=2)[1:-1,1:-1]&rim
    lab,n=nd.label(rim,np.ones((3,3))); keep=np.unique(lab[seed]); rim=np.isin(lab,keep[keep>0])
    a[rim]=0; return Image.fromarray(a,'RGBA')

def pupils(img):
    """mask of black spots enclosed in the white eyes (full size)"""
    from scipy import ndimage as nd
    a=np.asarray(img); lum=(a[...,:3]*np.array([.299,.587,.114])).sum(-1); al=a[...,3]>0
    white=al&(lum>225)&((a[...,:3].max(-1).astype(int)-a[...,:3].min(-1))<26)
    lab,n=nd.label(white); size=nd.sum(white,lab,range(1,n+1)); eyes=np.isin(lab,[i+1 for i,s in enumerate(size) if s>=max(size)*0.35 and s>150])
    hull=nd.binary_closing(np.pad(eyes,30),iterations=12)[30:-30,30:-30]
    return hull&al&(lum<70), eyes

def hero(img, scale, xs=1.0, cut=0.45, pupil=0.45, gain=1.0):
    p,eyes=pupils(img); body=peel(img)
    a=np.asarray(body).astype(np.float32); al=a[...,3]/255
    w,h=max(1,round(img.width*scale*xs)),max(1,round(img.height*scale))
    red=lambda x: np.asarray(Image.fromarray(x.astype(np.float32)).resize((w,h),Image.BOX))
    lum=(a[...,:3]*np.array([.299,.587,.114],np.float32)).sum(-1)/255
    grey=(a[...,:3].max(-1)-a[...,:3].min(-1))<34
    wt=al*(0.35+lum)
    cov=red(al); ws=np.maximum(red(wt),1e-5); rgb=np.dstack([red(a[...,k]*wt)/ws for k in range(3)])
    g=red(al*grey)/np.maximum(cov,1e-5)>0.6
    v=rgb.mean(-1); nv=np.where(v>150,150+(v-150)*1.45,np.where(v>95,v,v*0.92+4)); nv=np.clip(nv,0,250)
    rgb=np.where(g[...,None],rgb*(nv/np.maximum(v,1))[...,None],rgb)*gain
    ey=red((eyes|p).astype(np.float32)); pu=red(p.astype(np.float32))
    rgb[ey>0.5]=(250,250,250); rgb[(pu>pupil)]=(12,12,18)
    al2=(cov>=cut)|(ey>0.5)
    s=Image.fromarray(np.dstack([np.clip(rgb,0,255),np.where(al2,255,0)]).astype(np.uint8),'RGBA')
    return outline(s)
