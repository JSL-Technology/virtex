import sys, base64
from lxml import etree
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
DS='http://www.w3.org/2000/09/xmldsig#'
raw=open(sys.argv[1],'rb').read(); doc=etree.fromstring(raw)
sig=doc.find(f'{{{DS}}}Signature'); si=sig.find(f'{{{DS}}}SignedInfo')
c=etree.tostring(si, method='c14n'); print(c[:200])
sv=base64.b64decode(sig.findtext(f'{{{DS}}}SignatureValue'))
x5=sig.findtext(f'.//{{{DS}}}X509Certificate')
cert_in_xml=x509.load_der_x509_certificate(base64.b64decode(x5))
cert_file=x509.load_pem_x509_certificate(open('out/cert.pem','rb').read())
print('same cert:', cert_in_xml == cert_file)
for name,cert in (('xml',cert_in_xml),('file',cert_file)):
    try: cert.public_key().verify(sv, c, padding.PKCS1v15(), hashes.SHA256()); print(name,'OK')
    except Exception as e: print(name,'FAIL', type(e).__name__)
