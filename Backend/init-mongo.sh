#!/bin/bash
# One-off replica-set initializer, run by the `mongo-init` compose service
# against the real mongod (service host `mongodb`).
#
# Why not /docker-entrypoint-initdb.d? The 8.0 image's entrypoint starts its
# temporary init server WITHOUT replication enabled, so rs.initiate there
# fails with "This node was not started with replication enabled".
#
# Single-node member host is 127.0.0.1: the member is this same mongod, and
# loopback is reachable both inside the container and from the host via the
# published 127.0.0.1:27017 port.
set -u

echo "Waiting for mongod at mongodb:27017..."
for i in $(seq 1 60); do
  if mongosh --host mongodb --quiet --eval 'db.adminCommand({ ping: 1 }).ok' 2>/dev/null | grep -q 1; then
    break
  fi
  sleep 1
done

mongosh --host mongodb --quiet <<'EOF'
try {
  rs.initiate({
    _id: "replicaSet",
    members: [{ _id: 0, host: "127.0.0.1:27017" }]
  })
} catch (e) {
  print("Replica set may already be initiated: " + e.message)
}
EOF

echo "Waiting for PRIMARY..."
for i in $(seq 1 60); do
  state=$(mongosh --host mongodb --quiet --eval 'try { rs.status().myState } catch (e) { print(-1) }' 2>/dev/null)
  if [ "$state" = "1" ]; then
    echo "Replica set PRIMARY elected"
    exit 0
  fi
  sleep 1
done

echo "Timed out waiting for PRIMARY" >&2
exit 1
