set -euo pipefail
cd "$(dirname "$0")/../.."

mode=${1:-film}
if [[ $# -gt 1 || ( "$mode" != preview && "$mode" != film ) ]]; then
  echo "用法：bash examples/estuary/make-film.sh [preview|film]" >&2
  exit 2
fi

mkdir -p out
work=$(mktemp -d "$PWD/out/estuary-XXXXXX")
printf '工作目录 %s\n' "$work"
python3 examples/estuary/surfaces.py "$work"

capture() {
  node --experimental-strip-types examples/estuary/render.mjs "$work" "$1" "$2"
}

if [[ "$mode" == preview ]]; then
  mkdir "$work/preview"
  for frame in 0 548 1317; do
    capture "$frame" "$frame"
    cp "$work/frames-$frame-$frame/capture/frames/frame_000001.png" "$work/preview/$frame.png"
  done
  printf '预览目录 %s\n' "$work/preview"
  exit 0
fi

# 技术分段采用绝对帧号，保留交叠区用于逐像素比对。
parts=()
for range in '0 319' '312 639' '632 959' '952 1319'; do
  read -r start end <<< "$range"
  capture "$start" "$end"
  parts+=("$work/frames-$start-$end")
done
root=$(python3 examples/estuary/assemble.py "${parts[@]}")
test -f "$root/assembly.json"
python3 examples/estuary/sound.py "$root"
node --experimental-strip-types examples/estuary/deliver.mjs "$root"
node examples/estuary/chart.mjs "$root"
python3 examples/estuary/check_film.py "$root"
printf '%s\n' "$root/release/Neon-Estuary.mp4" "$root/release/flight.html"
