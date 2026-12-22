set -euo pipefail
cd "$(dirname "$0")"
main=${1:?缺少主序列目录}
measure(){
  /usr/bin/time -a -o timings.log -f '%C | %e s | exit %x' "$@"
}
motion=${2:-}
if test -z "$motion"; then
  measure node shutter.mjs >rotary.log
  motion=$(awk '/^ROOT /{print $2}' rotary.log)
fi
measure node --experimental-strip-types expose.mjs "$main" "$motion" >edit.log
edit=$(awk '/^ROOT /{print $2}' edit.log)
measure node --experimental-strip-types deliver.mjs "$edit" >hd.log
measure python3 check.py >hd-check.log
measure node --experimental-strip-types deliver.mjs "$edit" --native >native.log
measure python3 check.py VEYRA-PULSE-01-Engine-3200.mp4 >native-check.log
measure node audit.mjs "$main" "$motion" "$edit"
