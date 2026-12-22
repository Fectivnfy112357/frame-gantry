set -euo pipefail
cd "$(dirname "$0")/../.."

mode=${1:-film}
if [[ $# -gt 1 || ( "$mode" != preview && "$mode" != film ) ]]; then
  echo "用法：bash examples/moonwake/make-film.sh [preview|film]" >&2
  exit 2
fi

mkdir -p out
work=$(mktemp -d "$PWD/out/moonwake-XXXXXX")
printf '工作目录 %s\n' "$work"

if [[ "$mode" == preview ]]; then
  mkdir "$work/preview"
  for frame in 0 80 330; do
    node --experimental-strip-types examples/moonwake/render.mjs "$work" "$frame"
  done
  printf '预览目录 %s\n' "$work/preview"
  exit 0
fi

node --experimental-strip-types examples/moonwake/render.mjs "$work"
node --experimental-strip-types examples/moonwake/audit.mjs "$work/film"
python3 examples/moonwake/check_film.py "$work/film/成片.mp4" > "$work/film/media.json"
printf '成片 %s\n' "$work/film/成片.mp4"
