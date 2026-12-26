import sys, glob, os
from lxml import etree
from signxml import XMLVerifier, SignatureConfiguration, SignatureMethod, DigestAlgorithm
cert = open(sys.argv[2]).read()
ok=0; n=0
for f in sorted(glob.glob(sys.argv[1]+'/*.xml')):
    n+=1
    data = open(f,'rb').read()
    try:
        cfg = SignatureConfiguration(signature_methods=frozenset({SignatureMethod.RSA_SHA256}), digest_algorithms=frozenset({DigestAlgorithm.SHA256}), require_x509=True)
        r = XMLVerifier().verify(data, x509_cert=cert, expect_config=cfg)
        sv = etree.fromstring(data).find('.//{http://www.w3.org/2000/09/xmldsig#}SignatureValue').text.strip()
        ok+=1; print('FIRMA OK', os.path.basename(f), 'codigo=', sv[:6])
    except Exception as e:
        print('FIRMA FALLA', os.path.basename(f), type(e).__name__, str(e)[:150])
print(ok,'/',n)
