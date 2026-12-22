#!/usr/bin/env bash
# 團購系統唯一的上線方式（規則在 Taiwan/CLAUDE.md）
#
#   bash tools/release.sh --check                       只檢查，不上線
#   bash tools/release.sh "說明"                         檢查都通過才上線：先後端、再網頁
#   bash tools/release.sh --skip-review "原因" "說明"     使用者明確說不用審核時
#   bash tools/release.sh --rollback <網頁存檔> "原因"    退回到上線紀錄裡的某一版
#
# 檢查：1 包含最新線上版  2 沒有未存檔的改動  3 測試全過  4 改動都審核過  5 Google 上的後端和線上版一致
set -uo pipefail

CLASP=(npx -y @google/clasp@3.4.1)
REV_LOG="審核紀錄.md"
REL_LOG="上線紀錄.md"
CODE_DIRS=(apps-script docs demo tests)   # 改到這些才需要審核
CODE_RE='^(apps-script|docs|demo|tests)/'

die() { echo; echo "✗ 沒有上線：$*" >&2; exit 1; }
ok() { echo "✓ $*"; }
norm() { tr -d '\r' | sed -e '$a\'; }
short() { git rev-parse --short "$1"; }

MODE=release; SKIP_REVIEW=""; DESC=""; TARGET=""
case "${1:-}" in
  --check) MODE=check ;;
  --skip-review) SKIP_REVIEW="${2:-}"; DESC="${3:-}"; [ -n "$SKIP_REVIEW" ] && [ -n "$DESC" ] || die "用法：--skip-review \"原因\" \"說明\"" ;;
  --rollback) MODE=rollback; TARGET="${2:-}"; DESC="${3:-}"; [ -n "$TARGET" ] && [ -n "$DESC" ] || die "用法：--rollback <網頁存檔> \"原因\"" ;;
  ""|-*) die "要寫這次上線的說明，例如：bash tools/release.sh \"出貨頁加上缺貨提示\"" ;;
  *) DESC="$1" ;;
esac

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || die "要在團購系統的資料夾裡執行"
cd "$ROOT" || exit 1
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.quotepath GIT_CONFIG_VALUE_0=off
MAIN_WT=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
echo "資料夾：$ROOT（分支 $(git branch --show-current)）"

# 不進 git 的兩個檔：沒有就從原始資料夾複製
for f in .clasp.json apps-script/Sources.local.gs; do
  if [ ! -f "$f" ]; then
    [ -f "$MAIN_WT/$f" ] || die "找不到 $f（原始資料夾 $MAIN_WT 也沒有）"
    cp "$MAIN_WT/$f" "$f" && echo "  從原始資料夾複製了 $f"
  fi
done
for f in .clasp.json apps-script/Sources.local.gs; do git check-ignore -q "$f" || die "$f 沒被 .gitignore 排除"; done


API=$(grep -oE 'https://script.google.com/macros/s/[A-Za-z0-9_-]+/exec' docs/config.js | head -1)
DEPLOY_ID=$(echo "$API" | sed -E 's#.*/s/([^/]+)/exec#\1#')
[ -n "$DEPLOY_ID" ] || die "docs/config.js 裡找不到後端網址"

# ---- 1 最新線上版 ----
git fetch -q origin main || die "連不上 GitHub，查不到最新線上版"
LIVE_WEB=$(git rev-parse origin/main)
if [ "$MODE" != rollback ]; then
  if ! git merge-base --is-ancestor origin/main HEAD; then
    die "這個資料夾沒有包含最新的線上版（落後 $(git rev-list --count HEAD..origin/main) 個存檔）。
  直接上線會把別人已上線的修改蓋掉。先執行 git merge origin/main，重跑測試、再審核，然後再上線。"
  fi
  [ "$(git rev-parse HEAD)" != "$LIVE_WEB" ] || die "這個資料夾和線上版一樣，沒有新東西要上線"
  ok "1 包含最新線上版 $(short origin/main)，這次多了 $(git rev-list --count origin/main..HEAD) 個存檔"

  # ---- 2 沒有未存檔的改動 ----
  DIRTY=$(git status --porcelain)
  [ -z "$DIRTY" ] || die "有還沒存檔的改動，上線的內容會和畫面上看到的不一樣：
