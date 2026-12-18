#!/bin/sh
# judge.sh — “0删除”接力赛判罚自检（POSIX sh 版；Windows 用同目录 judge.cmd，判定口径一致）。
# 用途：交棒合并前在自己的分支上运行，依次跑 AGENTS.md 附录的三条判罚命令。
# 用法：sh judge.sh [基准引用]；基准缺省 origin/master，无远程时传 master（sh judge.sh master）。
# 流程：先 git fetch，失败只打印警告不中断；再逐条打印「通过／不通过」与命令原始输出。
# 判定（interfaces.md §12.1）：
#   1. git diff --shortstat <基准>...HEAD 输出含 deletion → 不通过
#   2. git diff --no-renames --diff-filter=D --name-only <基准>...HEAD 输出非空 → 不通过
#   3. git diff --numstat --diff-filter=M <基准>...HEAD 有以 - 开头的行 → 不通过
# 退出码：三条全通过为 0，否则为 1（git diff 本身出错，如基准不存在，也按不通过计）。
# 档位：P0 已完成；本块无 P1、P2。

base="${1:-origin/master}"
fail=0

if ! git fetch; then
  echo "警告：git fetch 失败，继续用本地已有的 $base 判定"
fi

# 第 1 条：不得有删除行
echo "== [1/3] git diff --shortstat $base...HEAD"
if out=$(git diff --shortstat "$base...HEAD"); then
  [ -n "$out" ] && printf '%s\n' "$out"
  case "$out" in
    *deletion*) echo "不通过：出现删除行"; fail=1 ;;
    *) echo "通过" ;;
  esac
else
  echo "不通过：git diff 执行出错（如基准引用不存在）"; fail=1
fi

# 第 2 条：不得删除或重命名文件
echo "== [2/3] git diff --no-renames --diff-filter=D --name-only $base...HEAD"
if out=$(git diff --no-renames --diff-filter=D --name-only "$base...HEAD"); then
  if [ -n "$out" ]; then
    printf '%s\n' "$out"
    echo "不通过：删除或重命名了文件"; fail=1
  else
    echo "通过"
  fi
else
  echo "不通过：git diff 执行出错（如基准引用不存在）"; fail=1
fi

# 第 3 条：不得改动已有二进制文件（numstat 以 - 开头）
echo "== [3/3] git diff --numstat --diff-filter=M $base...HEAD"
if out=$(git diff --numstat --diff-filter=M "$base...HEAD"); then
  [ -n "$out" ] && printf '%s\n' "$out"
  if printf '%s\n' "$out" | grep -q '^-'; then
    echo "不通过：改动了已有的二进制文件"; fail=1
  else
    echo "通过"
  fi
else
  echo "不通过：git diff 执行出错（如基准引用不存在）"; fail=1
fi

if [ "$fail" -eq 0 ]; then
  echo "判罚自检：全部通过"
else
  echo "判罚自检：不通过"
fi
exit "$fail"
