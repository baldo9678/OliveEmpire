import sys,glob
from PIL import Image, ImageFilter
import numpy as np
src=sys.argv[2] if len(sys.argv)>2 else "/tmp/assets_new"; out=sys.argv[1]
names={1:'ED06-S',2:'ED06-M',3:'ED06-L',4:'ED06-XL',5:'LN01',6:'LN02',7:'ST03',8:'VS06',9:'UL00-D',10:'UL00-B'}
maxw={'ED06-S':900,'ED06-M':1000,'ED06-L':1100,'ED06-XL':1200,'LN01':1100,'LN02':1100,'ST03':260,'VS06':360,'UL00-D':520,'UL00-B':420}
import os
for f in glob.glob(src+'/*.png'):
  n=int(f.split('-')[-2]); im=Image.open(f).convert('RGBA')
  a=np.array(im).astype(np.float32)
  al=a[...,3]
  # hard-ish matte: drop weak alpha, erode 2px to cut colored fringe
  m=Image.fromarray((al>200).astype(np.uint8)*255).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(0.8))
  na=np.minimum(al,np.array(m).astype(np.float32))
  a[...,3]=na
  im2=Image.fromarray(a.astype(np.uint8))
  bb=im2.getchannel('A').point(lambda v:255 if v>8 else 0).getbbox(); im2=im2.crop(bb)
  w=maxw[names[n]]
  if im2.width>w: im2=im2.resize((w,round(im2.height*w/im2.width)),Image.LANCZOS)
  im2.save(f'{out}/{names[n]}.webp',quality=86,method=6)
  print(names[n],im2.size,os.path.getsize(f'{out}/{names[n]}.webp')//1024,'KB')
