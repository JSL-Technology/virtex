import sys, base64, re
from lxml import etree
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
DS='http://www.w3.org/2000/09/xmldsig#'
raw=open(sys.argv[1],'rb').read(); doc=etree.fromstring(raw)
sig=doc.find(f'{{{DS}}}Signature'); si=sig.find(f'{{{DS}}}SignedInfo')
sv=base64.b64decode(sig.findtext(f'{{{DS}}}SignatureValue'))
pub=x509.load_pem_x509_certificate(open('out/cert.pem','rb').read()).public_key()
cands={}
cands['c14n']=etree.tostring(si, method='c14n')
cands['exc-c14n']=etree.tostring(si, method='c14n', exclusive=True)
m=re.search(rb'<SignedInfo.*?</SignedInfo>', raw, re.S); cands['raw-bytes']=m.group(0)
cands['c14n-no-xmlns']=cands['c14n'].replace(b' xmlns="http://www.w3.org/2000/09/xmldsig#"', b'',1)
for k,v in cands.items():
    try: pub.verify(sv, v, padding.PKCS1v15(), hashes.SHA256()); print(k,'VERIFIES')
    except Exception: print(k,'no')
print(cands['raw-bytes'][:400])
print(cands['c14n'][:400])
