import sys, base64, hashlib
from lxml import etree
DS='http://www.w3.org/2000/09/xmldsig#'
p=sys.argv[1]
raw=open(p,'rb').read()
print('prolog:', raw[:60])
doc=etree.fromstring(raw)
sig=doc.find(f'{{{DS}}}Signature')
print('sig parent is root:', sig is not None)
doc2=etree.fromstring(raw); doc2.remove(doc2.find(f'{{{DS}}}Signature'))
c=etree.tostring(doc2, method='c14n')
print('digest calc', base64.b64encode(hashlib.sha256(c).digest()).decode())
print('digest xml ', sig.findtext(f'.//{{{DS}}}DigestValue'))
# show tail of raw around signature
i=raw.find(b'<Signature'); print(raw[i-80:i+120])
