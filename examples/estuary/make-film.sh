set -euo pipefail
cd "$(dirname "$0")/../.."

# 通过当前仓库的工具链运行，需可用的 GPU、ffmpeg、ffprobe、NumPy、
# Pillow 及 surfaces.py 引用的 Noto Sans CJK、DejaVu 字体。
mkdir -p out
log=$(mktemp out/estuary-render-XXXXXX)
python3 examples/estuary/surfaces.py
# 技术分段采用绝对帧号，保留交叠区用于逐像素比对。
for range in '0 319' '312 639' '632 959' '952 1319'; do
  read -r start end <<< "$range"
  node examples/estuary/render.mjs 2048 film "$start" "$end" | tee -a "$log"
done
mapfile -t parts < <(sed -n 's/^ROOT //p' "$log")
root=$(python3 examples/estuary/assemble.py "${parts[@]}")
test -f "$root/assembly.json"
python3 examples/estuary/sound.py "$root"
node examples/estuary/deliver.mjs "$root"
node examples/estuary/chart.mjs "$root"
python3 examples/estuary/check_film.py "$root"
printf '%s\n' "$root/release/Neon-Estuary.mp4" "$root/release/flight.html"
