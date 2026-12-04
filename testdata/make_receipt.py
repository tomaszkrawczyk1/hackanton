from PIL import Image, ImageDraw, ImageFont, ImageFilter
import glob, random
f=[p for p in glob.glob('/usr/share/fonts/**/*Mono*Regular*.ttf',recursive=True)][0]
F=ImageFont.truetype(f,24)
L="""        BIEDRONKA 4821
   JERONIMO MARTINS POLSKA S.A.
     NIP 779-10-11-327
2026-12-04            nr 118233
       PARAGON FISKALNY
MLEKO UHT 3,2% 1L C  2 x3,49   6,98C
FILET KURCZ KG C 0,642 x21,99 14,12C
  OPUST                       -3,00
SER GOUDA PL 150 C   1 x5,99   5,99C
CHLEB ZYTNI 500G C   1 x4,79   4,79C
POMID MALIN LUZ C 0,410 x12,99 5,33C
JAJA L 10SZT C       1 x11,99 11,99C
MAKARON PENNE 500 C  1 x4,29   4,29C
PLYN NACZ LUDWIK A   1 x7,49   7,49A
TORBA PAPIER A       1 x0,99   0,99A
-----------------------------------
SUMA PLN                      58,97
KARTA PLATNICZA               58,97
""".split("\n")
im=Image.new("RGB",(640,40+len(L)*36),(246,244,238)); d=ImageDraw.Draw(im)
for i,l in enumerate(L): d.text((20,20+i*36),l,font=F,fill=(50,50,55))
im=im.rotate(2.5,expand=True,fillcolor=(90,70,55),resample=Image.BICUBIC).filter(ImageFilter.GaussianBlur(0.8))
im.save("paragon.jpg",quality=72); print(im.size,f)
