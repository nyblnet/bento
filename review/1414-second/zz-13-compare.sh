# seeds that end apart in this commit and not in main
f() { node --no-warnings scripts/zz-4-fuzz.ts "$@"; }
f now $1 $2 $3 > ${TMPDIR:-/tmp}/zz-now-$3 & f main $1 $2 $3 > ${TMPDIR:-/tmp}/zz-main-$3; wait
for w in now main; do cut -d';' -f1 ${TMPDIR:-/tmp}/zz-$w-$3; sed 's/.*seeds //' ${TMPDIR:-/tmp}/zz-$w-$3 | tr ' ' '\n' | grep . | sort > ${TMPDIR:-/tmp}/zz-$w-$3.s; done
echo "only in this commit: $(comm -23 ${TMPDIR:-/tmp}/zz-now-$3.s ${TMPDIR:-/tmp}/zz-main-$3.s | tr '\n' ' ')"
