#!/bin/sh
# PostgreSQL archive_command 调用：test ! -f "$WAL_ARCHIVE_DIR/%f" && cp "%p" "$WAL_ARCHIVE_DIR/%f"
# 由 DBA 在 postgresql.conf 中配置 archive_mode=on / archive_command，容器内可用：
# archive_command = 'test ! -f /app/data/backup/wal/%f && cp %p /app/data/backup/wal/%f'
set -eu
WAL_ARCHIVE_DIR="${WAL_ARCHIVE_DIR:-/app/data/backup/wal}"
mkdir -p "$WAL_ARCHIVE_DIR"
if [ "$#" -ne 2 ]; then
  echo "用法: wal-archive.sh <wal源文件> <wal文件名>" >&2
  exit 2
fi
src="$1"
name="$2"
dst="$WAL_ARCHIVE_DIR/$name"
if [ -f "$dst" ]; then
  echo "WAL 已存在，跳过：$name" >&2
  exit 0
fi
cp "$src" "$dst"
echo "已归档：$dst"
