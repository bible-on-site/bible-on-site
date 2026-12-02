#!/usr/bin/env bash
set -euo pipefail

# Run the checked-in snapshot and replay scripts from this exact revision.
python3 - <<'PY'
import os
from pathlib import Path
import yaml

workflow = yaml.safe_load(Path('.github/workflows/shared-dockerize.yml').read_text())
steps = {step.get('name'): step for step in workflow['jobs']['package']['steps']}
dump = steps['Dump production data into local MySQL']['run']
assert dump.count('mysqldump -h') == 2
assert dump.count('--ignore-table=') == 27
assert dump.count('--no-data') == 1
assert '--compression-algorithms' not in dump
snapshot = Path(os.environ['RUNNER_TEMP']) / 'current-ci-snapshot.sh'
snapshot.write_text(dump)
replay = Path(os.environ['RUNNER_TEMP']) / 'current-ci-replay.sh'
replay.write_text(steps['Replay the deploy manifest on the local dump']['run'])
PY

read -r db_host db_port db_user db_name <<<"$(python3 - <<'PY'
import os
from urllib.parse import urlparse

db = urlparse(os.environ['PROD_DB_URL'])
print(db.hostname, db.port or 3306, db.username, db.path.lstrip('/'))
PY
)"
[[ "$db_name" =~ ^[A-Za-z0-9_]+$ ]]
db_password=$(python3 - <<'PY'
import os
from urllib.parse import unquote, urlparse

print(unquote(urlparse(os.environ['PROD_DB_URL']).password or ''))
PY
)

ca="$RUNNER_TEMP/rds-ca-bundle.pem"
curl --fail --silent --show-error --proto '=https' --tlsv1.2 \
    https://truststore.pki.rds.amazonaws.com/il-central-1/il-central-1-bundle.pem \
    --output "$ca"

# A private chain only records byte counters. RETURN preserves INPUT's policy.
chain="RDS_BENCH_${GITHUB_RUN_ATTEMPT}"
iptables() { sudo -n iptables -w "$@"; }
iptables -N "$chain"
cleanup_counter() {
    iptables -D INPUT ! -i lo -j "$chain" || true
    iptables -F "$chain"
    iptables -X "$chain"
}
trap cleanup_counter EXIT
addresses=$(getent ahostsv4 "$db_host" | awk '{print $1}' | sort -u)
test -n "$addresses"
while IFS= read -r address; do
    iptables -A "$chain" -p tcp -s "$address" --sport "$db_port" -j RETURN
done <<<"$addresses"
iptables -I INPUT 1 ! -i lo -j "$chain"

# Apply only the candidate main-dump change. The schema-only source command
# and the control use the exact checked-in flags.
mysqldump() {
    for option in "$@"; do
        if [[ "$option" == --no-data ]]; then
            command mysqldump "$@"
            return
        fi
    done
    if [[ "$BENCHMARK_COMPRESSION" == zstd ]]; then
        command mysqldump --compression-algorithms=zstd,uncompressed --zstd-compression-level=1 "$@"
    else
        command mysqldump "$@"
    fi
}
export -f mysqldump

local_mysql() {
    mysql -h 127.0.0.1 -u root -ptest_123 --batch --skip-column-names "$@"
}

leg=0
for mode in uncompressed zstd zstd uncompressed; do
    leg=$((leg + 1))
    export BENCHMARK_COMPRESSION="$mode"
    options=(--compression-algorithms=uncompressed)
    if [[ "$mode" == zstd ]]; then
        options=(--compression-algorithms=zstd,uncompressed --zstd-compression-level=1)
    fi
    connection=$(MYSQL_PWD="$db_password" mysql -h "$db_host" -P "$db_port" -u "$db_user" \
        --ssl-ca="$ca" --ssl-mode=VERIFY_IDENTITY "${options[@]}" --batch --skip-column-names \
        --execute="SHOW SESSION STATUS WHERE Variable_name IN ('Compression','Compression_algorithm','Compression_level')")
    if [[ "$mode" == zstd ]]; then
        grep -Fqx $'Compression_algorithm\tzstd' <<<"$connection"
        grep -Fqx $'Compression_level\t1' <<<"$connection"
    else
        grep -Fqx $'Compression\tOFF' <<<"$connection"
    fi

    # The destination is the disposable runner's loopback MySQL server.
    local_mysql --execute="DROP DATABASE IF EXISTS \`$db_name\`"
    echo "Starting benchmark leg $leg ($mode)"
    iptables -Z "$chain"
    started=$(date +%s%N)
    GITHUB_OUTPUT="$RUNNER_TEMP/benchmark-dump-output.txt" bash "$RUNNER_TEMP/current-ci-snapshot.sh"
    finished=$(date +%s%N)
    bytes=$(iptables -L "$chain" -n -v -x | awk '$3 == "RETURN" {sum += $2} END {printf "%.0f\n", sum}')
    test "$bytes" -gt 1048576
    counts=$(local_mysql --database="$db_name" \
        --execute='SELECT (SELECT COUNT(*) FROM tanah_perek), (SELECT COUNT(*) FROM parshan), (SELECT COUNT(*) FROM perush), (SELECT COUNT(*) FROM note), (SELECT COUNT(*) FROM tanahpedia_entry_revision)')
    read -r chapters authors works notes revisions <<<"$counts"
    [[ "$chapters" -gt 0 && "$authors" -gt 0 && "$works" -gt 0 && "$notes" -gt 0 && "$revisions" -eq 0 ]]
    printf 'RDS_BENCH_DUMP leg=%s mode=%s start_ns=%s end_ns=%s ip_bytes=%s chapters=%s authors=%s works=%s notes=%s revision_rows=%s\n' \
        "$leg" "$mode" "$started" "$finished" "$bytes" "$chapters" "$authors" "$works" "$notes" "$revisions"

    started=$(date +%s%N)
    LOCAL_DB_URL="mysql://root:test_123@127.0.0.1:3306/$db_name" bash "$RUNNER_TEMP/current-ci-replay.sh"
    finished=$(date +%s%N)
    printf 'RDS_BENCH_REPLAY leg=%s mode=%s start_ns=%s end_ns=%s status=success\n' \
        "$leg" "$mode" "$started" "$finished"
done
