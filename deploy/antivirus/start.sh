#!/bin/sh
# clamd is this container's process: when it ends, so does the container, and whoever runs it starts
# another. The image it comes from waits forever beside it instead, and a clamd that died is found out
# by nobody but the people whose files are refused.
set -eu

# The signatures, every four hours. One run at a time: one that fails is tried again at the next, and
# meanwhile clamd judges with those it has. The API warns when they are more than three days old.
while :; do
  freshclam --config-file=/etc/virtex/freshclam.conf || echo "antivirus: freshclam ended with $?; trying again in 4 h"
  sleep 14400
done &

exec clamd --config-file=/etc/virtex/clamd.conf
