import sys
from lxml import etree
DS='http://www.w3.org/2000/09/xmldsig#'
raw=open(sys.argv[1],'rb').read(); doc=etree.fromstring(raw)
si=doc.find(f'{{{DS}}}Signature/{{{DS}}}SignedInfo')
tr=si.find(f'.//{{{DS}}}Transforms'); print('Transforms ns via find:', tr is not None)
for el in si.iter(): print(etree.QName(el).namespace, etree.QName(el).localname, end=' | ')
print()
a=etree.tostring(si, method='c14n'); b=etree.tostring(si, method='c14n', exclusive=True)
print(a==b); print(a[:330]); print(b[:330])
# c14n2 api
import io
c2 = etree.tostring(si, method='c14n2')
print(c2[:330])
