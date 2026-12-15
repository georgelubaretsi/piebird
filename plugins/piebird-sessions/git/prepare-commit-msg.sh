#!/bin/sh
# prepare-commit-msg hook: adds `Agent-Session: omp:<id>` when the commit is made inside an omp
# session (omp exports PI_SESSION_ID to the commands it runs). Never blocks a commit: exits 0
# whatever happens. Installed as a git config hook; see the plugin's README.
msg=$1
id=${PI_SESSION_ID-}
case $id in
  '' | *[!A-Za-z0-9-]*) exit 0 ;;
esac
[ -n "$msg" ] && git interpret-trailers --in-place --if-exists addIfDifferent \
  --trailer "Agent-Session: omp:$id" "$msg" >/dev/null 2>&1
exit 0
