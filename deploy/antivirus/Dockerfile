# Virtex antivirus — ClamAV, as docs/DEPLOYMENT.md §4d asks for it.
#
#   docker build -t virtex-antivirus deploy/antivirus
#   docker run -d -p 127.0.0.1:3310:3310 --memory 3g virtex-antivirus
#
# The official image carries the signatures of the day it was built, so this one judges files from the
# first minute, and freshclam brings the rest. Its own start script writes the configuration into /etc
# and outlives clamd: this one has the configuration inside, runs with its filesystem read-only and
# without privileges, and ends when clamd does.
FROM clamav/clamav:1.4

COPY clamd.conf freshclam.conf /etc/virtex/
COPY --chmod=755 start.sh /usr/local/bin/antivirus

USER clamav
# All it writes. Declared, so that they belong to that user wherever they are mounted, and so that the
# signatures of the image are in the volume from the start.
VOLUME ["/var/lib/clamav", "/tmp"]
EXPOSE 3310
HEALTHCHECK --interval=30s --timeout=10s --start-period=5m CMD echo PING | nc 127.0.0.1 3310 | grep -q PONG
ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/antivirus"]
