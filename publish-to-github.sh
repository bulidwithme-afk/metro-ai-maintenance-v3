#!/usr/bin/env bash
# 一键把当前仓库发布到 GitHub Pages（作品集用）
# 用法：GITHUB_TOKEN=你的token bash publish-to-github.sh [仓库名]
# token 只需一次，脚本不会把它写入仓库或 remote。
set -euo pipefail

REPO_NAME="${1:-metro-ai-maintenance-v3}"
VISIBILITY="${VISIBILITY:-public}"   # 作品集建议 public；改 private 则设 VISIBILITY=private

# ---------- 1. 取 token（优先环境变量，其次本地文件；均不进 git）----------
if [ -z "${GITHUB_TOKEN:-}" ] && [ -f ".github-token" ]; then
  GITHUB_TOKEN="$(tr -d '[:space:]' < .github-token)"
fi
if [ -z "${GITHUB_TOKEN:-}" ]; then
  echo "缺少 GITHUB_TOKEN。两种方式任选其一："
  echo "  A) 把 token 单行写入仓库根目录 .github-token 文件（已 gitignore，不会上传）"
  echo "  B) GITHUB_TOKEN=你的token bash $0"
  echo "生成 token（勾选 repo + pages 权限）："
  echo "  https://github.com/settings/tokens/new?scopes=repo,pages"
  exit 1
fi

# ---------- 2. 用 token 反查用户名（无需手填）----------
echo "→ 查询 GitHub 账号…"
USER_JSON="$(curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github+json" https://api.github.com/user)"
LOGIN="$(printf '%s' "$USER_JSON" | sed -n 's/.*"login"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
if [ -z "$LOGIN" ]; then
  echo "无法读取用户名，token 可能无效或权限不足。"; exit 1
fi
echo "  账号：$LOGIN"

# ---------- 3. 创建仓库（已存在则跳过）----------
echo "→ 创建仓库 $LOGIN/$REPO_NAME …"
CREATE_CODE="$(curl -sS -o /dev/null -w '%{http_code}' \
  -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github+json" \
  -d "{\"name\":\"$REPO_NAME\",\"private\":$([ "$VISIBILITY" = private ] && echo true || echo false),\"description\":\"城轨车辆 AI 检修平台 v3.0 · 产品作品集：PRD / 原型 / 流程图 / 数据分析 / 可交互演示\"}" \
  https://api.github.com/user/repos)"
case "$CREATE_CODE" in
  201) echo "  仓库已创建" ;;
  422) echo "  仓库已存在，继续推送" ;;
  *)   echo "  创建失败（HTTP $CREATE_CODE），检查 token 的 repo 权限"; exit 1 ;;
esac

# ---------- 4. 推送（token 只在本次命令，不写入 remote URL）----------
echo "→ 推送代码…"
CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$CURRENT_BRANCH" = "main" ] || git branch -M main
git remote remove origin 2>/dev/null || true
git remote add origin "https://github.com/$LOGIN/$REPO_NAME.git"
git push "https://x-access-token:$GITHUB_TOKEN@github.com/$LOGIN/$REPO_NAME.git" main:main

# ---------- 5. 开启 GitHub Pages（根目录，配合 .nojekyll）----------
echo "→ 开启 GitHub Pages…"
PAGES_CODE="$(curl -sS -o /dev/null -w '%{http_code}' \
  -X POST -H "Authorization: Bearer $GITHUB_TOKEN" \
  -H "Accept: application/vnd.github+json" \
  -d '{"source":{"branch":"main","path":"/"}}' \
  "https://api.github.com/repos/$LOGIN/$REPO_NAME/pages")"
case "$PAGES_CODE" in
  201) echo "  Pages 已开启" ;;
  409|422) echo "  Pages 已存在或正在构建，跳过" ;;
  *) echo "  Pages 开启返回 HTTP $PAGES_CODE（可能已开启），请手动核对" ;;
esac

echo ""
echo "✅ 完成。作品集地址："
echo "   https://$LOGIN.github.io/$REPO_NAME/"
echo "   仓库地址：https://github.com/$LOGIN/$REPO_NAME"
echo ""
echo "提示：Pages 首次构建需 1-2 分钟。若打开 404，稍等刷新。"
echo "      上线后请点 README 里的 14 个链接验收，中文路径偶发编码问题。"
