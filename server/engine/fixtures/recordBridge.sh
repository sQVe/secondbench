set -eu

record=$1
shift

if [ "$1" = "--ignore-term" ]; then
  trap '' TERM
  shift
fi

printf '%s\n%s' "$$" "$PWD" > "$record.partial"
mv "$record.partial" "$record"
exec "$@"
