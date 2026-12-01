#!/bin/bash
# The demo admin peer link's shared folder · 演示管理对接目录 (lib/demo-admin-peer.mjs, ADR 0045 amendment).
# Sourced by rebuild-demo.sh and rebuild-private.sh before `compose up`: both compose files mount this
# external Docker volume, the demo read-write (it listens on demo.sock), the private node read-only.
# A 1 MB tmpfs of at most 64 files, not a host folder: a compromised public demo writing there can never fill the host disk
# the private node shares. Docker mounts it again on every container start, so it survives a reboot.
SUPERELF_ADMIN_PEER_VOLUME=superelf-admin-peer
SUPERELF_ADMIN_PEER_OPTS=size=1m,nr_inodes=64,uid=10001,gid=10001,mode=0700,nosuid,nodev,noexec
superelf_admin_peer_volume() {   # $1 the caller's name for messages; needs docker (run under sudo)
  local v=$SUPERELF_ADMIN_PEER_VOLUME opts
  if docker volume inspect "$v" >/dev/null 2>&1; then
    opts=$(docker volume inspect -f '{{.Driver}} {{index .Options "type"}} {{index .Options "o"}}' "$v") || return 1
    [[ "$opts" == "local tmpfs $SUPERELF_ADMIN_PEER_OPTS" ]] || { echo "$1: volume $v is not the 1 MB tmpfs ($opts); remove it (docker volume rm $v) and run again" >&2; return 1; }
    return 0
  fi
  docker volume create --driver local --opt type=tmpfs --opt device=tmpfs --opt "o=$SUPERELF_ADMIN_PEER_OPTS" "$v" >/dev/null \
    || { echo "$1: cannot create volume $v" >&2; return 1; }
}