$DIRTY"
  ok "2 沒有未存檔的改動"

  # ---- 3 測試 ----
  pids=(); names=()
  for t in tests/*.test.js; do
    node "$t" > "$TMP/$(basename "$t").log" 2>&1 & pids+=($!); names+=("$t")
  done
  fail=""
  for i in "${!pids[@]}"; do
    if ! wait "${pids[$i]}"; then fail="$fail ${names[$i]}"; echo "--- ${names[$i]} 最後幾行："; tail -8 "$TMP/$(basename "${names[$i]}").log"; fi
  done
  [ -z "$fail" ] || die "測試沒過：$fail"
  ok "3 測試全過（${#names[@]} 個檔案）"

  # ---- 4 審核 ----
  if [ -n "$SKIP_REVIEW" ]; then
    echo "! 4 略過審核（使用者同意）：$SKIP_REVIEW"
  else
    R=""; best=""
    if [ -f "$REV_LOG" ]; then
      while IFS='|' read -r _ _date hash _mode verdict _rest; do
        hash=$(echo "$hash" | tr -d ' '); verdict=$(echo "$verdict" | tr -d ' ')
        [[ "$hash" =~ ^[0-9a-f]{7,40}$ ]] && [[ "$verdict" == 通過* ]] || continue
        git cat-file -e "$hash^{commit}" 2>/dev/null && git merge-base --is-ancestor "$hash" HEAD || continue
        n=$(git rev-list --count "$hash..HEAD")
        if [ -z "$best" ] || [ "$n" -lt "$best" ]; then best=$n; R=$hash; fi
      done < "$REV_LOG"
    fi
    unreviewed=""
    for c in $(git rev-list HEAD ^origin/main ${R:+^$R}); do
      parents=$(git rev-list --parents -n1 "$c" | wc -w)
      if [ "$parents" -gt 2 ]; then
        # 合併：和自動合併的結果一樣，就只是把已上線的東西併進來，不用再審
        auto=$(git merge-tree --write-tree "$c^1" "$c^2" 2>/dev/null | head -1)
        git diff --quiet "$auto" "$c" -- "${CODE_DIRS[@]}" 2>/dev/null && continue
      else
        git diff-tree --no-commit-id --name-only -r "$c" | grep -qE "$CODE_RE" || continue
      fi
      unreviewed="$unreviewed
  $(git log -1 --format='%h %s' "$c")"
    done
    [ -z "$unreviewed" ] || die "這些改動還沒審核過：$unreviewed
  先跑四位審核，審完在 $REV_LOG 加一行（存檔短碼寫審完的那個存檔、結論寫通過），存檔後再上線。"
    ok "4 改動都審核過${R:+（最後一次審核：$(short "$R")）}"
  fi
fi

# ---- 5 Google 上的後端 ----
mkdir -p "$TMP/live"; cp .clasp.json "$TMP/live/"
LIVE_VER=$(cd "$TMP/live" && timeout 120 "${CLASP[@]}" list-deployments 2>&1 | grep -F "$DEPLOY_ID" | grep -oE '@[0-9]+' | head -1 | tr -d @)
[ -n "$LIVE_VER" ] || die "查不到 Google 上線中的後端版本（clasp 可能沒登入）"
(cd "$TMP/live" && timeout 120 "${CLASP[@]}" pull --versionNumber "$LIVE_VER" >/dev/null 2>&1) || die "下載不到 Google 上的後端 @$LIVE_VER"
same_code() { cmp -s <(git show "$1:apps-script/Code.gs" | norm) <(norm < "$2/apps-script/Code.js") &&
              cmp -s <(git show "$1:apps-script/appsscript.json" | norm) <(norm < "$2/apps-script/appsscript.json"); }
if ! same_code origin/main "$TMP/live"; then
  msg="Google 上線中的後端（@$LIVE_VER）和網頁線上版（$(short origin/main)）不一樣：可能有人從別的資料夾只更新了後端，或只更新了網頁。"
  [ "$MODE" = rollback ] && echo "! $msg（退回照樣進行）" || die "$msg
  先查清楚是誰、改了什麼，不要上線，免得把它蓋掉。"
else
  ok "5 Google 上的後端 @$LIVE_VER 和線上版一致"
fi
cmp -s <(norm < apps-script/Sources.local.gs) <(norm < "$TMP/live/apps-script/Sources.local.js") ||
  die "這裡的 Sources.local.gs 和 Google 上的不一樣，上線會把它換掉。先確認哪份才對。"

if [ "$MODE" = check ]; then echo; echo "全部檢查通過，可以上線。"; exit 0; fi

# ---- 上線 ----
# deploy_backend <有 apps-script 的資料夾> <commit>：推上去、建新版本、再下載回來核對
deploy_backend() {
  local dir=$1 commit=$2
  cp .clasp.json "$dir/"; cp apps-script/Sources.local.gs "$dir/apps-script/"
  (cd "$dir" && timeout 180 "${CLASP[@]}" push --force >/dev/null 2>&1) || die "後端上傳失敗，網頁沒有動。後端仍是 @$LIVE_VER。"
  NEW_VER=$(cd "$dir" && timeout 180 "${CLASP[@]}" create-deployment --deploymentId "$DEPLOY_ID" --description "$DESC" 2>&1 | grep -oE '@[0-9]+' | tail -1 | tr -d @)
  [ -n "$NEW_VER" ] || die "後端建立新版本失敗：程式已上傳，但上線中的仍是 @$LIVE_VER，網頁沒有動。"
  mkdir -p "$TMP/check"; cp .clasp.json "$TMP/check/"
  (cd "$TMP/check" && timeout 120 "${CLASP[@]}" pull --versionNumber "$NEW_VER" >/dev/null 2>&1)
  same_code "$commit" "$TMP/check" || die "後端 @$NEW_VER 下載回來和要上線的程式不一樣，網頁沒有動。請退回後端：bash tools/release.sh --rollback $(short "$LIVE_WEB") \"後端核對失敗\""
  ok "後端已更新到 @$NEW_VER，下載回來核對一致"
}
log_line() { echo "| $(date '+%Y-%m-%d %H:%M') | $1 | @$NEW_VER | $DESC | 網頁 $(short "$LIVE_WEB")、後端 @$LIVE_VER${SKIP_REVIEW:+（略過審核：$SKIP_REVIEW）} |"; }

git fetch -q origin main && [ "$(git rev-parse origin/main)" = "$LIVE_WEB" ] || die "檢查期間有別人上線了，請重新執行"

if [ "$MODE" = rollback ]; then
  git cat-file -e "$TARGET^{commit}" 2>/dev/null || die "找不到存檔 $TARGET"
  W="$TMP/rb"; git worktree add -q --detach "$W" origin/main || die "無法準備退回用的資料夾"
  trap 'git worktree remove --force "$W" >/dev/null 2>&1; rm -rf "$TMP"' EXIT
  # 程式換回舊版，但紀錄檔和上線工具留最新的
  ( cd "$W" && git read-tree -u --reset "$TARGET" ) || die "無法換回 $TARGET"
  for keep in "$REV_LOG" "$REL_LOG" tools .gitattributes; do
    git cat-file -e "origin/main:$keep" 2>/dev/null && git -C "$W" checkout -q origin/main -- "$keep"
  done
  mkdir -p "$TMP/dep"; git archive "$TARGET" apps-script | tar -x -C "$TMP/dep"
  NEW_VER=$LIVE_VER
  git diff --quiet "$LIVE_WEB" "$TARGET" -- apps-script || deploy_backend "$TMP/dep" "$TARGET"
  log_line "退回到 $(short "$TARGET")" >> "$W/$REL_LOG"
  ( cd "$W" && git add -A && git commit -q -m "退回到 $(short "$TARGET")：$DESC" ) || die "退回的存檔建立失敗"
  git push -q origin "$(git -C "$W" rev-parse HEAD):main" || die "網頁退回失敗（後端已是 @$NEW_VER）。請再執行一次。"
  ok "網頁已退回（main $(git -C "$W" rev-parse --short HEAD)），約 1 分鐘後生效"
  exit 0
fi

NEW_VER=$LIVE_VER
if git diff --quiet origin/main HEAD -- apps-script; then
  echo "  這次沒改後端，不更新 Google"
else
  mkdir -p "$TMP/dep"; git archive HEAD apps-script | tar -x -C "$TMP/dep"
  deploy_backend "$TMP/dep" HEAD
fi
CODE_COMMIT=$(short HEAD)
log_line "$CODE_COMMIT" >> "$REL_LOG"
git add "$REL_LOG" && git commit -q -m "上線紀錄：$DESC" || die "上線紀錄存檔失敗（後端已是 @$NEW_VER）"
git push -q origin HEAD:main || die "網頁更新失敗（後端已是 @$NEW_VER）。請再執行一次，或退回後端。"
echo
ok "上線完成：網頁 main $(short HEAD)（程式 $CODE_COMMIT）、後端 @$NEW_VER。網頁約 1 分鐘後更新。"
echo "  退回點：網頁 $(short "$LIVE_WEB")、後端 @$LIVE_VER（bash tools/release.sh --rollback $(short "$LIVE_WEB") \"原因\"）"
